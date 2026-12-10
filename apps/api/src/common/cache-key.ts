import { createHash } from 'node:crypto';

/** Stable hash of the parts of a request that change a raster. */
export function cacheKey(namespace: string, payload: unknown): string {
  const json = stableStringify(payload);
  const hash = createHash('sha1').update(json).digest('hex').slice(0, 20);
  return `sf:cache:${namespace}:${hash}`;
}

export function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(obj[k])}`).join(',')}}`;
}
