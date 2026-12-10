import { ARCHIVE_VERSION, analyseArchive, materialize, normalizeReceipt, signatureOf } from './receipt.js';
import { evaluateArchive, sameConclusions, sameDirection } from './archive-eval.js';
import { plainRegistration, normalizeRegistration, sourceKey } from './registry.js';

const DEFAULT_EXHAUSTIVE_LIMIT = 12;

function receiptCopy(receipt) {
  return { archiveVersion: ARCHIVE_VERSION, checkpointId: receipt.checkpointId, registration: receipt.registration,
    covers: receipt.covers.map(cover => ({ id: cover.id, version: cover.version })),
    checkpoint: receipt.checkpoint, retracted: false };
}

function minimumSubset(active, matches) {
  for (let size = 0; size <= active.length; size++) {
    for (const indices of combinations(active.length, size)) {
      const subset = indices.map(index => active[index]);
      if (matches(subset)) return subset;
    }
  }
  return null;
}

function* combinations(n, k) {
  const indices = Array.from({ length: k }, (_, i) => i);
  while (true) {
    yield indices.slice();
    let i = k - 1;
    while (i >= 0 && indices[i] === n - k + i) i--;
    if (i < 0) return;
    indices[i]++;
    for (let j = i + 1; j < k; j++) indices[j] = indices[j - 1] + 1;
  }
}

/**
 * Before cleanup: return the smallest set of checkpoints whose replay
 * reproduces the same tightest ranges over the same covered source versions.
 * Each checkpoint carries its own payload, so the receiving station can replay
 * the whole analysis by itself after every other station goes offline.
 */
export function handoffPlan(registration, receipts, options = {}) {
  const { reg, active, excluded } = analyseArchive(registration, receipts);
  const central = evaluateArchive(reg, active, excluded);
  const targetCovered = central.coverage.covered.map(entry => sourceKey(entry.id, entry.version)).sort();
  const matches = subset => {
    const candidate = evaluateArchive(reg, subset, []);
    const coveredKeys = candidate.coverage.covered.map(entry => sourceKey(entry.id, entry.version)).sort();
    if (coveredKeys.length !== targetCovered.length || !coveredKeys.every((key, i) => key === targetCovered[i])) {
      return false;
    }
    return sameConclusions(candidate, central);
  };

  const limit = Number.isSafeInteger(options.exhaustiveLimit) ? options.exhaustiveLimit : DEFAULT_EXHAUSTIVE_LIMIT;
  const exhaustive = active.length <= limit;
  let chosen;
  if (exhaustive) {
    chosen = minimumSubset(active, matches);
  } else {
    chosen = greedySubset(active, matches);
  }
  if (!chosen) throw new RangeError('no checkpoint set reproduces the archive conclusions');

  return {
    archiveVersion: ARCHIVE_VERSION,
    registration: plainRegistration(reg),
    count: chosen.length,
    minimal: exhaustive,
    checkpointIds: chosen.map(receipt => receipt.checkpointId),
    checkpoints: chosen.map(receiptCopy),
    conclusions: central,
  };
}

function greedySubset(active, matches) {
  let retained = active.slice();
  for (let i = retained.length - 1; i >= 0; i--) {
    const candidate = retained.filter((_, index) => index !== i);
    if (candidate.length && matches(candidate)) retained = candidate;
  }
  return matches(retained) ? retained : active;
}

function materializeStored(receipt, reg) {
  if (receipt.registration !== reg.id) {
    return { error: 'checkpoint no longer belongs to this registration' };
  }
  const outside = receipt.covers.filter(cover => !reg.sourceKeys.has(cover.key));
  if (outside.length) return { error: 'checkpoint covers sources outside this registration' };
  return materialize(receipt, reg);
}

