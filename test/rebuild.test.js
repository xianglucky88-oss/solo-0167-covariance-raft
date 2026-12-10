import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Sketch } from '../src/sketch.js';
import * as R from '../src/incomplete.js';
import { ReadingLedger } from '../src/readings.js';
import { createStationHandover, handoverSize, assembleHandoverModel } from '../src/handover.js';
import { StationRebuildSession, classifyRebuildOutcome, VERDICT } from '../src/station-rebuild.js';

const S2 = Math.SQRT1_2;
const TOL = 1e-8;

// 解析可验的三维几何：u1=e0，u2=(0,1/√2,1/√2)。
const GEOM = {
  directions: [[1, 0, 0], [0, S2, S2]],
  readings: { 0: 3, 1: Math.SQRT2 },
  measured: [0, 1],
  truthCoord2: Math.SQRT2,
};

function solve(overrides = {}) {
  return R.reconstructIncomplete({
    directions: GEOM.directions,
    readings: GEOM.readings,
    measured: GEOM.measured,
    maxNorm: 10,
    maxSquaredError: 0.5,
    ...overrides,
  });
}

test('精确零误差时最小维数等于真实子空间维数且未测坐标为单点', () => {
  const rep = solve({ maxSquaredError: 0 });
  assert.equal(rep.feasible, true);
  assert.equal(rep.minDirections, 2);
  const r2 = rep.unmeasuredRanges.find(r => r.coordinate === 2);
  assert.ok(Math.abs(r2.lower - GEOM.truthCoord2) < TOL);
  assert.ok(Math.abs(r2.upper - GEOM.truthCoord2) < TOL);
  assert.ok(r2.upper - r2.lower < 1e-10);
  assert.ok(Math.abs(rep.reconstruction.norm - Math.sqrt(13)) < TOL);
  assert.ok(rep.reconstruction.measuredSquaredError < 1e-10);
});

test('仅误差约束激活时区间等于解析椭球支撑区间', () => {
  const rep = solve({ maxNorm: 10, maxSquaredError: 0.5 });
  assert.equal(rep.minDirections, 2);
  const r2 = rep.unmeasuredRanges.find(r => r.coordinate === 2);
  assert.ok(Math.abs(r2.lower - 1 / Math.sqrt(2)) < 1e-9, `lower=${r2.lower}`);
  assert.ok(Math.abs(r2.upper - 3 / Math.sqrt(2)) < 1e-9, `upper=${r2.upper}`);
});

test('范数上限同时激活时上界被球约束收紧、下界不变', () => {
  const rep = solve({ maxNorm: Math.sqrt(13), maxSquaredError: 0.5 });
  assert.equal(rep.minDirections, 2);
  const r2 = rep.unmeasuredRanges.find(r => r.coordinate === 2);
  assert.ok(Math.abs(r2.lower - 1 / Math.sqrt(2)) < 1e-9);
  assert.ok(r2.upper < 3 / Math.sqrt(2) - 1e-6, 'norm cap must tighten upper bound');
  assert.ok(r2.upper > 1.8 && r2.upper < 1.9);
  // 报告的重建见证满足两项限制
  assert.ok(rep.reconstruction.norm <= Math.sqrt(13) + 1e-8);
  assert.ok(rep.reconstruction.measuredSquaredError <= 0.5 + 1e-8);
});

test('误差预算决定最少主方向条数（k=1 地板为 2）', () => {
  const loose = solve({ maxSquaredError: 2 });
  assert.equal(loose.minDirections, 1);
  const r2 = loose.unmeasuredRanges.find(r => r.coordinate === 2);
  assert.equal(r2.lower, 0);
  assert.equal(r2.upper, 0);
  const tight = solve({ maxSquaredError: 1 });
  assert.equal(tight.minDirections, 2);
});

test('零维可行：范数上限为 0 且误差预算覆盖零向量读数能量', () => {
  const rep = solve({ maxNorm: 0, maxSquaredError: 100 });
  assert.equal(rep.minDirections, 0);
  assert.deepEqual(rep.reconstruction.vector, [0, 0, 0]);
  assert.equal(rep.unmeasuredRanges[0].lower, 0);
  assert.equal(rep.unmeasuredRanges[0].upper, 0);
});

