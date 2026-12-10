import { squaredNorm } from './norm.js';
export function lossBound(delta, direction) {
  if (delta === 0) return 0;
  // Multiply the loss scalar into the normalized direction norm rather than
  // forming delta * ||v||^2 first. With reverse unit-conversion the direction
  // can be huge while delta is subnormal: the naive product underflows to zero
  // even though delta * ||v||^2 is representable, silently voiding the bound.
  return squaredNorm(direction.map(x => x * Math.sqrt(delta)));
}
