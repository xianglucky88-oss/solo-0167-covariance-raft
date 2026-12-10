import { analyseArchive } from './receipt.js';
import { evaluateArchive } from './archive-eval.js';

// Central archive query over overlapping receipts.
export function queryArchive(registration, receipts) {
  const { reg, active, excluded } = analyseArchive(registration, receipts);
  return evaluateArchive(reg, active, excluded);
}

// A station holding only its own copies must reach the same answer as the
// central query over the same batch of valid archives.
export function queryArchiveAtStation(registration, receipts) {
  return queryArchive(registration, receipts);
}
