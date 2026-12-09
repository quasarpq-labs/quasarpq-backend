import { z } from "zod";

export const DEFAULT_TARGET_RPS = 100;
export const DEFAULT_DURATION_SEC = 30;
export const DEFAULT_MAX_CONCURRENCY = 50;
export const DEFAULT_TIMEOUT_MS = 5_000;
export const DEFAULT_MAX_ERROR_RATE = 0.01;
export const DEFAULT_P95_BUDGET_MS = 250;

export const loadTestConfigSchema = z
  .object({
    baseUrl: z
      .string()
      .url("LOAD_TEST_BASE_URL must be a valid http(s) URL")
      .refine(
        (u) => u.startsWith("http://") || u.startsWith("https://"),
        "LOAD_TEST_BASE_URL must use http or https protocol",
      ),
    targetRps: z.coerce.number().int().min(1).max(10_000).default(DEFAULT_TARGET_RPS),
    durationSec: z.coerce.number().int().min(1).max(3_600).default(DEFAULT_DURATION_SEC),
    maxConcurrency: z.coerce.number().int().min(1).max(2_000).default(DEFAULT_MAX_CONCURRENCY),
    timeoutMs: z.coerce.number().int().min(100).max(60_000).default(DEFAULT_TIMEOUT_MS),
    maxErrorRate: z.coerce.number().min(0).max(1).default(DEFAULT_MAX_ERROR_RATE),
    p95BudgetMs: z.coerce.number().int().min(1).max(60_000).default(DEFAULT_P95_BUDGET_MS),
    authToken: z.string().trim().min(1).optional(),
    allowMutating: z
      .union([z.boolean(), z.enum(["true", "false", "1", "0"])])
      .transform((v) => v === true || v === "true" || v === "1")
      .default(false),
    endpoints: z
      .array(
        z.object({
          method: z.enum(["GET", "POST", "PUT", "PATCH", "DELETE"]).default("GET"),
          path: z.string().startsWith("/", "Endpoint path must start with '/'"),
          weight: z.number().int().min(1).max(100).default(1),
          requiresAuth: z.boolean().default(false),
        }),
      )
      .min(1)
      .default([
        { method: "GET", path: "/health", weight: 7, requiresAuth: false },
        { method: "GET", path: "/api/v1/status", weight: 3, requiresAuth: false },
      ]),
  })
  .superRefine((cfg, ctx) => {
    const hasMutatingEndpoint = cfg.endpoints.some((e) => e.method !== "GET");
    if (hasMutatingEndpoint && !cfg.allowMutating) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["allowMutating"],
        message: "Mutating endpoints require allowMutating=true",
      });
    }
    if ((cfg.allowMutating || hasMutatingEndpoint || cfg.endpoints.some((e) => e.requiresAuth)) && !cfg.authToken) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["authToken"],
        message: "authToken is required for authenticated or mutating endpoints (zero unauthenticated state mutations)",
      });
    }
  });

export type LoadTestConfig = z.infer<typeof loadTestConfigSchema>;

export interface LoadTestConfigValidationFailure {
  ok: false;
  code: "INVALID_LOAD_TEST_CONFIG";
  issues: Array<{ path: string; message: string }>;
}

export interface LoadTestConfigValidationSuccess {
  ok: true;
  config: LoadTestConfig;
}

export type LoadTestConfigResult =
  | LoadTestConfigValidationSuccess
  | LoadTestConfigValidationFailure;

export function parseLoadTestEnv(env: Record<string, string | undefined>): LoadTestConfigResult {
  const raw = {
    baseUrl: env.LOAD_TEST_BASE_URL ?? "http://127.0.0.1:3000",
    targetRps: env.LOAD_TEST_TARGET_RPS,
    durationSec: env.LOAD_TEST_DURATION_SEC,
    maxConcurrency: env.LOAD_TEST_MAX_CONCURRENCY,
    timeoutMs: env.LOAD_TEST_TIMEOUT_MS,
    maxErrorRate: env.LOAD_TEST_MAX_ERROR_RATE,
    p95BudgetMs: env.LOAD_TEST_P95_BUDGET_MS,
    authToken: env.LOAD_TEST_AUTH_TOKEN || undefined,
    allowMutating: env.LOAD_TEST_ALLOW_MUTATING ?? false,
  };

  const parsed = loadTestConfigSchema.safeParse(raw);
  if (!parsed.success) {
    return {
      ok: false,
      code: "INVALID_LOAD_TEST_CONFIG",
      issues: parsed.error.issues.map((issue) => ({
        path: issue.path.join(".") || "root",
        message: issue.message,
      })),
    };
  }
  return { ok: true, config: parsed.data };
}

export function validateLoadTestConfig(input: unknown): LoadTestConfigResult {
  const parsed = loadTestConfigSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      code: "INVALID_LOAD_TEST_CONFIG",
      issues: parsed.error.issues.map((issue) => ({
        path: issue.path.join(".") || "root",
        message: issue.message,
      })),
    };
  }
  return { ok: true, config: parsed.data };
}
