// Shared by the browser, MCP and SQLite. SQLite's built-in lower() only folds ASCII.
export const AI_LIST_KEY = 'coread-ai-readers';
export const UNASSIGNED = 'ai:unassigned';
export const NAME_LIMIT = 100;
export const COLOR_COUNT = 6;

export function readerKey(value) {
  return typeof value === 'string' ? value.trim().toLowerCase() : '';
}

export function isHuman(value, humanName = '') {
  const key = readerKey(value);
  return key === 'human' || key === 'tongbao' || (!!key && key === readerKey(humanName));
}

export function validName(name) {
  return typeof name === 'string' && name.trim().length > 0 && name.length <= NAME_LIMIT &&
    !/[\x00-\x1f\x7f]/.test(name.trim());
}

export function aiReader(value = 'ai') {
  if (!validName(value) || isHuman(value) || readerKey(value) === UNASSIGNED) return null;
  return readerKey(value) === 'ai' ? 'ai' : value.trim();
}

export function validAiList(list, humanName = '') {
  if (!Array.isArray(list) || !list.length || JSON.stringify(list).length > 8192) return false;
  const seen = new Set();
  for (const entry of list) {
    if (!entry || Object.keys(entry).some(k => k !== 'name' && k !== 'color')) return false;
    const { name, color } = entry;
    const key = readerKey(name);
    if (!validName(name) || !aiReader(name) || isHuman(name, humanName) || seen.has(key) ||
        (key === 'ai' && list.length > 1) || !Number.isInteger(color) || color < 0 || color >= COLOR_COUNT) return false;
    seen.add(key);
  }
  return true;
}
