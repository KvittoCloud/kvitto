// SealAnchor setup from the site admin panel, with the owner's own wallet.
//   - The server makes a sealer wallet (data/sealer-wallet.key, mode 600). It only anchors roots and holds gas money.
//   - The owner's wallet deploys SealAnchor and registers the workspace with that sealer, so the owner owns the
//     workspace and can rotate a leaked sealer key on chain. The owner's key never reaches the server.
//   - The server then checks the chain (code, owner, sealer) before it writes data/anchor.json.
import { existsSync, readFileSync, writeFileSync, copyFileSync } from "node:fs";
import { join } from "node:path";
import { createPublicClient, http, defineChain, encodeFunctionData, formatEther, isAddress, getAddress, type Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { DATA } from "./store.ts";
import { ANCHOR_ABI, anchorConfig, workspaceId } from "./sealer.ts";
import { PKG_ROOT } from "./paths.ts";

export const SETUP = {
  rpc: process.env.ANCHOR_SETUP_RPC || "https://rpc.mainnet.chain.robinhood.com",
  chainId: Number(process.env.ANCHOR_SETUP_CHAIN_ID || 4663),
  name: process.env.ANCHOR_SETUP_CHAIN_NAME || "Robinhood Chain",
  explorer: (process.env.ANCHOR_SETUP_EXPLORER ?? "https://robinhoodchain.blockscout.com").replace(/\/$/, ""),
};
const KEY_FILE = join(DATA, "sealer-wallet.key");
const client = () => createPublicClient({ chain: defineChain({ id: SETUP.chainId, name: SETUP.name, nativeCurrency: { name: "ETH", symbol: "ETH", decimals: 18 }, rpcUrls: { default: { http: [SETUP.rpc] } } }), transport: http(SETUP.rpc) });

export function sealerWallet(): { address: Hex; key: Hex } {
  if (!existsSync(KEY_FILE)) writeFileSync(KEY_FILE, generatePrivateKey(), { mode: 0o600 });
  const key = readFileSync(KEY_FILE, "utf8").trim() as Hex;
  return { address: privateKeyToAccount(key).address, key };
}

const artifact = () => JSON.parse(readFileSync(join(PKG_ROOT, "contracts/artifacts/contracts/SealAnchor.sol/SealAnchor.json"), "utf8"));

export async function anchorSetupInfo() {
  const s = sealerWallet(), c = anchorConfig();
  const balance = await client().getBalance({ address: c ? privateKeyToAccount(c.key).address : s.address }).then(formatEther).catch(() => null);
  return {
    configured: !!c, address: c?.address ?? null, chain_id: c?.chainId ?? SETUP.chainId, chain_name: SETUP.name, rpc: SETUP.rpc, explorer: SETUP.explorer,
    workspace_id: workspaceId, sealer: c ? privateKeyToAccount(c.key).address : s.address, sealer_balance: balance,
    // what the owner's wallet sends: the contract bytecode, then registerWorkspace(workspaceId, sealer)
    deploy_data: c ? null : (artifact().bytecode as Hex),
    register_data: c ? null : encodeFunctionData({ abi: ANCHOR_ABI, functionName: "registerWorkspace", args: [workspaceId as Hex, s.address] }),
  };
}

// The owner says "SealAnchor is at <address>". Trust nothing: read the chain, then wire it up.
export async function confirmAnchor(address: string, owner: string) {
  if (!isAddress(address)) throw new Error("that is not a contract address");
  if (anchorConfig()) throw new Error("seals already go on chain; this server already has a SealAnchor");
  const a = getAddress(address), pc = client(), s = sealerWallet();
  if (!(await pc.getCode({ address: a }))) throw new Error(`there is no contract at ${a} on ${SETUP.name}`);
  let w: readonly [Hex, Hex];
  try { w = await pc.readContract({ address: a, abi: ANCHOR_ABI, functionName: "workspaces", args: [workspaceId as Hex] }); }
  catch { throw new Error("that contract is not a SealAnchor"); }
  if (w[0].toLowerCase() !== owner.toLowerCase()) throw new Error("the workspace on that contract is not registered by the admin wallet");
  if (w[1].toLowerCase() !== s.address.toLowerCase()) throw new Error("the workspace on that contract uses a different sealer than this server's");
  const f = join(DATA, "anchor.json");
  if (existsSync(f)) copyFileSync(f, join(DATA, `anchor.before-${Date.now()}.json`));
  writeFileSync(f, JSON.stringify({ rpc: SETUP.rpc, address: a, key: s.key, chainId: SETUP.chainId, owner: getAddress(owner), note: "sealer wallet key: it can only anchor roots" }, null, 2), { mode: 0o600 });
  return { address: a, sealer: s.address, owner: getAddress(owner) };
}
