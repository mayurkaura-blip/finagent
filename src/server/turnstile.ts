// Cloudflare Turnstile server-side verification.
// Rule: always browser -> Worker -> siteverify. The secret never touches the client.
import type { Env } from "./types";

const VERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";

// Test secret key that always passes — used in local dev when no real secret set.
// https://developers.cloudflare.com/turnstile/troubleshooting/testing/
const TEST_SECRET = "1x0000000000000000000000000000000AA";

export async function verifyTurnstile(
  env: Env,
  token: string | null,
  ip: string | null,
): Promise<boolean> {
  if (!token) return false;
  const secret = env.TURNSTILE_SECRET_KEY || TEST_SECRET;
  const body = new URLSearchParams({ secret, response: token });
  if (ip) body.set("remoteip", ip);
  try {
    const r = await fetch(VERIFY_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body,
    });
    const out = (await r.json()) as { success: boolean };
    return out.success === true;
  } catch {
    return false;
  }
}