test('所有可用方向都不可行时报告 infeasible 且不给区间', () => {
  const directions = [[1, 0]]; // 唯一方向是 e0，实测坐标却是 1（方向在该坐标分量为 0）
  const rep = R.reconstructIncomplete({
    directions, readings: { 1: 5 }, measured: [1], maxNorm: 10, maxSquaredError: 0,
  });
  assert.equal(rep.feasible, false);
  assert.equal(rep.minDirections, null);
  assert.deepEqual(rep.unmeasuredRanges, []);
  assert.deepEqual(rep.unmeasuredCoordinates, [0]);
  assert.ok(rep.rankChecks.every(r => !r.feasible));
});

test('方向顺序严格沿用传入的前缀次序（交换次序改变最少维数）', () => {
  // 实测坐标 1 的读数 √2 只落在方向 (0,1/√2,1/√2) 上。
  const reading = { 1: Math.SQRT2 };
  const measured = [1];
  const orderA = R.reconstructIncomplete({
    directions: [[1, 0, 0], [0, S2, S2]], // 该方向是第 2 条：k=1 无法拟合
    readings: reading, measured, maxNorm: 10, maxSquaredError: 0,
  });
  assert.equal(orderA.minDirections, 2);
  const orderB = R.reconstructIncomplete({
    directions: [[0, S2, S2], [1, 0, 0]], // 该方向成为第 1 条：k=1 即可精确拟合
    readings: reading, measured, maxNorm: 10, maxSquaredError: 0,
  });
  assert.equal(orderB.minDirections, 1);
  const r2 = orderB.unmeasuredRanges.find(r => r.coordinate === 2);
  assert.ok(Math.abs(r2.lower - Math.SQRT2) < TOL);
  assert.ok(Math.abs(r2.upper - Math.SQRT2) < TOL);
});

test('参数校验：缺限制、负值、坏方向、越界坐标均拒绝', () => {
  assert.throws(() => R.reconstructIncomplete({ directions: GEOM.directions, readings: {}, measured: [], maxNorm: 1 }), RangeError);
  assert.throws(() => solve({ maxNorm: -1 }), RangeError);
  assert.throws(() => solve({ maxSquaredError: -0.1 }), RangeError);
  assert.throws(() => R.reconstructIncomplete({ directions: [[1, 0]], readings: {}, measured: [] }), RangeError);
  assert.throws(() => R.reconstructIncomplete({
    directions: GEOM.directions, readings: { 9: 1 }, measured: [9], maxNorm: 1, maxSquaredError: 1,
  }), RangeError);
});

// ---------- 随机性质：JS 端独立采样包络 ----------

function randomOrthonormal(n, K, rnd) {
  const U = [];
  for (let r = 0; r < K; r += 1) {
    let v = Array.from({ length: n }, () => rnd() * 2 - 1);
    for (const u of U) {
      const d = v.reduce((s, x, i) => s + x * u[i], 0);
      v = v.map((x, i) => x - d * u[i]);
    }
    const nn = Math.sqrt(v.reduce((s, x) => s + x * x, 0)) || 1;
    U.push(v.map(x => x / nn));
  }
  return U;
}

function rng(seed) {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
}

function prefixStats(dirs, k, measured, readings) {
  const G = Array.from({ length: k }, () => Array(k).fill(0));
  const h = Array(k).fill(0);
  let q = 0;
  for (const i of measured) {
    const a = dirs.slice(0, k).map(u => u[i]);
    const y = readings[i];
    for (let r = 0; r < k; r += 1) {
      h[r] += a[r] * y;
      for (let s = 0; s < k; s += 1) G[r][s] += a[r] * a[s];
    }
    q += y * y;
  }
  return { G, h, q };
}
function errOf(G, h, q, c) {
  let v = q - 2 * c.reduce((s, x, i) => s + h[i] * x, 0);
  for (let i = 0; i < c.length; i += 1) for (let j = 0; j < c.length; j += 1) v += c[i] * G[i][j] * c[j];
  return v;
}

