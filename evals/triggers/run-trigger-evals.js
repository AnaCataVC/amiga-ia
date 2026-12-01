#!/usr/bin/env node
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '../..');
const SKILLS_DIR = path.join(ROOT, 'skills');
const AGENTS_DIR = path.join(ROOT, 'agents');
const PACKS_PATH = path.join(ROOT, 'registry/packs.json');
const DATASET_PATH = path.join(__dirname, 'dataset.json');
const RESULTS_DIR = path.join(ROOT, 'evals/results');

function parseFrontmatter(content) {
  const clean = content.replace(/^\uFEFF/, '');
  const match = clean.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!match) return {};
  const meta = {};
  const lines = match[1].split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const colon = line.indexOf(':');
    if (colon === -1 || /^\s/.test(line)) continue;
    const key = line.slice(0, colon).trim();
    const rawVal = line.slice(colon + 1).trim();
    if (rawVal === '|' || rawVal === '>') {
      const collected = [];
      for (let j = i + 1; j < lines.length; j++) {
        if (/^\s+/.test(lines[j])) {
          collected.push(lines[j].trim());
          i = j;
        } else {
          break;
        }
      }
      meta[key] = collected.join(' ');
    } else {
      meta[key] = rawVal.replace(/^["']|["']$/g, '');
    }
  }
  return meta;
}

function loadCatalog() {
  const skills = fs.readdirSync(SKILLS_DIR, { withFileTypes: true })
    .filter(d => d.isDirectory())
    .map(d => {
      const file = path.join(SKILLS_DIR, d.name, 'SKILL.md');
      const meta = parseFrontmatter(fs.readFileSync(file, 'utf8'));
      return { type: 'skill', name: meta.name || d.name, description: meta.description || '' };
    })
    .sort((a, b) => a.name.localeCompare(b.name));

  const agents = fs.readdirSync(AGENTS_DIR)
    .filter(f => f.endsWith('.md'))
    .map(f => {
      const file = path.join(AGENTS_DIR, f);
      const meta = parseFrontmatter(fs.readFileSync(file, 'utf8'));
      return { type: 'agent', name: meta.name || path.basename(f, '.md'), description: meta.description || '' };
    })
    .sort((a, b) => a.name.localeCompare(b.name));

  const packs = JSON.parse(fs.readFileSync(PACKS_PATH, 'utf8')).packs;
  return { skills, agents, packs };
}

function buildRoutingSurface(catalog, packFilter = 'all') {
  let allowedNames = null;
  if (packFilter !== 'all' && catalog.packs[packFilter]) {
    const p = catalog.packs[packFilter];
    allowedNames = new Set([...(p.skills || []), ...(p.agents || [])]);
  }
  const entries = [...catalog.skills, ...catalog.agents]
    .filter(item => !allowedNames || allowedNames.has(item.name));

  return entries
    .map(e => `- [${e.type}] ${e.name}: ${e.description}`)
    .join('\n');
}

function validateDataset() {
  const catalog = loadCatalog();
  const dataset = JSON.parse(fs.readFileSync(DATASET_PATH, 'utf8'));
  const allCapabilities = new Set([...catalog.skills.map(s => s.name), ...catalog.agents.map(a => a.name)]);
  const validTargets = new Set([...allCapabilities, 'abstention']);

  const covered = new Set();
  const errors = [];
  const seenIds = new Set();

  for (const c of dataset.cases) {
    if (!c.id || !c.prompt || !Array.isArray(c.expectedAnyOf) || c.expectedAnyOf.length === 0) {
      errors.push(`Invalid case structure: ${JSON.stringify(c)}`);
      continue;
    }
    if (seenIds.has(c.id)) errors.push(`Duplicate case id: ${c.id}`);
    seenIds.add(c.id);

    for (const target of c.expectedAnyOf) {
      if (!validTargets.has(target)) errors.push(`${c.id}: unknown expected target '${target}'`);
      covered.add(target);
    }
    for (const neg of (c.hardNegatives || [])) {
      if (!validTargets.has(neg)) errors.push(`${c.id}: unknown hardNegative '${neg}'`);
      if (c.expectedAnyOf.includes(neg)) errors.push(`${c.id}: '${neg}' appears in both expectedAnyOf and hardNegatives`);
    }
  }

  const uncovered = [...validTargets].filter(t => !covered.has(t));
  if (uncovered.length > 0) {
    errors.push(`Uncovered capabilities in trigger dataset: ${uncovered.join(', ')}`);
  }

  if (errors.length > 0) {
    console.error('Trigger eval dataset validation failed:');
    for (const err of errors) console.error(`  - ${err}`);
    process.exit(1);
  }

  const families = {};
  for (const c of dataset.cases) {
    families[c.collisionFamily] = (families[c.collisionFamily] || 0) + 1;
  }

  console.log(`Trigger eval validation PASSED: ${dataset.cases.length} cases covering ${catalog.skills.length} skills, ${catalog.agents.length} agents, and abstention.`);
  console.log(`Collision families: ${JSON.stringify(families)}`);
}

