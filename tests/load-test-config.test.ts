import { describe, expect, it } from "vitest";
import {
  DEFAULT_DURATION_SEC,
  DEFAULT_TARGET_RPS,
  parseLoadTestEnv,
  validateLoadTestConfig,
} from "../src/load-test/config.js";

describe("load test config schema & env validation (#492)", () => {
  it("parses default read-only 100 req/s config from empty env", () => {
    const res = parseLoadTestEnv({});
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.config.baseUrl).toBe("http://127.0.0.1:3000");
    expect(res.config.targetRps).toBe(DEFAULT_TARGET_RPS);
    expect(res.config.durationSec).toBe(DEFAULT_DURATION_SEC);
    expect(res.config.allowMutating).toBe(false);
    expect(res.config.endpoints.every((e) => e.method === "GET")).toBe(true);
  });

  it("coerces valid numeric and boolean environment overrides", () => {
    const res = parseLoadTestEnv({
      LOAD_TEST_BASE_URL: "https://staging.quasarpq.example",
      LOAD_TEST_TARGET_RPS: "250",
      LOAD_TEST_DURATION_SEC: "60",
      LOAD_TEST_MAX_CONCURRENCY: "80",
      LOAD_TEST_TIMEOUT_MS: "3000",
      LOAD_TEST_MAX_ERROR_RATE: "0.02",
      LOAD_TEST_P95_BUDGET_MS: "180",
      LOAD_TEST_ALLOW_MUTATING: "true",
      LOAD_TEST_AUTH_TOKEN: "secret-bearer-token",
    });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.config.targetRps).toBe(250);
    expect(res.config.durationSec).toBe(60);
    expect(res.config.allowMutating).toBe(true);
    expect(res.config.authToken).toBe("secret-bearer-token");
  });

  it("rejects unauthenticated state mutations", () => {
    const res = validateLoadTestConfig({
      baseUrl: "http://127.0.0.1:3000",
      allowMutating: true,
      endpoints: [{ method: "POST", path: "/api/v1/vaults", weight: 1, requiresAuth: true }],
    });
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.code).toBe("INVALID_LOAD_TEST_CONFIG");
    expect(res.issues.some((i) => i.path === "authToken")).toBe(true);
  });

  it("rejects mutating endpoints when allowMutating is false", () => {
    const res = validateLoadTestConfig({
      baseUrl: "http://127.0.0.1:3000",
      allowMutating: false,
      authToken: "token-123",
      endpoints: [{ method: "DELETE", path: "/api/v1/vaults/1", weight: 1, requiresAuth: true }],
    });
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.issues.some((i) => i.path === "allowMutating")).toBe(true);
  });

  it("rejects non-http protocols and out-of-range RPS", () => {
    const res = parseLoadTestEnv({
      LOAD_TEST_BASE_URL: "ftp://example.com",
      LOAD_TEST_TARGET_RPS: "0",
    });
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.issues.some((i) => i.path === "baseUrl")).toBe(true);
    expect(res.issues.some((i) => i.path === "targetRps")).toBe(true);
  });
});
