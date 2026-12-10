import { insert } from './insert.js';
import { embedding } from './embedding.js';
import { squaredNorm } from './norm.js';
export function accumulate(state, raw) {
  const row = embedding(raw, state.width);
  if (state.observed === Number.MAX_SAFE_INTEGER) throw new RangeError('observation counter exhausted');
  return { ...insert(state, row), observed: state.observed + 1, inputEnergy: state.inputEnergy + squaredNorm(row) };
}
