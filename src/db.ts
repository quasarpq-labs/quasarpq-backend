import { DatabaseSync } from "node:sqlite";

export type VaultMode = "pure_pq" | "hybrid";

export interface VaultRecord {
  contractId: string;
  merkleRoot: string;
  pubSeed: string;
  treeHeight: number;
  mode: VaultMode;
  ed25519Pubkey: string | null;
  generation: number;
  createdAt: string;
}

export interface VaultStatus extends VaultRecord {
  totalLeaves: number;
  confirmedLeaves: number[];
  reservedLeaves: number[];
  remainingLeaves: number;
}

export class VaultStore {
  private db: DatabaseSync;

  constructor(dbPath = "./quasarpq.sqlite") {
    this.db = new DatabaseSync(dbPath);
    this.migrate();
  }

  private migrate(): void {
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA busy_timeout = 5000;
      PRAGMA foreign_keys = ON;
      CREATE TABLE IF NOT EXISTS vaults (
        contract_id TEXT PRIMARY KEY,
        merkle_root TEXT NOT NULL,
        pub_seed TEXT NOT NULL,
        tree_height INTEGER NOT NULL,
        mode TEXT NOT NULL,
        ed25519_pubkey TEXT,
        generation INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS leaf_reservations (
        contract_id TEXT NOT NULL,
        generation INTEGER NOT NULL,
        leaf_index INTEGER NOT NULL,
        status TEXT NOT NULL,
        tx_hash TEXT,
        reserved_at TEXT NOT NULL,
        confirmed_at TEXT,
        PRIMARY KEY (contract_id, generation, leaf_index),
        FOREIGN KEY (contract_id) REFERENCES vaults(contract_id) ON DELETE CASCADE
      );
    `);
  }

  createVault(input: {
    contractId: string;
    merkleRoot: string;
    pubSeed: string;
    treeHeight: number;
    mode: VaultMode;
    ed25519Pubkey?: string | null;
  }): VaultStatus {
    const now = new Date().toISOString();
    const stmt = this.db.prepare(`
      INSERT INTO vaults (contract_id, merkle_root, pub_seed, tree_height, mode, ed25519_pubkey, generation, created_at)
      VALUES (?, ?, ?, ?, ?, ?, 0, ?)
    `);
    stmt.run(
      input.contractId,
      input.merkleRoot,
      input.pubSeed,
      input.treeHeight,
      input.mode,
      input.ed25519Pubkey ?? null,
      now
    );
    return this.getVault(input.contractId)!;
  }

  getVault(contractId: string): VaultStatus | null {
    const row = this.db
      .prepare(
        `SELECT contract_id, merkle_root, pub_seed, tree_height, mode, ed25519_pubkey, generation, created_at
         FROM vaults WHERE contract_id = ?`
      )
      .get(contractId) as
      | {
          contract_id: string;
          merkle_root: string;
          pub_seed: string;
          tree_height: number;
          mode: VaultMode;
          ed25519_pubkey: string | null;
          generation: number;
          created_at: string;
        }
      | undefined;

    if (!row) return null;

    const leaves = this.db
      .prepare(
        `SELECT leaf_index, status FROM leaf_reservations
         WHERE contract_id = ? AND generation = ?
         ORDER BY leaf_index ASC`
      )
      .all(contractId, row.generation) as Array<{ leaf_index: number; status: string }>;

    const confirmedLeaves = leaves
      .filter((l) => l.status === "confirmed")
      .map((l) => l.leaf_index);
    const reservedLeaves = leaves
      .filter((l) => l.status === "reserved")
      .map((l) => l.leaf_index);

    const totalLeaves = 1 << row.tree_height;
    const remainingLeaves = Math.max(0, totalLeaves - confirmedLeaves.length - reservedLeaves.length);

    return {
      contractId: row.contract_id,
      merkleRoot: row.merkle_root,
      pubSeed: row.pub_seed,
      treeHeight: row.tree_height,
      mode: row.mode,
      ed25519Pubkey: row.ed25519_pubkey,
      generation: row.generation,
      createdAt: row.created_at,
      totalLeaves,
      confirmedLeaves,
      reservedLeaves,
      remainingLeaves,
    };
  }

  reserveNextLeaf(contractId: string): {
    leafIndex: number;
    generation: number;
    totalLeaves: number;
    remainingAfter: number;
  } {
    let inTx = false;
    try {
      this.db.exec("BEGIN IMMEDIATE");
      inTx = true;

      const vault = this.db
        .prepare(`SELECT tree_height, generation FROM vaults WHERE contract_id = ?`)
        .get(contractId) as { tree_height: number; generation: number } | undefined;

      if (!vault) {
        throw new Error("VAULT_NOT_FOUND");
      }

      const totalLeaves = 1 << vault.tree_height;
      const usedRows = this.db
        .prepare(
          `SELECT leaf_index FROM leaf_reservations
           WHERE contract_id = ? AND generation = ?`
        )
        .all(contractId, vault.generation) as Array<{ leaf_index: number }>;

      const usedSet = new Set(usedRows.map((r) => r.leaf_index));
      let nextIdx = -1;
      for (let i = 0; i < totalLeaves; i++) {
        if (!usedSet.has(i)) {
          nextIdx = i;
          break;
        }
      }

      if (nextIdx === -1) {
        throw new Error("NO_LEAVES_REMAINING");
      }

      this.db
        .prepare(
          `INSERT INTO leaf_reservations (contract_id, generation, leaf_index, status, reserved_at)
           VALUES (?, ?, ?, 'reserved', ?)`
        )
        .run(contractId, vault.generation, nextIdx, new Date().toISOString());

      this.db.exec("COMMIT");
      inTx = false;

      return {
        leafIndex: nextIdx,
        generation: vault.generation,
        totalLeaves,
        remainingAfter: totalLeaves - usedSet.size - 1,
      };
    } catch (err) {
      if (inTx) {
        try {
          this.db.exec("ROLLBACK");
        } catch {
          // ignore if already rolled back
        }
      }
      throw err;
    }
  }

  confirmLeaf(input: {
    contractId: string;
    generation: number;
    leafIndex: number;
    txHash: string;
  }): VaultStatus {
    let inTx = false;
    try {
      this.db.exec("BEGIN IMMEDIATE");
      inTx = true;

      const vault = this.db
        .prepare(`SELECT tree_height, generation FROM vaults WHERE contract_id = ?`)
        .get(input.contractId) as { tree_height: number; generation: number } | undefined;

      if (!vault) {
        throw new Error("VAULT_NOT_FOUND");
      }
      if (input.generation !== vault.generation) {
        throw new Error("GENERATION_MISMATCH");
      }
      if (input.leafIndex < 0 || input.leafIndex >= 1 << vault.tree_height) {
        throw new Error("LEAF_OUT_OF_BOUNDS");
      }

      const existing = this.db
        .prepare(
          `SELECT status FROM leaf_reservations
           WHERE contract_id = ? AND generation = ? AND leaf_index = ?`
        )
        .get(input.contractId, input.generation, input.leafIndex) as
        | { status: string }
        | undefined;

      if (!existing) {
        throw new Error("RESERVATION_NOT_FOUND");
      }
      if (existing.status === "confirmed") {
        throw new Error("LEAF_ALREADY_CONFIRMED");
      }

      const res = this.db
        .prepare(
          `UPDATE leaf_reservations
           SET status = 'confirmed', tx_hash = ?, confirmed_at = ?
           WHERE contract_id = ? AND generation = ? AND leaf_index = ? AND status = 'reserved'`
        )
        .run(
          input.txHash,
          new Date().toISOString(),
          input.contractId,
          input.generation,
          input.leafIndex
        );

      if (res.changes !== 1) {
        throw new Error("CONCURRENT_CONFIRM_CONFLICT");
      }

      this.db.exec("COMMIT");
      inTx = false;
      return this.getVault(input.contractId)!;
    } catch (err) {
      if (inTx) {
        try {
          this.db.exec("ROLLBACK");
        } catch {
          // ignore
        }
      }
      throw err;
    }
  }

  rotateVaultRoot(input: {
    contractId: string;
    newMerkleRoot: string;
    newPubSeed: string;
    newTreeHeight: number;
  }): VaultStatus {
    const res = this.db
      .prepare(
        `UPDATE vaults
         SET merkle_root = ?, pub_seed = ?, tree_height = ?, generation = generation + 1
         WHERE contract_id = ?`
      )
      .run(input.newMerkleRoot, input.newPubSeed, input.newTreeHeight, input.contractId);

    if (res.changes !== 1) {
      throw new Error("VAULT_NOT_FOUND");
    }
    return this.getVault(input.contractId)!;
  }

  close(): void {
    this.db.close();
  }
}
