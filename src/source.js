export function sourceId(id) {
  if (typeof id !== 'string' || !id.trim()) throw new RangeError('invalid shard identity');
  return id;
}
