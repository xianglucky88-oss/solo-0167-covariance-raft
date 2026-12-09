import { energy } from './norm.js';
export function retainedEnergy(snapshot) {
  const represented = energy(snapshot.rows);
  return { represented, lost: Math.max(0, snapshot.inputEnergy - represented),
    fraction: snapshot.inputEnergy === 0 ? 1 : represented / snapshot.inputEnergy };
}
