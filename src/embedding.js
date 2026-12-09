export function embedding(row, width) {
  if (!Array.isArray(row) || row.length !== width || !row.every(x => Number.isFinite(x) && Math.abs(x) <= 1e100)) {
    throw new RangeError('invalid embedding');
  }
  return row.slice();
}
