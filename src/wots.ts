import { sha256 } from "@noble/hashes/sha256";

export const WOTS_W = 16;
export const WOTS_N = 32;
export const WOTS_LEN1 = 64;
export const WOTS_LEN2 = 3;
export const WOTS_LEN = WOTS_LEN1 + WOTS_LEN2; // 67
export const WOTS_SIG_BYTES = WOTS_LEN * WOTS_N; // 2144

const enc = new TextEncoder();
const TAG_SK = enc.encode("QPQSK");
const TAG_CHAIN = enc.encode("QPQ1");
const TAG_PK = enc.encode("QPQ_PK");
const TAG_NODE = enc.encode("QPQ_NODE");

function writeU32BE(buf: Uint8Array, offset: number, val: number): void {
  buf[offset] = (val >>> 24) & 0xff;
  buf[offset + 1] = (val >>> 16) & 0xff;
  buf[offset + 2] = (val >>> 8) & 0xff;
  buf[offset + 3] = val & 0xff;
}

export function deriveSkElement(
  masterSeed: Uint8Array,
  leafIdx: number,
  chainIdx: number
): Uint8Array {
  const buf = new Uint8Array(42);
  buf.set(TAG_SK, 0);
  buf.set(masterSeed, 5);
  writeU32BE(buf, 37, leafIdx);
  buf[41] = chainIdx & 0xff;
  return sha256(buf);
}

export function chainStep(
  pubSeed: Uint8Array,
  leafIdx: number,
  chainIdx: number,
  stepIdx: number,
  val: Uint8Array
): Uint8Array {
  const buf = new Uint8Array(74);
  buf.set(TAG_CHAIN, 0);
  buf.set(pubSeed, 4);
  writeU32BE(buf, 36, leafIdx);
  buf[40] = chainIdx & 0xff;
  buf[41] = stepIdx & 0xff;
  buf.set(val, 42);
  return sha256(buf);
}

export function messageToDigits(msgHash: Uint8Array): Uint8Array {
  if (msgHash.length !== 32) {
    throw new Error(`Expected 32-byte msgHash, got ${msgHash.length}`);
  }
  const digits = new Uint8Array(WOTS_LEN);
  let checksum = 0;

  for (let i = 0; i < 32; i++) {
    const byte = msgHash[i];
    const hi = (byte >> 4) & 0x0f;
    const lo = byte & 0x0f;
    digits[2 * i] = hi;
    digits[2 * i + 1] = lo;
    checksum += 15 - hi + (15 - lo);
  }

  digits[64] = (checksum >> 8) & 0x0f;
  digits[65] = (checksum >> 4) & 0x0f;
  digits[66] = checksum & 0x0f;
  return digits;
}

export function wotsLeafPkHash(
  masterSeed: Uint8Array,
  pubSeed: Uint8Array,
  leafIdx: number
): Uint8Array {
  const pkBuf = new Uint8Array(6 + WOTS_SIG_BYTES);
  pkBuf.set(TAG_PK, 0);

  for (let chainIdx = 0; chainIdx < WOTS_LEN; chainIdx++) {
    let cur = deriveSkElement(masterSeed, leafIdx, chainIdx);
    for (let step = 0; step < WOTS_W - 1; step++) {
      cur = chainStep(pubSeed, leafIdx, chainIdx, step, cur);
    }
    pkBuf.set(cur, 6 + chainIdx * WOTS_N);
  }

  return sha256(pkBuf);
}

export function wotsSign(
  masterSeed: Uint8Array,
  pubSeed: Uint8Array,
  leafIdx: number,
  msgHash: Uint8Array
): Uint8Array {
  const digits = messageToDigits(msgHash);
  const sig = new Uint8Array(WOTS_SIG_BYTES);

  for (let chainIdx = 0; chainIdx < WOTS_LEN; chainIdx++) {
    const d = digits[chainIdx];
    let cur = deriveSkElement(masterSeed, leafIdx, chainIdx);
    for (let step = 0; step < d; step++) {
      cur = chainStep(pubSeed, leafIdx, chainIdx, step, cur);
    }
    sig.set(cur, chainIdx * WOTS_N);
  }

  return sig;
}

export function hashNode(left: Uint8Array, right: Uint8Array): Uint8Array {
  const buf = new Uint8Array(72);
  buf.set(TAG_NODE, 0);
  buf.set(left, 8);
  buf.set(right, 40);
  return sha256(buf);
}

export interface MerkleTree {
  height: number;
  root: Uint8Array;
  levels: Uint8Array[][];
}

export function buildMerkleTree(
  masterSeed: Uint8Array,
  pubSeed: Uint8Array,
  height: number
): MerkleTree {
  if (height < 1 || height > 12) {
    throw new Error(`Invalid tree height: ${height}`);
  }
  const numLeaves = 1 << height;
  const levels: Uint8Array[][] = [];

  let currentLevel: Uint8Array[] = [];
  for (let i = 0; i < numLeaves; i++) {
    currentLevel.push(wotsLeafPkHash(masterSeed, pubSeed, i));
  }
  levels.push(currentLevel);

  while (currentLevel.length > 1) {
    const nextLevel: Uint8Array[] = [];
    for (let i = 0; i < currentLevel.length; i += 2) {
      nextLevel.push(hashNode(currentLevel[i], currentLevel[i + 1]));
    }
    levels.push(nextLevel);
    currentLevel = nextLevel;
  }

  return {
    height,
    root: currentLevel[0],
    levels,
  };
}

export function getMerkleProof(tree: MerkleTree, leafIdx: number): Uint8Array[] {
  const proof: Uint8Array[] = [];
  let idx = leafIdx;
  for (let level = 0; level < tree.height; level++) {
    const siblingIdx = idx ^ 1;
    proof.push(tree.levels[level][siblingIdx]);
    idx >>= 1;
  }
  return proof;
}

export function toHex(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString("hex");
}

export function fromHex(hex: string): Uint8Array {
  return new Uint8Array(Buffer.from(hex, "hex"));
}
