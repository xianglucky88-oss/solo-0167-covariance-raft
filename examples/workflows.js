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
  archives() {
    const registration = {
      id: 'archive',
      sources: [{ id: 'north', version: 1 }, { id: 'central', version: 2 }, { id: 'south', version: 3 }],
      directions: [
        { id: 'first', direction: [1, 0, 0, 0] },
        { id: 'second', direction: [0, 1, 0, 0] },
      ],
    };
    const rowsOf = { north: [data[0]], central: [data[3]], south: [data[4]] };
    const snap = (checkpointId, sources) => {
      const sketch = new c.Sketch(4, 3, checkpointId);
      sketch.pushBatch(sources.flatMap(id => rowsOf[id]));
      return sketch.snapshot();
    };
    const west = c.checkpointOf({ checkpointId: 'west', registration: 'archive',
      covers: [{ id: 'north', version: 1 }, { id: 'central', version: 2 }],
      snapshot: snap('west', ['north', 'central']) });
    const east = c.checkpointOf({ checkpointId: 'east', registration: 'archive',
      covers: [{ id: 'central', version: 2 }, { id: 'south', version: 3 }],
      snapshot: snap('east', ['central', 'south']) });
    const whole = c.checkpointOf({ checkpointId: 'whole', registration: 'archive',
      covers: [{ id: 'north', version: 1 }, { id: 'central', version: 2 }, { id: 'south', version: 3 }],
      snapshot: snap('whole', ['north', 'central', 'south']) });
    const result = c.queryArchive(registration, [west, east, whole]);
    assert.equal(result.status, 'complete');
    assert.deepEqual(result.coverage.missing, []);
    // A station holding the same valid archives reaches the same answer.
    const station = c.queryArchiveAtStation(registration, [west, east, whole]);
    assert.deepEqual(station, result);
    // Foreign receipts are excluded and reported, never merged in.
    const foreign = c.checkpointOf({ checkpointId: 'foreign', registration: 'other',
      covers: [{ id: 'north', version: 1 }], snapshot: snap('foreign', ['north']) });
    const filtered = c.queryArchive(registration, [west, east, whole, foreign]);
    assert.deepEqual(filtered.evidence.excluded.map(e => [e.checkpointId, e.reason]),
      [['foreign', 'foreign-registration']]);
    const plan = c.handoffPlan(registration, [west, east, whole]);
    const offline = c.replayHandoff(plan);
    assert.equal(offline.status, 'complete');
    const check = c.verifyHandoff(plan, []);
    assert.equal(check.reproducible, true);
    return {
      status: result.status,
      directions: result.directions.map(d => ({ id: d.id, lower: d.lower, upper: d.upper })),
      excluded: filtered.evidence.excluded,
      handoff: { count: plan.count, minimal: plan.minimal, reproduced: offline.status },
    };
  },
  handoff() {
    const registration = {
      id: 'handoff-batch',
      sources: [{ id: 'alpha', version: 1 }, { id: 'beta', version: 2 }, { id: 'gamma', version: 3 }],
      directions: [{ id: 'axis', direction }],
    };
    const sourceRows = { alpha: data.slice(0, 2), beta: data.slice(2, 4), gamma: data.slice(4) };
    const snap = (checkpointId, sources) => {
      const sketch = new c.Sketch(4, 3, checkpointId);
      sketch.pushBatch(sources.flatMap(id => sourceRows[id]));
      return sketch.snapshot();
    };
    const first = c.checkpointOf({ checkpointId: 'first', registration: 'handoff-batch',
      covers: [{ id: 'alpha', version: 1 }, { id: 'beta', version: 2 }],
      snapshot: snap('first', ['alpha', 'beta']) });
    const second = c.checkpointOf({ checkpointId: 'second', registration: 'handoff-batch',
      covers: [{ id: 'beta', version: 2 }, { id: 'gamma', version: 3 }],
      snapshot: snap('second', ['beta', 'gamma']) });
    const plan = c.handoffPlan(registration, [first, second]);
    assert.equal(plan.count, 2);
    assert.deepEqual(c.replayHandoff(plan).directions.map(d => [d.lower, d.upper]),
      plan.conclusions.directions.map(d => [d.lower, d.upper]));
    // A later withdrawal invalidates the handed-over conclusion.
    const retraction = c.checkpointOf({ checkpointId: 'second', registration: 'handoff-batch',
      covers: [], retracted: true });
    const stale = c.verifyHandoff(plan, [retraction]);
    assert.equal(stale.withdrawn.includes('second'), true);
    assert.equal(stale.matchesHandedOver, false);
    assert.throws(() => c.verifyHandoff({ archiveVersion: 2, registration: {}, checkpoints: [] }, []), RangeError);
    return { count: plan.count, minimal: plan.minimal, withdrawn: stale.withdrawn,
      reproducible: stale.reproducible, handedOver: stale.matchesHandedOver };
  },
};
const id = process.argv[2];
if (id && !Object.hasOwn(runs, id)) throw new RangeError('unknown workflow');
console.log(JSON.stringify(id ? runs[id]() : Object.fromEntries(Object.entries(runs).map(([k, f]) => [k, f()]))));
