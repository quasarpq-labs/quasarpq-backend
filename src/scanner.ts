import { StrKey } from "@stellar/stellar-sdk";

export type RiskTier = "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";

export interface QuantumScanResult {
  address: string;
  network: "testnet" | "mainnet";
  exists: boolean;
  riskScore: number;
  riskTier: RiskTier;
  publicKeyExposedOnLedger: boolean;
  xlmBalance: string;
  sequenceNumber: string | null;
  signersCount: number;
  hasMultisig: boolean;
  exposureFactors: string[];
  recommendations: string[];
  scannedAt: string;
}

export interface HorizonAccountPayload {
  sequence?: string;
  balances?: Array<{ asset_type: string; balance: string }>;
  signers?: Array<{ key: string; weight: number; type: string }>;
  thresholds?: { low_threshold: number; med_threshold: number; high_threshold: number };
}

export interface HorizonFetcher {
  fetchAccount(address: string, network: "testnet" | "mainnet"): Promise<HorizonAccountPayload | null>;
  hasOutgoingTransactions(address: string, network: "testnet" | "mainnet"): Promise<boolean>;
}

export const defaultHorizonFetcher: HorizonFetcher = {
  async fetchAccount(address, network) {
    const base =
      network === "mainnet"
        ? "https://horizon.stellar.org"
        : "https://horizon-testnet.stellar.org";
    const res = await fetch(`${base}/accounts/${address}`, {
      signal: AbortSignal.timeout(8000),
    });
    if (res.status === 404) return null;
    if (!res.ok) {
      throw new Error(`Horizon error: ${res.status}`);
    }
    return (await res.json()) as HorizonAccountPayload;
  },
  async hasOutgoingTransactions(address, network) {
    const base =
      network === "mainnet"
        ? "https://horizon.stellar.org"
        : "https://horizon-testnet.stellar.org";
    const res = await fetch(`${base}/accounts/${address}/transactions?limit=10&order=desc`, {
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) {
      throw new Error(`Horizon transactions error: ${res.status}`);
    }
    const data = (await res.json()) as {
      _embedded?: { records?: Array<{ source_account?: string }> };
    };
    return (data._embedded?.records ?? []).some((r) => r.source_account === address);
  },
};

export function scoreToTier(score: number): RiskTier {
  if (score >= 75) return "CRITICAL";
  if (score >= 50) return "HIGH";
  if (score >= 25) return "MEDIUM";
  return "LOW";
}

export async function scanStellarAddress(
  address: string,
  network: "testnet" | "mainnet" = "testnet",
  fetcher: HorizonFetcher = defaultHorizonFetcher
): Promise<QuantumScanResult> {
  if (!StrKey.isValidEd25519PublicKey(address)) {
    throw new Error("INVALID_STELLAR_ADDRESS");
  }

  const account = await fetcher.fetchAccount(address, network);
  const now = new Date().toISOString();

  if (!account) {
    return {
      address,
      network,
      exists: false,
      riskScore: 15,
      riskTier: "LOW",
      publicKeyExposedOnLedger: false,
      xlmBalance: "0",
      sequenceNumber: null,
      signersCount: 0,
      hasMultisig: false,
      exposureFactors: [
        "Account is not yet funded on this network; Ed25519 public key has not been broadcast in a signed transaction.",
      ],
      recommendations: [
        "Before funding high-value assets, consider custodying them in a QuasarPQ Soroban Smart Vault (Merkle WOTS+).",
      ],
      scannedAt: now,
    };
  }

  const nativeBal = account.balances?.find((b) => b.asset_type === "native")?.balance ?? "0";
  const xlmNum = parseFloat(nativeBal) || 0;
  const signersCount = account.signers?.length ?? 1;
  const hasMultisig = signersCount > 1;
  const hasTx = await fetcher.hasOutgoingTransactions(address, network);

  // On Stellar, Ed25519 public key is the account ID itself (always visible on ledger),
  // AND any outgoing signed transaction proves active key usage / signature exposure.
  let score = 35; // Base Shor's algorithm exposure for Ed25519 curve
  const factors: string[] = [
    "Account uses classical Ed25519 elliptic-curve cryptography, vulnerable to Shor's algorithm on future fault-tolerant quantum computers.",
  ];
  const recommendations: string[] = [];

  if (hasTx) {
    score += 25;
    factors.push(
      "Active transaction history detected: Ed25519 signatures are permanently recorded on the public ledger ('harvest-now, forge-later' risk)."
    );
  }

  if (xlmNum >= 1000) {
    score += 25;
    factors.push(`High native balance (${xlmNum.toLocaleString()} XLM) increases target value.`);
  } else if (xlmNum >= 100) {
    score += 15;
    factors.push(`Moderate native balance (${xlmNum.toLocaleString()} XLM) held on classical key.`);
  } else if (xlmNum > 0) {
    score += 5;
  }

  if (!hasMultisig) {
    score += 10;
    factors.push("Single-signer Ed25519 configuration with no secondary quantum-resistant guard.");
  } else {
    factors.push(`Multisig enabled (${signersCount} signers), but all signers remain classical Ed25519.`);
  }

  score = Math.min(100, score);

  recommendations.push(
    "Deploy a QuasarPQ Soroban Smart Vault using Merkle WOTS+ (SHA-256 hash-based post-quantum signatures).",
    "Enable Hybrid Mode (Ed25519 + WOTS+) for progressive migration without losing hardware/browser wallet ergonomics.",
    "Rotate Merkle roots periodically before exhausting one-time signature leaves."
  );

  return {
    address,
    network,
    exists: true,
    riskScore: score,
    riskTier: scoreToTier(score),
    publicKeyExposedOnLedger: hasTx,
    xlmBalance: nativeBal,
    sequenceNumber: account.sequence ?? null,
    signersCount,
    hasMultisig,
    exposureFactors: factors,
    recommendations,
    scannedAt: now,
  };
}
