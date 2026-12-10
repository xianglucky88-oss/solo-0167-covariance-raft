import { directionEnergy } from './query.js';
import { decode, encode } from './serialize.js';
import { sourceId } from './source.js';
import { coverOf, normalizeRegistration } from './registry.js';

export const ARCHIVE_VERSION = 1;

// A receipt is one checkpoint (a versioned sketch snapshot) plus the source
// versions whose energy that checkpoint covers.

export function checkpointOf({ checkpointId, registration, covers, snapshot, retracted = false }) {
  return normalizeReceipt({
    archiveVersion: ARCHIVE_VERSION,
    checkpointId,
    registration,
    covers,
    retracted,
    checkpoint: snapshot === undefined ? undefined : encode(snapshot),
  });
}

export function normalizeReceipt(receipt) {
  if (!receipt || typeof receipt !== 'object') throw new RangeError('invalid archive receipt');
  if (receipt.archiveVersion !== ARCHIVE_VERSION) throw new RangeError('unknown archive receipt version');
  if (typeof receipt.checkpointId !== 'string' || !receipt.checkpointId.trim()) {
    throw new RangeError('invalid checkpoint identity');
  }
  const registration = sourceId(receipt.registration);
  if (receipt.retracted === true) {
    return { archiveVersion: ARCHIVE_VERSION, checkpointId: receipt.checkpointId,
      registration, covers: [], checkpoint: null, retracted: true };
  }
  if (typeof receipt.checkpoint !== 'string' || !receipt.checkpoint) throw new RangeError('invalid checkpoint payload');
  if (!Array.isArray(receipt.covers) || receipt.covers.length === 0) {
    throw new RangeError('archive receipt requires covered sources');
  }
  const covers = [];
  const keys = new Set();
  for (const entry of receipt.covers) {
    const cover = coverOf(entry);
    if (keys.has(cover.key)) continue; // each specified source version counts once
    keys.add(cover.key);
    covers.push(cover);
  }
  return { archiveVersion: ARCHIVE_VERSION, checkpointId: receipt.checkpointId,
    registration, covers, checkpoint: receipt.checkpoint, retracted: false };
}

export function receiptOf(receipt) {
  return normalizeReceipt(receipt);
}

export function signatureOf(receipt) {
  return JSON.stringify([receipt.registration, receipt.covers.map(cover => cover.key).sort(),
    receipt.checkpoint]);
}

// Validate every submitted receipt for one registration. Withdrawals, foreign
// receipts and receipts covering unregistered versions are reported instead of
// silently influencing the answer.
export function analyseArchive(registration, receipts) {
  const reg = normalizeRegistration(registration);
  const list = receipts == null ? [] : (Array.isArray(receipts) ? receipts : [receipts]);
  const groups = new Map();
  for (const raw of list) {
    const receipt = normalizeReceipt(raw);
    if (!groups.has(receipt.checkpointId)) groups.set(receipt.checkpointId, []);
    groups.get(receipt.checkpointId).push(receipt);
  }

  const excluded = [];
  const representatives = [];
  for (const [checkpointId, group] of groups) {
    if (group.some(receipt => receipt.retracted)) {
      excluded.push({ checkpointId, reason: 'retracted' });
      continue;
    }
    if (group.some(receipt => signatureOf(receipt) !== signatureOf(group[0]))) {
      throw new RangeError(`conflicting receipts for checkpoint ${checkpointId}`);
    }
    representatives.push(group[0]);
  }

  const active = [];
  for (const receipt of representatives) {
    if (receipt.registration !== reg.id) {
      excluded.push({ checkpointId: receipt.checkpointId, reason: 'foreign-registration' });
      continue;
    }
    const outside = receipt.covers.filter(cover => !reg.sourceKeys.has(cover.key));
    if (outside.length) {
      excluded.push({ checkpointId: receipt.checkpointId, reason: 'unregistered-cover',
        covers: outside.map(cover => ({ id: cover.id, version: cover.version })) });
      continue;
    }
    const materialized = materialize(receipt, reg);
    if (materialized.error) throw new RangeError(`checkpoint ${receipt.checkpointId}: ${materialized.error}`);
    active.push(materialized.receipt);
  }
  return { reg, active, excluded };
}

// Decode a checkpoint and evaluate every registered direction with the
// existing sketch energy bound.
export function materialize(receipt, reg) {
  let snapshot;
  try {
    snapshot = decode(receipt.checkpoint);
  } catch (error) {
    return { error: `unreadable checkpoint (${error.message})` };
  }
  if (reg.directions.some(({ direction }) => direction.length !== snapshot.width)) {
    return { error: 'registered direction width does not match checkpoint width' };
  }
  const intervals = new Map();
  try {
    for (const { id, direction } of reg.directions) intervals.set(id, directionEnergy(snapshot, direction));
  } catch (error) {
    return { error: error.message };
  }
  return { receipt: { ...receipt, snapshot, intervals } };
}