/**
 * After addenda or withdrawals: decide whether the retained handoff still
 * reproduces the conclusions the central station now reaches.
 *
 * `updates` are newly received receipts and withdrawal notices. They are
 * overlaid on the checkpoints carried by the plan (matched by checkpoint
 * identity), so a receiver that holds only the plan and the change notices can
 * run this itself. If the receiver instead has the central station's full
 * current valid archive set, pass it as `options.currentReceipts`; that set is
 * then used verbatim for the current conclusions. The retained side always
 * replays the original handoff payloads: the question is whether that plan
 * still stands, not whether a corrected copy would.
 */
export function verifyHandoff(plan, updates = [], options = {}) {
  if (!plan || typeof plan !== 'object' || plan.archiveVersion !== ARCHIVE_VERSION ||
    !plan.registration || !Array.isArray(plan.checkpoints)) {
    throw new RangeError('invalid handoff plan');
  }
  const reg = normalizeRegistration(options.registration ?? plan.registration);
  const updateList = updates == null ? [] : (Array.isArray(updates) ? updates : [updates]);

  const merged = new Map();
  for (const stored of plan.checkpoints) {
    const receipt = normalizeReceipt(stored);
    merged.set(receipt.checkpointId, receipt);
  }
  const received = [];
  for (const raw of updateList) {
    const receipt = normalizeReceipt(raw);
    merged.set(receipt.checkpointId, receipt);
    received.push(receipt.checkpointId);
  }

  const currentEvidence = options.currentReceipts ?? [...merged.values()];
  const { active, excluded } = analyseArchive(reg, currentEvidence);
  const current = evaluateArchive(reg, active, excluded);

  const retractions = new Set(excluded.filter(entry => entry.reason === 'retracted')
    .map(entry => entry.checkpointId));
  const available = new Map(active.map(receipt => [receipt.checkpointId, receipt]));
  const retained = [];
  const withdrawn = [];
  const unavailable = [];
  const refreshed = [];

  for (const stored of plan.checkpoints) {
    const receipt = normalizeReceipt(stored);
    if (retractions.has(receipt.checkpointId)) {
      withdrawn.push(receipt.checkpointId);
      continue;
    }
    const live = available.get(receipt.checkpointId);
    if (live && signatureOf(receipt) !== signatureOf(live)) refreshed.push(receipt.checkpointId);
    const storedResult = materializeStored(receipt, reg);
    if (storedResult.error) {
      unavailable.push({ checkpointId: receipt.checkpointId, reason: storedResult.error });
      continue;
    }
    retained.push(storedResult.receipt);
  }

  const retainedResult = evaluateArchive(reg, retained, []);
  const differences = current.directions.map((direction, i) => {
    const before = retainedResult.directions[i];
    return {
      id: direction.id,
      statusChanged: direction.status !== before.status,
      rangeChanged: !sameDirection(direction, before),
      retained: { status: before.status, lower: before.lower, upper: before.upper },
      current: { status: direction.status, lower: direction.lower, upper: direction.upper },
    };
  });
  const added = current.evidence.valid.filter(id => !plan.checkpointIds.includes(id));

  return {
    reproducible: sameConclusions(retainedResult, current),
    matchesHandedOver: plan.conclusions ? sameConclusions(retainedResult, plan.conclusions) : null,
    registration: reg.id,
    current,
    retained: { checkpointIds: retained.map(receipt => receipt.checkpointId), result: retainedResult },
    withdrawn,
    unavailable,
    refreshed,
    added,
    received,
    differences,
  };
}

// A station that received a handoff can reproduce the conclusions by itself.
export function replayHandoff(plan) {
  if (!plan || typeof plan !== 'object' || plan.archiveVersion !== ARCHIVE_VERSION || !Array.isArray(plan.checkpoints)) {
    throw new RangeError('invalid handoff plan');
  }
  const reg = normalizeRegistration(plan.registration);
  const retained = [];
  for (const stored of plan.checkpoints) {
    const receipt = normalizeReceipt(stored);
    const materialized = materializeStored(receipt, reg);
    if (materialized.error) throw new RangeError(`checkpoint ${receipt.checkpointId}: ${materialized.error}`);
    retained.push(materialized.receipt);
  }
  return evaluateArchive(reg, retained, []);
}
