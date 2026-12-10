import { spectrum } from './spectrum.js';
export function shrink(rows) {
  // Factor out the largest retained magnitude so the Gram matrix, Jacobi
  // eigensolver and right-vector reconstruction all run at unit scale.
  // Otherwise subnormal-scale rows produce an all-zero Gram through dot-product
  // underflow: every principal direction would vanish and the loss ledger would
  // stay zero, reporting a zero interval for genuinely nonzero energy.
  let alpha = 0;
  for (const row of rows) {
    for (const x of row) {
      const magnitude = Math.abs(x);
      if (magnitude > alpha) alpha = magnitude;
    }
  }
  if (alpha === 0) return { delta: 0, rows: [] };
  const scaledRows = rows.map(row => row.map(x => x / alpha));
  const parts = spectrum(scaledRows);
  // Discarding numerically unresolved modes must be covered by the loss ledger.
  // Eigenvalues are squared singular values of the normalized rows, so the
  // shrinkage delta in the original units carries the normalization squared.
  const scaledDelta = Math.max(parts.at(-1).eigenvalue,
    ...parts.filter(p => p.axis === null).map(p => p.eigenvalue));
  const delta = scaledDelta * (alpha * alpha);
  return { delta, rows: parts.filter(p => p.axis && p.eigenvalue > scaledDelta)
    .map(p => p.axis.map(x => x * alpha * Math.sqrt(p.eigenvalue - scaledDelta))) };
}
