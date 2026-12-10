// 残缺向量重建的数学核心。
//
// 封存草图经 `axes` 给出按草图谱降序排列的单位主方向 u_1..u_K，
// 新重建向量只允许取前缀子空间 U_k = [u_1..u_k] 中的组合 x = U_k c。
// 两项限制均为凸二次约束：
//   1. 欧氏范数上限：||x|| = ||c|| <= maxNorm（U_k 列正交）；
//   2. 实测坐标总平方误差上限：sum_{i in M} (x_i - y_i)^2 <= maxSquaredError，
//      展开为 c^T G c - 2 h^T c + q <= E2，其中
//      G = sum a_i a_i^T, h = sum a_i y_i, q = sum y_i^2，a_i = U_k^T e_i。
//
// 最小维数的可行性等价于：在误差集合内取最小范数点，其范数不超过上限。
// 未测坐标的最紧范围是线性目标 a_j^T c 在两个凸二次约束交集上的支撑区间，
// 通过 KKT 候选（单约束激活 + 双约束交点）枚举、网格扫描与二维 Newton 精制。

import { jacobi } from './jacobi.js';
import { axes } from './axes.js';

export const REBUILD_VERSION = 1;
const REL_TOL = 1e-10;
const ROOT_ITERS = 80;

function fail(message) {
  throw new RangeError(message);
}

export function finiteLimit(value, name) {
  if (typeof value !== 'number' || !Number.isFinite(value)) fail(`${name} 必须是有限数值`);
  if (value < 0) fail(`${name} 不能为负`);
  return value;
}

export function normalizeLimits(limits = {}) {
  const maxNorm = limits.maxNorm ?? limits.normLimit ?? limits.maxEuclideanNorm ?? limits.normBound;
  const maxSquaredError = limits.maxSquaredError ?? limits.errorLimit ?? limits.maxErrorSquared ?? limits.squaredErrorLimit;
  if (maxNorm === undefined || maxSquaredError === undefined) {
    fail('必须同时给出 maxNorm（范数上限）与 maxSquaredError（平方误差上限）');
  }
  return { maxNorm: finiteLimit(maxNorm, 'maxNorm'), maxSquaredError: finiteLimit(maxSquaredError, 'maxSquaredError') };
}

// 从封存草图快照取出完整的、按谱序排列的主方向（沿用既有 axes 的次序）。
// 既有规则要求 rank < budget，因此可用主方向数至多 budget-1。
export function directionsFromSnapshot(snapshot, rank) {
  if (!snapshot || !Number.isSafeInteger(snapshot.width) || !Number.isSafeInteger(snapshot.budget)) {
    fail('无效的封存草图快照');
  }
  const requested = rank === undefined ? snapshot.budget - 1 : rank;
  if (!Number.isSafeInteger(requested) || requested < 0 || requested >= snapshot.budget) {
    fail('无效的主方向条数');
  }
  return axes(snapshot, requested).map(part => part.axis.slice());
}

