import { dot } from './dot.js';
export function lossBound(delta, direction) {
  return delta * dot(direction, direction);
}
