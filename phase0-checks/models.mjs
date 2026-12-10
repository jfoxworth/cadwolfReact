const get = async (name, url, headers, pick) => {
  try {
    const r = await fetch(url, { headers });
    const j = await r.json();
    if (!r.ok) return console.log(name, "HTTP", r.status, JSON.stringify(j).slice(0, 300));
    console.log(name, pick(j).sort().join(" "));
  } catch (e) { console.log(name, "FAILED", e.message); }
};
const e = process.env;
await get("ANTHROPIC:", "https://api.anthropic.com/v1/models?limit=100", { "x-api-key": e.ANTHROPIC_API_KEY, "anthropic-version": "2023-06-01" }, (j) => j.data.map((m) => m.id));
await get("OPENAI:", "https://api.openai.com/v1/models", { Authorization: `Bearer ${e.OPENAI_API_KEY}` }, (j) => j.data.map((m) => m.id).filter((id) => /^gpt-[56]/.test(id)));
await get("GOOGLE:", "https://generativelanguage.googleapis.com/v1beta/models?pageSize=200", { "x-goog-api-key": e.GOOGLE_API_KEY }, (j) => j.models.map((m) => m.name.replace("models/", "")).filter((id) => /gemini-[34]/.test(id)));
await get("XAI:", "https://api.x.ai/v1/models", { Authorization: `Bearer ${e.XAI_API_KEY}` }, (j) => j.data.map((m) => m.id));
await get("FIREWORKS (US):", "https://us.api.fireworks.ai/inference/v1/models", { Authorization: `Bearer ${e.FIREWORKS_API_KEY}` }, (j) => j.data.map((m) => m.id).filter((id) => /deepseek/i.test(id)));
