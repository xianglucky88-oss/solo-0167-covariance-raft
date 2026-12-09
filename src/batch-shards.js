import { Sketch } from './sketch.js';
import { merge } from './combine.js';
export function fromShards(width, budget, shards) {
  if (!shards.length) throw new RangeError('no shards');
  const snapshots = shards.map(({ id, rows }) => {
    const sketch = new Sketch(width, budget, id);
    sketch.pushBatch(rows);
    return sketch.snapshot();
  });
  return snapshots.reduce(merge);
}
