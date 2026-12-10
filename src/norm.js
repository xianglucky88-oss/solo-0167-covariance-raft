export function energy(rows) {
  return rows.reduce((sum, row) => sum + squaredNorm(row), 0);
}
// Scale-robust squared norm: divide the largest magnitude element out before
// squaring so subnormal-scale vectors do not silently underflow to zero.
export function squaredNorm(row) {
  let peak = 0;
  for (const x of row) {
    const magnitude = Math.abs(x);
    if (magnitude > peak) peak = magnitude;
  }
  if (peak === 0) return 0;
  let total = 0;
  for (const x of row) {
    const scaled = x / peak;
    total += scaled * scaled;
  }
  return total * (peak * peak);
}
