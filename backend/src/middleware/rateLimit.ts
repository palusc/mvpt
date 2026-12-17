/** Tiny in-memory limiter for guessable secrets (shared password, profile PINs): after `max`
 * failures within `windowMs` the key is locked until the window passes. Per-process only. */
const failures = new Map<string, { count: number; first: number }>();

export function isLocked(key: string, max = 5, windowMs = 60_000): boolean {
  const entry = failures.get(key);
  if (!entry) return false;
  if (Date.now() - entry.first > windowMs) {
    failures.delete(key);
    return false;
  }
  return entry.count >= max;
}

export function recordFailure(key: string): void {
  const entry = failures.get(key);
  if (!entry || Date.now() - entry.first > 60_000) failures.set(key, { count: 1, first: Date.now() });
  else entry.count++;
}

export function clearFailures(key: string): void {
  failures.delete(key);
}
