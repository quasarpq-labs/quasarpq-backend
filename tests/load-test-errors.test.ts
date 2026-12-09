import { describe, expect, it } from "vitest";
import {
  LoadTestError,
  assertAuthorizedMutation,
  classifyHttpStatus,
  normalizeLoadTestError,
  redactSensitiveText,
  summarizeErrorCounts,
} from "../src/load-test/errors.js";

describe("load test error handling (#495)", () => {
  it("blocks unauthenticated state mutations with typed 401 error", () => {
    expect(() => assertAuthorizedMutation("POST", "/api/v1/vaults")).toThrow(LoadTestError);
    try {
      assertAuthorizedMutation("DELETE", "/api/v1/vaults/1", "   ");
    } catch (err) {
      expect(err).toBeInstanceOf(LoadTestError);
      const e = err as LoadTestError;
      expect(e.code).toBe("UNAUTHORIZED_MUTATION");
      expect(e.statusCode).toBe(401);
      expect(e.retryable).toBe(false);
    }
    expect(() => assertAuthorizedMutation("GET", "/health")).not.toThrow();
    expect(() => assertAuthorizedMutation("POST", "/api/v1/vaults", "valid-token")).not.toThrow();
  });

  it("classifies HTTP 401/403, 429, 5xx, and 4xx accurately", () => {
    expect(classifyHttpStatus(401, "POST /vault").code).toBe("AUTH_FAILED");
    expect(classifyHttpStatus(403, "POST /vault").retryable).toBe(false);
    const rl = classifyHttpStatus(429, "GET /health");
    expect(rl.code).toBe("RATE_LIMITED");
    expect(rl.retryable).toBe(true);
    const srv = classifyHttpStatus(503, "GET /health");
    expect(srv.code).toBe("SERVER_ERROR");
    expect(srv.retryable).toBe(true);
    const cli = classifyHttpStatus(400, "GET /health");
    expect(cli.code).toBe("CLIENT_ERROR");
    expect(cli.retryable).toBe(false);
  });

  it("redacts Bearer tokens and API keys from error messages", () => {
    const raw = "Upstream failed with Bearer eyJhbGciOiJIUzI1NiJ9.abc and api_key=supersecret123";
    const safe = redactSensitiveText(raw);
    expect(safe).not.toContain("eyJhbGciOiJIUzI1NiJ9");
    expect(safe).not.toContain("supersecret123");
    expect(safe).toContain("Bearer [REDACTED]");
    expect(safe).toContain("api_key=[REDACTED]");
  });

  it("normalizes AbortError/timeout and network failures and aggregates counts", () => {
    const abortErr = new Error("The operation timed out");
    abortErr.name = "AbortError";
    const netErr = new Error("fetch failed: ECONNRESET");

    const normalized = [
      normalizeLoadTestError(abortErr, "GET /health"),
      normalizeLoadTestError(netErr, "GET /health"),
      classifyHttpStatus(429, "GET /health").toJSON(),
    ];
    expect(normalized[0].code).toBe("TIMEOUT");
    expect(normalized[1].code).toBe("NETWORK_ERROR");
    const counts = summarizeErrorCounts(normalized);
    expect(counts.TIMEOUT).toBe(1);
    expect(counts.NETWORK_ERROR).toBe(1);
    expect(counts.RATE_LIMITED).toBe(1);
  });
});
