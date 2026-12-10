export { Sketch } from './sketch.js';
export { merge } from './combine.js';
export { directionEnergy } from './query.js';
export { axes } from './axes.js';
export { project } from './project.js';
export { retainedEnergy } from './score.js';
export { componentIntervals } from './components.js';
export { encode, decode } from './serialize.js';
export { fromShards } from './batch-shards.js';
export { compareBudgets } from './budget-study.js';

// 残缺向量的分站重建（封存草图主方向次序 + 两项限制 + 未测坐标最紧范围）
export {
  REBUILD_VERSION,
  reconstructIncomplete,
  solveIncomplete,
  rebuildIncomplete,
  reconstructPartialVector,
  rebuildMissingVector,
  minimumPrincipalDirections,
  directionsFromSnapshot,
  directionFingerprint,
  accumulateModel,
  prefixModel,
  analyzeRank,
  normalizeLimits,
} from './incomplete.js';
export { ReadingLedger, createReadingLedger, effectiveReadingsOf, LEDGER_VERSION } from './readings.js';
export {
  HANDOVER_VERSION,
  createStationHandover,
  handoverSize,
  assembleHandoverModel,
  centralModel,
} from './handover.js';
export {
  StationRebuildSession,
  rebuildFromHandovers,
  stationRebuild,
  runStationRebuild,
  classifyRebuildOutcome,
  VERDICT,
} from './station-rebuild.js';
