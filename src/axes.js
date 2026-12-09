import { spectrum } from './spectrum.js';
export function axes(snapshot, rank) {
  if (!Number.isSafeInteger(rank) || rank < 0 || rank >= snapshot.budget) throw new RangeError('invalid sketch rank');
  return spectrum(snapshot.rows).filter(part => part.axis).slice(0, rank);
}
