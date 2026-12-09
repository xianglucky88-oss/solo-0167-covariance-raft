import { embedding } from './embedding.js';
import { approximateProduct } from './bilinear.js';
import { lossBound } from './bound.js';
export function directionEnergy(snapshot, direction) {
  const x = embedding(direction, snapshot.width);
  const lower = approximateProduct(snapshot.rows, x, x);
  const upper = lower + lossBound(snapshot.loss, x);
  if (!Number.isFinite(upper)) throw new RangeError('direction energy overflow');
  return { lower, upper };
}
