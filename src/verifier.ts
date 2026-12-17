// Verifier: checks one receipt end to end and returns every check with a plain reason.
import { db, getBlob } from "./store.ts";
import { getEntry, getBySeq, GENESIS } from "./recorder.ts";
import { commit, hashJson } from "./canon.ts";
import { merkleProof, merkleRoot, verifyProof } from "./merkle.ts";
import { verifySealSig, readAnchoredRoot, sealerPubHex, anchorConfig } from "./sealer.ts";
import { argsRef } from "./gateway.ts";

type Check = { name: string; status: "ok" | "fail" | "pending" | "skipped"; detail: string };

export function proofFor(actionId: string) {
  const st = getEntry(actionId);
  if (!st) return null;
  const seal = st.seal_period != null ? (db.prepare("SELECT * FROM seals WHERE period_start=?").get(st.seal_period) as any) : null;
  if (!seal) return { entry: st.entry, entry_hash: st.entry_hash, seal: null, proof: null, pubkey: sealerPubHex() };
  const hashes = (db.prepare("SELECT entry_hash FROM entries WHERE seq BETWEEN ? AND ? ORDER BY seq").all(seal.first_seq, seal.last_seq) as any[]).map((r) => r.entry_hash);
  return {
    entry: st.entry, entry_hash: st.entry_hash, pubkey: sealerPubHex(),
    seal: { period_start: seal.period_start, root: seal.root, count: seal.count, signed: seal.signed, sig: seal.sig, anchor_tx: seal.anchor_tx, anchor_err: seal.anchor_err },
    proof: merkleProof(hashes, st.entry.seq - seal.first_seq), recomputed_root: merkleRoot(hashes),
  };
}

export async function verifyReceipt(actionId: string): Promise<{ valid: boolean; checks: Check[] }> {
  const checks: Check[] = [];
  const add = (name: string, status: Check["status"], detail: string) => checks.push({ name, status, detail });
  const st = getEntry(actionId);
  if (!st) return { valid: false, checks: [{ name: "exists", status: "fail", detail: "No receipt with this id." }] };

  const h = hashJson(st.entry);
  add("content hash", h === st.entry_hash ? "ok" : "fail", h === st.entry_hash ? "Receipt content matches its hash." : "Receipt content was changed after it was written.");

  const prev = st.entry.seq > 1 ? getBySeq(st.entry.seq - 1) : null;
  const prevOk = st.entry.seq === 1 ? st.entry.prev_hash === GENESIS : prev?.entry_hash === st.entry.prev_hash;
  add("chain link", prevOk ? "ok" : "fail", prevOk ? "Points at the hash of the receipt before it." : "Link to the previous receipt is broken.");

  if (st.entry.args_hash && st.entry.kind === "tool_call") {
    const b = getBlob(argsRef(actionId));
    if (!b) add("args commitment", "skipped", "Args were shredded; the hash remains.");
    else add("args commitment", commit(b.args, b.salt) === st.entry.args_hash ? "ok" : "fail", "Stored args open the committed hash.");
  }

  const p = proofFor(actionId)!;
  if (!p.seal) {
    add("hourly seal", "pending", "This receipt's period has not closed yet, so it is not sealed.");
  } else {
    const inTree = verifyProof(p.entry_hash, p.proof!, p.seal.root) && p.recomputed_root === p.seal.root;
    add("merkle proof", inTree ? "ok" : "fail", inTree ? `Included in the seal for period ${new Date(p.seal.period_start * 1000).toISOString()}.` : "Not included in its period's sealed root.");
    const sigOk = verifySealSig(p.seal.signed, p.seal.sig) && JSON.parse(p.seal.signed).root === p.seal.root;
    add("seal signature", sigOk ? "ok" : "fail", sigOk ? "Root is signed by the sealer key " + p.pubkey.slice(0, 16) + "…" : "Seal signature does not verify.");
    if (!anchorConfig()) add("on-chain anchor", "skipped", "No SealAnchor contract configured.");
    else {
      try {
        const a = await readAnchoredRoot(p.seal.period_start);
        if (!a || /^0+$/.test(a.root)) add("on-chain anchor", "pending", p.seal.anchor_err ? "Not anchored yet: " + p.seal.anchor_err : "Not anchored yet.");
        else add("on-chain anchor", a.root === p.seal.root ? "ok" : "fail", a.root === p.seal.root ? "SealAnchor holds the same root" + (p.seal.anchor_tx ? ` (tx ${p.seal.anchor_tx.slice(0, 12)}…)` : "") + "." : "SealAnchor holds a different root for this period.");
      } catch (e: any) {
        add("on-chain anchor", "pending", "Could not reach the chain: " + (e.shortMessage || e.message));
      }
    }
  }
  return { valid: !checks.some((c) => c.status === "fail"), checks };
}
