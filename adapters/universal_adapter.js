const fs = require('fs');
const path = require('path');

/**
 * Universal Adapter for Agent Skills
 * Generates an XML `<available_skills>` block using Lazy Loading.
 *
 * @deprecated Since v6.0.0 — Google Antigravity, Anthropic Claude Code, and OpenAI Codex CLI
 * now perform native progressive disclosure of `SKILL.md` and subagent manifests directly
 * in their platform harnesses. Retained for ADR-004 token overhead benchmarking
 * (`benchmarks/token-overhead/measure-token-overhead.js`) and SDK backward compatibility.
 */
class UniversalAdapter {
  constructor(environment) {
    this.environment = environment; // 'claude' or 'antigravity'
  }

  /**
   * Scans a directory for SKILL.md or .md files, extracts frontmatter,
   * and returns the XML block to be injected into the System Prompt.
   */
  generateSkillsXml(baseDir) {
    const skills = [];
    
    if (!fs.existsSync(baseDir)) return '';

    // Recursively find all SKILL.md files (ignoring auxiliary references/*.md)
    const walkSync = (dir, filelist = []) => {
      fs.readdirSync(dir).forEach(file => {
        const filepath = path.join(dir, file);
        if (fs.statSync(filepath).isDirectory()) {
          filelist = walkSync(filepath, filelist);
        } else if (file === 'SKILL.md') {
          filelist.push(filepath);
        }
      });
      return filelist;
    };

    const files = walkSync(baseDir).sort();

    files.forEach(file => {
      const content = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
      const match = content.match(/^---\r?\n([\s\S]*?)\r?\n---/);

      let name = path.basename(path.dirname(file));
      let description = 'No description provided.';

      if (match && match[1]) {
        const yamlLines = match[1].split(/\r?\n/);
        for (let i = 0; i < yamlLines.length; i++) {
          const line = yamlLines[i];
          if (line.startsWith('name:')) {
            name = line.slice('name:'.length).trim().replace(/^["']|["']$/g, '');
          } else if (line.startsWith('description:')) {
            const rawVal = line.slice('description:'.length).trim();
            if (rawVal === '|' || rawVal === '>') {
              const collected = [];
              for (let j = i + 1; j < yamlLines.length; j++) {
                if (/^\s+/.test(yamlLines[j])) {
                  collected.push(yamlLines[j].trim());
                  i = j;
                } else {
                  break;
                }
              }
              if (collected.length > 0) description = collected.join(' ');
            } else if (rawVal) {
              description = rawVal.replace(/^["']|["']$/g, '');
            }
          }
        }
      }

      const relPath = path.relative(baseDir, file).replace(/\\/g, '/');
      skills.push(`  <skill name="${name}" file="${relPath}">${description}</skill>`);
    });

    if (skills.length === 0) return '';

    const normalizedBase = baseDir.replace(/\\/g, '/');
    return [
      `<available_skills root_dir="${normalizedBase}">`,
      ...skills,
      '</available_skills>',
      'If you need to use a skill, use your file reading tool to read the complete file path at root_dir/file and follow its instructions.'
    ].join('\n');
  }

  generateAgentsXml(baseDir) {
    const agents = [];
    
    if (!fs.existsSync(baseDir)) return '';

    fs.readdirSync(baseDir).forEach(file => {
      if (!file.endsWith('.md')) return;
      const filepath = path.join(baseDir, file);
      const content = fs.readFileSync(filepath, 'utf8').replace(/^\uFEFF/, '');
      const match = content.match(/^---\r?\n([\s\S]*?)\r?\n---/);
      
      let name = path.basename(file, '.md');
      let description = 'No description provided.';
      
      if (match && match[1]) {
        const yamlLines = match[1].split('\n');
        yamlLines.forEach(line => {
          if (line.startsWith('name:')) name = line.replace('name:', '').trim();
          if (line.startsWith('description:')) description = line.replace('description:', '').trim();
        });
      }

      const relPath = path.relative(baseDir, filepath).replace(/\\/g, '/');
      agents.push(`  <agent name="${name}" file="${relPath}">${description}</agent>`);
    });

    if (agents.length === 0) return '';

    const normalizedBase = baseDir.replace(/\\/g, '/');
    return [
      `<available_agents root_dir="${normalizedBase}">`,
      ...agents,
      '</available_agents>',
      'If you need to use an agent, use your file reading tool to read the complete file path at root_dir/file and follow its instructions.'
    ].join('\n');
  }

  getSystemPrompt(skillsDir, agentsDir) {
    const skillsXml = this.generateSkillsXml(skillsDir);
    const agentsXml = agentsDir ? this.generateAgentsXml(agentsDir) : '';
    return `You are operating in the ${this.environment} environment.\n${skillsXml}\n${agentsXml}`.trim();
  }
}

module.exports = UniversalAdapter;
