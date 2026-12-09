import { dimensions } from './config.js';
import { sourceId } from './source.js';
import { accumulate } from './accum.js';
import { restore } from './restore.js';
export class Sketch {
  #state;
  constructor(width, budget, id) {
    dimensions(width, budget);
    this.#state = { version: 1, width, budget, shards: [sourceId(id)], observed: 0,
      rows: [], loss: 0, passes: 0, inputEnergy: 0 };
  }
  push(row) { this.#state = accumulate(this.#state, row); }
  pushBatch(rows) { this.#state = rows.reduce(accumulate, this.#state); }
  snapshot() { return structuredClone(this.#state); }
  static from(snapshot) {
    const state = restore(snapshot);
    const sketch = new Sketch(state.width, state.budget, state.shards[0]);
    sketch.#state = state;
    return sketch;
  }
}
