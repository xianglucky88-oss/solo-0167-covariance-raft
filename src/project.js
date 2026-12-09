import { embedding } from './embedding.js';
import { dot } from './dot.js';
import { axes } from './axes.js';
export function project(snapshot, input, rank) {
  const point = embedding(input, snapshot.width);
  const components = axes(snapshot, rank);
  const coordinates = components.map(p => dot(point, p.axis));
  const reconstructed = point.map((_, j) => components.reduce((total, { axis }, i) => total + axis[j] * coordinates[i], 0));
  const residual = point.map((x, j) => x - reconstructed[j]);
  return { coordinates, reconstructed, residualEnergy: dot(residual, residual) };
}
