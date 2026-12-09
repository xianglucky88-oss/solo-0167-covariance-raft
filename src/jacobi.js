import { basis } from './basis.js';
import { offDiagonal } from './pivot.js';
import { rotate } from './rotate.js';
export function jacobi(gram) {
  const matrix = gram.map(row => row.slice());
  const vectors = basis(matrix.length);
  const tolerance = Math.max(...matrix.map((row, i) => Math.abs(row[i])), 0) * 1e-13;
  for (let iteration = 0; iteration <= 60 * matrix.length ** 2; iteration++) {
    const { pair, value } = offDiagonal(matrix);
    if (value <= tolerance) return matrix.map((row, i) => ({ eigenvalue: Math.max(0, row[i]), vector: vectors.map(v => v[i]) }))
      .sort((a, b) => b.eigenvalue - a.eigenvalue);
    rotate(matrix, vectors, ...pair);
  }
  throw new Error('symmetric eigensolver did not converge');
}
