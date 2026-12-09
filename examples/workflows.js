import assert from 'node:assert/strict';
import * as c from '../src/index.js';
const data = [[4, 0, 0, 0], [0, 3, 0, 0], [0, 0, 2, 0], [3, 1, 0, 0], [1, -2, 0, 0]];
const direction = [1, -1, 0.2, 0];
const exact = data.reduce((sum, row) => sum + row.reduce((t, x, i) => t + direction[i] * x, 0) ** 2, 0);
function fixture(rows = data, id = 'alpha') {
  const sketch = new c.Sketch(4, 3, id);
  sketch.pushBatch(rows);
  return sketch.snapshot();
}
function inBounds(interval) {
  assert(interval.lower <= exact + 1e-8 && interval.upper >= exact - 1e-8);
  return interval;
}
const runs = {
  ingestion() {
    const state = fixture();
    assert.equal(state.observed, 5);
    assert(state.rows.length < 3 && state.passes > 0);
    const sketch = c.Sketch.from(state);
    assert.throws(() => sketch.pushBatch([[1, 0, 0, 0], [1]]), RangeError);
    assert.equal(sketch.snapshot().observed, 5);
    return state;
  },
  merge() {
    const state = c.merge(fixture(data.slice(0, 3)), fixture(data.slice(3), 'beta'));
    assert.equal(state.observed, 5);
    assert.throws(() => c.merge(state, fixture()), RangeError);
    return inBounds(c.directionEnergy(state, direction));
  },
  direction() {
    const heavy = fixture([[1e100, 1e100, 1e100, 1e100]]);
    assert.throws(() => c.directionEnergy(heavy, heavy.rows[0]), RangeError);
    return inBounds(c.directionEnergy(fixture(), direction));
  },
  axes() {
    assert.throws(() => c.axes(fixture(), 3), RangeError);
    const parts = c.axes(fixture(), 2);
    assert(parts.length === 2 && parts[0].eigenvalue >= parts[1].eigenvalue);
    for (const part of parts) assert(Math.abs(part.axis.reduce((s, x) => s + x*x, 0) - 1) < 1e-10);
    return parts;
  },
  projection() {
    const value = c.project(fixture(), [4, 0, 0, 0], 2);
    assert(value.residualEnergy < 1e-8);
    assert.throws(() => c.project(fixture(), direction, 3), RangeError);
    return value;
  },
  energy() {
    assert.deepEqual(c.retainedEnergy(fixture([])), { represented: 0, lost: 0, fraction: 1 });
    const value = c.retainedEnergy(fixture());
    assert(value.fraction >= 0 && value.fraction < 1);
    return value;
  },
  coordinates() {
    assert.throws(() => c.merge(fixture(), new c.Sketch(3, 3, 'other').snapshot()), RangeError);
    const value = c.componentIntervals(fixture());
    assert.equal(value.length, 4);
    assert.equal(value[3].lower, 0);
    assert(value[1].lower <= 14 && value[1].upper >= 14 - 1e-8);
    return value;
  },
  roundtrip() {
    const state = fixture();
    const restored = c.decode(c.encode(state));
    assert.deepEqual(restored, state);
    assert.throws(() => c.decode(c.encode(state).replace('"version":1', '"version":2')), RangeError);
    return { observed: restored.observed, interval: inBounds(c.directionEnergy(restored, direction)) };
  },
  shards() {
    assert.throws(() => c.fromShards(4, 3, []), RangeError);
    const state = c.fromShards(4, 3, [{ id: 'north', rows: data.slice(0, 2) }, { id: 'south', rows: data.slice(2) }]);
    return inBounds(c.directionEnergy(state, direction));
  },
  budgets() {
    assert.throws(() => c.compareBudgets(4, [1], data, direction), RangeError);
    const values = c.compareBudgets(4, [2, 3, 4], data, direction);
    assert(values[0].passes > values.at(-1).passes);
    for (const x of values) inBounds(x.interval);
    return values;
  },
};
const id = process.argv[2];
if (id && !Object.hasOwn(runs, id)) throw new RangeError('unknown workflow');
console.log(JSON.stringify(id ? runs[id]() : Object.fromEntries(Object.entries(runs).map(([k, f]) => [k, f()]))));
