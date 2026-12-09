export interface RequestMetricSample {
  endpoint: string;
  method: string;
  status: number;
  latencyMs: number;
  timestampMs: number;
  authenticated: boolean;
}

export interface SloThresholds {
  maxErrorRate: number;
  maxP95Ms: number;
  minRps: number;
}

export interface LoadTestMetricsSnapshot {
  totalRequests: number;
  succeeded: number;
  failed: number;
  errorRate: number;
  achievedRps: number;
  p50Ms: number;
  p95Ms: number;
  p99Ms: number;
  latencyBuckets: Record<string, number>;
  statusCounts: Record<number, number>;
  sloPassed: boolean;
  sloViolations: string[];
}

export interface StructuredLogEvent {
  ts: string;
  level: "info" | "warn" | "error";
  event: string;
  fields: Record<string, string | number | boolean>;
}

const DEFAULT_BUCKETS_MS = [10, 25, 50, 100, 250, 500, 1000] as const;
const SENSITIVE_KEY_RE = /(token|secret|password|authorization|cookie|api[_-]?key)/i;

export class LoadTestMetricsCollector {
  private readonly samples: RequestMetricSample[] = [];
  private readonly logs: StructuredLogEvent[] = [];

  record(sample: RequestMetricSample): void {
    const isMutating = sample.method.toUpperCase() !== "GET" && sample.method.toUpperCase() !== "HEAD";
    if (isMutating && !sample.authenticated) {
      this.log("error", "unauthenticated_mutation_blocked", {
        method: sample.method.toUpperCase(),
        endpoint: sample.endpoint,
      });
      throw new Error("Refused to record unauthenticated mutating request (zero unauthenticated state mutations)");
    }
    this.samples.push(sample);
  }

  log(
    level: StructuredLogEvent["level"],
    event: string,
    fields: Record<string, unknown> = {},
    nowIso: string = new Date().toISOString(),
  ): StructuredLogEvent {
    const safeFields: Record<string, string | number | boolean> = {};
    for (const [key, value] of Object.entries(fields)) {
      if (SENSITIVE_KEY_RE.test(key)) {
        safeFields[key] = "[REDACTED]";
      } else if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
        safeFields[key] = value;
      } else if (value !== undefined && value !== null) {
        safeFields[key] = String(value);
      }
    }
    const entry: StructuredLogEvent = { ts: nowIso, level, event, fields: safeFields };
    this.logs.push(entry);
    return entry;
  }

  getLogs(): ReadonlyArray<StructuredLogEvent> {
    return this.logs;
  }

  snapshot(slo: SloThresholds = { maxErrorRate: 0.01, maxP95Ms: 250, minRps: 100 }): LoadTestMetricsSnapshot {
    const total = this.samples.length;
    const statusCounts: Record<number, number> = {};
    const latencies: number[] = [];
    let succeeded = 0;
    let failed = 0;
    let minTs = Number.POSITIVE_INFINITY;
    let maxTs = Number.NEGATIVE_INFINITY;

    const latencyBuckets: Record<string, number> = {};
    for (const b of DEFAULT_BUCKETS_MS) {
      latencyBuckets[`le_${b}ms`] = 0;
    }
    latencyBuckets.le_inf = 0;

    for (const s of this.samples) {
      statusCounts[s.status] = (statusCounts[s.status] ?? 0) + 1;
      latencies.push(s.latencyMs);
      if (s.status >= 200 && s.status < 400) {
        succeeded += 1;
      } else {
        failed += 1;
      }
      if (s.timestampMs < minTs) minTs = s.timestampMs;
      if (s.timestampMs > maxTs) maxTs = s.timestampMs;

      let placed = false;
      for (const b of DEFAULT_BUCKETS_MS) {
        if (s.latencyMs <= b) {
          latencyBuckets[`le_${b}ms`] += 1;
          placed = true;
          break;
        }
      }
      if (!placed) {
        latencyBuckets.le_inf += 1;
      }
    }

    latencies.sort((a, b) => a - b);
    const pct = (p: number): number => {
      if (latencies.length === 0) return 0;
      const idx = Math.min(latencies.length - 1, Math.max(0, Math.ceil((p / 100) * latencies.length) - 1));
      return latencies[idx];
    };

    const windowMs = total > 1 ? Math.max(1, maxTs - minTs) : 1_000;
    const achievedRps = total === 0 ? 0 : (total / windowMs) * 1_000;
    const errorRate = total === 0 ? 0 : failed / total;
    const p50Ms = pct(50);
    const p95Ms = pct(95);
    const p99Ms = pct(99);

    const sloViolations: string[] = [];
    if (errorRate > slo.maxErrorRate) {
      sloViolations.push(`errorRate ${(errorRate * 100).toFixed(2)}% > ${(slo.maxErrorRate * 100).toFixed(2)}%`);
    }
    if (p95Ms > slo.maxP95Ms) {
      sloViolations.push(`p95 ${p95Ms}ms > ${slo.maxP95Ms}ms`);
    }
    if (total > 0 && achievedRps < slo.minRps) {
      sloViolations.push(`achievedRps ${achievedRps.toFixed(1)} < ${slo.minRps}`);
    }

    return {
      totalRequests: total,
      succeeded,
      failed,
      errorRate,
      achievedRps,
      p50Ms,
      p95Ms,
      p99Ms,
      latencyBuckets,
      statusCounts,
      sloPassed: sloViolations.length === 0,
      sloViolations,
    };
  }
}
