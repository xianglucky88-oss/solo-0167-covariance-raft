export function dimensions(width, budget) {
  if (![width, budget].every(Number.isSafeInteger) || width < 2 || budget < 2 || budget > width || budget > 64) {
    throw new RangeError('invalid width or sketch budget');
  }
}
