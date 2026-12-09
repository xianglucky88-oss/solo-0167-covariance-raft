export function rightVector(rows, left, eigenvalue) {
  const scale = Math.sqrt(eigenvalue);
  return rows[0].map((_, j) => rows.reduce((sum, row, i) => sum + row[j] * left[i], 0) / scale);
}
