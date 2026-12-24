export function setBoundedMapEntry<K, V>(
  cache: Map<K, V>,
  key: K,
  value: V,
  maxSize: number,
): void {
  if (!cache.has(key) && cache.size >= maxSize) {
    deleteOldestEntries(cache, 1);
  }

  cache.set(key, value);
}

export function pruneMapToSize<K, V>(
  cache: Map<K, V>,
  maxSize: number,
  retainedSize = Math.floor(maxSize / 2),
): void {
  if (cache.size <= maxSize) {
    return;
  }

  deleteOldestEntries(cache, cache.size - retainedSize);
}

function deleteOldestEntries<K, V>(cache: Map<K, V>, count: number): void {
  const keys = cache.keys();

  for (let deleted = 0; deleted < count; deleted++) {
    const next = keys.next();
    if (next.done) {
      return;
    }

    cache.delete(next.value);
  }
}
