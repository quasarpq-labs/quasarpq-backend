export type LoadTestErrorCode =
  | "UNAUTHORIZED_MUTATION"
  | "AUTH_FAILED"
  | "RATE_LIMITED"
  | "SERVER_ERROR"
  | "CLIENT_ERROR"
  | "TIMEOUT"
  | "NETWORK_ERROR"
  | "UNKNOWN_ERROR";

export interface SanitizedLoadTestError {
  code: LoadTestErrorCode;
  statusCode: number | null;
  retryable: boolean;
  message: string;
  endpoint?: string;
}

export class LoadTestError extends Error {
  readonly code: LoadTestErrorCode;
  readonly statusCode: number | null;
  readonly retryable: boolean;
  readonly endpoint?: string;

  constructor(params: {
    code: LoadTestErrorCode;
    message: string;
    statusCode?: number | null;
    retryable?: boolean;
    endpoint?: string;
  }) {
    super(redactSensitiveText(params.message));
    this.name = "LoadTestError";
    this.code = params.code;
    this.statusCode = params.statusCode ?? null;
    this.retryable = params.retryable ?? false;
    this.endpoint = params.endpoint;
  }

  toJSON(): SanitizedLoadTestError {
    return {
      code: this.code,
      statusCode: this.statusCode,
      retryable: this.retryable,
      message: this.message,
      ...(this.endpoint ? { endpoint: this.endpoint } : {}),
    };
  }
}

const SECRET_PATTERNS: RegExp[] = [
  /(Bearer\s+)[A-Za-z0-9._\-~+/]+=*/gi,
  /(api[_-]?key|token|secret|authorization)\s*[:=]\s*[^\s,;]+/gi,
];

export function redactSensitiveText(input: string): string {
  let out = input;
  out = out.replace(SECRET_PATTERNS[0], "$1[REDACTED]");
  out = out.replace(SECRET_PATTERNS[1], "$1=[REDACTED]");
  return out;
}

export function assertAuthorizedMutation(
  method: string,
  path: string,
  authToken?: string,
): void {
  const upper = method.toUpperCase();
  const isMutating = upper !== "GET" && upper !== "HEAD" && upper !== "OPTIONS";
  if (isMutating && (!authToken || authToken.trim().length === 0)) {
    throw new LoadTestError({
      code: "UNAUTHORIZED_MUTATION",
      statusCode: 401,
      retryable: false,
      endpoint: `${upper} ${path}`,
      message: `Refused unauthenticated ${upper} request to ${path}`,
    });
  }
}

export function classifyHttpStatus(
  status: number,
  endpoint?: string,
  detail?: string,
): LoadTestError {
  const suffix = detail ? `: ${redactSensitiveText(detail)}` : "";
  if (status === 401 || status === 403) {
    return new LoadTestError({
      code: "AUTH_FAILED",
      statusCode: status,
      retryable: false,
      endpoint,
      message: `Authentication/authorization rejected (HTTP ${status})${suffix}`,
    });
  }
  if (status === 429) {
    return new LoadTestError({
      code: "RATE_LIMITED",
      statusCode: 429,
      retryable: true,
      endpoint,
      message: `Rate limit exceeded (HTTP 429)${suffix}`,
    });
  }
  if (status >= 500 && status <= 599) {
    return new LoadTestError({
      code: "SERVER_ERROR",
      statusCode: status,
      retryable: true,
      endpoint,
      message: `Server error (HTTP ${status})${suffix}`,
    });
  }
  return new LoadTestError({
    code: "CLIENT_ERROR",
    statusCode: status,
    retryable: false,
    endpoint,
    message: `Client error (HTTP ${status})${suffix}`,
  });
}

export function normalizeLoadTestError(
  err: unknown,
  endpoint?: string,
): SanitizedLoadTestError {
  if (err instanceof LoadTestError) {
    return err.toJSON();
  }
  if (err instanceof Error) {
    const msg = redactSensitiveText(err.message);
    if (err.name === "AbortError" || /timeout|timed out/i.test(msg)) {
      return new LoadTestError({
        code: "TIMEOUT",
        retryable: true,
        endpoint,
        message: msg || "Request timed out",
      }).toJSON();
    }
    if (/ECONNRESET|ECONNREFUSED|ENOTFOUND|fetch failed|network/i.test(msg)) {
      return new LoadTestError({
        code: "NETWORK_ERROR",
        retryable: true,
        endpoint,
        message: msg,
      }).toJSON();
    }
    return new LoadTestError({
      code: "UNKNOWN_ERROR",
      retryable: false,
      endpoint,
      message: msg || "Unexpected error",
    }).toJSON();
  }
  return new LoadTestError({
    code: "UNKNOWN_ERROR",
    retryable: false,
    endpoint,
    message: redactSensitiveText(String(err)),
  }).toJSON();
}

export function summarizeErrorCounts(
  errors: ReadonlyArray<SanitizedLoadTestError>,
): Record<LoadTestErrorCode, number> {
  const counts: Record<LoadTestErrorCode, number> = {
    UNAUTHORIZED_MUTATION: 0,
    AUTH_FAILED: 0,
    RATE_LIMITED: 0,
    SERVER_ERROR: 0,
    CLIENT_ERROR: 0,
    TIMEOUT: 0,
    NETWORK_ERROR: 0,
    UNKNOWN_ERROR: 0,
  };
  for (const e of errors) {
    counts[e.code] += 1;
  }
  return counts;
}
