import { shrink } from './shrink.js';
import { squaredNorm } from './norm.js';
export function insert(state, row) {
  // Detect zero rows directly instead of through dot(row, row): for
  // subnormal-scale embeddings the squared terms underflow to zero and nonzero
  // rows would be dropped without booking their energy as compression loss.
  if (squaredNorm(row) === 0) return state;
  const rows = [...state.rows, row];
  if (rows.length < state.budget) return { ...state, rows };
  const compressed = shrink(rows);
  return { ...state, rows: compressed.rows, loss: state.loss + compressed.delta, passes: state.passes + 1 };
}
