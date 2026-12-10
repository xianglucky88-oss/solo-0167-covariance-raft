import { sourceId } from './source.js';

// A registration names the source versions that make up the batch and the
// directions whose combined energy is to be explained.

export function normalizeRegistration(registration) {
  if (!registration || typeof registration !== 'object') throw new RangeError('invalid archive registration');
  const id = sourceId(registration.id);
  if (!Array.isArray(registration.sources) || registration.sources.length === 0) {
    throw new RangeError('archive registration requires at least one source');
  }
  const sources = [];
  const keys = new Set();
  for (const entry of registration.sources) {
    if (!entry || typeof entry !== 'object') throw new RangeError('invalid archive source');
    const source = { id: sourceId(entry.id), version: versionOf(entry.version) };
    const key = sourceKey(source.id, source.version);
    if (keys.has(key)) continue; // each named source version is counted once
    keys.add(key);
    sources.push(source);
  }
  if (!Array.isArray(registration.directions) || registration.directions.length === 0) {
    throw new RangeError('archive registration requires at least one direction');
  }
  const directions = [];
  const directionIds = new Set();
  for (const entry of registration.directions) {
    if (!entry || typeof entry !== 'object') throw new RangeError('invalid registered direction');
    if (typeof entry.id !== 'string' || !entry.id.trim()) throw new RangeError('invalid registered direction identity');
    if (directionIds.has(entry.id)) throw new RangeError(`duplicate registered direction ${entry.id}`);
    directionIds.add(entry.id);
    if (!Array.isArray(entry.direction) || entry.direction.length === 0) {
      throw new RangeError('invalid registered direction vector');
    }
    directions.push({ id: entry.id, direction: entry.direction.slice() });
  }
  return { id, sources, sourceKeys: keys, directions };
}

// A registration without the transient lookup set, safe to hand off on its own.
export function plainRegistration(registration) {
  const reg = normalizeRegistration(registration);
  return { id: reg.id, sources: reg.sources.map(source => ({ ...source })), directions: reg.directions };
}

export function versionOf(value) {
  if (!Number.isSafeInteger(value) || value < 0) throw new RangeError('invalid source version');
  return value;
}

export function sourceKey(id, version) {
  return JSON.stringify([id, version]);
}

export function coverOf(entry) {
  if (!entry || typeof entry !== 'object') throw new RangeError('invalid covered source');
  const id = sourceId(entry.id);
  if (!Number.isSafeInteger(entry.version) || entry.version < 0) throw new RangeError('invalid covered source version');
  return { key: sourceKey(id, entry.version), id, version: entry.version };
}
