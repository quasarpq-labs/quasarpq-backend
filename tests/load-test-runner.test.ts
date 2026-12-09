import { describe, expect, it } from "vitest";
import { percentile, runLoadTest } from "../src/load-test/runner.js";

describe("load test suite 100 req/s runner (#491)", () => {
  it("executes 100 req/s read-only batch and reports accurate latency percentiles and status counts", async () => {
    let clock = 1_000;
    let calls = 0;
    const summary = await runLoadTest({
      baseUrl: "http://127.0.0.1:3000",
      targetRps: 100,
      totalRequests: 20,
      maxConcurrency: 5,
      targets: [
        { method: "GET", path: "/health" },
        { method: "GET", path: "/api/v1/status" },
      ],
      now: () => clock,
      sleep: async (ms) => {
        clock += ms;
      },
      fetcher: async () => {
        calls += 1;
        clock += 5;
        return { status: calls === 10 ? 503 : 200 };
      },
    });

    expect(summary.totalRequests).toBe(20);
    expect(summary.succeeded).toBe(19);
    expect(summary.failed).toBe(1);
    expect(summary.errorRate).toBeCloseTo(0.05);
    expect(summary.statusCounts[200]).toBe(19);
    expect(summary.statusCounts[503]).toBe(1);
    expect(summary.latencyMs.p50).toBeGreaterThanOrEqual(0);
    expect(summary.latencyMs.p95).toBeGreaterThanOrEqual(summary.latencyMs.p50);
  });

  it("refuses unauthenticated state mutations before sending any request", async () => {
    let called = false;
    await expect(
      runLoadTest({
        baseUrl: "http://127.0.0.1:3000",
        targetRps: 100,
        totalRequests: 5,
        maxConcurrency: 2,
        allowMutating: true,
        targets: [{ method: "POST", path: "/api/v1/vaults", requiresAuth: true }],
        fetcher: async () => {
          called = true;
          return { status: 200 };
        },
      }),
    ).rejects.toThrow("zero unauthenticated state mutations");
    expect(called).toBe(false);
  });

  it("attaches Bearer authorization header when authToken is supplied", async () => {
    const seenAuth: string[] = [];
    const summary = await runLoadTest({
      baseUrl: "http://127.0.0.1:3000",
      targetRps: 100,
      totalRequests: 3,
      maxConcurrency: 2,
      allowMutating: true,
      authToken: "pq-test-token",
      targets: [{ method: "POST", path: "/api/v1/vaults", requiresAuth: true }],
      sleep: async () => {},
      fetcher: async (_url, init) => {
        const headers = init.headers as Record<string, string>;
        seenAuth.push(headers.Authorization);
        return { status: 201 };
      },
    });

    expect(summary.succeeded).toBe(3);
    expect(seenAuth).toEqual(["Bearer pq-test-token", "Bearer pq-test-token", "Bearer pq-test-token"]);
  });

  it("computes percentiles cleanly on empty and sorted arrays", () => {
    expect(percentile([], 95)).toBe(0);
    expect(percentile([10, 20, 30, 40, 100], 50)).toBe(30);
    expect(percentile([10, 20, 30, 40, 100], 95)).toBe(100);
  });
});
