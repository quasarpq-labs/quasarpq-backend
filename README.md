# QuasarPQ Backend & WOTS+ SDK

TypeScript + Hono API server, Stellar Quantum-Exposure Scanner, and WOTS+ / Merkle SDK (`quasarpq-labs`).

## Features

- **WOTS+ & Merkle SDK**: Byte-for-byte compatible with `quasarpq-contracts` (`w=16`, `n=32`, domain-separated SHA-256).
- **Atomic OTS Leaf Reservation**: SQLite (Drizzle ORM) backed leaf-index reservation to prevent one-time signature reuse.
- **Stellar Quantum-Exposure Scanner**: Evaluates any `G...` Stellar address via Horizon/RPC for Shor/Grover risk.

## Development

```bash
npm install
npm run dev
npm test
```

## License

MIT
