export interface LoadTestTarget {
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  path: string;
  body?: string;
  headers?: Record<string, string>;
  requiresAuth?: boolean;
}

export interface LoadTestRunOptions {
  baseUrl: string;
  targetRps: number;
  totalRequests: number;
  maxConcurrency: number;
  timeoutMs?: number;
  authToken?: string;
  allowMutating?: boolean;
  targets: LoadTestTarget[];
  fetcher?: (url: string, init: RequestInit) => Promise<{ status: number }>;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

export interface LoadTestSummary {
  totalRequests: number;
  succeeded: number;
  failed: number;
  errorRate: number;
  elapsedMs: number;
  achievedRps: number;
  latencyMs: {
    min: number;
    p50: number;
    p95: number;
    p99: number;
    max: number;
  };
  statusCounts: Record<number, number>;
}

export function percentile(sortedValues: ReadonlyArray<number>, p: number): number {
  if (sortedValues.length === 0) return 0;
  const idx = Math.min(
    sortedValues.length - 1,
    Math.max(0, Math.ceil((p / 100) * sortedValues.length) - 1),
  );
  return sortedValues[idx];
}

export function validateRunSafety(options: LoadTestRunOptions): void {
  if (options.targetRps <= 0 || !Number.isFinite(options.targetRps)) {
    throw new Error("targetRps must be a positive finite number");
  }
  if (options.totalRequests <= 0 || !Number.isInteger(options.totalRequests)) {
    throw new Error("totalRequests must be a positive integer");
  }
  if (options.maxConcurrency <= 0 || !Number.isInteger(options.maxConcurrency)) {
    throw new Error("maxConcurrency must be a positive integer");
  }
  if (options.targets.length === 0) {
    throw new Error("At least one target endpoint is required");
  }
  const hasMutating = options.targets.some((t) => t.method !== "GET");
  if (hasMutating && !options.allowMutating) {
    throw new Error("Mutating endpoints are disabled unless allowMutating=true");
  }
  const needsAuth = hasMutating || options.targets.some((t) => t.requiresAuth);
  if (needsAuth && (!options.authToken || options.authToken.trim().length === 0)) {
    throw new Error(
      "authToken is required for authenticated or mutating endpoints (zero unauthenticated state mutations)",
    );
  }
}

export async function runLoadTest(options: LoadTestRunOptions): Promise<LoadTestSummary> {
  validateRunSafety(options);

  const fetcher =
    options.fetcher ??
    (async (url: string, init: RequestInit) => {
      const resp = await fetch(url, init);
      return { status: resp.status };
    });
  const now = options.now ?? (() => Date.now());
  const sleep =
    options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));

  const baseUrl = options.baseUrl.replace(/\/+$/, "");
  const intervalMs = 1_000 / options.targetRps;
  const latencies: number[] = [];
  const statusCounts: Record<number, number> = {};
  let succeeded = 0;
  let failed = 0;
  let inFlight = 0;
  let nextIndex = 0;

  const startWall = now();

  const executeOne = async (idx: number): Promise<void> => {
    const target = options.targets[idx % options.targets.length];
    const headers: Record<string, string> = { ...(target.headers ?? {}) };
    if (options.authToken) {
      headers.Authorization = `Bearer ${options.authToken}`;
    }
    const reqStart = now();
    try {
      const res = await fetcher(`${baseUrl}${target.path}`, {
        method: target.method,
        headers,
        ...(target.body !== undefined ? { body: target.body } : {}),
      });
      statusCounts[res.status] = (statusCounts[res.status] ?? 0) + 1;
      if (res.status >= 200 && res.status < 400) {
        succeeded += 1;
      } else {
        failed += 1;
      }
    } catch {
      failed += 1;
    } finally {
      latencies.push(Math.max(0, now() - reqStart));
    }
  };

  const pending = new Set<Promise<void>>();

  while (nextIndex < options.totalRequests) {
    while (inFlight >= options.maxConcurrency && pending.size > 0) {
      await Promise.race(pending);
    }

    const scheduledAt = startWall + nextIndex * intervalMs;
    const waitMs = scheduledAt - now();
    if (waitMs > 0) {
      await sleep(waitMs);
    }

    const current = nextIndex++;
    inFlight += 1;
    const p = executeOne(current).finally(() => {
      inFlight -= 1;
      pending.delete(p);
    });
    pending.add(p);
  }

  await Promise.all(pending);

  const elapsedMs = Math.max(1, now() - startWall);
  const sorted = [...latencies].sort((a, b) => a - b);

  return {
    totalRequests: options.totalRequests,
    succeeded,
    failed,
    errorRate: failed / options.totalRequests,
    elapsedMs,
    achievedRps: (options.totalRequests / elapsedMs) * 1_000,
    latencyMs: {
      min: sorted[0] ?? 0,
      p50: percentile(sorted, 50),
      p95: percentile(sorted, 95),
      p99: percentile(sorted, 99),
      max: sorted[sorted.length - 1] ?? 0,
    },
    statusCounts,
  };
}