test('随机用例：报告区间包住全部可行采样，且秩可行性单调', () => {
  const rnd = rng(20261210);
  for (let caseIdx = 0; caseIdx < 40; caseIdx += 1) {
    const n = 3 + Math.floor(rnd() * 4);
    const K = 1 + Math.floor(rnd() * Math.min(3, n));
    const dirs = randomOrthonormal(n, K, rnd);
    const m = 1 + Math.floor(rnd() * n);
    const measured = [...new Set(Array.from({ length: m }, () => Math.floor(rnd() * n)))].sort((a, b) => a - b);
    const cstar = Array.from({ length: K }, () => rnd() * 4 - 2);
    const readings = {};
    for (const i of measured) {
      readings[i] = dirs.reduce((t, u, r) => t + u[i] * cstar[r], 0) + (rnd() - 0.5) * 0.2;
    }
    const N = 0.5 + rnd() * 9;
    const E2 = rnd() * 6;
    const rep = R.reconstructIncomplete({ directions: dirs, readings, measured, maxNorm: N, maxSquaredError: E2 });
    const flags = rep.rankChecks.map(r => r.feasible);
    for (let i = 1; i < flags.length; i += 1) {
      if (flags[i - 1] && !flags[i]) assert.fail(`case ${caseIdx}: feasibility not monotone at rank ${i}`);
    }
    if (!rep.feasible) continue;
    const k = rep.minDirections;
    if (k === 0) {
      for (const range of rep.unmeasuredRanges) {
        assert.equal(range.lower, 0);
        assert.equal(range.upper, 0);
      }
      continue;
    }
    const fullStats = prefixStats(dirs, K, measured, readings);
    const rankInfo = R.analyzeRank(fullStats, k, { maxNorm: N, maxSquaredError: E2 });
    assert.ok(rankInfo.feasible, `case ${caseIdx}: chosen rank must be feasible on re-analysis`);
    const { G, h, q } = prefixStats(dirs, k, measured, readings);
    // 以求解器的可行见证为种子，再做拒绝采样扩充包络。
    const samples = [rankInfo.witness.slice()];
    for (let tries = 0; tries < 40000 && samples.length < 800; tries += 1) {
      const c = Array.from({ length: k }, () => rnd() * 2 - 1);
      const cn = Math.sqrt(c.reduce((s, x) => s + x * x, 0)) || 1;
      const r = N * Math.pow(rnd(), 1 / k);
      const cc = c.map(x => r * x / cn);
      if (cc.reduce((s, x) => s + x * x, 0) <= N * N + 1e-9 && errOf(G, h, q, cc) <= E2 + 1e-8) samples.push(cc);
    }
    assert.ok(samples.length > 0, `case ${caseIdx}: no feasible samples`);
    for (const range of rep.unmeasuredRanges) {
      const a = dirs.slice(0, k).map(u => u[range.coordinate]);
      let lo = Infinity; let hi = -Infinity;
      for (const c of samples) { const v = a.reduce((s, x, i) => s + x * c[i], 0); lo = Math.min(lo, v); hi = Math.max(hi, v); }
      const scale = Math.max(1, Math.abs(range.lower), Math.abs(range.upper));
      assert.ok(range.lower <= lo + 1e-6 * scale, `case ${caseIdx} coord ${range.coordinate}: lower ${range.lower} > sample ${lo}`);
      assert.ok(range.upper >= hi - 1e-6 * scale, `case ${caseIdx} coord ${range.coordinate}: upper ${range.upper} < sample ${hi}`);
    }
  }
});

// ---------- 读数台账与回执规则 ----------

function ledgerFixture() {
  return new ReadingLedger(4, {
    disputed: [2],
    readings: [
      { coordinate: 0, value: 1, station: 'north' },
      { coordinate: 1, value: 2, station: 'north' },
      { coordinate: 2, value: 3, station: 'south' },
      { coordinate: 3, value: 4, station: 'south' },
    ],
  });
}

test('台账：初始读数当前生效且可查来源', () => {
  const ledger = ledgerFixture();
  assert.equal(ledger.effectiveValue(2), 3);
  const cur = ledger.effectiveReading(2);
  assert.equal(cur.source, 'initial');
  assert.equal(cur.owner, 'south');
  assert.equal(cur.revision, 0);
  assert.deepEqual(ledger.disputedCoordinates(), [2]);
  assert.deepEqual(ledger.measuredCoordinates(), [0, 1, 2, 3]);
});

