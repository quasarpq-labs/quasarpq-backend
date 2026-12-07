# Contributing to QuasarPQ

Thank you for contributing to **QuasarPQ** (`quasarpq-labs`)! This project participates in **[Drips Wave](https://drips.network/wave)** and welcomes contributors of all experience levels.

## Getting Started

1. **Pick an Issue**
   - Look for issues labeled `good first issue`, `ready-for-agent`, `difficulty:medium`, or `difficulty:hard`.
   - Comment on the issue to claim it before starting work so contributors don't duplicate effort.
2. **Fork & Branch**
   ```bash
   git checkout -b feat/issue-<number>-short-description
   ```
3. **Verify Locally**
   - For `quasarpq-contracts`: run `cargo test` and ensure WASM builds cleanly (`STELLAR_CLI_VERSION=30.0.0 cargo build --target wasm32v1-none --release`).
   - For `quasarpq-backend`: run `npm run typecheck && npm test`.
   - For `quasarpq-frontend`: run `npm run typecheck && npm run build`.
4. **Open a Pull Request**
   - Reference the issue (`Closes #<number>`).
   - Keep PRs focused on a single vertical slice or issue.
   - Ensure all CI checks pass.

## Code Standards

- **Never** weaken or remove OTS leaf anti-reuse checks or domain-separation tags.
- Include deterministic unit/integration tests for all new behavior.
- Follow existing formatting (`cargo fmt` for Rust, strict TypeScript for JS/TS).

## Community

All participants must abide by our [Code of Conduct](./CODE_OF_CONDUCT.md).
