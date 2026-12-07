# Security Policy

## Scope

`quasarpq-contracts`, `quasarpq-backend`, and `quasarpq-frontend` implement post-quantum cryptographic primitives (WOTS+ / Merkle trees) and Soroban custom account authorization (`__check_auth`).

> **Note:** QuasarPQ is currently targeting **Stellar Testnet** and has not yet undergone a formal third-party cryptographic audit. Do not use it to custody Mainnet funds without an independent audit.

## Reporting a Vulnerability

If you discover a security vulnerability (such as signature forgery, OTS leaf reuse bypass, Soroban auth bypass, or API authorization flaw):

1. **Do NOT open a public GitHub issue.**
2. Report it privately via GitHub Security Advisories (`Security` -> `Advisories` -> `Report a vulnerability`) on the relevant `quasarpq-labs` repository.
3. Include reproduction steps, affected files/versions, and potential impact.

We aim to acknowledge reports within 48 hours and coordinate a fix before public disclosure.
