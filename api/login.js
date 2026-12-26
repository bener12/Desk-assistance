// POST /api/login { password } -> sets the session cookie.
// Lockout: 5 wrong tries from one network in 15 minutes, or 30 wrong tries
// site-wide in an hour, blocks further attempts for a while.
import crypto from "crypto";
import { COOKIE, SESSION_DAYS, makeSession } from "./_auth.js";

const sha = (s) => crypto.createHash("sha256").update(String(s)).digest();

export default async function handler(req, res) {
  if (req.method !== "POST") { res.status(405).json({ error: "Method not allowed" }); return; }
  const { DESK_ADMIN_PASSWORD, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY } = process.env;
  if (!DESK_ADMIN_PASSWORD || !SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
    res.status(500).json({ error: "Login is not configured on the server (DESK_ADMIN_PASSWORD missing)." });
    return;
  }
  const base = `${SUPABASE_URL.replace(/\/$/, "")}/rest/v1/desk_login_attempts`;
  const headers = { apikey: SUPABASE_SERVICE_ROLE_KEY, Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`, "Content-Type": "application/json" };
  const ip = String(req.headers["x-forwarded-for"] || req.socket?.remoteAddress || "unknown").split(",")[0].trim();
  const ipHash = crypto.createHash("sha256").update(`desk-ip|${ip}`).digest("hex").slice(0, 32);

  const count = async (query) => {
    const r = await fetch(`${base}?select=id&ok=eq.false&${query}`, { headers: { ...headers, Prefer: "count=exact", Range: "0-0" } });
    const range = r.headers.get("content-range") || "*/0";
    return Number(range.split("/")[1]) || 0;
  };
  try {
    const since15 = new Date(Date.now() - 15 * 60000).toISOString();
    const since60 = new Date(Date.now() - 60 * 60000).toISOString();
    const [mine, all] = await Promise.all([
      count(`ip_hash=eq.${ipHash}&created_at=gte.${since15}`),
      count(`created_at=gte.${since60}`),
    ]);
    if (mine >= 5 || all >= 30) {
      res.status(429).json({ error: "Too many wrong attempts. Try again in 15 minutes." });
      return;
    }

    const body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : (req.body || {});
    const ok = crypto.timingSafeEqual(sha(body.password || ""), sha(DESK_ADMIN_PASSWORD));
    await fetch(base, { method: "POST", headers: { ...headers, Prefer: "return=minimal" }, body: JSON.stringify({ ip_hash: ipHash, ok }) });
    if (!ok) { res.status(401).json({ error: "Wrong password." }); return; }

    res.setHeader("Set-Cookie", `${COOKIE}=${encodeURIComponent(makeSession())}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${SESSION_DAYS * 86400}`);
    res.status(200).json({ ok: true });
  } catch (e) {
    res.status(500).json({ error: (e && e.message) || "Login failed." });
  }
}
