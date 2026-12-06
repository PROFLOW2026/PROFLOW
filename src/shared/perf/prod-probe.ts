import 'server-only';

import { AsyncLocalStorage } from 'node:async_hooks';
import { performance } from 'node:perf_hooks';
import { after } from 'next/server';
import { headers } from 'next/headers';
import { REQUEST_PATHNAME_HEADER } from '@/shared/http/request-pathname';

/** Sent only by the two approved measurement navigations. Not a credential. */
const PROBE_HEADER = 'x-pf-probe';
const PROBE_TOKEN = 'pf-probe-7c2e';

export type ProbeRoute = 'dashboard' | 'project';

type QueryMark = {
  readonly id: string;
  readonly op: string;
  readonly fn: string;
  readonly ms: number;
  readonly rows: number | null;
  readonly t0: number;
  readonly t1: number;
};

export type ProbeTxMark = {
  acquireMs: number;
  setupMs: number;
  workMs: number;
  commitMs: number;
  workT0: number;
  workT1: number;
};

type OrgMark = { readonly ms: number; readonly memo: boolean };

type ProbeStore = {
  readonly route: ProbeRoute;
  readonly t0: number;
  authProviderMs: number;
  sessionDbMs: number;
  authMs: number;
  readonly org: OrgMark[];
  readonly txs: ProbeTxMark[];
  readonly queries: QueryMark[];
  unwrapMiss: number;
  scheduled: boolean;
  emitted: boolean;
};

const storage = new AsyncLocalStorage<ProbeStore>();
const stores = new Map<string, ProbeStore>();

type UnsafeClient = {
  unsafe: (
    query: string,
    parameters?: unknown[],
    queryOptions?: unknown,
  ) => Promise<unknown> & { values?: (...args: unknown[]) => Promise<unknown> };
};

const wrappedClients = new WeakSet<object>();

export function probeStore(): ProbeStore | null {
  return storage.getStore() ?? null;
}

/** Finds the store for this HTTP request even when async context did not cross a component boundary. */
export async function probeForRequest(): Promise<ProbeStore | null> {
  const current = storage.getStore();
  if (current) return current;
  try {
    const headerList = await headers();
    if (headerList.get(PROBE_HEADER) !== PROBE_TOKEN) return null;
    const route = routeOf(headerList.get(REQUEST_PATHNAME_HEADER) ?? '');
    if (!route) return null;
    return stores.get(route) ?? null;
  } catch {
    return null;
  }
}

/** Re-enter the probe after a driver await that may have dropped async context. */
export function runInProbe<T>(store: ProbeStore | null, fn: () => Promise<T>): Promise<T> {
  if (!store) return fn();
  return storage.run(store, fn);
}

export function routeOf(pathname: string): ProbeRoute | null {
  const path = pathname.split('?')[0] ?? '';
  if (/^\/[^/]+\/?$/.test(path)) return 'dashboard';
  if (/^\/[^/]+\/projects\/[0-9a-f-]{36}\/?$/.test(path)) return 'project';
  return null;
}

export async function armProbeFromRequest(): Promise<void> {
  if (storage.getStore()) return;
  let headerList: Awaited<ReturnType<typeof headers>>;
  try {
    headerList = await headers();
  } catch {
    return;
  }
  if (headerList.get(PROBE_HEADER) !== PROBE_TOKEN) return;
  const route = routeOf(headerList.get(REQUEST_PATHNAME_HEADER) ?? '');
  if (!route) return;
  const id = route;
  let store = stores.get(id);
  if (!store) {
    store = {
      route,
      t0: performance.now(),
      authProviderMs: 0,
      sessionDbMs: 0,
      authMs: 0,
      org: [],
      txs: [],
      queries: [],
      unwrapMiss: 0,
      scheduled: false,
      emitted: false,
    };
    stores.set(id, store);
    if (stores.size > 8) {
      const oldest = stores.keys().next().value;
      if (oldest) stores.delete(oldest);
    }
  }
  if (!store.scheduled) {
    store.scheduled = true;
    const captured = store;
    after(() => {
      emitProbe(captured);
    });
  }
  storage.enterWith(store);
}

export function noteOrgAuthz(ms: number, memo: boolean, store: ProbeStore | null = probeStore()): void {
  store?.org.push({ ms, memo });
}

export function closeTx(mark: ProbeTxMark | null, elapsedMs: number): void {
  if (!mark) return;
  mark.commitMs = Math.max(0, elapsedMs - mark.acquireMs - mark.setupMs - mark.workMs);
}

export function openTx(acquireMs: number): ProbeTxMark | null {
  const store = probeStore();
  if (!store) return null;
  const tx: ProbeTxMark = { acquireMs, setupMs: 0, workMs: 0, commitMs: 0, workT0: 0, workT1: 0 };
  store.txs.push(tx);
  return tx;
}

