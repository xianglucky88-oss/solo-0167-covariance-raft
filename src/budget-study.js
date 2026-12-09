import { Sketch } from './sketch.js';
import { retainedEnergy } from './score.js';
import { directionEnergy } from './query.js';
export function compareBudgets(width, budgets, rows, direction) {
  return budgets.map(budget => {
    const sketch = new Sketch(width, budget, 'comparison');
    sketch.pushBatch(rows);
    const state = sketch.snapshot();
    return { budget, ...retainedEnergy(state), interval: directionEnergy(state, direction), passes: state.passes };
  });
}