// 稳定的方向次序指纹：只依赖有序方向本身，供交接包核对“同一版主方向”。
export function directionFingerprint(directions) {
  const json = JSON.stringify(directions);
  let hash = 2166136261;
  for (let i = 0; i < json.length; i += 1) {
    hash ^= json.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  let checksum = 0;
  for (const axis of directions) for (const x of axis) checksum += x;
  return { count: directions.length, fingerprint: (hash >>> 0).toString(16).padStart(8, '0'), checksum };
}

function readingValue(readings, coordinate) {
  if (readings instanceof Map) {
    if (!readings.has(coordinate)) return undefined;
    const entry = readings.get(coordinate);
    return typeof entry === 'object' && entry !== null ? entry.value : entry;
  }
  if (readings && typeof readings === 'object') {
    if (Object.prototype.hasOwnProperty.call(readings, coordinate)) {
      const entry = readings[coordinate];
      return typeof entry === 'object' && entry !== null ? entry.value : entry;
    }
  }
  return undefined;
}

// 由有效读数集中累计充分统计量。measured 为复核方已知的实测坐标掩码；
// 缺省时取读数表的键。
export function accumulateModel(directions, readings, measured) {
  const K = directions.length;
  if (K === 0) return { K: 0, width: 0, G: [], h: [], q: 0, count: 0, measured: [] };
  const width = directions[0].length;
  for (const axis of directions) {
    if (!Array.isArray(axis) || axis.length !== width || !axis.every(x => typeof x === 'number' && Number.isFinite(x))) {
      fail('主方向必须是长度一致的有限数值向量');
    }
  }
  const indices = measured === undefined || measured === null
    ? (readings instanceof Map ? [...readings.keys()] : Object.keys(readings).map(Number))
    : measured.slice();
  const G = Array.from({ length: K }, () => Array(K).fill(0));
  const h = Array(K).fill(0);
  let q = 0;
  for (const coordinate of indices) {
    if (!Number.isSafeInteger(coordinate) || coordinate < 0 || coordinate >= width) fail('实测坐标越界');
    const y = readingValue(readings, coordinate);
    if (typeof y !== 'number' || !Number.isFinite(y) || Math.abs(y) > 1e100) fail(`坐标 ${coordinate} 的读数无效`);
    const a = directions.map(axis => axis[coordinate]);
    for (let r = 0; r < K; r += 1) {
      const ar = a[r];
      h[r] += ar * y;
      for (let s = r; s < K; s += 1) G[r][s] += ar * a[s];
    }
    q += y * y;
  }
  for (let r = 0; r < K; r += 1) for (let s = 0; s < r; s += 1) G[r][s] = G[s][r];
  if (!Number.isFinite(q) || h.some(x => !Number.isFinite(x)) || G.some(row => row.some(x => !Number.isFinite(x)))) {
    fail('重建统计量溢出');
  }
  return { K, width, G, h, q, count: indices.length, measured: indices };
}

// 取前 k 条方向对应的主子块（前缀嵌套，故即为 rank k 的模型）。
export function prefixModel(model, k) {
  if (k === 0) return { k: 0, G: [], h: [], q: model.q };
  return {
    k,
    G: model.G.slice(0, k).map(row => row.slice(0, k)),
    h: model.h.slice(0, k),
    q: model.q,
  };
}

function dot(a, b) {
  let s = 0;
  for (let i = 0; i < a.length; i += 1) s += a[i] * b[i];
  return s;
}
function norm2(a) { return dot(a, a); }
function scaleVector(a, t) { return a.map(x => x * t); }

function errorValue(G, h, q, c) {
  let quadratic = 0;
  for (let i = 0; i < c.length; i += 1) {
    let row = 0;
    for (let j = 0; j < c.length; j += 1) row += G[i][j] * c[j];
    quadratic += c[i] * row;
  }
  return quadratic - 2 * dot(h, c) + q;
}

// 对称特征分解（复用草图的 Jacobi 求解器），返回按特征值降序的模态。
function eigenSystem(G) {
  const k = G.length;
  const parts = jacobi(G.map(row => row.slice()));
  const eigen = parts.map(part => ({ value: Math.max(0, part.eigenvalue), vector: part.vector.slice() }));
  const lambdaMax = eigen[0]?.value ?? 0;
  return { k, eigen, lambdaMax, threshold: Math.max(lambdaMax * 1e-14, 1e-300) };
}

function toBasis(eig, x) { return eig.eigen.map(mode => dot(mode.vector, x)); }
function fromBasis(eig, z) {
  const out = Array(eig.k).fill(0);
  for (let l = 0; l < eig.k; l += 1) {
    const zl = z[l];
    if (zl === 0) continue;
    const v = eig.eigen[l].vector;
    for (let r = 0; r < eig.k; r += 1) out[r] += v[r] * zl;
  }
  return out;
}

// 误差集合 C_E = {c : f(c) <= E2} 中范数最小的点。
// KKT 路径 c(alpha) = alpha (I + alpha G)^-1 h 单调地从 0 走向最小二乘解 G^+h。
function minimumNormInErrorSet(pm, E2) {
  const { G, h, q, k } = pm;
  if (k === 0) return { feasible: q <= E2 + REL_TOL * Math.max(1, q, E2), c: [], norm2: 0, sseMin: q, mode: 'zero-rank' };
  const eig = eigenSystem(G);
  const ht = toBasis(eig, h);
  const active = [];
  let sseMin = q;
  for (let l = 0; l < k; l += 1) {
    const lam = eig.eigen[l].value;
    if (lam > eig.threshold) {
      active.push(l);
      sseMin -= (ht[l] * ht[l]) / lam;
    }
  }
  sseMin = Math.max(0, sseMin);
  const scaleRef = Math.max(1, q, E2, sseMin);
  if (E2 >= q - REL_TOL * scaleRef) {
    return { feasible: true, c: Array(k).fill(0), norm2: 0, sseMin, mode: 'origin', eig };
  }
  if (E2 + REL_TOL * scaleRef < sseMin) {
    return { feasible: false, c: null, norm2: Infinity, sseMin, mode: 'error-floor', eig };
  }
  const zAt = (alpha) => {
    // 由 (I + alpha G)c = alpha h 得特征模态 z_l = alpha ht_l / (1 + alpha lambda_l)。
    const z = Array(k).fill(0);
    for (const l of active) {
      const lam = eig.eigen[l].value;
      z[l] = (alpha * ht[l]) / (1 + alpha * lam);
    }
    return z;
  };
  const fAt = (alpha) => {
    const z = zAt(alpha);
    let f = q;
    for (let l = 0; l < k; l += 1) {
      const lam = eig.eigen[l].value;
      f += lam * z[l] * z[l] - 2 * ht[l] * z[l];
    }
    return f;
  };
  // E2 与不可约最小 SSE 贴得很近时，直接取最小范数最小二乘解（alpha -> inf）。
  if (E2 <= sseMin + REL_TOL * scaleRef) {
    const z = Array(k).fill(0);
    for (const l of active) z[l] = ht[l] / eig.eigen[l].value;
    const c = fromBasis(eig, z);
    return { feasible: true, c, norm2: norm2(c), sseMin, mode: 'ls', eig };
  }
  let lo = 0;
  let hi = 1;
  let fHi = fAt(hi);
  let guard = 0;
  while (fHi > E2 && guard < 200) {
    hi *= 2;
    fHi = fAt(hi);
    guard += 1;
  }
  if (fHi > E2) {
    const z = Array(k).fill(0);
    for (const l of active) z[l] = ht[l] / eig.eigen[l].value;
    const c = fromBasis(eig, z);
    return { feasible: true, c, norm2: norm2(c), sseMin, mode: 'ls-fallback', eig };
  }
  for (let it = 0; it < ROOT_ITERS; it += 1) {
    const mid = (lo + hi) / 2;
    if (fAt(mid) > E2) lo = mid;
    else hi = mid;
  }
  const z = zAt(hi);
  const c = fromBasis(eig, z);
  return { feasible: true, c, norm2: norm2(c), sseMin, mode: 'boundary', eig };
}

// 判定某一前缀维数是否同时满足两项限制，并给出规范可行见证（误差集内最小范数点）。
export function analyzeRank(model, k, limits) {
  const pm = prefixModel(model, k);
  const probe = minimumNormInErrorSet(pm, limits.maxSquaredError);
  if (!probe.feasible) {
    return { rank: k, feasible: false, reason: 'squared-error-floor', minimumNorm: null, ...probe, model: pm };
  }
  const normRef = Math.max(1, limits.maxNorm ** 2, probe.norm2);
  const normOk = probe.norm2 <= limits.maxNorm ** 2 + REL_TOL * normRef;
  return {
    rank: k,
    feasible: normOk,
    reason: normOk ? null : 'norm-bound',
    witness: probe.c,
    minimumNorm: Math.sqrt(Math.max(0, probe.norm2)),
    norm2: probe.norm2,
    sseMin: probe.sseMin,
    mode: probe.mode,
    eig: probe.eig ?? null,
    model: pm,
  };
}

function feasiblePoint(c, pm, N, E2) {
  const n2 = norm2(c);
  const f = errorValue(pm.G, pm.h, pm.q, c);
  const tolN = REL_TOL * Math.max(1, N * N, n2);
  const tolE = REL_TOL * Math.max(1, E2, pm.q, f);
  return Number.isFinite(n2) && Number.isFinite(f) && n2 <= N * N + tolN && f <= E2 + tolE;
}

// 2x2 Newton 精制 (t, beta)：由 (G + tI)c = h - beta d 定义 c，
// 要求 F1=||c||^2-N^2=0、F2=f(c)-E2=0（两约束同时激活的 KKT 交点）。
function polishBothActive(t0, beta0, d, eig, ht, pm, N, E2) {
  const k = eig.k;
  const dt = toBasis(eig, d);
  const residual = (t, beta) => {
    const z = Array(k).fill(0);
    for (let l = 0; l < k; l += 1) {
      z[l] = (ht[l] - beta * dt[l]) / (eig.eigen[l].value + t);
    }
    const c = fromBasis(eig, z);
    return { r: [norm2(z) - N * N, errorValue(pm.G, pm.h, pm.q, c) - E2], c };
  };
  let t = Math.max(t0, 1e-300);
  let beta = beta0;
  let cur = residual(t, beta).r;
  for (let it = 0; it < 40; it += 1) {
    const rn = Math.hypot(cur[0] / Math.max(1, N * N), cur[1] / Math.max(1, E2, pm.q));
    if (rn < 1e-13) break;
    const tStep = Math.max(1e-7 * Math.abs(t), 1e-12);
    const bStep = Math.max(1e-7 * Math.abs(beta), 1e-12);
    const rp = residual(t + tStep, beta).r;
    const rm = residual(t - tStep, beta).r;
    const bp = residual(t, beta + bStep).r;
    const bm = residual(t, beta - bStep).r;
    const J = [
      [(rp[0] - rm[0]) / (2 * tStep), (bp[0] - bm[0]) / (2 * bStep)],
      [(rp[1] - rm[1]) / (2 * tStep), (bp[1] - bm[1]) / (2 * bStep)],
    ];
    const det = J[0][0] * J[1][1] - J[0][1] * J[1][0];
    if (!Number.isFinite(det) || Math.abs(det) < 1e-300) break;
    const dtSol = (-cur[0] * J[1][1] + J[0][1] * cur[1]) / det;
    const dbSol = (-J[0][0] * cur[1] + cur[0] * J[1][0]) / det;
    let step = 1;
    let accepted = false;
    for (let ls = 0; ls < 24; ls += 1) {
      const nt = t + step * dtSol;
      const nb = beta + step * dbSol;
      if (nt > 0 && Number.isFinite(nb)) {
        const nr = residual(nt, nb).r;
        const nrn = Math.hypot(nr[0] / Math.max(1, N * N), nr[1] / Math.max(1, E2, pm.q));
        if (nrn < rn || nrn < 1e-12) {
          t = nt; beta = nb; cur = nr; accepted = true; break;
        }
      }
      step *= 0.5;
    }
    if (!accepted) break;
  }
  const out = residual(t, beta);
  return { t, beta, r: out.r, c: out.c };
}

// 在 F_k 上求 min d^T c（坐标下限传 a_j，上限传 -a_j）。
function minLinearOverFeasible(d, rankInfo, limits) {
  const pm = rankInfo.model;
  const { G, h, q, k } = pm;
  const N = limits.maxNorm;
  const E2 = limits.maxSquaredError;
  let bestValue = Infinity;
  let bestC = null;
  const consider = (c) => {
    if (!c || !c.every(Number.isFinite)) return;
    if (!feasiblePoint(c, pm, N, E2)) return;
    const v = dot(d, c);
    if (v < bestValue) { bestValue = v; bestC = c.slice(); }
  };

  // 0) 规范见证（误差集内最小范数点，本身可行）
  consider(rankInfo.witness);

  const dn = norm2(d) ** 0.5;
  if (dn === 0) return { value: 0, c: Array(k).fill(0) };

  // 1) 仅范数约束激活：球上的线性最小点 -N d/||d||
  consider(scaleVector(d, -N / dn));

  // 2) 仅误差约束激活：把误差集合写成 (c-cLS)^T G (c-cLS) <= E2 - sseMin
  const eig = rankInfo.eig ?? eigenSystem(G);
  const dt = toBasis(eig, d);
  const ht = toBasis(eig, h);
  const cLS = Array(k).fill(0);
  let rho = 0;
  let sseMin = q;
  for (let l = 0; l < k; l += 1) {
    const lam = eig.eigen[l].value;
    if (lam > eig.threshold) {
      const zc = ht[l] / lam;
      rho += (dt[l] * dt[l]) / lam;
      sseMin -= (ht[l] * ht[l]) / lam;
      const v = eig.eigen[l].vector;
      for (let r = 0; r < k; r += 1) cLS[r] += v[r] * zc;
    }
  }
  sseMin = Math.max(0, sseMin);
  const rEllipse2 = Math.max(0, E2 - sseMin);
  // 误差预算恰在不可约最小 SSE 且 G 正定时，误差集合退化为唯一中心点 cLS；
  // 所选维数已通过范数检验，故 F 中该点就是唯一可行点，区间退化为单点。
  const positiveDefinite = eig.eigen.every(mode => mode.value > eig.threshold);
  if (rEllipse2 === 0 && positiveDefinite) {
    return { value: dot(d, cLS), c: cLS };
  }
  if (rho > 1e-300) {
    const radius = Math.sqrt(rEllipse2);
    const zErr = Array(k).fill(0);
    for (let l = 0; l < k; l += 1) {
      const lam = eig.eigen[l].value;
      if (lam > eig.threshold) zErr[l] = ht[l] / lam - radius * (dt[l] / lam) / Math.sqrt(rho);
    }
    consider(fromBasis(eig, zErr));
  }
  consider(cLS);

  // 3) 两约束同时激活：t 的对数网格上解范数方程得到每条 beta 分支，
  //    在 F2=phi(t,beta)=0 的符号括号内二分求根，再用二维 Newton 精制；
  //    对切根（不变号）取每条分支 |phi| 最小的网格点做 Newton 补搜。
  const lamScale = Math.max(eig.lambdaMax, 1e-12);
  const logLo = Math.log10(1e-12 * lamScale);
  const logHi = Math.log10(1e12 * lamScale);
  const gridN = 161;
  const betaRootsAt = (t) => {
    const cH = Array.from({ length: k }, (_, l) => ht[l] / (eig.eigen[l].value + t));
    const cD = Array.from({ length: k }, (_, l) => dt[l] / (eig.eigen[l].value + t));
    const A = norm2(cD);
    const B = dot(cH, cD);
    const C = norm2(cH) - N * N;
    const disc = B * B - A * C;
    const discTol = 1e-10 * Math.max(1, B * B, Math.abs(A * C));
    if (A <= 1e-300 || disc < -discTol) return [];
    const sd = Math.sqrt(Math.max(0, disc));
    return [(B - sd) / A, (B + sd) / A].filter(beta => Number.isFinite(beta))
      .map(beta => ({ beta }));
  };
  const phiAt = (t, beta) => {
    const z = Array(k).fill(0);
    for (let l = 0; l < k; l += 1) z[l] = (ht[l] - beta * dt[l]) / (eig.eigen[l].value + t);
    const c = fromBasis(eig, z);
    return { phi: errorValue(G, h, q, c) - E2, c };
  };
  const refineTB = (t0, beta0) => {
    const polished = polishBothActive(t0, beta0, d, eig, ht, pm, N, E2);
    const relF1 = Math.abs(polished.r[0]) / Math.max(1, N * N);
    const relF2 = Math.abs(polished.r[1]) / Math.max(1, E2, q);
    if (polished.c.every(Number.isFinite) && relF1 < 1e-9 && relF2 < 1e-9) consider(polished.c);
  };
  const branches = [[], []];
  for (let gi = 0; gi <= gridN; gi += 1) {
    const logt = logLo + (logHi - logLo) * gi / gridN;
    const t = 10 ** logt;
    const roots = betaRootsAt(t);
    roots.forEach((rt, b) => {
      const { phi, c } = phiAt(t, rt.beta);
      branches[b].push({ logt, t, beta: rt.beta, phi, c });
    });
  }
  for (const br of branches) {
    for (let i = 0; i + 1 < br.length; i += 1) {
      const lo = br[i];
      const hi = br[i + 1];
      if (!Number.isFinite(lo.phi) || !Number.isFinite(hi.phi)) continue;
      if (lo.phi === 0) { refineTB(lo.t, lo.beta); continue; }
      if (lo.phi * hi.phi > 0) continue;
      let lLo = lo.logt; let pLo = lo.phi; let bLo = lo.beta;
      let lHi = hi.logt; let pHi = hi.phi; let bHi = hi.beta;
      let estimate = { t: (lo.t + hi.t) / 2, beta: (lo.beta + hi.beta) / 2 };
      for (let it = 0; it < 55; it += 1) {
        const lMid = (lLo + lHi) / 2;
        const tMid = 10 ** lMid;
        const roots = betaRootsAt(tMid);
        if (!roots.length) break;
        let rt = roots[0];
        if (roots.length === 2 && Math.abs(roots[1].beta - (bLo + bHi) / 2) <
            Math.abs(rt.beta - (bLo + bHi) / 2)) rt = roots[1];
        const { phi } = phiAt(tMid, rt.beta);
        estimate = { t: tMid, beta: rt.beta };
        if (pLo * phi <= 0) { lHi = lMid; pHi = phi; bHi = rt.beta; }
        else { lLo = lMid; pLo = phi; bLo = rt.beta; }
      }
      refineTB(estimate.t, estimate.beta);
    }
    if (br.length) {
      const seed = br.reduce((best, r) => (Math.abs(r.phi) < Math.abs(best.phi) ? r : best), br[0]);
      refineTB(seed.t, seed.beta);
    }
  }

  if (bestC === null) consider(rankInfo.witness);
  return { value: bestValue, c: bestC };
}

// 计算指定维数下全部坐标的最紧区间。
function coordinateRangesAtRank(directions, rankInfo, limits, width) {
  const k = rankInfo.rank;
  const used = directions.slice(0, k);
  const clean = (x) => (Object.is(x, -0) ? 0 : x);
  const ranges = [];
  for (let j = 0; j < width; j += 1) {
    const a = used.map(axis => axis[j]);
    const lower = minLinearOverFeasible(a, rankInfo, limits);
    const upper = minLinearOverFeasible(a.map(x => -x), rankInfo, limits);
    ranges.push({ coordinate: j, lower: clean(lower.value), upper: clean(-upper.value) });
  }
  return ranges;
}

// 主入口：给定有序主方向、有效读数与两项上限，求最少主方向数与未测坐标范围。
// 既可传 readings（集中路径，内部累计），也可直接传 model（分站交接聚合路径）。
export function reconstructIncomplete(input = {}) {
  const { directions, readings, measured, maxNorm, maxSquaredError, maxDirections, model: suppliedModel } = input;
  if (!Array.isArray(directions) || directions.length === 0) fail('至少需要一条主方向');
  const limits = normalizeLimits({ maxNorm, maxSquaredError });
  const K = directions.length;
  const width = directions[0]?.length;
  if (!Number.isSafeInteger(width) || width < 2) fail('主方向维数无效');
  const model = suppliedModel
    ? { K, width, G: suppliedModel.G, h: suppliedModel.h, q: suppliedModel.q,
        count: suppliedModel.count ?? 0, measured: measured ?? suppliedModel.measured ?? [] }
    : accumulateModel(directions, readings ?? {}, measured);
  if (model.G.length !== K || model.h.length !== K) fail('聚合统计量与主方向数不一致');
  let cap = K;
  if (maxDirections !== undefined) {
    const requested = finiteLimit(maxDirections, 'maxDirections');
    cap = Math.min(K, Math.floor(requested));
  }
  if (!Number.isSafeInteger(cap) || cap < 0) fail('maxDirections 无效');

  const rankChecks = [];
  let chosen = null;
  for (let k = 0; k <= cap; k += 1) {
    const info = analyzeRank(model, k, limits);
    rankChecks.push({
      rank: k, feasible: info.feasible, reason: info.reason,
      minimumNorm: Number.isFinite(info.minimumNorm) ? info.minimumNorm : null,
      squaredErrorFloor: Number.isFinite(info.sseMin) ? info.sseMin : null,
    });
    if (info.feasible && chosen === null) chosen = info;
  }

  const measuredCoordinates = model.measured.slice();
  const measuredSet = new Set(measuredCoordinates);
  const allCoordinates = Array.from({ length: width }, (_, j) => j);
  if (!chosen) {
    return {
      ok: true, feasible: false, width, availableDirections: K, searchedDirections: cap,
      limits, minDirections: null, measuredCoordinates,
      unmeasuredCoordinates: allCoordinates.filter(j => !measuredSet.has(j)),
      rankChecks, unmeasuredRanges: [], coordinateRanges: [],
      reason: rankChecks[cap]?.reason ?? 'no-feasible-rank',
    };
  }

  const k = chosen.rank;
  const allRanges = coordinateRangesAtRank(directions, chosen, limits, width);
  const unmeasuredCoordinates = allRanges.filter(r => !measuredSet.has(r.coordinate)).map(r => r.coordinate);
  const x = Array(width).fill(0);
  for (let r = 0; r < k; r += 1) {
    const coefficient = chosen.witness[r];
    for (let j = 0; j < width; j += 1) x[j] += directions[r][j] * coefficient;
  }
  const achievedError = k === 0 ? model.q : errorValue(chosen.model.G, chosen.model.h, chosen.model.q, chosen.witness);
  return {
    ok: true,
    feasible: true,
    width,
    availableDirections: K,
    searchedDirections: cap,
    limits,
    minDirections: k,
    measuredCoordinates,
    unmeasuredCoordinates,
    rankChecks,
    reconstruction: {
      rank: k,
      coefficients: chosen.witness?.slice() ?? [],
      vector: x,
      norm: Math.sqrt(norm2(x)),
      measuredSquaredError: achievedError,
    },
    coordinateRanges: allRanges.map(r => ({ ...r, measured: measuredSet.has(r.coordinate) })),
    unmeasuredRanges: allRanges.filter(r => !measuredSet.has(r.coordinate))
      .map(r => ({ coordinate: r.coordinate, lower: r.lower, upper: r.upper })),
  };
}

// 语义别名。
export const solveIncomplete = reconstructIncomplete;
export const rebuildIncomplete = reconstructIncomplete;
export const reconstructPartialVector = reconstructIncomplete;
export const rebuildMissingVector = reconstructIncomplete;
export function minimumPrincipalDirections(input) {
  return reconstructIncomplete(input).minDirections;
}
