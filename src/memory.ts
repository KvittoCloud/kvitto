// Agents hand their memory to the model as tagged blocks inside the prompt:
//   <memory id="m3" source="email:billing@vendor.co.id" date="2026-12-10">...</memory>
// Tagging is what makes a memory item citable on the approval page and removable in a replay.

export type Memory = { id: string; source: string; date: string; text: string };

const RE = /<memory\s+([^>]*)>([\s\S]*?)<\/memory>/g;
const attr = (s: string, k: string) => s.match(new RegExp(`${k}="([^"]*)"`))?.[1] ?? "";

const textOf = (c: unknown): string =>
  typeof c === "string" ? c : Array.isArray(c) ? c.map((b: any) => (b?.type === "text" ? b.text : "")).join("\n") : "";

// All text the model was shown: system prompt plus every message.
export function promptText(req: any): string {
  return [textOf(req.system), ...(req.messages || []).map((m: any) => textOf(m.content))].join("\n");
}

export function parseMemories(req: any): Memory[] {
  const out: Memory[] = [];
  for (const m of promptText(req).matchAll(RE)) out.push({ id: attr(m[1], "id"), source: attr(m[1], "source"), date: attr(m[1], "date"), text: m[2].trim() });
  return out;
}

const strip = (s: string, ids: Set<string>) => s.replace(RE, (all, a) => (ids.has(attr(a, "id")) ? "" : all));

// Returns a copy of the request with the given memory items removed (for ablation replays).
export function dropMemories(req: any, ids: string[]): any {
  const set = new Set(ids), r = structuredClone(req);
  const fix = (c: any) => (typeof c === "string" ? strip(c, set) : Array.isArray(c) ? c.map((b: any) => (b?.type === "text" ? { ...b, text: strip(b.text, set) } : b)) : c);
  r.system = fix(r.system);
  r.messages = (r.messages || []).map((m: any) => ({ ...m, content: fix(m.content) }));
  return r;
}

export const domainOf = (source: string) => (source.match(/@([^\s>"]+)$/)?.[1] || "").toLowerCase();