async function callModelRouter(prompt, surfaceText) {
  const systemPrompt = [
    'You are a routing classifier for Amiga IA capabilities.',
    'Given the user request and the catalog below, choose the SINGLE best capability name, or "abstention" if the request is a trivial edit or general Q&A that needs no skill/agent.',
    'Respond ONLY with JSON: {"selected":"<name-or-abstention>","reason":"<brief>"}',
    '',
    'Catalog:',
    surfaceText
  ].join('\n');

  if (process.env.OPENAI_API_KEY) {
    const model = process.env.EVAL_MODEL || 'gpt-4o-mini';
    const res = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${process.env.OPENAI_API_KEY}`
      },
      body: JSON.stringify({
        model,
        temperature: 0,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: prompt }
        ]
      })
    });
    const data = await res.json();
    const raw = data.choices?.[0]?.message?.content || '{}';
    return JSON.parse(raw).selected || 'abstention';
  }

  if (process.env.ANTHROPIC_API_KEY) {
    const model = process.env.EVAL_MODEL || 'claude-3-5-haiku-latest';
    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': process.env.ANTHROPIC_API_KEY,
        'anthropic-version': '2023-06-01'
      },
      body: JSON.stringify({
        model,
        max_tokens: 150,
        temperature: 0,
        system: systemPrompt,
        messages: [{ role: 'user', content: prompt }]
      })
    });
    const data = await res.json();
    const raw = data.content?.[0]?.text || '{}';
    const match = raw.match(/\{[\s\S]*\}/);
    return JSON.parse(match ? match[0] : '{}').selected || 'abstention';
  }

  throw new Error('No LLM API key configured (set OPENAI_API_KEY or ANTHROPIC_API_KEY) for live trigger evals. Use --validate for offline schema & coverage checks.');
}

async function runLiveEvals() {
  validateDataset();
  const catalog = loadCatalog();
  const dataset = JSON.parse(fs.readFileSync(DATASET_PATH, 'utf8'));
  const surface = buildRoutingSurface(catalog, 'all');

  let passed = 0;
  let hardNegativeViolations = 0;
  let abstentionTotal = 0;
  let abstentionPassed = 0;
  const details = [];

  for (const c of dataset.cases) {
    const predicted = await callModelRouter(c.prompt, surface);
    const ok = c.expectedAnyOf.includes(predicted);
    const hardNegHit = (c.hardNegatives || []).includes(predicted);
    if (ok) passed++;
    if (hardNegHit) hardNegativeViolations++;
    if (c.expectedAnyOf.includes('abstention')) {
      abstentionTotal++;
      if (ok) abstentionPassed++;
    }
    details.push({ id: c.id, family: c.collisionFamily, expectedAnyOf: c.expectedAnyOf, predicted, ok, hardNegHit });
  }

  if (!fs.existsSync(RESULTS_DIR)) fs.mkdirSync(RESULTS_DIR, { recursive: true });
  const report = {
    timestamp: new Date().toISOString(),
    totalCases: dataset.cases.length,
    accuracy: Number(((passed / dataset.cases.length) * 100).toFixed(2)),
    abstentionAccuracy: abstentionTotal ? Number(((abstentionPassed / abstentionTotal) * 100).toFixed(2)) : null,
    hardNegativeViolations,
    details
  };
  const outPath = path.join(RESULTS_DIR, 'trigger-eval-report.json');
  fs.writeFileSync(outPath, JSON.stringify(report, null, 2), 'utf8');
  console.log(`Live trigger eval complete: ${passed}/${dataset.cases.length} (${report.accuracy}%), hard-negative violations: ${hardNegativeViolations}`);
  console.log(`Report written to ${path.relative(ROOT, outPath)}`);
}

if (require.main === module) {
  if (process.argv.includes('--validate') || process.argv.includes('--dry-run')) {
    validateDataset();
  } else {
    runLiveEvals().catch(err => {
      console.error(err.message);
      process.exit(1);
    });
  }
}

module.exports = { loadCatalog, buildRoutingSurface, validateDataset };
