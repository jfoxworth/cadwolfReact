const key = process.env.OPENAI_API_KEY ?? "";
console.log("key type:", key.startsWith("sk-proj-") ? "project key" : key.startsWith("sk-svcacct-") ? "service account key" : key.startsWith("sk-admin-") ? "ADMIN key" : "other", "| length", key.length);
for (const [name, path, body] of [
  ["Responses", "responses", { model: "gpt-6-luna", input: "Say OK", max_output_tokens: 64 }],
  ["Chat Completions", "chat/completions", { model: "gpt-6-luna", messages: [{ role: "user", content: "Say OK" }], max_completion_tokens: 64 }],
]) {
  const r = await fetch(`https://api.openai.com/v1/${path}`, { method: "POST", headers: { Authorization: `Bearer ${key}`, "content-type": "application/json" }, body: JSON.stringify(body) });
  const j = await r.json();
  console.log(`\n${name}: HTTP ${r.status}`, j.error?.message ?? "OK");
  console.log("organization:", r.headers.get("openai-organization"), "| project:", r.headers.get("openai-project"));
}
