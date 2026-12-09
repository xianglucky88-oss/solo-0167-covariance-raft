import { dot } from './dot.js';
export function rowGram(rows) {
  const gram = rows.map(() => Array(rows.length).fill(0));
  for (const [i, row] of rows.entries()) {
    for (let j = i; j < rows.length; j++) gram[j][i] = gram[i][j] = dot(row, rows[j]);
  }
  return gram;
}
