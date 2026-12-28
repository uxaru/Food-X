/**
 * Log a warning once per process instead of once per request.
 *
 * The "has 0027 been applied?" notices are correct and useful — they explain why
 * a feature is inert — but they fire on every page render. In production that
 * buried the runtime log under dozens of identical lines an hour, which is how
 * a genuine error goes unnoticed. Say it once, loudly, and stay quiet after.
 *
 * The set is deliberately module-scoped: a fresh deploy or restart says it
 * again, so the reminder survives as long as the cause does.
 */
const said = new Set<string>();

export function warnOnce(key: string, ...args: unknown[]): void {
  if (said.has(key)) return;
  said.add(key);
  console.warn(...args);
}

/** Test seam — resets the "already said" memory. */
export function resetWarnOnce(): void {
  said.clear();
}