test('台账：非争议坐标不接受复测回执，重复登记与重复争议拒绝', () => {
  const ledger = ledgerFixture();
  assert.throws(() => ledger.submitReceipt({ coordinate: 0, station: 'east', value: 9 }), RangeError);
  assert.throws(() => ledger.addReading({ coordinate: 0, value: 9, station: 'north' }), RangeError);
  assert.throws(() => new ReadingLedger(4, { disputed: [2, 2] }), RangeError);
  assert.throws(() => ledger.submitReceipt({ coordinate: 2, station: '   ', value: 1 }), RangeError);
});

test('台账：pending 回执不替代旧读数；非负责站确认拒绝；负责站确认才生效并留痕', () => {
  const ledger = ledgerFixture();
  const pending = ledger.submitReceipt({ coordinate: 2, station: 'east', value: 30 });
  assert.equal(pending.status, 'pending');
  assert.equal(ledger.effectiveValue(2), 3);
  assert.equal(ledger.version, 0);
  assert.throws(() => ledger.confirmReceipt(pending.id, { by: 'east' }), RangeError);
  assert.equal(ledger.effectiveValue(2), 3, '被拒确认不得改值');
  const out = ledger.confirmReceipt(pending.id, { by: 'south' });
  assert.equal(out.reading.value, 30);
  assert.equal(out.reading.source, 'receipt');
  assert.equal(out.reading.receiptId, pending.id);
  assert.equal(out.reading.confirmedBy, 'south');
  assert.equal(ledger.effectiveValue(2), 30);
  assert.equal(ledger.version, 1);
  const kinds = ledger.readingHistory(2).history.map(h => h.kind);
  assert.deepEqual(kinds, ['initial', 'receipt-submitted', 'confirmed']);
  assert.throws(() => ledger.confirmReceipt(pending.id, { by: 'south' }), RangeError, '重复确认拒绝');
  // 驳回路径
  const r2 = ledger.submitReceipt({ coordinate: 2, station: 'east', value: 99 });
  const rejected = ledger.rejectReceipt(r2.id, { by: 'south', reason: '复测异常' });
  assert.equal(rejected.status, 'rejected');
  assert.equal(ledger.effectiveValue(2), 30);
});

test('台账快照可恢复回执链与当前生效版本', () => {
  const ledger = ledgerFixture();
  const r = ledger.recordConfirmedReceipt({ coordinate: 2, station: 'east', value: 7, confirmedBy: 'south' });
  const restored = ReadingLedger.fromSnapshot(ledger.snapshot());
  assert.equal(restored.effectiveValue(2), 7);
  assert.equal(restored.version, 1);
  assert.equal(restored.receipts()[0].status, 'confirmed');
  assert.equal(restored.effectiveReading(2).coordinate, 2);
});

// ---------- 交接包复杂度与集中/分站等价 ----------

function wideOrtho(n, K, seed) {
  const rnd = rng(seed);
  return randomOrthonormal(n, K, rnd);
}

test('交接包体积只随 K^2 与争议清单固定，不随实测坐标数增长', () => {
  const K = 4;
  const small = createStationHandover({
    station: 'st', directions: wideOrtho(64, K, 1),
    entries: Array.from({ length: 60 }, (_, i) => ({ coordinate: i, value: (i % 7) * 0.3 })),
    disputed: [0],
  });
  const largeDirs = wideOrtho(20000, K, 1);
  const large = createStationHandover({
    station: 'st', directions: largeDirs,
    entries: Array.from({ length: 19000 }, (_, i) => ({ coordinate: i, value: (i % 7) * 0.3 })),
    disputed: [0],
  });
  const ss = handoverSize(small);
  const ls = handoverSize(large);
  assert.equal(ss.numberCount, ls.numberCount);
  assert.ok(ls.jsonBytes < ss.jsonBytes * 1.25 + 200, `bytes ${ls.jsonBytes} vs ${ss.jsonBytes}`);
  // 包内不得携带非争议逐条读数数组
  assert.equal(small.aggregate.count, 59);
  assert.equal(small.disputedReadings.length, 1);
  assert.ok(!('entries' in small) && !('readings' in small));
});