export function markUnwrapMiss(): void {
  const store = probeStore();
  if (store) store.unwrapMiss += 1;
}

export function wrapTxClient(tx: object): void {
  const client = (
    tx as { session?: { client?: UnsafeClient } }
  ).session?.client;
  if (!client || typeof client.unsafe !== 'function') {
    markUnwrapMiss();
    return;
  }
  if (wrappedClients.has(client)) return;
  wrappedClients.add(client);
  const original = client.unsafe.bind(client);
  client.unsafe = (query, parameters, queryOptions) => {
    const pending = original(query, parameters, queryOptions);
    const store = probeStore();
    if (!store) return pending;
    return traceQuery(store, String(query), pending);
  };
}

function traceQuery(
  store: ProbeStore,
  sqlText: string,
  pending: Promise<unknown> & { values?: (...args: unknown[]) => Promise<unknown> },
): Promise<unknown> & { values?: (...args: unknown[]) => Promise<unknown> } {
  if (store.queries.length >= 400) return pending;
  let recorded = false;
  const fn = callerFn();
  const op = opTag(sqlText);
  const id = qid(sqlText);
  const t0 = performance.now();
  const save = (result: unknown, started: number) => {
    if (recorded) return result;
    recorded = true;
    const t1 = performance.now();
    store.queries.push({
      id,
      op,
      fn,
      ms: Math.max(0, Math.round(t1 - started)),
      rows: rowCount(result),
      t0: started,
      t1,
    });
    return result;
  };
  const wrapped = pending.then(
    (result) => save(result, t0),
    (error: unknown) => {
      save(null, t0);
      throw error;
    },
  ) as Promise<unknown> & { values?: (...args: unknown[]) => Promise<unknown> };
  if (typeof pending.values === 'function') {
    const values = pending.values.bind(pending);
    wrapped.values = (...args: unknown[]) => {
      const started = performance.now();
      return values(...args).then(
        (rows) => save(rows, started),
        (error: unknown) => {
          save(null, started);
          throw error;
        },
      );
    };
  }
  return wrapped;
}

function emitProbe(store: ProbeStore): void {
  if (store.emitted) return;
  store.emitted = true;
  const totalMs = Math.max(0, Math.round(performance.now() - store.t0));
  const querySumMs = store.queries.reduce((sum, query) => sum + query.ms, 0);
  const queryUnionMs = unionMs(store.queries);
  const txAcquireMs = store.txs.reduce((sum, tx) => sum + tx.acquireMs, 0);
  const txCommitMs = store.txs.reduce((sum, tx) => sum + tx.commitMs, 0);
  const txSetupMs = store.txs.reduce((sum, tx) => sum + tx.setupMs, 0);
  const txWorkMs = store.txs.reduce((sum, tx) => sum + tx.workMs, 0);
  const workQueryMs = store.txs.reduce((sum, tx) => {
    return (
      sum +
      unionMs(store.queries.filter((query) => query.t0 >= tx.workT0 && query.t0 <= tx.workT1))
    );
  }, 0);
  const serverJsMs = Math.max(0, txWorkMs - workQueryMs);
  const lastT = store.queries.reduce((max, query) => Math.max(max, query.t1), store.t0);
  const renderMs = Math.max(0, Math.round(store.t0 + totalMs - lastT));
  const orgMs = store.org.reduce((sum, mark) => sum + mark.ms, 0);
  const orgMisses = store.org.filter((mark) => !mark.memo).length;
  const setupQueries = store.queries.filter(
    (query) => query.op === 'select:set_config' || query.op === 'set:role',
  );
  const rttMs =
    setupQueries.length > 0
      ? Math.min(...setupQueries.map((query) => query.ms))
      : null;
  const slow = [...store.queries].sort((a, b) => b.ms - a.ms).slice(0, 10);
  const byFn = new Map<string, { n: number; ms: number }>();
  for (const query of store.queries) {
    const hit = byFn.get(query.fn) ?? { n: 0, ms: 0 };
    byFn.set(query.fn, { n: hit.n + 1, ms: hit.ms + query.ms });
  }
  const functions = [...byFn.entries()]
    .map(([fn, stats]) => ({ fn, n: stats.n, ms: stats.ms }))
    .sort((a, b) => b.ms - a.ms)
    .slice(0, 12);
  const txOverlap = txRangesOverlap(store.txs, store.queries);
  console.log(
    `PF_PROBE ${JSON.stringify({
      v: 1,
      route: store.route,
      region: process.env.VERCEL_REGION ?? '',
      totalMs,
      authProviderMs: store.authProviderMs,
      sessionDbMs: store.sessionDbMs,
      authMs: store.authMs,
      orgMs,
      orgCalls: store.org.length,
      orgMisses,
      txN: store.txs.length,
      txAcquireMs,
      txSetupMs,
      txWorkMs,
      txCommitMs,
      txOverlap,
      queryN: store.queries.length,
      querySumMs,
      queryUnionMs,
      serverJsMs,
      renderMs,
      rttMs,
      unwrapMiss: store.unwrapMiss,
      txs: store.txs.map((tx) => ({
        acquireMs: tx.acquireMs,
        setupMs: tx.setupMs,
        workMs: tx.workMs,
        commitMs: tx.commitMs,
      })),
      top: slow.map((query) => ({
        id: query.id,
        op: query.op,
        fn: query.fn,
        ms: query.ms,
        rows: query.rows,
      })),
      fns: functions,
    })}`,
  );
  for (const [key, value] of stores) {
    if (value === store) stores.delete(key);
  }
}

