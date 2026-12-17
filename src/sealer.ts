// Sealer: rolls each closed period's receipts into a Merkle root, signs it (ed25519),
// publishes it, and anchors it to the SealAnchor contract when one is configured.
import { sign, verify, createPublicKey } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createPublicClient, createWalletClient, http, defineChain, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { db, DATA, sealerPrivate, sealerPublicRaw } from "./store.ts";
import { WORKSPACE } from "./recorder.ts";
import { canon, sha256 } from "./canon.ts";
import { merkleRoot } from "./merkle.ts";

export const PERIOD_SEC = Number(process.env.SEAL_PERIOD_SEC || 3600);
export const workspaceId = ("0x" + sha256(WORKSPACE)) as Hex;
export const periodOf = (tsMs: number) => Math.floor(tsMs / 1000 / PERIOD_SEC) * PERIOD_SEC;

export const ANCHOR_ABI = [
  { type: "function", name: "anchorRoot", stateMutability: "nonpayable", inputs: [{ name: "workspaceId", type: "bytes32" }, { name: "hourStart", type: "uint64" }, { name: "merkleRoot", type: "bytes32" }, { name: "entryCount", type: "uint32" }], outputs: [] },
  { type: "function", name: "getRoot", stateMutability: "view", inputs: [{ name: "workspaceId", type: "bytes32" }, { name: "hourStart", type: "uint64" }], outputs: [{ name: "root", type: "bytes32" }, { name: "count", type: "uint32" }] },
  { type: "function", name: "registerWorkspace", stateMutability: "nonpayable", inputs: [{ name: "workspaceId", type: "bytes32" }, { name: "sealer", type: "address" }], outputs: [] },
  { type: "function", name: "workspaces", stateMutability: "view", inputs: [{ name: "", type: "bytes32" }], outputs: [{ name: "owner", type: "address" }, { name: "sealer", type: "address" }] },
] as const;

// Anchor config comes from env, or from data/anchor.json written by `npm run cli deploy-local`.
export function anchorConfig(): { rpc: string; address: Hex; key: Hex; chainId: number } | null {
  let c: any = null;
  const f = join(DATA, "anchor.json");
  if (process.env.ANCHOR_RPC_URL) c = { rpc: process.env.ANCHOR_RPC_URL, address: process.env.SEAL_ANCHOR_ADDRESS, key: process.env.ANCHOR_PRIVATE_KEY, chainId: Number(process.env.ANCHOR_CHAIN_ID || 0) };
  else if (existsSync(f)) c = JSON.parse(readFileSync(f, "utf8"));
  return c?.rpc && c?.address && c?.key ? c : null;
}
const chainFor = (c: { rpc: string; chainId: number }) => defineChain({ id: c.chainId || 31337, name: "anchor", nativeCurrency: { name: "ETH", symbol: "ETH", decimals: 18 }, rpcUrls: { default: { http: [c.rpc] } } });

export async function readAnchoredRoot(period: number): Promise<{ root: string; count: number } | null> {
  const c = anchorConfig();
  if (!c) return null;
  const pc = createPublicClient({ chain: chainFor(c), transport: http(c.rpc) });
  const [root, count] = await pc.readContract({ address: c.address, abi: ANCHOR_ABI, functionName: "getRoot", args: [workspaceId, BigInt(period)] });
  return { root: root.slice(2), count: Number(count) };
}

async function anchor(period: number, root: string, count: number): Promise<{ tx?: string; err?: string }> {
  const c = anchorConfig();
  if (!c) return { err: "no anchor configured" };
  try {
    const chain = chainFor(c), account = privateKeyToAccount(c.key);
    const wc = createWalletClient({ account, chain, transport: http(c.rpc) });
    const pc = createPublicClient({ chain, transport: http(c.rpc) });
    const tx = await wc.writeContract({ address: c.address, abi: ANCHOR_ABI, functionName: "anchorRoot", args: [workspaceId, BigInt(period), ("0x" + root) as Hex, count] });
    const rc = await pc.waitForTransactionReceipt({ hash: tx });
    return rc.status === "success" ? { tx } : { err: "transaction reverted: " + tx };
  } catch (e: any) {
    return { err: (e.shortMessage || e.message || String(e)).slice(0, 300) };
  }
}

