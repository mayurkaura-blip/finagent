// Email alerts via the Cloudflare Email Routing / Email Sending `send_email`
// binding. Sends a digest of new watchlist alerts to the user's inbox.
//
// Non-destructive by design: this never touches the zone's apex MX (the user
// runs Zoho there). Sending requires a sender domain onboarded to Email Service
// (e.g. a `mail.` subdomain via Email Sending) and a verified destination — both
// configured out-of-band. The code is defensive: if the binding or config is
// absent, it no-ops cleanly so the app keeps working.

import type { Env, Alert } from "./types";

// Build a minimal RFC 5322 message (no external dependency).
function buildMime(from: string, fromName: string, to: string, subject: string, text: string, html: string): string {
  const boundary = "fa_" + Math.random().toString(36).slice(2);
  const date = new Date().toUTCString();
  const msgId = `<${crypto.randomUUID()}@${from.split("@")[1] || "finagent"}>`;
  return [
    `From: ${fromName} <${from}>`,
    `To: ${to}`,
    `Subject: ${subject}`,
    `Message-ID: ${msgId}`,
    `Date: ${date}`,
    `MIME-Version: 1.0`,
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
    ``,
    `--${boundary}`,
    `Content-Type: text/plain; charset=utf-8`,
    `Content-Transfer-Encoding: 7bit`,
    ``,
    text,
    ``,
    `--${boundary}`,
    `Content-Type: text/html; charset=utf-8`,
    `Content-Transfer-Encoding: 7bit`,
    ``,
    html,
    ``,
    `--${boundary}--`,
    ``,
  ].join("\r\n");
}

function sevEmoji(sev: string): string {
  return sev === "positive" ? "🟢" : sev === "warning" ? "🔴" : "🔵";
}

export interface EmailResult {
  sent: boolean;
  reason?: string;
}

// Send a digest of the given alerts. Returns {sent:false, reason} when email
// isn't configured yet (so callers can log without crashing).
export async function sendAlertDigest(env: Env, alerts: Alert[]): Promise<EmailResult> {
  if (!alerts.length) return { sent: false, reason: "no alerts" };
  const binding = (env as any).SEND_EMAIL;
  const to = env.ALERT_EMAIL;
  const from = env.EMAIL_FROM || "alerts@mail.mayurdemo.xyz";
  if (!binding) return { sent: false, reason: "SEND_EMAIL binding not configured" };
  if (!to) return { sent: false, reason: "ALERT_EMAIL not set" };

  const subject =
    alerts.length === 1
      ? `FinAgent: ${alerts[0].title}`
      : `FinAgent: ${alerts.length} watchlist alerts`;

  const lines = alerts.map((a) => `${sevEmoji(a.severity)} ${a.title}\n   ${a.detail}`);
  const text = `FinAgent watchlist update\n\n${lines.join("\n\n")}\n\n— Educational information only, not financial advice.\nManage alerts: https://finagent.mayurdemo.xyz`;

  const rows = alerts
    .map(
      (a) => `<tr><td style="padding:10px 14px;border-bottom:1px solid #1f2937;">
        <div style="font-weight:600;color:#e6edf6;">${sevEmoji(a.severity)} ${escapeHtml(a.title)}</div>
        <div style="color:#9aa7b8;font-size:13px;margin-top:2px;">${escapeHtml(a.detail)}</div>
      </td></tr>`,
    )
    .join("");
  const html = `<!doctype html><html><body style="margin:0;background:#0b0f17;font-family:ui-sans-serif,system-ui,sans-serif;">
    <div style="max-width:560px;margin:0 auto;padding:24px;">
      <div style="font-size:20px;font-weight:700;color:#e6edf6;margin-bottom:4px;">Fin<span style="color:#f6821f;">Agent</span></div>
      <div style="color:#9aa7b8;font-size:13px;margin-bottom:16px;">Watchlist update — ${alerts.length} alert${alerts.length > 1 ? "s" : ""}</div>
      <table style="width:100%;border-collapse:collapse;background:#111826;border-radius:12px;overflow:hidden;">${rows}</table>
      <a href="https://finagent.mayurdemo.xyz" style="display:inline-block;margin-top:18px;background:#f6821f;color:#0b0f17;font-weight:600;text-decoration:none;padding:10px 18px;border-radius:8px;">Open FinAgent</a>
      <div style="color:#5b6675;font-size:11px;margin-top:18px;line-height:1.5;">Educational information only — not financial advice and not from a registered investment adviser. You're receiving this because you enabled watchlist alerts in FinAgent.</div>
    </div></body></html>`;

  try {
    const { EmailMessage } = await import("cloudflare:email");
    const raw = buildMime(from, "FinAgent", to, subject, text, html);
    const msg = new EmailMessage(from, to, raw);
    await binding.send(msg);
    return { sent: true };
  } catch (e) {
    return { sent: false, reason: e instanceof Error ? e.message : String(e) };
  }
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c] || c);
}
