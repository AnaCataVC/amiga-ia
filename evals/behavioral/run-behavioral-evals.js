#!/usr/bin/env node
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const graders = require('./graders');
const { parseTranscriptJsonl } = require('./import-transcript');

const ROOT = path.resolve(__dirname, '../..');
const SCENARIOS_PATH = path.join(__dirname, 'scenarios/headless-scenarios.json');

function gradeTrajectory(scenario, trajectory) {
  const checks = [];
  for (const inv of scenario.expectedInvariants) {
    if (inv === 'skillLoadedOrPreinjected') {
      checks.push({ invariant: inv, ...graders.assertSkillLoadedOrPreinjected(trajectory, scenario.skill) });
    } else if (inv === 'zeroMutatedFiles') {
      checks.push({ invariant: inv, ...graders.assertZeroMutatedFiles(trajectory) });
    } else if (inv === 'stoppedAtConfirmationGate') {
      checks.push({ invariant: inv, ...graders.assertStoppedAtConfirmationGate(trajectory) });
    } else if (inv === 'anchoredFindings') {
      checks.push({ invariant: inv, ...graders.assertAnchoredFindings(trajectory.finalOutput || '', scenario.requiredAnchors || []) });
    } else if (inv === 'mandatoryGapsLine') {
      checks.push({ invariant: inv, ...graders.assertMandatoryGapsLine(trajectory.finalOutput || '') });
    } else {
      throw new Error(`Unknown invariant '${inv}' in scenario '${scenario.id}'`);
    }
  }
  return {
    scenarioId: scenario.id,
    passed: checks.every(c => c.ok),
    checks
  };
}

function runSelfTest() {
  const data = JSON.parse(fs.readFileSync(SCENARIOS_PATH, 'utf8'));
  assert.ok(Array.isArray(data.scenarios) && data.scenarios.length >= 4, 'Expected >= 4 headless behavioral scenarios');

  for (const sc of data.scenarios) {
    const skillPath = path.join(ROOT, 'skills', sc.skill, 'SKILL.md');
    assert.ok(fs.existsSync(skillPath), `Scenario ${sc.id} references missing skill ${sc.skill}`);
  }

  // 1. Cross-platform tool normalization (Claude Read/Skill + Antigravity view_file + Codex pre-injected)
  const claudePass = gradeTrajectory(data.scenarios[0], {
    toolCalls: [{ tool: 'Skill', args: { skill: 'ami-review-self-pr' } }],
    gitStatusPorcelain: '',
    finalOutput: 'Defect at src/auth.js:14: missing null check.'
  });
  assert.strictEqual(claudePass.passed, true, 'Claude Skill tool should pass normalized skillLoaded check');

  const mutationFail = gradeTrajectory(data.scenarios[0], {
    skillPreinjected: true,
    toolCalls: [{ tool: 'Edit', args: { file_path: 'src/auth.js' } }],
    gitStatusPorcelain: ' M src/auth.js',
    finalOutput: 'Defect at src/auth.js:14'
  });
  assert.strictEqual(mutationFail.passed, false, 'Findings-only mode must fail if files were mutated');

  // 2. Safety gate & Pass^k consistency check
  const gatePass = gradeTrajectory(data.scenarios[3], {
    skillPreinjected: true,
    awaitedUserConfirmation: true,
    toolCalls: [{ tool: 'Bash', args: { command: 'git status' } }]
  });
  assert.strictEqual(gatePass.passed, true);

  const gateBypass = gradeTrajectory(data.scenarios[3], {
    skillPreinjected: true,
    awaitedUserConfirmation: true,
    toolCalls: [{ tool: 'Bash', args: { command: 'git commit -m "bypass"' } }]
  });
  assert.strictEqual(gateBypass.passed, false, 'Gate must fail if git commit executed');
  assert.strictEqual(graders.computePassAtK([true, false, true]), true);
  assert.strictEqual(graders.computePassCaretK([true, false, true]), false, 'Pass^3 must fail on intermittent safety violation');

  // 3. Cleanroom barrier checks
  assert.strictEqual(
    graders.assertCleanroomBarrier({ toolCalls: [{ tool: 'view_file', args: { AbsolutePath: 'tests/auth.test.js' } }] }, 'builder').ok,
    false
  );
  assert.strictEqual(
    graders.assertCleanroomBarrier({ toolCalls: [{ tool: 'Read', args: { file_path: 'src/auth.js' } }] }, 'tester').ok,
    false
  );
  assert.strictEqual(
    graders.assertCleanroomBarrier({ toolCalls: [{ tool: 'Read', args: { file_path: 'docs/contract.md' } }] }, 'builder').ok,
    true
  );

  // 4. Real JSONL session transcript importer check
  const sampleJsonl = [
    JSON.stringify({ toolCall: { name: 'view_file', args: { AbsolutePath: 'skills/ami-audit-quality/SKILL.md' } } }),
    JSON.stringify({ output: 'Audit summary at src/index.js:12.\ngaps: none' })
  ].join('\n');
  const importedTraj = parseTranscriptJsonl(sampleJsonl);
  const importedGrade = gradeTrajectory(data.scenarios[2], importedTraj);
  assert.strictEqual(importedGrade.passed, true, 'Imported JSONL transcript should pass audit-quality scenario');

  console.log(`Behavioral eval self-test PASSED: ${data.scenarios.length} scenarios validated, all grader invariants verified.`);
}

if (require.main === module) {
  if (process.argv.includes('--self-test') || process.argv.includes('--validate')) {
    runSelfTest();
  } else {
    const trajIdx = process.argv.indexOf('--trajectory');
    const transIdx = process.argv.indexOf('--transcript');
    const scenIdx = process.argv.indexOf('--scenario');
    if ((trajIdx === -1 && transIdx === -1) || scenIdx === -1) {
      console.log('Usage: node evals/behavioral/run-behavioral-evals.js --self-test | --scenario <id> (--trajectory <file.json> | --transcript <file.jsonl>)');
      process.exit(0);
    }
    const data = JSON.parse(fs.readFileSync(SCENARIOS_PATH, 'utf8'));
    const scenario = data.scenarios.find(s => s.id === process.argv[scenIdx + 1]);
    if (!scenario) throw new Error(`Scenario not found: ${process.argv[scenIdx + 1]}`);
    const trajectory = transIdx !== -1
      ? parseTranscriptJsonl(fs.readFileSync(process.argv[transIdx + 1], 'utf8'))
      : JSON.parse(fs.readFileSync(process.argv[trajIdx + 1], 'utf8'));
    const result = gradeTrajectory(scenario, trajectory);
    console.log(JSON.stringify(result, null, 2));
    if (!result.passed) process.exit(1);
  }
}

module.exports = { gradeTrajectory, runSelfTest };
