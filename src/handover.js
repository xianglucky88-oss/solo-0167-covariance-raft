// 分站交接包与集中复核装配。
//
// 设计约束（任务硬性要求）：
// - 每个已测坐标有一个负责站；开工前预登记的争议坐标清单 D 固定且很少；
// - 交接以后，非争议坐标的逐条读数无法再取回，因此交接包只携带该站非争议坐标
//   在封存主方向上的充分统计量 G_s = Σ a_i a_i^T、h_s = Σ a_i y_i、q_s = Σ y_i^2
//   （以及计数），外加本板负责的争议坐标当前读数快照；
// - 主方向数 K 与 |D| 固定时，包的字段/数值个数为 O(K^2 + |D|)，
//   不随该站实测坐标条数增长；
// - 复核方持有已知实测掩码与台账（争议坐标的当前有效读数以台账为准，
//   回执确认后只改争议坐标贡献，非争议聚合保持交接冻结值）；
// - 各包统计量求和后与“集中使用同一版有效读数”累计出的 G,h,q 数值一致（仅浮点舍入差异）。

import { sourceId } from './source.js';
import { accumulateModel, directionFingerprint } from './incomplete.js';

export const HANDOVER_VERSION = 1;

function validateEntry(entry, width) {
  if (!entry || typeof entry !== 'object') throw new RangeError('交接条目无效');
  const coordinate = entry.coordinate;
  if (!Number.isSafeInteger(coordinate) || coordinate < 0 || coordinate >= width) {
    throw new RangeError('交接条目坐标越界');
  }
  const value = entry.value;
  if (typeof value !== 'number' || !Number.isFinite(value) || Math.abs(value) > 1e100) {
    throw new RangeError(`坐标 ${coordinate} 的交接读数无效`);
  }
  return { coordinate, value };
}

// 构造单个站的交接包。
//   station    负责站身份；
//   directions 封存草图给出的有序主方向（所有站使用同一版）；
//   entries    该站负责的全部已测坐标的当前逐条读数 [{coordinate,value,...}]；
//   disputed   全局预登记争议坐标清单（数组或 Set）。
export function createStationHandover({ station, directions, entries, disputed = [] }) {
  const stationId = sourceId(station);
  if (!Array.isArray(directions) || directions.length === 0) throw new RangeError('交接需要非空主方向表');
  const width = directions[0]?.length;
  if (!Number.isSafeInteger(width) || width < 2) throw new RangeError('主方向维数无效');
  if (!Array.isArray(entries)) throw new RangeError('交接条目必须是数组');
  const disputedSet = disputed instanceof Set ? disputed : new Set(disputed.map(Number));
  for (const d of disputedSet) {
    if (!Number.isSafeInteger(d) || d < 0 || d >= width) throw new RangeError('争议坐标越界');
  }

  const nonDisputed = [];
  const disputedReadings = [];
  const seen = new Set();
  for (const raw of entries) {
    const entry = validateEntry(raw, width);
    if (seen.has(entry.coordinate)) throw new RangeError(`站 ${stationId} 重复交接坐标 ${entry.coordinate}`);
    seen.add(entry.coordinate);
    if (disputedSet.has(entry.coordinate)) {
      disputedReadings.push({
        coordinate: entry.coordinate,
        value: entry.value,
        revision: Number.isSafeInteger(raw.revision) ? raw.revision : 0,
        source: typeof raw.source === 'string' ? raw.source : 'initial',
        receiptId: raw.receiptId ?? null,
      });
    } else {
      nonDisputed.push(entry);
    }
  }

  const readings = Object.fromEntries(nonDisputed.map(e => [e.coordinate, e.value]));
  const model = accumulateModel(directions, readings, nonDisputed.map(e => e.coordinate));
  const fp = directionFingerprint(directions);
  return {
    kind: 'raft-station-handover',
    version: HANDOVER_VERSION,
    station: stationId,
    directionCount: directions.length,
    directionFingerprint: fp.fingerprint,
    directionChecksum: fp.checksum,
    measuredCount: entries.length,
    // 非争议坐标的充分统计量（冻结于交接时刻；逐条读数不在包内）。
    aggregate: {
      gram: model.G,
      cross: model.h,
      energy: model.q,
      count: model.count,
    },
    // 本板负责的争议坐标交接快照；当前生效值由复核台账裁决。
    disputedReadings: disputedReadings.sort((a, b) => a.coordinate - b.coordinate),
  };
}

// 交接包体积度量：序列化字节数（UTF-16 长度）与数值字段个数，供复杂度断言。
export function handoverSize(packet) {
  const json = JSON.stringify(packet);
  let numbers = 0;
  const walk = (value) => {
    if (typeof value === 'number') numbers += 1;
    else if (Array.isArray(value)) value.forEach(walk);
    else if (value && typeof value === 'object') Object.values(value).forEach(walk);
  };
  walk(packet);
  return { jsonBytes: json.length, numberCount: numbers };
}

