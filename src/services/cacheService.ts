type CacheEntry = {
  expiresAt: number;
  value: unknown;
};

const store = new Map<string, CacheEntry>();

export const getCache = <T>(key: string): T | null => {
  const entry = store.get(key);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    store.delete(key);
    return null;
  }
  return entry.value as T;
};

export const setCache = (key: string, value: unknown, ttlMs: number): void => {
  store.set(key, { value, expiresAt: Date.now() + ttlMs });
};

export const invalidateCachePrefix = (prefix: string): void => {
  for (const key of store.keys()) {
    if (key.startsWith(prefix)) {
      store.delete(key);
    }
  }
};

export const invalidateCatalogCache = (): void => {
  invalidateCachePrefix('products:');
  invalidateCachePrefix('product:');
  invalidateCachePrefix('categories:');
  invalidateCachePrefix('hero:');
};
