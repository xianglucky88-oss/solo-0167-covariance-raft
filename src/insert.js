import { shrink } from './shrink.js';
import { dot } from './dot.js';
export function insert(state, row) {
  if (dot(row, row) === 0) return state;
  const rows = [...state.rows, row];
  if (rows.length < state.budget) return { ...state, rows };
  const compressed = shrink(rows);
  return { ...state, rows: compressed.rows, loss: state.loss + compressed.delta, passes: state.passes + 1 };
}
