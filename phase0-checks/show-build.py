import json
d = json.load(open("/private/tmp/claude-501/-Users-joshuafoxworth-cadwolf/e7caae72-6bdf-43ac-bea1-85ab62c663c9/scratchpad/studio-run.json"))
if "blocks" not in d:
    print(json.dumps(d)[:800])
else:
    print("blocks:", [b["name"] for b in d["blocks"]])
    print("equations:", [b["input"]["raw"] for b in d["blocks"] if b["name"] == "equation_block"])
    print("cost $", d.get("cost"))
