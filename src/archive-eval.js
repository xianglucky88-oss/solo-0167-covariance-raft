import { optimizeSum } from './lp.js';
import { sourceKey } from './registry.js';

export const FEASIBILITY_TOLERANCE = 1e-9;
export const CONCLUSION_TOLERANCE = 1e-9;

// Every valid archive's interval describes the combined energy of all source
// versions it covers. The archives are therefore compatible in one direction
// exactly when one common vector of per-source energies explains them all.
// Each direction is judged on its own.

function variableKeysFor(active) {
  const keys = new Set();
  for (const receipt of active) for (const cover of receipt.covers) keys.add(cover.key);
  return [...keys].sort();
}

function constraintsFor(active, directionId) {
  const keys = variableKeysFor(active);
  const variableIndex = new Map(keys.map((key, i) => [key, i]));
  const constraints = [];
  for (const receipt of active) {
    const coefficients = new Array(keys.length).fill(0);
    for (const cover of receipt.covers) {
      const index = variableIndex.get(cover.key);
      if (index !== undefined) coefficients[index] += 1;
    }
    const { lower, upper } = receipt.intervals.get(directionId);
    // Direction energy is a squared norm, so it cannot be negative. Intersecting
    // the reported interval with [0, ∞) is sound and removes round-off noise.
    constraints.push({ coefficients, operator: '>=', rhs: Math.max(0, lower) });
    constraints.push({ coefficients, operator: '<=', rhs: Math.max(0, upper) });
  }
  return { variableCount: keys.length, constraints };
}

function feasible(active, directionId) {
  const { variableCount, constraints } = constraintsFor(active, directionId);
  return optimizeSum(variableCount, constraints, 'min').status === 'optimal';
}

// Deletion filter: shrink the set while it stays infeasible for this direction.
function conflictWitness(active, directionId) {
  let current = active.slice();
  let index = 0;
  while (index < current.length) {
    const candidate = current.filter((_, j) => j !== index);
    if (candidate.length && !feasible(candidate, directionId)) current = candidate;
    else index++;
  }
  return current.map(receipt => receipt.checkpointId);
}

function evaluateDirection(active, directionId, missingCount) {
  const { variableCount, constraints } = constraintsFor(active, directionId);
  if (variableCount === 0) {
    return { id: directionId, status: missingCount ? 'under-covered' : 'complete', conflict: false,
      lower: 0, upper: missingCount ? null : 0, covered: { lower: 0, upper: 0 }, witness: [] };
  }
  const minimum = optimizeSum(variableCount, constraints, 'min');
  if (minimum.status !== 'optimal') {
    return { id: directionId, status: 'conflict', conflict: true, lower: null, upper: null,
      covered: null, witness: conflictWitness(active, directionId) };
  }
  const maximum = optimizeSum(variableCount, constraints, 'max');
  if (maximum.status !== 'optimal') {
    return { id: directionId, status: 'conflict', conflict: true, lower: null, upper: null,
      covered: null, witness: conflictWitness(active, directionId) };
  }
  const covered = { lower: tidy(minimum.value), upper: tidy(maximum.value) };
  if (missingCount > 0) {
    return { id: directionId, status: 'under-covered', conflict: false,
      lower: covered.lower, upper: null, covered, witness: [] };
  }
  return { id: directionId, status: 'complete', conflict: false,
    lower: covered.lower, upper: covered.upper, covered, witness: [] };
}

function tidy(value) {
  return Math.abs(value) < 1e-12 ? 0 : value;
}

export function evaluateArchive(reg, active, excluded) {
  const coveredKeys = new Set(variableKeysFor(active));
  const covered = reg.sources.filter(source => coveredKeys.has(sourceKey(source.id, source.version)));
  const missing = reg.sources.filter(source => !coveredKeys.has(sourceKey(source.id, source.version)));

  const directions = reg.directions.map(({ id }) => evaluateDirection(active, id, missing.length));
  const conflict = directions.some(direction => direction.conflict);
  const status = conflict ? 'conflict' : (missing.length ? 'under-covered' : 'complete');

  return {
    registration: reg.id,
    status,
    coverage: {
      total: reg.sources.length,
      covered: covered.map(source => ({ id: source.id, version: source.version })),
      missing: missing.map(source => ({ id: source.id, version: source.version })),
    },
    directions,
    evidence: {
      valid: active.map(receipt => receipt.checkpointId),
      excluded: excluded.map(entry => ({ ...entry })),
    },
    tolerance: FEASIBILITY_TOLERANCE,
  };
}

export function sameCoverage(left, right) {
  const a = left.coverage.covered.map(entry => sourceKey(entry.id, entry.version)).sort();
  const b = right.coverage.covered.map(entry => sourceKey(entry.id, entry.version)).sort();
  return a.length === b.length && a.every((key, i) => key === b[i]);
}

function close(left, right) {
  return Math.abs(left - right) <= CONCLUSION_TOLERANCE * Math.max(1, Math.abs(left), Math.abs(right));
}

export function sameDirection(left, right) {
  if (left.id !== right.id || left.status !== right.status) return false;
  if ((left.lower === null) !== (right.lower === null)) return false;
  if ((left.upper === null) !== (right.upper === null)) return false;
  if (left.lower !== null && !close(left.lower, right.lower)) return false;
  if (left.upper !== null && !close(left.upper, right.upper)) return false;
  return true;
}

export function sameConclusions(left, right) {
  if (!left || !right) return false;
  if (left.status !== right.status || !sameCoverage(left, right)) return false;
  return left.directions.length === right.directions.length &&
    left.directions.every((direction, i) => sameDirection(direction, right.directions[i]));
}
