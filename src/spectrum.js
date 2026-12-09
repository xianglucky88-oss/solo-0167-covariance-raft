import { jacobi } from './jacobi.js';
import { rowGram } from './row-gram.js';
import { rightVector } from './reconstruct.js';
export function spectrum(rows) {
  const parts = jacobi(rowGram(rows));
  const floor = (parts[0]?.eigenvalue ?? 0) * 1e-13;
  return parts.map(({ eigenvalue, vector }) => ({ eigenvalue,
    axis: eigenvalue > floor ? rightVector(rows, vector, eigenvalue) : null }));
}
