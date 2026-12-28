/**
 * Per-request query timing for the admin panel.
 *
 * Why this exists: admin pages were taking 12–15s and there was no way to tell
 * which query was responsible without guessing. Worse, the numbers that matter
 * are the PRODUCTION ones — a laptop's latency to Supabase says nothing about
 * Hostinger's. So this records two clocks per query:
 *
 *   ms      what the app waited (network + queue + database)
 *   srv     `x-envoy-upstream-service-time` — what Supabase itself spent
 *
 * `ms - srv` is the round-trip overhead between the app server and Supabase.
 * That single number decides whether a sub-1s page budget is comfortable or
 * impossible, and it can only be measured from the deployed server.
 *
 * Instrumentation sits on `fetch` rather than on the query builder so it covers
 * `.from()`, `.rpc()`, and storage calls without any of them knowing about it.
 */
import * as React from "react";

export type QueryStat = {
  /** `orders`, `payments`, or `rpc:campaign_summaries`. */
  target: string;
  /** Client-observed duration, ms. */
  ms: number;
  /** Supabase-reported service time, ms. Null when the header is absent. */
  serverMs: number | null;
  /** Rows returned, from `content-range`. Null when not a ranged read. */
  rows: number | null;
  bytes: number | null;
  status: number;
};

export type RequestStats = {
  queries: QueryStat[];
  startedAt: number;
};

const newStats = (): RequestStats => ({ queries: [], startedAt: Date.now() });

/**
 * Per-request accumulator. React's `cache()` is scoped to a single render pass,
 * so the layout and the page it wraps share one instance — exactly the grouping
 * we want, with no AsyncLocalStorage plumbing.
 *
 * `cache` only exists under the react-server condition, so it is absent in unit
 * tests and standalone scripts (`scripts/import-customers.mjs`) that import the
 * Supabase client. There we hand back a throwaway object per call: `record()`
 * still writes somewhere valid and nothing accumulates, so a long-running script
 * can't leak. Only the per-request grouping is lost, and nothing outside a
 * render reads it anyway.
 */
export const requestStats: () => RequestStats =
  typeof React.cache === "function" ? React.cache(newStats) : newStats;

/** Per-query lines are noisy; the one-line summary is always worth having. */
const VERBOSE = process.env.DEBUG_DB_TIMING === "1";

/** Renders slower than this get flagged in the summary. */
const BUDGET_MS = 1000;

function targetOf(url: string): string {
  try {
    const path = new URL(url).pathname;
    const m = path.match(/\/rest\/v1\/(?:rpc\/)?([^/?]+)/);
    if (!m) return path;
    return path.includes("/rpc/") ? `rpc:${m[1]}` : m[1];
  } catch {
    return "unknown";
  }
}

/** `0-49/7991` → 50 rows on this page. An empty range yields 0. */
function rowsOf(contentRange: string | null): number | null {
  if (!contentRange) return null;
  const [range] = contentRange.split("/");
  if (!range || range === "*") return 0;
  const [lo, hi] = range.split("-").map(Number);
  if (Number.isNaN(lo) || Number.isNaN(hi)) return null;
  return hi - lo + 1;
}

function record(stat: QueryStat): void {
  try {
    requestStats().queries.push(stat);
  } catch {
    // `cache()` throws outside a request scope (scripts, module init). Timing is
    // never worth breaking a query over.
  }
  if (VERBOSE) {
    const srv = stat.serverMs == null ? "?" : `${stat.serverMs}`;
    const rows = stat.rows == null ? "-" : `${stat.rows}`;
    const kb = stat.bytes == null ? "-" : `${Math.round(stat.bytes / 1024)}kB`;
    console.log(
      `[db] ${stat.target.padEnd(18)} ${String(stat.ms).padStart(5)}ms  srv=${srv}ms  rows=${rows}  ${kb}`,
    );
  }
}

/**
 * `fetch` replacement handed to the Supabase client. Reads timing off response
 * HEADERS only — never touches the body, so it can't consume the stream or hold
 * a second copy of a large payload in memory.
 */
export function timedFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const started = Date.now();
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  return fetch(input, init).then(
    (res) => {
      const srv = res.headers.get("x-envoy-upstream-service-time");
      record({
        target: targetOf(url),
        ms: Date.now() - started,
        serverMs: srv == null ? null : Number(srv),
        rows: rowsOf(res.headers.get("content-range")),
        bytes: Number(res.headers.get("content-length")) || null,
        status: res.status,
      });
      return res;
    },
    (err) => {
      record({
        target: targetOf(url),
        ms: Date.now() - started,
        serverMs: null,
        rows: null,
        bytes: null,
        status: 0,
      });
      throw err;
    },
  );
}

/**
 * One line per admin render. Call from `after()` so it never delays the response.
 *
 * `net=` is the headline number: total client ms minus total Supabase ms, i.e.
 * how much of the page's wait was pure app-server-to-Supabase round-trip.
 */
export function logRequestSummary(label: string): void {
  let stats: RequestStats;
  try {
    stats = requestStats();
  } catch {
    return;
  }
  const { queries } = stats;
  if (queries.length === 0) return;

  const totalMs = queries.reduce((s, q) => s + q.ms, 0);
  const serverMs = queries.reduce((s, q) => s + (q.serverMs ?? 0), 0);
  const rows = queries.reduce((s, q) => s + (q.rows ?? 0), 0);
  const bytes = queries.reduce((s, q) => s + (q.bytes ?? 0), 0);
  const wall = Date.now() - stats.startedAt;

  // Queries run concurrently, so summed ms exceeds wall time — `wall` is what
  // the user actually waited and is the number judged against the budget.
  const over = wall > BUDGET_MS ? "  ⚠ OVER BUDGET" : "";
  const slowest = queries.reduce((a, b) => (b.ms > a.ms ? b : a));
  // Supabase responds chunked, so content-length is usually absent — report the
  // size only when it's real rather than printing a misleading 0kB.
  const size = bytes > 0 ? ` ${Math.round(bytes / 1024)}kB` : "";

  console.log(
    `[db] ${label} — wall=${wall}ms queries=${queries.length} rows=${rows}${size} ` +
      `sum=${totalMs}ms srv=${serverMs}ms net=${totalMs - serverMs}ms ` +
      `slowest=${slowest.target}:${slowest.ms}ms${over}`,
  );
}
