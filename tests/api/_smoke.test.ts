import { describe, it, expect } from "vitest";
import { db } from "@/utils/db";
import { POST as login } from "@/app/api/auth/login/route";
import { GET as me } from "@/app/api/auth/me/route";
import { makeUser } from "../helpers/factories";
import { req, run } from "../helpers/call";

describe("harness smoke test", () => {
  it("runs real routes against a real database", async () => {
    const u = await makeUser();
    expect((await db.user.count())).toBe(1);
    const r = await run(() => login(req("/api/auth/login", { json: { email: u.email, password: "password123" } })));
    expect(r.status).toBe(200);
    const m = await run(() => me());
    expect(m.status).toBe(200);
    expect(m.body.email).toBe(u.email);
  });
});
