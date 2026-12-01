const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const UniversalAdapter = require('../adapters/universal_adapter.js');
const { estimateTokens } = require('../benchmarks/token-overhead/measure-token-overhead.js');

const ROOT = path.resolve(__dirname, '..');
const SKILLS_DIR = path.join(ROOT, 'skills');
const AGENTS_DIR = path.join(ROOT, 'agents');
const RULES_DIR = path.join(ROOT, 'rules');

const EMOJI_REGEX = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u;
const FLAG_REGEX = /[\u{1F1E6}-\u{1F1FF}]{2}/u;
const INTERNAL_PLANNING_REGEX = /^#{1,6}\s+.*\b(?:Phase|Stage|Etapa)\s+\d+\b|\bStep\s+\d+\s+of\s+plan\b/im;

function parseFrontmatter(content) {
  const clean = content.replace(/^\uFEFF/, '');
  const match = clean.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!match) return null;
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

describe('Repository Rules & Skill/Agent Hygiene', () => {
  const skillDirs = fs.readdirSync(SKILLS_DIR, { withFileTypes: true })
    .filter(d => d.isDirectory())
    .map(d => d.name)
    .sort();
  const agentFiles = fs.readdirSync(AGENTS_DIR)
    .filter(f => f.endsWith('.md'))
    .sort();

  it('enforces Rule 18 (zero emojis) across rules/ as well as skills/ and agents/', () => {
    const ruleFiles = fs.readdirSync(RULES_DIR).filter(f => f.endsWith('.md'));
    for (const file of ruleFiles) {
      const content = fs.readFileSync(path.join(RULES_DIR, file), 'utf8');
      assert.ok(!EMOJI_REGEX.test(content), `Rule file rules/${file} contains forbidden emoji characters`);
    }
  });

  it('enforces Rule 20 (zero country flags) across READMEs and docs/', () => {
    const filesToCheck = ['README.md', 'README.es.md'];
    const walkDocs = (dir) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walkDocs(full);
        else if (entry.name.endsWith('.md')) filesToCheck.push(path.relative(ROOT, full));
      }
    };
    walkDocs(path.join(ROOT, 'docs'));

    for (const rel of filesToCheck) {
      const content = fs.readFileSync(path.join(ROOT, rel), 'utf8');
      assert.ok(!FLAG_REGEX.test(content), `Documentation file ${rel} contains forbidden country flag emoji`);
    }
  });

  it('enforces Rule 22 (zero internal planning Phase/Stage references) in skills/ and agents/', () => {
    const stripQuotedExamples = (text) => text.replace(/'[^'\n]*'/g, '');
    for (const dir of skillDirs) {
      const content = fs.readFileSync(path.join(SKILLS_DIR, dir, 'SKILL.md'), 'utf8');
      assert.ok(!INTERNAL_PLANNING_REGEX.test(stripQuotedExamples(content)), `skills/${dir}/SKILL.md contains forbidden internal planning Phase/Stage reference`);
    }
    for (const file of agentFiles) {
      const content = fs.readFileSync(path.join(AGENTS_DIR, file), 'utf8');
      assert.ok(!INTERNAL_PLANNING_REGEX.test(stripQuotedExamples(content)), `agents/${file} contains forbidden internal planning Phase/Stage reference`);
    }
  });

  it('enforces per-item description token budget and folder/name consistency', () => {
    for (const dir of skillDirs) {
      assert.ok(dir.startsWith('ami-'), `Skill directory ${dir} must use ami- prefix`);
      const content = fs.readFileSync(path.join(SKILLS_DIR, dir, 'SKILL.md'), 'utf8');
      const meta = parseFrontmatter(content);
      assert.ok(meta, `skills/${dir}/SKILL.md missing YAML frontmatter`);
      assert.strictEqual(meta.name, dir, `skills/${dir}/SKILL.md frontmatter name (${meta.name}) must match folder`);
      assert.ok(meta.description && meta.description.length > 10, `skills/${dir}/SKILL.md missing valid description`);
      const descTokens = estimateTokens(meta.description);
      assert.ok(descTokens <= 110, `skills/${dir}/SKILL.md description is bloated (${descTokens} tokens > 110)`);
    }

    for (const file of agentFiles) {
      const expectedName = path.basename(file, '.md');
      assert.ok(expectedName.startsWith('ami-'), `Agent file ${file} must use ami- prefix`);
      const content = fs.readFileSync(path.join(AGENTS_DIR, file), 'utf8');
      const meta = parseFrontmatter(content);
      assert.ok(meta, `agents/${file} missing YAML frontmatter`);
      assert.strictEqual(meta.name, expectedName, `agents/${file} frontmatter name (${meta.name}) must match filename`);
      const descTokens = estimateTokens(meta.description);
      assert.ok(descTokens <= 110, `agents/${file} description is bloated (${descTokens} tokens > 110)`);
    }
  });

  it('enforces referential integrity for skills/*/SKILL.md and ami-* agent references', () => {
    const validSkills = new Set(skillDirs);
    const validAgents = new Set(agentFiles.map(f => path.basename(f, '.md')));

    const allDefs = [
      ...skillDirs.map(d => ({ label: `skills/${d}/SKILL.md`, content: fs.readFileSync(path.join(SKILLS_DIR, d, 'SKILL.md'), 'utf8') })),
      ...agentFiles.map(f => ({ label: `agents/${f}`, content: fs.readFileSync(path.join(AGENTS_DIR, f), 'utf8') }))
    ];

    for (const { label, content } of allDefs) {
      const skillPathRefs = content.match(/skills\/(ami-[a-z0-9-]+)\/SKILL\.md/g) || [];
      for (const ref of skillPathRefs) {
        const name = ref.match(/skills\/(ami-[a-z0-9-]+)\/SKILL\.md/)[1];
        assert.ok(validSkills.has(name), `${label} references missing skill path: ${ref}`);
      }

      const agentPathRefs = content.match(/agents\/(ami-[a-z0-9-]+)\.md/g) || [];
      for (const ref of agentPathRefs) {
        const name = ref.match(/agents\/(ami-[a-z0-9-]+)\.md/)[1];
        assert.ok(validAgents.has(name), `${label} references missing agent path: ${ref}`);
      }
    }
  });

  it('ensures UniversalAdapter excludes auxiliary references/*.md files from skills XML', () => {
    const adapter = new UniversalAdapter('claude');
    const xml = adapter.generateSkillsXml(SKILLS_DIR);
    assert.ok(!xml.includes('name="references"'), 'UniversalAdapter leaked references/*.md as a skill entry');
    assert.ok(!xml.includes('No description provided.'), 'UniversalAdapter emitted placeholder description');
  });
});
