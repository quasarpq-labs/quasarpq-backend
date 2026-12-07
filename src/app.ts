import { Hono } from "hono";
import { cors } from "hono/cors";
import { StrKey } from "@stellar/stellar-sdk";
import { z } from "zod";
import { VaultStore } from "./db.js";
import { defaultHorizonFetcher, HorizonFetcher, scanStellarAddress } from "./scanner.js";

const createVaultSchema = z
  .object({
    contractId: z
      .string()
      .refine((v) => StrKey.isValidContract(v), "Invalid Soroban C... contract ID"),
    merkleRoot: z.string().regex(/^[0-9a-fA-F]{64}$/),
    pubSeed: z.string().regex(/^[0-9a-fA-F]{64}$/),
    treeHeight: z.number().int().min(1).max(12),
    mode: z.enum(["pure_pq", "hybrid"]),
    ed25519Pubkey: z
      .string()
      .regex(/^[0-9a-fA-F]{64}$/)
      .nullable()
      .optional(),
  })
  .superRefine((val, ctx) => {
    if (val.mode === "hybrid" && !val.ed25519Pubkey) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Hybrid mode requires ed25519Pubkey",
      });
    }
    if (val.mode === "pure_pq" && val.ed25519Pubkey) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Pure PQ mode must not specify ed25519Pubkey",
      });
    }
  });

const confirmLeafSchema = z.object({
  generation: z.number().int().min(0),
  leafIndex: z.number().int().min(0),
  txHash: z.string().min(4).max(128),
});

const rotateVaultSchema = z.object({
  newMerkleRoot: z.string().regex(/^[0-9a-fA-F]{64}$/),
  newPubSeed: z.string().regex(/^[0-9a-fA-F]{64}$/),
  newTreeHeight: z.number().int().min(1).max(12),
});

export function createApp(opts?: {
  store?: VaultStore;
  horizonFetcher?: HorizonFetcher;
}): Hono {
  const store = opts?.store ?? new VaultStore(process.env.QUASARPQ_DB ?? "./quasarpq.sqlite");
  const fetcher = opts?.horizonFetcher ?? defaultHorizonFetcher;
  const allowedOrigin = process.env.CORS_ORIGIN ?? "http://localhost:3000";

  const app = new Hono();
  app.use(
    "*",
    cors({
      origin: allowedOrigin,
    })
  );

  app.get("/health", (c) => {
    return c.json({
      status: "ok",
      service: "quasarpq-backend",
      network: "testnet",
      timestamp: new Date().toISOString(),
    });
  });

  app.get("/api/scanner/:address", async (c) => {
    const address = c.req.param("address");
    const networkParam = c.req.query("network");
    if (networkParam && networkParam !== "testnet" && networkParam !== "mainnet") {
      return c.json({ error: "Invalid network; expected 'testnet' or 'mainnet'" }, 400);
    }
    const network = networkParam === "mainnet" ? "mainnet" : "testnet";

    try {
      const result = await scanStellarAddress(address, network, fetcher);
      return c.json(result);
    } catch (err) {
      if (err instanceof Error && err.message === "INVALID_STELLAR_ADDRESS") {
        return c.json({ error: "Invalid Stellar G... public address" }, 400);
      }
      return c.json({ error: "Failed to scan Stellar address" }, 502);
    }
  });

  app.post("/api/vaults", async (c) => {
    const body = await c.req.json().catch(() => null);
    const parsed = createVaultSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: "Invalid vault payload", details: parsed.error.flatten() }, 400);
    }

    try {
      const vault = store.createVault(parsed.data);
      return c.json(vault, 201);
    } catch (err) {
      if (err instanceof Error && err.message.includes("UNIQUE")) {
        return c.json({ error: "Vault already registered" }, 409);
      }
      throw err;
    }
  });

  app.get("/api/vaults/:contractId", (c) => {
    const vault = store.getVault(c.req.param("contractId"));
    if (!vault) {
      return c.json({ error: "Vault not found" }, 404);
    }
    return c.json(vault);
  });

  app.post("/api/vaults/:contractId/reserve-leaf", (c) => {
    try {
      const reservation = store.reserveNextLeaf(c.req.param("contractId"));
      return c.json(reservation, 201);
    } catch (err) {
      if (err instanceof Error && err.message === "VAULT_NOT_FOUND") {
        return c.json({ error: "Vault not found" }, 404);
      }
      if (err instanceof Error && err.message === "NO_LEAVES_REMAINING") {
        return c.json({ error: "All OTS leaves exhausted; rotate Merkle root" }, 409);
      }
      throw err;
    }
  });

  app.post("/api/vaults/:contractId/confirm-leaf", async (c) => {
    const body = await c.req.json().catch(() => null);
    const parsed = confirmLeafSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: "Invalid leaf confirmation payload" }, 400);
    }

    try {
      const updated = store.confirmLeaf({
        contractId: c.req.param("contractId"),
        ...parsed.data,
      });
      return c.json(updated);
    } catch (err) {
      if (err instanceof Error && (err.message === "VAULT_NOT_FOUND" || err.message === "RESERVATION_NOT_FOUND")) {
        return c.json({ error: err.message }, 404);
      }
      if (
        err instanceof Error &&
        (err.message === "GENERATION_MISMATCH" || err.message === "LEAF_OUT_OF_BOUNDS")
      ) {
        return c.json({ error: err.message }, 400);
      }
      if (
        err instanceof Error &&
        (err.message === "LEAF_ALREADY_CONFIRMED" || err.message === "CONCURRENT_CONFIRM_CONFLICT")
      ) {
        return c.json({ error: err.message }, 409);
      }
      throw err;
    }
  });

  app.post("/api/vaults/:contractId/rotate", async (c) => {
    const body = await c.req.json().catch(() => null);
    const parsed = rotateVaultSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: "Invalid rotation payload" }, 400);
    }

    try {
      const updated = store.rotateVaultRoot({
        contractId: c.req.param("contractId"),
        ...parsed.data,
      });
      return c.json(updated);
    } catch (err) {
      if (err instanceof Error && err.message === "VAULT_NOT_FOUND") {
        return c.json({ error: "Vault not found" }, 404);
      }
      throw err;
    }
  });

  return app;
}
