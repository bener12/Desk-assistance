import { requireAuth } from "./_auth.js";

// Vercel serverless function that proxies requests to the Anthropic Messages API.
// The API key stays server-side (set ANTHROPIC_API_KEY in the Vercel project's
// Environment Variables) so it is never exposed to the browser, and this also
// avoids the CORS block on calling api.anthropic.com directly from a page.

export default async function handler(req, res) {
  if (req.method !== "POST") {
    res.status(405).json({ error: "Method not allowed" });
    return;
  }
  if (!requireAuth(req, res)) return;

  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    res.status(500).json({ error: "Server is not configured: ANTHROPIC_API_KEY is missing." });
    return;
  }

  try {
    const body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : (req.body || {});
    const { model, max_tokens, system, messages, web_search } = body;

    if (!Array.isArray(messages) || messages.length === 0) {
      res.status(400).json({ error: "Request must include a non-empty 'messages' array." });
      return;
    }

    const payload = {
      model: model || "claude-haiku-4-5-20251001",
      max_tokens: max_tokens || 1000,
      messages,
    };
    if (system) payload.system = system;
    // Only the hosted web search tool may be switched on from the browser.
    if (web_search) payload.tools = [{ type: "web_search_20260318", name: "web_search", max_uses: 5 }];

    const send = () => fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": apiKey,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify(payload),
    });

    let upstream = await send();
    let data = await upstream.json().catch(() => ({}));
    // If the account or model doesn't accept the newer search tool, retry once
    // with the basic web search tool before giving up.
    if (web_search && upstream.status === 400 && /web_search|tool/i.test(JSON.stringify(data.error || ""))) {
      payload.tools = [{ type: "web_search_20250305", name: "web_search", max_uses: 5 }];
      upstream = await send();
      data = await upstream.json().catch(() => ({}));
    }
    // Web search can pause a long turn; continue it a few times, and collect
    // every source the search returned so the page can show where facts came from.
    const sources = [];
    const collect = (d) => (d.content || []).forEach((b) => {
      if (b.type === "web_search_tool_result" && Array.isArray(b.content)) {
        b.content.forEach((r) => { if (r.url && !sources.some((x) => x.url === r.url)) sources.push({ url: r.url, title: r.title || r.url, page_age: r.page_age || "" }); });
      }
    });
    collect(data);
    for (let i = 0; web_search && upstream.ok && data.stop_reason === "pause_turn" && i < 4; i++) {
      payload.messages = [...payload.messages, { role: "assistant", content: data.content }];
      upstream = await send();
      data = await upstream.json().catch(() => ({}));
      collect(data);
    }
    if (web_search) data.sources = sources;
    res.status(upstream.status).json(data);
  } catch (e) {
    res.status(500).json({ error: (e && e.message) || "Unexpected error contacting the model." });
  }
}