test('分站装配结果与集中使用同一版有效读数一致（含回执后）', () => {
  const dirs = wideOrtho(5, 3, 42);
  const measured = [0, 1, 2, 3];
  const cstar = [1.2, -0.8, 0.6];
  const initial = measured.map((i, idx) => ({
    coordinate: i,
    value: dirs.reduce((t, u, r) => t + u[i] * cstar[r], 0),
    station: idx < 2 ? 'north' : 'south',
  }));
  const session = new StationRebuildSession({
    width: 5, directions: dirs, measured, disputed: [2], readings: initial,
    limits: { maxNorm: 8, maxSquaredError: 0.4 },
  });
  const distributed = session.report({ distributed: true });
  const central = session.report({ distributed: false });
  assert.equal(distributed.minDirections, central.minDirections);
  assert.equal(distributed.unmeasuredRanges.length, central.unmeasuredRanges.length);
  for (let i = 0; i < central.unmeasuredRanges.length; i += 1) {
    const a = central.unmeasuredRanges[i];
    const b = distributed.unmeasuredRanges.find(r => r.coordinate === a.coordinate);
    assert.ok(b);
    assert.ok(Math.abs(a.lower - b.lower) < 1e-9);
    assert.ok(Math.abs(a.upper - b.upper) < 1e-9);
  }
  // 争议坐标回执确认后，两条路径仍一致
  session.receiveConfirmedReceipt({ coordinate: 2, station: 'east', value: initial[2].value + 1.5, confirmedBy: 'south' });
  const d2 = session.report({ distributed: true });
  const c2 = session.report({ distributed: false });
  assert.equal(d2.minDirections, c2.minDirections);
  for (const a of c2.unmeasuredRanges) {
    const b = d2.unmeasuredRanges.find(r => r.coordinate === a.coordinate);
    assert.ok(b);
    assert.ok(Math.abs(a.lower - b.lower) < 1e-8);
    assert.ok(Math.abs(a.upper - b.upper) < 1e-8);
  }
});

test('交接包指纹不一致或重复站/重复包被拒绝', () => {
  const dirs = wideOrtho(4, 2, 5);
  const p1 = createStationHandover({ station: 'a', directions: dirs, entries: [{ coordinate: 0, value: 1 }] });
  const p2 = createStationHandover({ station: 'b', directions: dirs.map(u => u.slice().reverse()), entries: [{ coordinate: 1, value: 2 }] });
  assert.throws(() => assembleHandoverModel({ directions: dirs, handovers: [p1, p2] }), RangeError);
  assert.throws(() => assembleHandoverModel({ directions: dirs, handovers: [p1, { ...p1 }] }), RangeError);
  assert.throws(() => assembleHandoverModel({ directions: dirs, handovers: [] }), RangeError);
});

// ---------- 真实封存草图 + 回执三态 ----------

function sealedAxisSketch() {
  const sketch = new Sketch(4, 4, 'sealed-raft');
  // 行数 < budget(4)，不触发压缩：谱方向即坐标轴，次序为能量降序 e0,e1,e2。
  sketch.pushBatch([[3, 0, 0, 0], [0, 2, 0, 0], [0, 0, 1, 0]]);
  return sketch.snapshot();
}

test('封存草图提供按谱序的主方向，会话基线最小维数为 2', () => {
  const state = sealedAxisSketch();
  const dirs = R.directionsFromSnapshot(state);
  assert.equal(dirs.length, 3);
  assert.ok(Math.abs(dirs[0][0] - 1) < 1e-12);
  assert.ok(Math.abs(dirs[1][1] - 1) < 1e-12);
  assert.ok(Math.abs(dirs[2][2] - 1) < 1e-12);
  const session = new StationRebuildSession({
    sketch: state,
    measured: [0, 1, 2],
    disputed: [2],
    readings: [
      { coordinate: 0, value: 2, station: 'north' },
      { coordinate: 1, value: -1, station: 'south' },
      { coordinate: 2, value: 0.5, station: 'north' },
    ],
    limits: { maxNorm: 10, maxSquaredError: 0.3 },
  });
  assert.equal(session.baselineMinDirections, 2);
  // 坐标 3 不在任何主方向上，范围恒为 0
  const r3 = session.baselineReport.unmeasuredRanges.find(r => r.coordinate === 3);
  assert.equal(r3.lower, 0);
  assert.equal(r3.upper, 0);
});

