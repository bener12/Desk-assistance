// Saved content, one row per item, in the server-only Supabase table
// public.desk_items (id "<kind>:<item id>", kind, data, deleted, updated_at).
// GET  /api/items              -> { items: [{ id, kind, data, deleted, updated_at }] }
// PUT  /api/items { items: [{ id, kind, data, deleted }] } -> { saved: n }
// Only items that changed are sent, so a save never rewrites everything.
import { requireAuth } from "./_auth.js";

const KINDS = new Set(["post", "week", "review", "doc", "thread", "desk"]);

export default async function handler(req, res) {
  if (!requireAuth(req, res)) return;
  const { SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY } = process.env;
  if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) { res.status(500).json({ error: "Cloud storage is not configured on the server." }); return; }
  const base = `${SUPABASE_URL.replace(/\/$/, "")}/rest/v1/desk_items`;
  const headers = { apikey: SUPABASE_SERVICE_ROLE_KEY, Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`, "Content-Type": "application/json" };
  res.setHeader("Cache-Control", "no-store");
  try {
    if (req.method === "GET") {
      const items = [];
      for (let from = 0; ; from += 1000) {
        const r = await fetch(`${base}?select=id,kind,data,deleted,updated_at&order=id`, { headers: { ...headers, Range: `${from}-${from + 999}` } });
        const rows = await r.json();
        if (!r.ok) throw new Error(rows.message || `Supabase error ${r.status}`);
        items.push(...rows);
        if (rows.length < 1000) break;
      }
      res.status(200).json({ items });
      return;
    }
    if (req.method === "PUT") {
      const body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : (req.body || {});
      const list = Array.isArray(body.items) ? body.items : null;
      if (!list || list.length > 500 || !list.every((x) => x && typeof x.id === "string" && x.id.length < 300 && KINDS.has(x.kind))) {
        res.status(400).json({ error: "Body must be { items: [{ id, kind, data, deleted }] } (max 500)." });
        return;
      }
      if (!list.length) { res.status(200).json({ saved: 0 }); return; }
      const now = new Date().toISOString();
      const rows = list.map((x) => ({ id: x.id, kind: x.kind, data: x.deleted ? null : (x.data ?? null), deleted: !!x.deleted, updated_at: now }));
      const r = await fetch(base, { method: "POST", headers: { ...headers, Prefer: "resolution=merge-duplicates,return=minimal" }, body: JSON.stringify(rows) });
      if (!r.ok) { const d = await r.json().catch(() => ({})); throw new Error(d.message || `Supabase error ${r.status}`); }
      res.status(200).json({ saved: rows.length });
      return;
    }
    res.status(405).json({ error: "Method not allowed" });
  } catch (e) {
    res.status(500).json({ error: (e && e.message) || "Cloud storage error." });
  }
}
