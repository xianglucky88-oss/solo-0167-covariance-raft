import { dimensions } from './config.js';
import { sourceId } from './source.js';
import { energy } from './norm.js';
export function restore(snapshot) {
  const { version, width, budget, shards, observed, rows, loss, passes, inputEnergy } = snapshot;
  dimensions(width, budget);
  if (version !== 1 || !shards.length || new Set(shards.map(sourceId)).size !== shards.length ||
    ![observed, passes].every(n => Number.isSafeInteger(n) && n >= 0) ||
    ![loss, inputEnergy].every(n => Number.isFinite(n) && n >= 0) || rows.length >= budget || rows.length > observed) {
    throw new RangeError('invalid sketch snapshot');
  }
  const cleanRows = rows.map(row => {
    const limit = 1e100 * Math.sqrt(Math.max(1, observed));
    if (!Array.isArray(row) || row.length !== width || !row.every(x => Number.isFinite(x) && Math.abs(x) <= limit * 1.000001)) {
      throw new RangeError('invalid retained row');
    }
    return row.slice();
  });
  if (energy(cleanRows) > inputEnergy + 1e-10 * inputEnergy) throw new RangeError('sketch energy exceeds input');
  return { ...snapshot, shards: shards.slice(), rows: cleanRows };
}
