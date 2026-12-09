import { dot } from './dot.js';
export function energy(rows) {
  return rows.reduce((sum, row) => sum + dot(row, row), 0);
}
