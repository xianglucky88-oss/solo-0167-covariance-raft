// 分站重建会话：把封存草图主方向、读数台账、各站交接包与重建求解器编排在一条流程里，
// 并在实测回执（负责站确认）后给出三态结论：
//   usable     原报告维数仍可同时满足两项限制；
//   expand     原维数不再可行，但增加前缀主方向后存在可行重建；
//   infeasible 可用主方向全部用尽仍无可行重建。
//
// 集中等价路径与分站装配路径使用同一版 ReadingLedger 有效读数，
// 分别调用 reconstructIncomplete，结果语义一致（仅浮点舍入差异）。

import { ReadingLedger } from './readings.js';
import { createStationHandover, assembleHandoverModel, centralModel } from './handover.js';
import { reconstructIncomplete, directionsFromSnapshot, normalizeLimits } from './incomplete.js';

export const VERDICT = Object.freeze({
  USABLE: 'usable',
  EXPAND: 'expand',
  INFEASIBLE: 'infeasible',
});

// 依据基线维数 k0 与回执后的新报告分类。
export function classifyRebuildOutcome({ baselineMinDirections, report }) {
  const k0 = Number.isSafeInteger(baselineMinDirections) ? baselineMinDirections : null;
  if (!report || report.feasible === false) {
    return {
      status: VERDICT.INFEASIBLE,
      code: 'no-feasible-reconstruction',
      baselineMinDirections: k0,
      currentMinDirections: null,
      requiredDirections: null,
      message: '所有可用主方向下都不存在同时满足两项限制的重建',
    };
  }
  const k = report.minDirections;
  if (k0 === null || k <= k0) {
    return {
      status: VERDICT.USABLE,
      code: 'original-dimension-usable',
      baselineMinDirections: k0,
      currentMinDirections: k,
      requiredDirections: k0,
      message: k <= (k0 ?? 0) ? '原维数仍可用' : '原维数仍可用（当前最小维数不大于原维数）',
    };
  }
  return {
    status: VERDICT.EXPAND,
    code: 'more-directions-required',
    baselineMinDirections: k0,
    currentMinDirections: k,
    requiredDirections: k,
    message: `原 ${k0} 条主方向不再可行，至少需要 ${k} 条`,
  };
}

function asEntries(readings) {
  if (!Array.isArray(readings)) throw new RangeError('readings 必须是 [{coordinate,value,station}] 数组');
  return readings.map(entry => {
    if (!entry || typeof entry !== 'object') throw new RangeError('读数条目无效');
    if (typeof entry.station !== 'string' || !entry.station.trim()) throw new RangeError('每条读数必须标注负责站');
    return { coordinate: entry.coordinate, value: entry.value, station: entry.station };
  });
}

export class StationRebuildSession {
  constructor(config = {}) {
    const entries = asEntries(config.readings ?? []);
    const width = config.width ?? config.sketch?.width ?? config.directions?.[0]?.length;
    if (!Number.isSafeInteger(width) || width < 2) throw new RangeError('无法确定向量维数');
    this.width = width;
    this.limits = normalizeLimits(config.limits ?? {});
    this.disputed = [...new Set((config.disputed ?? []).map(Number))].sort((a, b) => a - b);

    if (config.directions) {
      if (!Array.isArray(config.directions) || config.directions.length === 0) throw new RangeError('主方向表无效');
      this.directions = config.directions.map(axis => axis.slice());
    } else if (config.sketch) {
      this.directions = directionsFromSnapshot(config.sketch, config.directionRank);
    } else {
      throw new RangeError('必须提供封存草图快照 sketch 或显式 directions');
    }

    this.ledger = new ReadingLedger(width, { disputed: this.disputed, readings: entries });
    this.measured = (config.measured ?? this.ledger.measuredCoordinates()).slice().sort((a, b) => a - b);

    // 按负责站分组初始逐条读数，生成单站交接包（非争议仅聚合，争议带快照）。
    this.stationIds = [...new Set(entries.map(e => e.station))].sort();
    this.packets = new Map();
    for (const station of this.stationIds) {
      const packet = createStationHandover({
        station,
        directions: this.directions,
        entries: entries.filter(e => e.station === station),
        disputed: this.disputed,
      });
      this.packets.set(station, packet);
    }
    this.baselineReport = this.report({ distributed: config.distributed !== false });
    this.baselineMinDirections = this.baselineReport.feasible ? this.baselineReport.minDirections : null;
  }

