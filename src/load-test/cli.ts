export interface LoadTestCliArgs {
  baseUrl: string;
  rps: number;
  durationSec: number;
  concurrency: number;
  allowMutating: boolean;
  authToken?: string;
  json: boolean;
  help: boolean;
}

export interface LoadTestCliParseResult {
  ok: true;
  args: LoadTestCliArgs;
}

export interface LoadTestCliParseError {
  ok: false;
  error: string;
  exitCode: 2;
}

export function formatLoadTestCliUsage(): string {
  return [
    "Usage: quasarpq-load-test [options]",
    "",
    "Options:",
    "  --base-url <url>        Target base URL (default: http://127.0.0.1:3000)",
    "  --rps <n>               Target requests per second (default: 100)",
    "  --duration <sec>        Test duration in seconds (default: 30)",
    "  --concurrency <n>       Maximum concurrent requests (default: 50)",
    "  --allow-mutating        Enable mutating endpoints (requires --auth-token)",
    "  --auth-token <token>    Bearer token for authenticated endpoints",
    "  --json                  Emit structured JSON output",
    "  --help, -h              Show this usage message",
  ].join("\n");
}

export function parseLoadTestCliArgs(argv: ReadonlyArray<string>): LoadTestCliParseResult | LoadTestCliParseError {
  const args: LoadTestCliArgs = {
    baseUrl: "http://127.0.0.1:3000",
    rps: 100,
    durationSec: 30,
    concurrency: 50,
    allowMutating: false,
    json: false,
    help: false,
  };

  const readValue = (flag: string, i: number): string | null => {
    const next = argv[i + 1];
    if (next === undefined || next.startsWith("-")) {
      return null;
    }
    return next;
  };

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === "--help" || token === "-h") {
      args.help = true;
      return { ok: true, args };
    }
    if (token === "--json") {
      args.json = true;
      continue;
    }
    if (token === "--allow-mutating") {
      args.allowMutating = true;
      continue;
    }
    if (token === "--base-url") {
      const val = readValue(token, i);
      if (!val || (!val.startsWith("http://") && !val.startsWith("https://"))) {
        return { ok: false, error: "--base-url requires a valid http(s) URL", exitCode: 2 };
      }
      args.baseUrl = val;
      i += 1;
      continue;
    }
    if (token === "--rps" || token === "--duration" || token === "--concurrency") {
      const val = readValue(token, i);
      const num = val !== null ? Number(val) : Number.NaN;
      if (!Number.isInteger(num) || num <= 0) {
        return { ok: false, error: `${token} requires a positive integer`, exitCode: 2 };
      }
      if (token === "--rps") args.rps = num;
      if (token === "--duration") args.durationSec = num;
      if (token === "--concurrency") args.concurrency = num;
      i += 1;
      continue;
    }
    if (token === "--auth-token") {
      const val = readValue(token, i);
      if (!val || val.trim().length === 0) {
        return { ok: false, error: "--auth-token requires a non-empty value", exitCode: 2 };
      }
      args.authToken = val.trim();
      i += 1;
      continue;
    }
    return { ok: false, error: `Unknown option: ${token}`, exitCode: 2 };
  }

  if (args.allowMutating && !args.authToken) {
    return {
      ok: false,
      error: "--allow-mutating requires --auth-token (zero unauthenticated state mutations)",
      exitCode: 2,
    };
  }

  return { ok: true, args };
}

export function redactCliArgs(args: LoadTestCliArgs): Record<string, unknown> {
  return {
    baseUrl: args.baseUrl,
    rps: args.rps,
    durationSec: args.durationSec,
    concurrency: args.concurrency,
    allowMutating: args.allowMutating,
    authToken: args.authToken ? "[REDACTED]" : undefined,
    json: args.json,
  };
}

export function formatCliReport(metrics: {
  totalRequests: number;
  succeeded: number;
  failed: number;
  achievedRps: number;
  p50Ms: number;
  p95Ms: number;
  p99Ms: number;
}): string {
  const errorPct =
    metrics.totalRequests > 0
      ? ((metrics.failed / metrics.totalRequests) * 100).toFixed(2)
      : "0.00";
  return [
    `Requests: ${metrics.totalRequests} (${metrics.succeeded} ok, ${metrics.failed} failed, ${errorPct}% error)`,
    `Throughput: ${metrics.achievedRps.toFixed(1)} req/s`,
    `Latency: p50=${metrics.p50Ms}ms p95=${metrics.p95Ms}ms p99=${metrics.p99Ms}ms`,
  ].join("\n");
}
