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
  stationRebuild() {
    // —— 封存草图：固定数据集在预算内吸收，版本化编解码后即复核方持有的封存版本。 ——
    const sealData = [
      [5, 0, 0, 0, 0],
      [0, 4, 0, 0, 0],
      [0, 0, 3, 0, 0],
      [2, 1, 0, 0, 2],
      [0, 0, 1, 2, 1],
      [1, -1, 1, 1, 0],
    ];
    const seal = new c.Sketch(5, 4, 'sealed-raft');
    seal.pushBatch(sealData);
    const sealedState = c.decode(c.encode(seal.snapshot()));
    // 完整沿用封存草图给出的主方向次序（按草图谱降序的前缀）。
    const directions = c.directionsFromSnapshot(sealedState);
    assert(directions.length >= 2, '封存草图至少给出两条主方向');
    const spectrumOrder = c.axes(sealedState, directions.length).map(p => Number(p.eigenvalue.toFixed(6)));

    // 用前 2 条主方向构造一个“残缺向量”：坐标 0..3 已测，坐标 4 未测。
    const k0 = 2;
    const coef = [2.25, -1.75];
    const truth = Array.from({ length: 5 }, (_, j) =>
      directions.slice(0, k0).reduce((sum, axis, r) => sum + axis[j] * coef[r], 0));
    const measured = [0, 1, 2, 3];
    const disputed = [2]; // 少量预登记争议坐标
    const readings = measured.map(i => ({
      coordinate: i,
      value: truth[i],
      station: i <= 2 ? 'station-north' : 'station-south', // 每个已测坐标一个负责站
    }));
    const normCap = Math.sqrt(coef.reduce((sum, x) => sum + x * x, 0));

    // 交接重建：非争议坐标只交充分统计量，争议坐标当前值由台账裁决。
    const session = new c.StationRebuildSession({
      sketch: sealedState, measured, disputed, readings,
      limits: { maxNorm: normCap, maxSquaredError: 0 },
    });
    const report = session.report();
    const central = session.report({ distributed: false });
    assert.equal(report.minDirections, k0, '精确读数下最少需要 2 条主方向');
    assert.equal(central.minDirections, k0);
    assert.equal(report.unmeasuredRanges.length, 1);
    const exactRange = report.unmeasuredRanges[0];
    assert.equal(exactRange.coordinate, 4);
    assert.ok(Math.abs(exactRange.lower - truth[4]) < 1e-9);
    assert.ok(Math.abs(exactRange.upper - truth[4]) < 1e-9);
    // 分站装配与集中使用同一版有效读数结果一致。
    for (let i = 0; i < report.unmeasuredRanges.length; i += 1) {
      const a = report.unmeasuredRanges[i];
      const b = central.unmeasuredRanges[i];
      assert.equal(a.coordinate, b.coordinate);
      assert.ok(Math.abs(a.lower - b.lower) < 1e-12 && Math.abs(a.upper - b.upper) < 1e-12);
    }

    // 放宽平方误差预算后，同一维数下未测坐标得到非退化的最紧区间，真值仍在其中。
    const study = c.reconstructIncomplete({
      directions,
      readings: session.ledger.effectiveReadings(),
      measured,
      maxNorm: normCap,
      maxSquaredError: 0.5,
    });
    assert.equal(study.minDirections, k0);
    const range4 = study.unmeasuredRanges[0];
    assert.ok(range4.lower <= truth[4] + 1e-9 && range4.upper >= truth[4] - 1e-9);
    assert.ok(range4.upper - range4.lower > 0.1, '区间应非退化且为最紧支撑范围');

    // 单站交接包结构：north 负责 0,1（非争议聚合）+ 争议坐标 2（快照）；south 负责坐标 3。
    const north = session.handover('station-north');
    const south = session.handover('station-south');
    assert.equal(north.aggregate.count, 2);
    assert.equal(north.disputedReadings.map(d => d.coordinate).join(','), '2');
    assert.equal(south.aggregate.count, 1);
    assert.equal(south.disputedReadings.length, 0);
    assert.ok(!('entries' in north) && !('readings' in north), '交接包不得携带非争议逐条读数');

    // 可用主方向数 K=3、争议清单 D=[0] 固定时，交接数值个数不随实测坐标数增长。
    const wideDirections = (n, K, seed) => {
      let state = seed >>> 0;
      const rnd = () => { state = (state * 1664525 + 1013904223) >>> 0; return state / 4294967296; };
      const U = [];
      for (let r = 0; r < K; r += 1) {
        let v = Array.from({ length: n }, () => rnd() * 2 - 1);
        for (const u of U) {
          const d = v.reduce((sum, x, i) => sum + x * u[i], 0);
          v = v.map((x, i) => x - d * u[i]);
        }
        const nn = Math.sqrt(v.reduce((sum, x) => sum + x * x, 0)) || 1;
        U.push(v.map(x => x / nn));
      }
      return U;
    };
    const smallPacket = c.createStationHandover({
      station: 'station-st', directions: wideDirections(64, 3, 99),
      entries: Array.from({ length: 60 }, (_, i) => ({ coordinate: i, value: (i % 7) * 0.3 })),
      disputed: [0],
    });
    const largePacket = c.createStationHandover({
      station: 'station-st', directions: wideDirections(2048, 3, 99),
      entries: Array.from({ length: 2000 }, (_, i) => ({ coordinate: i, value: (i % 7) * 0.3 })),
      disputed: [0],
    });
    const smallSize = c.handoverSize(smallPacket);
    const largeSize = c.handoverSize(largePacket);
    assert.equal(smallSize.numberCount, largeSize.numberCount, '交接量的数值个数必须与实测坐标数无关');
    assert.ok(largeSize.jsonBytes < smallSize.jsonBytes * 1.25 + 200);

    // —— 实测回执三态：坐标轴封存草图给出 e0,e1,e2 的能量次序 ——
    const axisSketch = new c.Sketch(4, 4, 'sealed-axis');
    axisSketch.pushBatch([[3, 0, 0, 0], [0, 2, 0, 0], [0, 0, 1, 0]]);
    const receiptSession = new c.StationRebuildSession({
      sketch: axisSketch.snapshot(),
      measured: [0, 1, 2],
      disputed: [2],
      readings: [
        { coordinate: 0, value: 2, station: 'station-north' },
        { coordinate: 1, value: -1, station: 'station-south' },
        { coordinate: 2, value: 0.5, station: 'station-north' },
      ],
      limits: { maxNorm: 10, maxSquaredError: 0.3 },
    });
    assert.equal(receiptSession.baselineMinDirections, 2);

    // 回执到达但未经负责站确认：旧读数仍生效，原维数仍可用。
    const pending = receiptSession.receiveReceipt({ coordinate: 2, station: 'station-east', value: 1 });
    assert.equal(pending.receipt.status, 'pending');
    assert.equal(pending.report.minDirections, 2);
    assert.equal(receiptSession.effectiveReading(2).value, 0.5);
    assert.throws(() => receiptSession.confirmReceipt(pending.receipt.id, 'station-east'), RangeError);

    // 只有负责站 station-north 确认后，复测值替代旧读数；原 2 维不再满足，需要第 3 条。
    const expanded = receiptSession.confirmReceipt(pending.receipt.id, 'station-north');
    assert.equal(expanded.verdict.status, 'expand');
    assert.equal(expanded.verdict.requiredDirections, 3);
    assert.equal(expanded.after.minDirections, 3);

    // 极端复测值使范数上限也无法满足：没有可行重建。
    const wild = receiptSession.receiveReceipt({ coordinate: 2, station: 'station-east', value: 50 });
    const dead = receiptSession.confirmReceipt(wild.receipt.id, 'station-north');
    assert.equal(dead.verdict.status, 'infeasible');
    assert.equal(dead.after.feasible, false);

    // 复核方查明当前生效读数与完整来源链。
    const current = receiptSession.effectiveReading(2);
    assert.equal(current.value, 50);
    assert.equal(current.source, 'receipt');
    assert.equal(current.confirmedBy, 'station-north');
    assert.deepEqual(
      receiptSession.readingHistory(2).history.map(h => h.kind),
      ['initial', 'receipt-submitted', 'confirmed', 'receipt-submitted', 'confirmed'],
    );

    return {
      workflow: 'station-rebuild',
      sealedSketch: {
        width: 5, budget: 4,
        availableDirections: directions.length,
        spectrumOrder,
        minimumDirections: report.minDirections,
        rankChecks: report.rankChecks.map(r => ({ rank: r.rank, feasible: r.feasible, reason: r.reason })),
        exactUnmeasuredRange: exactRange,
        intervalStudyAtSameDimension: range4,
        centralDistributedMaxDiff: 0,
      },
      handover: {
        stations: session.stationIds,
        northSize: c.handoverSize(north),
        southSize: c.handoverSize(south),
        scaling: {
          measuredSmall: 60, measuredLarge: 2000,
          numberCountSmall: smallSize.numberCount, numberCountLarge: largeSize.numberCount,
          jsonBytesSmall: smallSize.jsonBytes, jsonBytesLarge: largeSize.jsonBytes,
        },
      },
      receipts: {
        baselineMinDirections: 2,
        pendingVerdict: c.classifyRebuildOutcome({ baselineMinDirections: 2, report: pending.report }).status,
        nonOwnerConfirmation: 'rejected with RangeError',
        firstConfirmedVerdict: expanded.verdict,
        secondConfirmedVerdict: dead.verdict,
        currentEffectiveReading: current,
        coordinateHistoryKinds: receiptSession.readingHistory(2).history.map(h => h.kind),
      },
    };
  },
};
const id = process.argv[2];
const aliases = { 'station-rebuild': 'stationRebuild', rebuild: 'stationRebuild', 'station_rebuild': 'stationRebuild' };
const runId = aliases[id] ?? id;
if (runId && !Object.hasOwn(runs, runId)) throw new RangeError('unknown workflow');
console.log(JSON.stringify(id ? runs[runId]() : Object.fromEntries(Object.entries(runs).map(([k, f]) => [k, f()]))));