  // 当前生效读数版本号（每次负责站确认回执后递增）。
  get readingVersion() { return this.ledger.version; }

  handover(station) {
    const packet = this.packets.get(station);
    if (!packet) throw new RangeError(`未知负责站 ${station}`);
    return structuredClone(packet);
  }

  handovers() { return this.stationIds.map(id => structuredClone(this.packets.get(id))); }

  // 复核报告。distributed=true（默认）走交接包聚合 + 台账争议当前值；
  // false 走集中式有效读数累计，用于等价性核对。
  report({ distributed = true } = {}) {
    const base = {
      readingVersion: this.ledger.version,
      effectiveReadings: this.ledger.effectiveReadings(),
      disputed: this.disputed.slice(),
      owners: Object.fromEntries(this.measured.map(c => [c, this.ledger.ownerOf(c)])),
    };
    if (!distributed) {
      const model = centralModel({ directions: this.directions, ledger: this.ledger, measured: this.measured });
      const report = reconstructIncomplete({
        directions: this.directions, model, measured: this.measured,
        maxNorm: this.limits.maxNorm, maxSquaredError: this.limits.maxSquaredError,
      });
      return { ...report, ...base, path: 'central' };
    }
    const model = assembleHandoverModel({
      directions: this.directions,
      handovers: this.handovers(),
      ledger: this.ledger,
      disputed: this.disputed,
    });
    const report = reconstructIncomplete({
      directions: this.directions, model, measured: this.measured,
      maxNorm: this.limits.maxNorm, maxSquaredError: this.limits.maxSquaredError,
    });
    return { ...report, ...base, path: 'station-handovers', assembly: {
      stations: model.stations, disputedCoordinates: model.disputedCoordinates,
      nonDisputedCount: model.nonDisputedCount, disputedCount: model.disputedCount,
    } };
  }

  // 收到复测回执（仅登记为 pending，不替代旧读数）。
  receiveReceipt(input) {
    const receipt = this.ledger.submitReceipt(input);
    return { receipt, effectiveChanged: false, report: this.report() };
  }

  // 负责站确认回执：替代旧读数并重算三态结论。
  confirmReceipt(receiptId, by) {
    const before = this.report();
    const result = this.ledger.confirmReceipt(receiptId, { by });
    const after = this.report();
    const verdict = classifyRebuildOutcome({ baselineMinDirections: this.baselineMinDirections, report: after });
    return { ...result, before: this.compact(before), after: this.compact(after), verdict };
  }

  // 一步到位：提交并由负责站确认一条复测（模拟完整回执到达）。
  receiveConfirmedReceipt(input) {
    const submitted = this.ledger.submitReceipt(input);
    const by = input.confirmedBy ?? this.ledger.ownerOf(submitted.coordinate);
    return this.confirmReceipt(submitted.id, by);
  }

  rejectReceipt(receiptId, by, reason) {
    return this.ledger.rejectReceipt(receiptId, { by, reason });
  }

  effectiveReading(coordinate) { return this.ledger.effectiveReading(coordinate); }
  readingHistory(coordinate) { return this.ledger.readingHistory(coordinate); }
  audit() { return this.ledger.audit(); }

  compact(report) {
    return {
      feasible: report.feasible,
      minDirections: report.minDirections,
      readingVersion: report.readingVersion,
      unmeasuredRanges: report.unmeasuredRanges,
      rankChecks: report.rankChecks,
    };
  }
}

// 直接的函数式入口：一次性完成“交接装配 + 重建报告”。
export function rebuildFromHandovers(config) {
  const session = new StationRebuildSession(config);
  return session.report();
}

// 语义别名。
export const stationRebuild = rebuildFromHandovers;
export const runStationRebuild = rebuildFromHandovers;
