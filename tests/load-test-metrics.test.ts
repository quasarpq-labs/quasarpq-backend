import { describe, expect, it } from "vitest";
import { LoadTestMetricsCollector } from "../src/load-test/metrics.js";

describe("load test metrics & logging (#497)", () => {
  it("computes latency buckets, percentiles, RPS, and passing SLOs", () => {
    const collector = new LoadTestMetricsCollector();
    for (let i = 0; i < 100; i += 1) {
      collector.record({
        endpoint: "/health",
        method: "GET",
        status: 200,
        latencyMs: 15 + (i % 40),
        timestampMs: 1_000 + i * 10,
        authenticated: false,
      });
    }

    const snap = collector.snapshot({ maxErrorRate: 0.01, maxP95Ms: 100, minRps: 90 });
    expect(snap.totalRequests).toBe(100);
    expect(snap.succeeded).toBe(100);
    expect(snap.failed).toBe(0);
    expect(snap.achievedRps).toBeGreaterThan(95);
    expect(snap.p95Ms).toBeLessThanOrEqual(55);
    expect(snap.sloPassed).toBe(true);
    expect(snap.sloViolations).toEqual([]);
  });

  it("flags SLO violations when error rate or p95 exceeds budget", () => {
    const collector = new LoadTestMetricsCollector();
    collector.record({
      endpoint: "/api/v1/status",
      method: "GET",
      status: 503,
      latencyMs: 420,
      timestampMs: 1_000,
      authenticated: false,
    });
    collector.record({
      endpoint: "/api/v1/status",
      method: "GET",
      status: 200,
      latencyMs: 20,
      timestampMs: 1_010,
      authenticated: false,
    });

    const snap = collector.snapshot({ maxErrorRate: 0.05, maxP95Ms: 200, minRps: 50 });
    expect(snap.sloPassed).toBe(false);
    expect(snap.sloViolations.length).toBe(2);
    expect(snap.latencyBuckets.le_500ms).toBe(1);
  });

  it("blocks unauthenticated mutating samples and redacts secret log fields", () => {
    const collector = new LoadTestMetricsCollector();
    expect(() =>
      collector.record({
        endpoint: "/api/v1/vaults",
        method: "POST",
        status: 201,
        latencyMs: 12,
        timestampMs: 1_000,
        authenticated: false,
      }),
    ).toThrow("zero unauthenticated state mutations");

    const entry = collector.log("info", "run_started", {
      targetRps: 100,
      authToken: "secret-abc",
      apiKey: "key-xyz",
    });
    expect(entry.fields.authToken).toBe("[REDACTED]");
    expect(entry.fields.apiKey).toBe("[REDACTED]");
    expect(entry.fields.targetRps).toBe(100);
    expect(collector.getLogs().length).toBe(2);
  });
});