function zeros(n) { return Array.from({ length: n }, () => Array(n).fill(0)); }

// 汇总各站交接包，并用台账中争议坐标的“当前生效读数”补齐争议贡献。
// 返回可直接传给 reconstructIncomplete({ model }) 的聚合模型。
export function assembleHandoverModel({ directions, handovers, ledger = null, disputed = null }) {
  if (!Array.isArray(directions) || directions.length === 0) throw new RangeError('装配需要非空主方向表');
  const K = directions.length;
  const width = directions[0].length;
  const fp = directionFingerprint(directions);
  if (!Array.isArray(handovers) || handovers.length === 0) throw new RangeError('没有可装配的交接包');

  const G = zeros(K);
  const h = Array(K).fill(0);
  let q = 0;
  let nonDisputedCount = 0;
  const disputedCoordinates = new Set();
  const packetStations = new Set();

  for (const packet of handovers) {
    if (!packet || packet.kind !== 'raft-station-handover' || packet.version !== HANDOVER_VERSION) {
      throw new RangeError('无效的分站交接包');
    }
    sourceId(packet.station);
    if (packetStations.has(packet.station)) throw new RangeError(`站 ${packet.station} 重复交接`);
    packetStations.add(packet.station);
    if (packet.directionCount !== K) throw new RangeError(`站 ${packet.station} 的主方向数与封存草图不一致`);
    if (packet.directionFingerprint && packet.directionFingerprint !== fp.fingerprint) {
      throw new RangeError(`站 ${packet.station} 的主方向次序指纹不一致`);
    }
    const agg = packet.aggregate;
    if (!agg || !Array.isArray(agg.gram) || agg.gram.length !== K || agg.cross?.length !== K) {
      throw new RangeError(`站 ${packet.station} 的交接统计量形状无效`);
    }
    for (let r = 0; r < K; r += 1) {
      if (agg.gram[r].length !== K || !Number.isFinite(agg.cross[r])) throw new RangeError('交接统计量含非有限值');
      h[r] += agg.cross[r];
      for (let s = 0; s < K; s += 1) G[r][s] += agg.gram[r][s];
    }
    q += agg.energy;
    nonDisputedCount += agg.count;
    for (const d of packet.disputedReadings ?? []) {
      if (!Number.isSafeInteger(d.coordinate) || d.coordinate < 0 || d.coordinate >= width) {
        throw new RangeError('交接包争议坐标越界');
      }
      disputedCoordinates.add(d.coordinate);
    }
  }

  // 争议坐标贡献：以台账当前生效版本为准；无台账时退回交接快照。
  const disputedList = disputed ? [...disputed] : [...disputedCoordinates];
  const disputedSet = new Set(disputedList.map(Number));
  for (const coordinate of disputedCoordinates) {
    if (!disputedSet.has(coordinate)) {
      // 包内出现但不在全局清单：仍按争议条目处理（清单由调用方保证一致）。
      disputedSet.add(coordinate);
    }
  }
  let disputedCount = 0;
  for (const coordinate of [...disputedSet].sort((a, b) => a - b)) {
    let value;
    if (ledger && typeof ledger.effectiveValue === 'function' && ledger.measuredCoordinates().includes(coordinate)) {
      value = ledger.effectiveValue(coordinate);
    } else {
      const snapshotEntry = handovers
        .flatMap(p => p.disputedReadings ?? [])
        .find(d => d.coordinate === coordinate);
      if (!snapshotEntry) continue;
      value = snapshotEntry.value;
    }
    if (typeof value !== 'number' || !Number.isFinite(value)) throw new RangeError(`争议坐标 ${coordinate} 当前读数无效`);
    const a = directions.map(axis => axis[coordinate]);
    for (let r = 0; r < K; r += 1) {
      h[r] += a[r] * value;
      for (let s = r; s < K; s += 1) G[r][s] += a[r] * a[s];
    }
    for (let r = 0; r < K; r += 1) for (let s = 0; s < r; s += 1) G[r][s] = G[s][r];
    q += value * value;
    disputedCount += 1;
  }
  if (!Number.isFinite(q) || h.some(x => !Number.isFinite(x)) || G.some(row => row.some(x => !Number.isFinite(x)))) {
    throw new RangeError('装配统计量溢出');
  }
  return {
    G, h, q,
    count: nonDisputedCount + disputedCount,
    nonDisputedCount,
    disputedCount,
    disputedCoordinates: [...disputedSet].sort((a, b) => a - b),
    stations: [...packetStations].sort(),
    directionFingerprint: fp.fingerprint,
  };
}

// 集中路径的参考模型：直接由同一版有效读数累计（用于等价性核对）。
export function centralModel({ directions, ledger, measured }) {
  const readings = ledger.effectiveReadings();
  const mask = measured ?? ledger.measuredCoordinates();
  return accumulateModel(directions, readings, mask);
}
