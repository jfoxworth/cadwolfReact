import sys
t = open(f"phase0-checks/chat-{sys.argv[1]}-traces.txt", errors="replace").read()
print("  size", len(t), "| compressed:", "�" in t[:5000])
for label, needle in [("user prompt", "please help"), ("page contents", "a = 1m"), ("model reply", "This is the answer"), ("thinking", "plan the edit"), ("tool result", "Proposed to the user"), ("our cost", '"cost"'), ("tag user", "userId:1"), ("tag brand", "brand:anthropic"), ("tag model", "model:sonnet"), ("run name chat", '"chat"'), ("email", "local@example.test"), ("user name", "Local Test"), ("API key", '"fake"')]:
    print(f"  {label:14} {t.count(needle)}")
