// Telegram alert when an action is held for the owner's passkey. Off unless both settings are present:
//   TELEGRAM_BOT_TOKEN  from @BotFather
//   TELEGRAM_CHAT_ID    the owner's chat (send the bot a message, then read it from getUpdates)
// By default the message names only the tool, the tier and the link: amounts and account numbers stay on the
// server. Set TELEGRAM_DETAILS=1 to include the policy reasons as well.
const TOKEN = process.env.TELEGRAM_BOT_TOKEN || "", CHAT = process.env.TELEGRAM_CHAT_ID || "";
const API = process.env.TELEGRAM_API || "https://api.telegram.org";
export const notifyEnabled = () => !!(TOKEN && CHAT);

export function approvalText(o: { tool: string; tier: string; approvalId: string; origin: string; reasons?: string[]; details?: boolean }): string {
  const lines = [`${o.tier === "critical" ? "Critical" : "High"} action waiting for your passkey`, `Tool: ${o.tool}`];
  if (o.details && o.reasons?.length) lines.push("", ...o.reasons.map((r) => "- " + r));
  lines.push("", `Approve or reject: ${o.origin}/app/#/approve/${o.approvalId}`);
  return lines.join("\n");
}

// Fire and forget: a Telegram outage must never block or fail the tool call.
export function notifyApproval(tool: string, tier: string, approvalId: string, reasons: string[] = []) {
  if (!notifyEnabled()) return;
  const origin = (process.env.ORIGIN || `http://localhost:${process.env.PORT || 5940}`).replace(/\/$/, "");
  const text = approvalText({ tool, tier, approvalId, origin, reasons, details: process.env.TELEGRAM_DETAILS === "1" });
  fetch(`${API}/bot${TOKEN}/sendMessage`, {
    method: "POST", headers: { "content-type": "application/json" }, signal: AbortSignal.timeout(8000),
    body: JSON.stringify({ chat_id: CHAT, text, disable_web_page_preview: true }),
  }).then((r) => { if (!r.ok) console.error(`telegram: ${r.status}`); }).catch((e) => console.error("telegram:", e.message));
}
