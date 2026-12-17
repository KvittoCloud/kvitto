// Merkle tree over receipt hashes. Leaves and nodes are domain-separated (0x00 / 0x01)
// so a leaf can never be passed off as an inner node.
import { createHash } from "node:crypto";

const h = (prefix: number, ...parts: string[]) => {
  const x = createHash("sha256");
  x.update(Buffer.from([prefix]));
  for (const p of parts) x.update(Buffer.from(p, "hex"));
  return x.digest("hex");
};
export const leafHash = (entryHash: string) => h(0, entryHash);
export const nodeHash = (l: string, r: string) => h(1, l, r);

export type ProofStep = { side: "L" | "R"; hash: string };

function levels(entryHashes: string[]): string[][] {
  if (!entryHashes.length) throw new Error("empty tree");
  const out = [entryHashes.map(leafHash)];
  while (out[out.length - 1].length > 1) {
    const cur = out[out.length - 1], next: string[] = [];
    for (let i = 0; i < cur.length; i += 2) next.push(i + 1 < cur.length ? nodeHash(cur[i], cur[i + 1]) : cur[i]); // odd node is promoted
    out.push(next);
  }
  return out;
}

export const merkleRoot = (entryHashes: string[]) => levels(entryHashes).at(-1)![0];

export function merkleProof(entryHashes: string[], index: number): ProofStep[] {
  const lv = levels(entryHashes), proof: ProofStep[] = [];
  let i = index;
  for (let d = 0; d < lv.length - 1; d++) {
    const cur = lv[d], sib = i ^ 1;
    if (sib < cur.length) proof.push({ side: sib < i ? "L" : "R", hash: cur[sib] });
    i = Math.floor(i / 2);
  }
  return proof;
}

export function verifyProof(entryHash: string, proof: ProofStep[], root: string): boolean {
  let x = leafHash(entryHash);
  for (const s of proof) x = s.side === "L" ? nodeHash(s.hash, x) : nodeHash(x, s.hash);
  return x === root;
}
