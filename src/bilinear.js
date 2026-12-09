import { dot } from './dot.js';
export function approximateProduct(rows, x, y) {
  return rows.reduce((sum, row) => sum + dot(row, x) * dot(row, y), 0);
}
