# Load Test Suite (100 req/s) — Runbook Guide

This runbook describes how to safely execute and evaluate a 100 req/s load test against `quasarpq-backend`.

## Prerequisites

1. Run against a **local or dedicated staging** instance—never against production without explicit authorization.
2. Start the server in production mode against an isolated SQLite database:
   ```bash
   npm run build
   npm run start
   ```
3. Ensure `k6` or `autocannon` is installed locally.

## Security & Safety Guardrails

- **No unauthenticated state mutations:** Sensitive mutating endpoints must require valid authentication. Verify that unauthenticated `POST`/`PUT`/`DELETE` requests return `401` or `403` before ramping traffic.
- **Clean error responses:** Under load, rate-limited or invalid requests should return structured JSON error responses (`4xx`/`5xx`) without leaking stack traces.

## Running the 100 req/s Profile

### Using `autocannon` (read-only health/status baseline)

```bash
npx autocannon -c 20 -R 100 -d 30 http://localhost:3000/health
```

### Using `k6` (constant arrival rate: 100 req/s for 60s)

```javascript
import http from 'k6/http';
import { check } from 'k6';

export const options = {
  scenarios: {
    steady_100_rps: {
      executor: 'constant-arrival-rate',
      rate: 100,
      timeUnit: '1s',
      duration: '60s',
      preAllocatedVUs: 25,
      maxVUs: 100,
    },
  },
  thresholds: {
    http_req_failed: ['rate<0.01'],
    http_req_duration: ['p(95)<250'],
  },
};

export default function () {
  const res = http.get('http://localhost:3000/health');
  check(res, { 'status is 200': (r) => r.status === 200 });
}
```

## Evaluating Results

- **Throughput:** Confirm achieved RPS stays at ~100 req/s with `< 1%` failed requests.
- **Latency:** Track `p(95)` and `p(99)` response times. Spikes during write-heavy tests typically indicate SQLite (`better-sqlite3`) write-lock contention.
- **Verification:** Before opening a PR, run:
  ```bash
  npm run typecheck && npm test
  ```