test('回执三态：pending 仍 usable；负责站确认后 expand；极端复测导致 infeasible', () => {
  const state = sealedAxisSketch();
  const session = new StationRebuildSession({
    sketch: state,
    measured: [0, 1, 2],
    disputed: [2],
    readings: [
      { coordinate: 0, value: 2, station: 'north' },
      { coordinate: 1, value: -1, station: 'south' },
      { coordinate: 2, value: 0.5, station: 'north' },
    ],
    limits: { maxNorm: 10, maxSquaredError: 0.3 },
  });
  const pending = session.receiveReceipt({ coordinate: 2, station: 'east', value: 1 });
  assert.equal(pending.receipt.status, 'pending');
  assert.equal(pending.report.minDirections, 2);
  assert.equal(session.effectiveReading(2).value, 0.5);
  const pendingVerdict = classifyRebuildOutcome({ baselineMinDirections: 2, report: pending.report });
  assert.equal(pendingVerdict.status, VERDICT.USABLE);
  assert.throws(() => session.confirmReceipt(pending.receipt.id, 'east'), RangeError);

  const expanded = session.confirmReceipt(pending.receipt.id, 'north');
  assert.equal(expanded.verdict.status, VERDICT.EXPAND);
  assert.equal(expanded.verdict.requiredDirections, 3);
  assert.equal(expanded.after.minDirections, 3);
  assert.equal(session.effectiveReading(2).value, 1);
  assert.equal(session.effectiveReading(2).source, 'receipt');

  const wild = session.receiveReceipt({ coordinate: 2, station: 'east', value: 50 });
  const dead = session.confirmReceipt(wild.receipt.id, 'north');
  assert.equal(dead.verdict.status, VERDICT.INFEASIBLE);
  assert.equal(dead.after.feasible, false);
  const audit = session.audit();
  assert.equal(audit.receipts.length, 2);
  assert.ok(audit.receipts.every(r => r.status === 'confirmed' && r.confirmedBy === 'north'));
});

test('分类器对无基线与空报告稳健', () => {
  assert.equal(classifyRebuildOutcome({ baselineMinDirections: 2, report: { feasible: false } }).status, 'infeasible');
  assert.equal(classifyRebuildOutcome({ baselineMinDirections: 2, report: { feasible: true, minDirections: 2 } }).status, 'usable');
  assert.equal(classifyRebuildOutcome({ baselineMinDirections: 2, report: { feasible: true, minDirections: 4 } }).status, 'expand');
});

test('真实协方差草图（仓库夹具）上集中与分站报告一致且区间有序', () => {
  const data = [[4, 0, 0, 0], [0, 3, 0, 0], [0, 0, 2, 0], [3, 1, 0, 0], [1, -2, 0, 0]];
  const sketch = new Sketch(4, 3, 'alpha');
  sketch.pushBatch(data);
  const state = sketch.snapshot();
  const dirs = R.directionsFromSnapshot(state);
  assert.ok(dirs.length >= 1);
  const readings = { 0: 4, 1: 0.5 };
  const repC = R.reconstructIncomplete({ directions: dirs, readings, measured: [0, 1], maxNorm: 100, maxSquaredError: 5 });
  const ledger = new ReadingLedger(4, { readings: [{ coordinate: 0, value: 4, station: 'a' }, { coordinate: 1, value: 0.5, station: 'a' }] });
  const packets = [createStationHandover({ station: 'a', directions: dirs, entries: [{ coordinate: 0, value: 4 }, { coordinate: 1, value: 0.5 }] })];
  const model = assembleHandoverModel({ directions: dirs, handovers: packets, ledger });
  const repD = R.reconstructIncomplete({ directions: dirs, model, measured: [0, 1], maxNorm: 100, maxSquaredError: 5 });
  assert.equal(repC.minDirections, repD.minDirections);
  for (const a of repC.unmeasuredRanges) {
    const b = repD.unmeasuredRanges.find(r => r.coordinate === a.coordinate);
    assert.ok(b);
    assert.ok(b.lower <= b.upper + 1e-9);
    assert.ok(Math.abs(a.lower - b.lower) < 1e-9 && Math.abs(a.upper - b.upper) < 1e-9);
  }
});
