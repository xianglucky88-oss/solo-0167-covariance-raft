export function rotate(matrix, vectors, p, q) {
  const d = matrix[q][q] - matrix[p][p];
  const off = matrix[p][q];
  const theta = d === 0 ? Math.sign(off) * Math.PI / 4 : Math.atan(2 * off / d) / 2;
  const c = Math.cos(theta);
  const s = Math.sin(theta);
  matrix[p][p] -= Math.tan(theta) * off;
  matrix[q][q] += Math.tan(theta) * off;
  matrix[p][q] = matrix[q][p] = 0;
  for (let i = 0; i < matrix.length; i++) {
    if (i !== p && i !== q) {
      const a = matrix[i][p];
      const b = matrix[i][q];
      matrix[i][p] = matrix[p][i] = c * a - s * b;
      matrix[i][q] = matrix[q][i] = s * a + c * b;
    }
    const a = vectors[i][p];
    const b = vectors[i][q];
    vectors[i][p] = c * a - s * b;
    vectors[i][q] = s * a + c * b;
  }
}
