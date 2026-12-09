import { directionEnergy } from './query.js';
export function componentIntervals(snapshot) {
  return Array.from({ length: snapshot.width }, (_, i) => directionEnergy(snapshot,
    Array.from({ length: snapshot.width }, (_, j) => Number(i === j))));
}
