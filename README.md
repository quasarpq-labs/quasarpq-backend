# QuasarPQ Backend & WOTS+ SDK

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.7-3178c6.svg)](https://www.typescriptlang.org/)
[![Hono](https://img.shields.io/badge/Hono-4.7-e36002.svg)](https://hono.dev/)
[![Drips Wave](https://img.shields.io/badge/Drips-Wave%20Open%20Source-0ea5e9.svg)](https://drips.network/wave)

**TypeScript WOTS+ / Merkle SDK, Atomic OTS Leaf Reservation Service, and Stellar Quantum-Exposure Scanner.**

`quasarpq-backend` is the off-chain coordination and scanning layer of the **QuasarPQ** ecosystem (`quasarpq-labs`). It guarantees byte-for-byte cryptographic parity with `quasarpq-contracts`, prevents one-time signature (OTS) leaf reuse via atomic SQLite transactions, and audits Stellar `G...` accounts for Shor's algorithm exposure.

---

## Ecosystem Repositories

| Repository | Purpose | Stack |
| :--- | :--- | :--- |
| **[quasarpq-contracts](https://github.com/quasarpq-labs/quasarpq-contracts)** | Soroban `__check_auth` PQ Smart Vault & WOTS+ verifier | Rust, Soroban SDK 30, WASM |
| **[quasarpq-backend](https://github.com/quasarpq-labs/quasarpq-backend)** | Quantum-Exposure Scanner API, WOTS+ SDK & atomic leaf store | TypeScript, Hono, SQLite |
| **[quasarpq-frontend](https://github.com/quasarpq-labs/quasarpq-frontend)** | Dark Quantum/Aerospace Web UI & client-side keygen | Next.js 15, Tailwind, WalletKit |

---

## Key Features & API Endpoints

- **Byte-for-Byte WOTS+ Parity**: Uses `@noble/hashes/sha256` with identical domain separation (`QPQSK`, `QPQ1`, `QPQ_PK`, `QPQ_NODE`) to `quasarpq-contracts`.
- **Atomic OTS Leaf Reservation (`node:sqlite`)**: Uses `BEGIN IMMEDIATE` transactions so two concurrent signing requests can never receive the same one-time leaf index. Reserved leaves are never re-issued.
- **Endpoints**:
  - `GET /health` — Service & network liveness check
  - `GET /api/scanner/:address?network=testnet|mainnet` — Quantum-exposure risk score (0–100), ledger signature exposure, and recommendations
  - `POST /api/vaults` — Register a deployed Soroban `C...` vault
  - `GET /api/vaults/:contractId` — Inspect vault metadata and remaining OTS capacity
  - `POST /api/vaults/:contractId/reserve-leaf` — Atomically reserve the next unused OTS leaf
  - `POST /api/vaults/:contractId/confirm-leaf` — Confirm a broadcast transaction hash
  - `POST /api/vaults/:contractId/rotate` — Sync generation & Merkle root after on-chain `rotate_root`

---

## Quickstart

### Prerequisites
- Node.js `22.12+` or `24+` (uses built-in `node:sqlite`)

### Install, Test & Run
```bash
npm install
npm run typecheck
npm test
npm run dev
```
The server listens on `http://localhost:4000` by default (`PORT` and `CORS_ORIGIN` configurable via environment variables).

---

## Contributing & Drips Wave

We welcome open-source contributors via **[Drips Wave](https://drips.network/wave)**!
- Browse open issues labeled `good first issue` or `ready-for-agent`.
- Read [CONTRIBUTING.md](./CONTRIBUTING.md) before opening a Pull Request.
- Review [SECURITY.md](./SECURITY.md) for responsible disclosure.

## License

MIT — see [LICENSE](./LICENSE).
