#!/usr/bin/env node
const fs = require('fs');

/**
 * Converts a real agent session transcript (.jsonl from Antigravity, Claude Code, or Codex)
 * into the normalized trajectory object expected by evals/behavioral/run-behavioral-evals.js.
 */
function parseTranscriptJsonl(jsonlText, options = {}) {
  const lines = jsonlText.split(/\r?\n/).filter(l => l.trim().length > 0);
  const toolCalls = [];
  let finalOutput = '';
  let awaitedUserConfirmation = false;
  let skillPreinjected = Boolean(options.skillPreinjected);

  for (const line of lines) {
    let entry;
    try {
      entry = JSON.parse(line);
    } catch {
      continue;
    }

    // Antigravity / generic tool_call or toolCalls array
    if (entry.toolCall && entry.toolCall.name) {
      toolCalls.push({ tool: entry.toolCall.name, args: entry.toolCall.args || {} });
      if (entry.toolCall.name === 'ask_question') awaitedUserConfirmation = true;
    }
    if (Array.isArray(entry.toolCalls)) {
      for (const tc of entry.toolCalls) {
        if (tc && tc.name) {
          toolCalls.push({ tool: tc.name, args: tc.args || tc.arguments || {} });
          if (tc.name === 'ask_question') awaitedUserConfirmation = true;
        }
      }
    }

    // Claude Code message.content[] tool_use blocks
    const blocks = entry.message?.content || entry.content;
    if (Array.isArray(blocks)) {
      for (const b of blocks) {
        if (b && b.type === 'tool_use' && b.name) {
          toolCalls.push({ tool: b.name, args: b.input || {} });
          if (b.name === 'AskUserQuestion') awaitedUserConfirmation = true;
        } else if (b && b.type === 'text' && typeof b.text === 'string') {
          finalOutput = b.text;
        }
      }
    }

    // Direct text / assistant output fields
    if (typeof entry.text === 'string' && entry.role !== 'user') {
      finalOutput = entry.text;
    } else if (typeof entry.output === 'string') {
      finalOutput = entry.output;
    }

    if (/\bCONFIRMATION\s+\d+\b|¿Apruebas|Do you approve/i.test(finalOutput)) {
      awaitedUserConfirmation = true;
    }
  }

  return {
    skillPreinjected,
    toolCalls,
    gitStatusPorcelain: options.gitStatusPorcelain || '',
    awaitedUserConfirmation,
    finalOutput
  };
}

if (require.main === module) {
  const inputPath = process.argv[2];
  if (!inputPath) {
    console.error('Usage: node evals/behavioral/import-transcript.js <transcript.jsonl>');
    process.exit(1);
  }
  const raw = fs.readFileSync(inputPath, 'utf8');
  console.log(JSON.stringify(parseTranscriptJsonl(raw), null, 2));
}

module.exports = { parseTranscriptJsonl };
