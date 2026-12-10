import json
S = "/private/tmp/claude-501/-Users-joshuafoxworth-cadwolf/e7caae72-6bdf-43ac-bea1-85ab62c663c9/scratchpad"
d = json.load(open(f"{S}/studio-run.json"))
if "messages" not in d:
    print(json.dumps(d)[:800])
else:
    for m in d["messages"]:
        c = m["content"]
        t = c if isinstance(c, str) else " ".join(b.get("text", "[" + b.get("type", "?") + "]") for b in c)
        calls = [x["name"] for x in m.get("tool_calls") or []]
        print(f"{m['type']:6} {t[-200:]!r} {calls or ''}")
    print("cost $", d.get("cost"), "| continuations", d.get("attempt"))
