import { spectrum } from './spectrum.js';
export function shrink(rows) {
  const parts = spectrum(rows);
  // Discarding numerically unresolved modes must be covered by the loss ledger.
  const delta = Math.max(parts.at(-1).eigenvalue, ...parts.filter(p => p.axis === null).map(p => p.eigenvalue));
  return { delta, rows: parts.filter(p => p.axis && p.eigenvalue > delta)
    .map(p => p.axis.map(x => x * Math.sqrt(p.eigenvalue - delta))) };
}
