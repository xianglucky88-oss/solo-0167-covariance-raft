const PIVOT_EPS = 1e-12;
const COST_EPS = 1e-9;
const MAX_ITERATIONS = 100000;

// Minimize objective·x subject to x >= 0 and the supplied interval
// constraints. Each constraint is { coefficients, operator: '<=' | '>=' | '=',
// rhs }. Returns { status: 'optimal' | 'infeasible' | 'unbounded', value,
// solution }.
export function solveLinear({ objective, constraints }) {
  const variables = objective.length;
  if (!constraints.every(row => row.coefficients.length === variables)) {
    throw new RangeError('linear constraint dimension mismatch');
  }
  const prepared = constraints.map(parseConstraint);

  const slackCount = prepared.length;
  const artificialCount = prepared.filter(row => row.operator !== '<=').length;
  const width = variables + slackCount + artificialCount;
  const artificials = new Set();
  const rows = [];
  let basis = [];
  let artificialIndex = variables + slackCount;

  prepared.forEach((row, i) => {
    const coefficients = new Array(width).fill(0);
    row.coefficients.forEach((value, j) => { coefficients[j] = value; });
    if (row.operator === '<=') {
      coefficients[variables + i] = 1;
      basis.push(variables + i);
    } else if (row.operator === '>=') {
      coefficients[variables + i] = -1;
      coefficients[artificialIndex] = 1;
      artificials.add(artificialIndex);
      basis.push(artificialIndex++);
    } else {
      coefficients[artificialIndex] = 1;
      artificials.add(artificialIndex);
      basis.push(artificialIndex++);
    }
    rows.push({ coefficients, rhs: row.rhs, active: true });
  });

  const phaseOneCost = j => (artificials.has(j) ? 1 : 0);
  const phaseTwoCost = j => (artificials.has(j) ? 0 : (j < variables ? objective[j] : 0));

  const scaleOf = () => Math.max(1, ...rows.filter(row => row.active).map(row => Math.abs(row.rhs)));

  const simplex = (costOf, forbidden) => {
    for (let iteration = 0; iteration < MAX_ITERATIONS; iteration++) {
      const active = rows.map((row, i) => i).filter(i => rows[i].active);
      const basicCosts = active.map(i => costOf(basis[i]));
      let entering = -1;
      for (let j = 0; j < width; j++) {
        if (forbidden.has(j)) continue;
        let priced = 0;
        for (let position = 0; position < active.length; position++) {
          priced += basicCosts[position] * rows[active[position]].coefficients[j];
        }
        if (costOf(j) - priced < -COST_EPS) {
          entering = j;
          break;
        }
      }
      if (entering < 0) return 'optimal';

      let leaving = -1;
      let bestRatio = Infinity;
      for (const i of active) {
        const coefficient = rows[i].coefficients[entering];
        if (coefficient <= PIVOT_EPS) continue;
        const ratio = rows[i].rhs / coefficient;
        if (leaving === -1 || ratio < bestRatio - PIVOT_EPS * Math.max(1, Math.abs(bestRatio)) ||
          (Math.abs(ratio - bestRatio) <= PIVOT_EPS * Math.max(1, Math.abs(bestRatio)) && basis[i] < basis[leaving])) {
          bestRatio = ratio;
          leaving = i;
        }
      }
      if (leaving < 0) return 'unbounded';
      pivot(rows, leaving, entering, width);
      basis[leaving] = entering;
    }
    throw new Error('linear program did not converge');
  };

  if (simplex(phaseOneCost, new Set()) === 'unbounded') {
    throw new Error('phase one must not be unbounded');
  }
  let value = 0;
  for (let i = 0; i < rows.length; i++) if (rows[i].active) value += phaseOneCost(basis[i]) * rows[i].rhs;
  if (value > 1e-9 * scaleOf()) return { status: 'infeasible', value: NaN, solution: null };

  // Remove artificial variables from the basis. Rows that cannot be pivoted
  // are redundant and are dropped.
  for (let pass = 0; pass <= rows.length; pass++) {
    const active = rows.map((row, i) => i).filter(i => rows[i].active);
    const row = active.find(i => artificials.has(basis[i]));
    if (row === undefined) break;
    if (rows[row].rhs > 1e-9 * scaleOf()) {
      return { status: 'infeasible', value: NaN, solution: null };
    }
    const basicSet = new Set(active.map(i => basis[i]));
    let column = -1;
    for (let j = 0; j < width; j++) {
      if (!artificials.has(j) && !basicSet.has(j) && Math.abs(rows[row].coefficients[j]) > PIVOT_EPS) {
        column = j;
        break;
      }
    }
    if (column < 0) {
      rows[row].active = false;
      continue;
    }
    pivot(rows, row, column, width);
    basis[row] = column;
  }

  const outcome = simplex(phaseTwoCost, artificials);
  if (outcome !== 'optimal') return { status: outcome, value: NaN, solution: null };
  let objectiveValue = 0;
  for (let i = 0; i < rows.length; i++) if (rows[i].active) objectiveValue += phaseTwoCost(basis[i]) * rows[i].rhs;
  const solution = new Array(variables).fill(0);
  for (let i = 0; i < rows.length; i++) {
    if (rows[i].active && basis[i] < variables) solution[basis[i]] = Math.max(0, rows[i].rhs);
  }
  return { status: 'optimal', value: objectiveValue, solution };
}

function parseConstraint(row) {
  let coefficients = row.coefficients.map(Number);
  let rhs = Number(row.rhs);
  let operator = row.operator;
  if (!Number.isFinite(rhs) || !coefficients.every(Number.isFinite)) throw new RangeError('invalid linear constraint');
  if (!['<=', '>=', '='].includes(operator)) throw new RangeError('invalid linear operator');
  if (rhs < 0) {
    coefficients = coefficients.map(x => -x);
    rhs = -rhs;
    operator = { '<=': '>=', '>=': '<=', '=': '=' }[operator];
  }
  return { coefficients, operator, rhs };
}

function pivot(rows, leaving, entering, width) {
  const pivotRow = rows[leaving];
  const divisor = pivotRow.coefficients[entering];
  for (let j = 0; j < width; j++) pivotRow.coefficients[j] /= divisor;
  pivotRow.rhs /= divisor;
  for (let i = 0; i < rows.length; i++) {
    if (i === leaving || !rows[i].active) continue;
    const factor = rows[i].coefficients[entering];
    if (Math.abs(factor) <= PIVOT_EPS) {
      rows[i].coefficients[entering] = 0;
      continue;
    }
    for (let j = 0; j < width; j++) rows[i].coefficients[j] -= factor * pivotRow.coefficients[j];
    rows[i].rhs -= factor * pivotRow.rhs;
    rows[i].coefficients[entering] = 0;
  }
}

// Maximize or minimize the sum of the variables over the feasible region.
export function optimizeSum(variableCount, constraints, sense) {
  const objective = new Array(variableCount).fill(sense === 'max' ? -1 : 1);
  const result = solveLinear({ objective, constraints });
  if (result.status === 'optimal' && sense === 'max') return { ...result, value: -result.value };
  return result;
}
