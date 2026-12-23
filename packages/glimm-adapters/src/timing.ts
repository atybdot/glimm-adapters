// Shared commit timing for the masked and covered sweep paths.

/** Default time a route commit may take before the adapter stops waiting. */
export const COMMIT_TIMEOUT_MS = 8000;

/** Smallest snapshot or curtain window a caller can request. */
export const MIN_COMMIT_WINDOW_MS = 200;

/**
 * Resolve a caller-provided commit window. Defaults to 8 seconds, clamps
 * anything shorter than 200 ms, and keeps Infinity as "wait indefinitely".
 */
export function resolveCommitWindow(ms?: number): number {
  if (typeof ms !== "number" || Number.isNaN(ms)) return COMMIT_TIMEOUT_MS;
  if (ms === Infinity) return Infinity;
  return Math.max(MIN_COMMIT_WINDOW_MS, ms);
}

/**
 * Total time before a hung navigation is abandoned. The 8 second floor stays
 * in place for shorter snapshot windows so a route that misses the window can
 * still commit and play the fallback band. Infinity removes the cap.
 */
export function resolveCommitDeadline(windowMs: number): number {
  if (windowMs === Infinity) return Infinity;
  return Math.max(COMMIT_TIMEOUT_MS, windowMs);
}

/** Time left after the snapshot or curtain window before giving up. */
export function resolveLateCommitBudget(windowMs: number): number {
  const deadline = resolveCommitDeadline(windowMs);
  if (deadline === Infinity) return Infinity;
  return Math.max(0, deadline - windowMs);
}
