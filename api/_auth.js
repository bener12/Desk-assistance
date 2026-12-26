// Shared login helpers. Files starting with "_" are not exposed as routes.
// The session cookie is signed with a key derived from DESK_ADMIN_PASSWORD, so
// changing the password in Vercel logs every device out.
import crypto from "crypto";

export const COOKIE = "desk_session";
export const SESSION_DAYS = 90;

function key() {
  return crypto.createHash("sha256")
    .update(`desk|${process.env.DESK_ADMIN_PASSWORD || ""}|${process.env.SUPABASE_SERVICE_ROLE_KEY || ""}`)
    .digest();
}

export function makeSession() {
  const exp = String(Date.now() + SESSION_DAYS * 86400000);
  const sig = crypto.createHmac("sha256", key()).update(exp).digest("base64url");
  return `${exp}.${sig}`;
}

export function isAuthed(req) {
  if (!process.env.DESK_ADMIN_PASSWORD) return false;
  const m = new RegExp(`(?:^|;\\s*)${COOKIE}=([^;]+)`).exec(req.headers.cookie || "");
  if (!m) return false;
  const [exp, sig] = decodeURIComponent(m[1]).split(".");
  if (!exp || !sig || !(Number(exp) > Date.now())) return false;
  const good = crypto.createHmac("sha256", key()).update(exp).digest("base64url");
  return sig.length === good.length && crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(good));
}

export function requireAuth(req, res) {
  if (isAuthed(req)) return true;
  res.status(401).json({ error: "Please log in.", login: true });
  return false;
}
