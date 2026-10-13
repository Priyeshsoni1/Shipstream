import { createHash } from 'node:crypto';

/** JSON.stringify with sorted object keys, so semantically equal bodies hash the same. */
export function stableStringify(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  const keys = Object.keys(value)
    .filter((k) => value[k] !== undefined)
    .sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(value[k])}`).join(',')}}`;
}

export function sha256(input) {
  return createHash('sha256').update(input).digest('hex');
}

export const hashRequestBody = (body) => sha256(stableStringify(body ?? {}));
