import json, sys

import re
suite = sys.argv[3] if len(sys.argv) > 3 else "chat-before"
def load(f):
    s = open(f).read()
    s = re.sub(r"build-\d+-", "build-N-", s)
    s = re.sub(r"\"slug\": \"[^\"]*\"", "\"slug\": \"-\"", s)
    s = re.sub(r"\"seconds\": [\d.]+", "\"seconds\": 0", s)
    return json.loads(s)
a = load(f"phase0-checks/{suite}.json")
b = load(f"phase0-checks/chat-{sys.argv[1]}.json")


def diffs(x, y, path):
    if type(x) != type(y):
        return [f"{path}: {json.dumps(x)[:150]}  ->  {json.dumps(y)[:150]}"]
    if isinstance(x, dict):
        out = []
        for k in sorted(set(x) | set(y)):
            if k in ("balance", "trace_id"):
                continue
            if k not in x:
                out.append(f"{path}.{k}: ADDED {json.dumps(y[k])[:150]}")
            elif k not in y:
                out.append(f"{path}.{k}: REMOVED {json.dumps(x[k])[:150]}")
            else:
                out += diffs(x[k], y[k], f"{path}.{k}")
        return out
    if isinstance(x, list):
        out = [] if len(x) == len(y) else [f"{path}: length {len(x)} -> {len(y)}: {json.dumps(x)[:300]}  ->  {json.dumps(y)[:300]}"]
        return out + [d for i, (p, q) in enumerate(zip(x, y)) for d in diffs(p, q, f"{path}[{i}]")]
    return [] if x == y else [f"{path}: {json.dumps(x)[:150]}  ->  {json.dumps(y)[:150]}"]


for case in a:
    if case.startswith("_"):
        continue
    d = diffs(a[case], b[case], "")
    print(f"{case:24} {'SAME' if not d else f'{len(d)} differences'}")
    for line in d[:int(sys.argv[2]) if len(sys.argv) > 2 else 6]:
        print("    " + line)