function txRangesOverlap(txs: readonly ProbeTxMark[], queries: readonly QueryMark[]): boolean {
  if (txs.length < 2) return false;
  const ranges = txs
    .map((tx) => {
      const inside = queries.filter((query) => query.t0 >= tx.workT0 && query.t0 <= tx.workT1);
      if (inside.length === 0) return null;
      return {
        t0: Math.min(...inside.map((query) => query.t0)),
        t1: Math.max(...inside.map((query) => query.t1)),
      };
    })
    .filter((range): range is { t0: number; t1: number } => range !== null)
    .sort((a, b) => a.t0 - b.t0);
  for (let index = 1; index < ranges.length; index += 1) {
    if (ranges[index]!.t0 < ranges[index - 1]!.t1) return true;
  }
  return false;
}

function unionMs(queries: readonly { t0: number; t1: number }[]): number {
  if (queries.length === 0) return 0;
  const sorted = [...queries].sort((a, b) => a.t0 - b.t0);
  let total = 0;
  let start = sorted[0]!.t0;
  let end = sorted[0]!.t1;
  for (const query of sorted.slice(1)) {
    if (query.t0 > end) {
      total += end - start;
      start = query.t0;
      end = query.t1;
    } else if (query.t1 > end) {
      end = query.t1;
    }
  }
  total += end - start;
  return Math.max(0, Math.round(total));
}

function rowCount(result: unknown): number | null {
  if (Array.isArray(result)) return result.length;
  if (result && typeof result === 'object' && 'count' in result) {
    const count = (result as { count?: unknown }).count;
    if (typeof count === 'number') return count;
  }
  return null;
}

function opTag(sqlText: string): string {
  const compact = sqlText.replace(/\s+/g, ' ').trim().toLowerCase();
  if (compact.startsWith('select set_config')) return 'select:set_config';
  if (compact.startsWith('set ')) return 'set:role';
  const verb = compact.slice(0, compact.indexOf(' ')) || 'stmt';
  const table =
    compact.match(/\bfrom\s+"?([a-z0-9_]+)"?/)?.[1] ??
    compact.match(/\binto\s+"?([a-z0-9_]+)"?/)?.[1] ??
    compact.match(/\bupdate\s+"?([a-z0-9_]+)"?/)?.[1] ??
    'unknown';
  return `${verb}:${table}`;
}

function qid(sqlText: string): string {
  const norm = sqlText
    .replace(/'(?:''|[^'])*'/g, '?')
    .replace(/\$\d+/g, '?')
    .replace(/\b\d+\b/g, '?')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
  let hash = 2166136261;
  for (let index = 0; index < norm.length; index += 1) {
    hash ^= norm.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16).padStart(8, '0').slice(0, 8);
}

function callerFn(): string {
  const previous = Error.stackTraceLimit;
  Error.stackTraceLimit = 25;
  const stack = new Error().stack ?? '';
  Error.stackTraceLimit = previous;
  for (const line of stack.split('\n')) {
    if (!line.includes('/src/') && !line.includes('\\src\\')) continue;
    if (line.includes('prod-probe') || line.includes('/db/client') || line.includes('\\db\\client')) {
      continue;
    }
    const fnMatch = line.match(/at (?:async )?([^\s(]+)/);
    const fileMatch = line.match(/([^/\\]+)\.(?:ts|tsx|js)/);
    const raw = fnMatch?.[1] ?? 'fn';
    const name = raw.includes('.') ? (raw.split('.').pop() ?? raw) : raw;
    if (name === '<anonymous>' || name.startsWith('Object')) continue;
    return `${fileMatch?.[1] ?? 'mod'}:${name}`.slice(0, 90);
  }
  return 'unknown';
}
