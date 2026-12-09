export function disjoint(left, right) {
  const ids = new Set(left);
  for (const id of right) {
    if (ids.has(id)) throw new RangeError(`duplicate shard ${id}`);
    ids.add(id);
  }
  return [...ids].sort();
}
