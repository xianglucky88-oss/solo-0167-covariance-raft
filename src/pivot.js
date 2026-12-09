export function offDiagonal(matrix) {
  let value = 0;
  let pair = [0, 0];
  for (let i = 0; i < matrix.length; i++) {
    for (let j = i + 1; j < matrix.length; j++) {
      if (Math.abs(matrix[i][j]) > value) {
        value = Math.abs(matrix[i][j]);
        pair = [i, j];
      }
    }
  }
  return { pair, value };
}
