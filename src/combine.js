import { disjoint } from './lineage.js';
import { restore } from './restore.js';
import { insert } from './insert.js';
export function merge(left, right) {
  left = restore(left);
  right = restore(right);
  if (left.width !== right.width || left.budget !== right.budget) throw new RangeError('incompatible sketches');
  const merged = { ...left, shards: disjoint(left.shards, right.shards), observed: left.observed + right.observed,
    loss: left.loss + right.loss, inputEnergy: left.inputEnergy + right.inputEnergy, passes: left.passes + right.passes };
  return restore(right.rows.reduce(insert, merged));
}
