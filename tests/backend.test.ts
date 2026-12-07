import { describe, expect, it, beforeEach, afterEach } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { Keypair } from "@stellar/stellar-sdk";
import { createApp } from "../src/app.js";
import { VaultStore } from "../src/db.js";
import {
  buildMerkleTree,
  getMerkleProof,
  toHex,
  wotsLeafPkHash,
  wotsSign,
  WOTS_SIG_BYTES,
} from "../src/wots.js";
import type { HorizonFetcher } from "../src/scanner.js";

describe("QuasarPQ WOTS+ SDK", () => {
  it("builds a deterministic Merkle tree and 2144-byte WOTS+ signature", () => {
    const masterSeed = new Uint8Array(32).fill(0x11);
    const pubSeed = new Uint8Array(32).fill(0x22);
    const tree = buildMerkleTree(masterSeed, pubSeed, 3);

    expect(tree.levels[0]).toHaveLength(8);
    expect(tree.root).toHaveLength(32);
    expect(toHex(tree.root)).toBe(
      "605d5a02ae3ad572bf7e32244fa7959e71d674bb580eda7aecb9da2f9a9aad7f"
    );

    const leaf2 = wotsLeafPkHash(masterSeed, pubSeed, 2);
    expect(toHex(leaf2)).toBe(toHex(tree.levels[0][2]));

    const msgHash = new Uint8Array(32).fill(0xab);
    const sig = wotsSign(masterSeed, pubSeed, 2, msgHash);
    expect(sig).toHaveLength(WOTS_SIG_BYTES);

    const proof = getMerkleProof(tree, 2);
    expect(proof).toHaveLength(3);
  });
});

describe("QuasarPQ Backend API", () => {
  let tmpDir: string;
  let store: VaultStore;

  const mockFetcher: HorizonFetcher = {
    async fetchAccount(address) {
      if (address.endsWith("UNFUNDED")) return null;
      return {
        sequence: "12345",
        balances: [{ asset_type: "native", balance: "2500.0000000" }],
        signers: [{ key: address, weight: 1, type: "ed25519_public_key" }],
      };
    },
    async hasOutgoingTransactions() {
      return true;
    },
  };

  beforeEach(() => {
    tmpDir = mkdtempSync(join(tmpdir(), "quasarpq-test-"));
    store = new VaultStore(join(tmpDir, "test.sqlite"));
  });

  afterEach(() => {
    store.close();
    rmSync(tmpDir, { recursive: true, force: true });
  });

  it("returns health check", async () => {
    const app = createApp({ store, horizonFetcher: mockFetcher });
    const res = await app.request("/health");
    expect(res.status).toBe(200);
    const body = (await res.json()) as { status: string };
    expect(body.status).toBe("ok");
  });

  it("scans a valid funded Stellar address and rejects invalid addresses", async () => {
    const app = createApp({ store, horizonFetcher: mockFetcher });

    const badRes = await app.request("/api/scanner/NOT_A_KEY");
    expect(badRes.status).toBe(400);

    const kp = Keypair.random();
    const okRes = await app.request(`/api/scanner/${kp.publicKey()}`);
    expect(okRes.status).toBe(200);
    const scan = (await okRes.json()) as {
      exists: boolean;
      riskScore: number;
      riskTier: string;
      publicKeyExposedOnLedger: boolean;
    };
    expect(scan.exists).toBe(true);
    expect(scan.riskScore).toBeGreaterThanOrEqual(75);
    expect(scan.riskTier).toBe("CRITICAL");
    expect(scan.publicKeyExposedOnLedger).toBe(true);
  });

  it("registers a vault and atomically reserves/confirms OTS leaves without reuse", async () => {
    const app = createApp({ store, horizonFetcher: mockFetcher });
    const rootHex = "aa".repeat(32);
    const seedHex = "bb".repeat(32);

    const createRes = await app.request("/api/vaults", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contractId: "CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABSC4",
        merkleRoot: rootHex,
        pubSeed: seedHex,
        treeHeight: 1, // 2 leaves total
        mode: "pure_pq",
      }),
    });
    expect(createRes.status).toBe(201);

    // Reserve leaf 0
    const r0 = await app.request(
      "/api/vaults/CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABSC4/reserve-leaf",
      { method: "POST" }
    );
    expect(r0.status).toBe(201);
    expect((await r0.json()).leafIndex).toBe(0);

    // Reserve leaf 1
    const r1 = await app.request(
      "/api/vaults/CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABSC4/reserve-leaf",
      { method: "POST" }
    );
    expect(r1.status).toBe(201);
    expect((await r1.json()).leafIndex).toBe(1);

    // Exhausted -> 409
    const r2 = await app.request(
      "/api/vaults/CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABSC4/reserve-leaf",
      { method: "POST" }
    );
    expect(r2.status).toBe(409);

    // Confirm leaf 0
    const confirmRes = await app.request(
      "/api/vaults/CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABSC4/confirm-leaf",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          generation: 0,
          leafIndex: 0,
          txHash: "tx123",
        }),
      }
    );
    expect(confirmRes.status).toBe(200);
    const vaultAfterConfirm = (await confirmRes.json()) as { confirmedLeaves: number[] };
    expect(vaultAfterConfirm.confirmedLeaves).toEqual([0]);

    // Re-confirming an already confirmed leaf returns 409
    const reconfirm = await app.request(
      "/api/vaults/CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABSC4/confirm-leaf",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ generation: 0, leafIndex: 0, txHash: "tx456" }),
      }
    );
    expect(reconfirm.status).toBe(409);
  });
});
