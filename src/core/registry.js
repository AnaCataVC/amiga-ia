const fs = require('fs');
const path = require('path');

const REGISTRY_PATH = path.resolve(__dirname, '../../registry/packs.json');

function loadRegistry(customPath = null) {
  const filePath = customPath || REGISTRY_PATH;
  if (!fs.existsSync(filePath)) {
    throw new Error(`Amiga registry file not found at: ${filePath}`);
  }
  const content = fs.readFileSync(filePath, 'utf8');
  return JSON.parse(content);
}

function normalizeTargetName(rawName) {
  if (!rawName || typeof rawName !== 'string') return '';
  const cleaned = rawName.trim().toLowerCase();
  if (cleaned.startsWith('ami-')) {
    return cleaned.slice(4);
  }
  return cleaned;
}

function resolvePackOrExtension(targetName, registry = null) {
  const reg = registry || loadRegistry();
  const normalized = normalizeTargetName(targetName);

  if (reg.packs && reg.packs[normalized]) {
    return {
      type: 'pack',
      id: normalized,
      data: reg.packs[normalized]
    };
  }

  if (reg.extensions && reg.extensions[normalized]) {
    return {
      type: 'extension',
      id: normalized,
      data: reg.extensions[normalized]
    };
  }

  return null;
}

function getAllPackCapabilities(packIds, registry = null) {
  const reg = registry || loadRegistry();
  const agents = new Set();
  const skills = new Set();

  const safePackIds = Array.isArray(packIds) ? packIds : [packIds];
  for (const packId of safePackIds) {
    const pack = reg.packs?.[packId];
    if (pack) {
      if (Array.isArray(pack.agents)) {
        pack.agents.forEach(a => agents.add(a));
      }
      if (Array.isArray(pack.skills)) {
        pack.skills.forEach(s => skills.add(s));
      }
    }
  }

  return {
    agents: Array.from(agents),
    skills: Array.from(skills)
  };
}

const ASSISTANT_ALIASES = { claude: 'claude', antigravity: 'antigravity', gemini: 'antigravity', agy: 'antigravity', codex: 'codex' };

function normalizeAssistant(name) {
  return ASSISTANT_ALIASES[String(name || '').trim().toLowerCase()] || null;
}

// Keeps known packs only, de-duplicated, with `essential` first: every other pack builds on it.
function normalizePackList(packIds, registry = null) {
  const reg = registry || loadRegistry();
  const known = (Array.isArray(packIds) ? packIds : [])
    .map(id => String(id).trim().toLowerCase())
    .filter(id => reg.packs && reg.packs[id]);
  return ['essential', ...new Set(known.filter(id => id !== 'essential'))];
}

function getDefaultPacks(registry = null) {
  const reg = registry || loadRegistry();
  return Object.values(reg.packs || {}).filter(p => p.default).map(p => p.id);
}

// Optional packs that the selected packs delegate to but that are not selected.
function getMissingPackUses(packIds, registry = null) {
  const reg = registry || loadRegistry();
  const selected = new Set(packIds);
  const missing = [];
  for (const id of packIds) {
    for (const used of (reg.packs?.[id]?.uses || [])) {
      if (!selected.has(used)) missing.push({ pack: id, missing: used });
    }
  }
  return missing;
}

// A pack carved out of another (`splitFrom`) stays selected for installs whose receipt predates
// the split, so updating never silently drops capabilities the user already had. `knownPacks`
// is the pack list the receipt was written against; a pack missing from it is new to that install.
function migratePackSelection(installedPacks, knownPacks, registry = null) {
  const reg = registry || loadRegistry();
  const known = new Set(Array.isArray(knownPacks) ? knownPacks : []);
  const selected = new Set(installedPacks);
  for (const pack of Object.values(reg.packs || {})) {
    if (pack.splitFrom && selected.has(pack.splitFrom) && !known.has(pack.id)) selected.add(pack.id);
  }
  return normalizePackList([...selected], reg);
}

module.exports = {
  migratePackSelection,
  REGISTRY_PATH,
  loadRegistry,
  normalizeTargetName,
  resolvePackOrExtension,
  getAllPackCapabilities,
  normalizeAssistant,
  normalizePackList,
  getDefaultPacks,
  getMissingPackUses
};
