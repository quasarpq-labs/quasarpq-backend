import { describe, expect, it } from "vitest";
import {
  formatCliReport,
  formatLoadTestCliUsage,
  parseLoadTestCliArgs,
  redactCliArgs,
} from "../src/load-test/cli.js";

describe("load test CLI helper (#498)", () => {
  it("parses default read-only 100 req/s flags cleanly", () => {
    const parsed = parseLoadTestCliArgs([]);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.args.rps).toBe(100);
    expect(parsed.args.durationSec).toBe(30);
    expect(parsed.args.allowMutating).toBe(false);
    expect(parsed.args.help).toBe(false);
  });

  it("rejects --allow-mutating without --auth-token", () => {
    const parsed = parseLoadTestCliArgs(["--allow-mutating"]);
    expect(parsed.ok).toBe(false);
    if (parsed.ok) return;
    expect(parsed.exitCode).toBe(2);
    expect(parsed.error).toContain("zero unauthenticated state mutations");
  });

  it("parses valid flags and redacts auth tokens in diagnostic output", () => {
    const parsed = parseLoadTestCliArgs([
      "--base-url",
      "https://api.quasarpq.example",
      "--rps",
      "150",
      "--duration",
      "15",
      "--concurrency",
      "40",
      "--allow-mutating",
      "--auth-token",
      "super-secret-token",
      "--json",
    ]);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const safe = redactCliArgs(parsed.args);
    expect(safe.authToken).toBe("[REDACTED]");
    expect(JSON.stringify(safe)).not.toContain("super-secret-token");
  });

  it("handles --help, unknown flags, and summary formatting", () => {
    const helpRes = parseLoadTestCliArgs(["--help"]);
    expect(helpRes.ok && helpRes.args.help).toBe(true);
    expect(formatLoadTestCliUsage()).toContain("--rps <n>");

    const bad = parseLoadTestCliArgs(["--unknown"]);
    expect(bad.ok).toBe(false);

    const report = formatCliReport({
      totalRequests: 1000,
      succeeded: 995,
      failed: 5,
      achievedRps: 100.4,
      p50Ms: 12,
      p95Ms: 42,
      p99Ms: 85,
    });
    expect(report).toContain("0.50% error");
    expect(report).toContain("100.4 req/s");
    expect(report).toContain("p95=42ms");
  });
});