export function signedSeal(period: number, root: string, count: number, first: number, last: number) {
  const signed = canon({ v: 1, workspace: WORKSPACE, period_start: period, period_sec: PERIOD_SEC, root, count, first_seq: first, last_seq: last });
  return { signed, sig: sign(null, Buffer.from(signed), sealerPrivate).toString("hex") };
}
export const verifySealSig = (signed: string, sigHex: string, pubRawHex = sealerPublicRaw.toString("hex")) =>
  verify(null, Buffer.from(signed), createPublicKey({ key: Buffer.concat([Buffer.from("302a300506032b6570032100", "hex"), Buffer.from(pubRawHex, "hex")]), format: "der", type: "spki" }), Buffer.from(sigHex, "hex"));

// Seals every period that has closed and still has unsealed entries. Returns what it sealed.
export async function sealDue(now = Date.now()) {
  const openPeriod = periodOf(now);
  const rows = db.prepare("SELECT seq, ts, entry_hash FROM entries WHERE seal_period IS NULL ORDER BY seq").all() as any[];
  const groups = new Map<number, any[]>();
  for (const r of rows) {
    const p = periodOf(r.ts);
    if (p >= openPeriod) continue;
    if (!groups.has(p)) groups.set(p, []);
    groups.get(p)!.push(r);
  }
  const done: any[] = [];
  for (const [p, rs] of [...groups].sort((a, b) => a[0] - b[0])) {
    if (db.prepare("SELECT 1 FROM seals WHERE period_start=?").get(p)) {
      // late entries for an already sealed period cannot be added; they are left visible as unsealed
      continue;
    }
    const root = merkleRoot(rs.map((r) => r.entry_hash));
    const { signed, sig } = signedSeal(p, root, rs.length, rs[0].seq, rs.at(-1).seq);
    db.prepare("INSERT INTO seals(period_start,root,count,first_seq,last_seq,sig,signed,created) VALUES(?,?,?,?,?,?,?,?)")
      .run(p, root, rs.length, rs[0].seq, rs.at(-1).seq, sig, signed, Date.now());
    db.prepare("UPDATE entries SET seal_period=? WHERE seq BETWEEN ? AND ? AND seal_period IS NULL").run(p, rs[0].seq, rs.at(-1).seq);
    const a = await anchor(p, root, rs.length);
    db.prepare("UPDATE seals SET anchor_tx=?, anchor_err=? WHERE period_start=?").run(a.tx ?? null, a.err ?? null, p);
    done.push({ period_start: p, root, count: rs.length, anchor_tx: a.tx ?? null, anchor_err: a.err ?? null });
  }
  return done;
}

// Retry anchoring for seals that failed or were made before an anchor was configured.
export async function retryAnchors() {
  if (!anchorConfig()) return [];
  const out = [];
  for (const s of db.prepare("SELECT * FROM seals WHERE anchor_tx IS NULL ORDER BY period_start").all() as any[]) {
    // a send that timed out may still have landed: if the chain already holds this root, do not send again
    const onChain = await readAnchoredRoot(s.period_start).catch(() => null);
    if (onChain && onChain.root === s.root) {
      db.prepare("UPDATE seals SET anchor_tx=?, anchor_err=NULL WHERE period_start=?").run("confirmed-on-chain", s.period_start);
      out.push({ period_start: s.period_start, tx: "confirmed-on-chain" });
      continue;
    }
    const a = await anchor(s.period_start, s.root, s.count);
    db.prepare("UPDATE seals SET anchor_tx=?, anchor_err=? WHERE period_start=?").run(a.tx ?? null, a.err ?? null, s.period_start);
    out.push({ period_start: s.period_start, ...a });
  }
  return out;
}

export const listSeals = () => db.prepare("SELECT * FROM seals ORDER BY period_start DESC LIMIT 500").all() as any[];
export const sealerPubHex = () => sealerPublicRaw.toString("hex");
