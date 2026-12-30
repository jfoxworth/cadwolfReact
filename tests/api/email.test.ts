import { describe, it, expect, vi, beforeEach } from "vitest";

// The real email templates, with the mail server replaced by a recorder.
const sent: Array<{ to: string; subject: string; html: string }> = [];
vi.mock("nodemailer", () => ({
  default: { createTransport: () => ({ sendMail: async (m: { to: string; subject: string; html: string }) => { sent.push(m); } }) },
}));
const real = await vi.importActual<typeof import("@/utils/email")>("@/utils/email");
beforeEach(() => { sent.length = 0; });

describe("email templates (EMAIL-04)", () => {
  it("EMAIL-04 a team name or role is shown as text: tags, quotes and ampersands are escaped in the body", async () => {
    await real.sendTeamInviteEmail("a@example.com", "https://x.test/accept-invite?token=t", `<img src=x onerror=alert(1)> & "Co" 'x'`, `<b>admin</b>`);
    const html = sent[0].html;
    expect(html).not.toContain("<img");
    expect(html).not.toContain("<b>admin</b>");
    expect(html).toContain("&lt;img src=x onerror=alert(1)&gt; &amp; &quot;Co&quot; &#39;x&#39;");
    expect(html).toContain("https://x.test/accept-invite?token=t");
  });

  it("EMAIL-04b an ordinary team name comes through unchanged", async () => {
    await real.sendTeamInviteEmail("a@example.com", "https://x.test/i", "Acme Engineering", "member");
    expect(sent[0].html).toContain("<strong>Acme Engineering</strong>");
    expect(sent[0].subject).toBe("You've been invited to join Acme Engineering on Engentic");
  });

  it("EMAIL-04c each email goes to the right address and carries its link as the button and as plain text", async () => {
    await real.sendVerificationEmail("v@example.com", "https://x.test/verify-email?token=1");
    await real.sendPasswordResetEmail("r@example.com", "https://x.test/reset-password?token=2");
    await real.sendEmailChangeEmail("c@example.com", "https://x.test/confirm-email-change?token=3");
    expect(sent.map((m) => m.to)).toEqual(["v@example.com", "r@example.com", "c@example.com"]);
    for (const [i, url] of ["https://x.test/verify-email?token=1", "https://x.test/reset-password?token=2", "https://x.test/confirm-email-change?token=3"].entries()) {
      expect(sent[i].html.split(url).length - 1).toBeGreaterThanOrEqual(2);
    }
  });
});

// ---- a mail service that is down (EMAIL-03) -------------------------------------------------------------------
import { POST as register } from "@/app/api/auth/register/route";
import { POST as forgot } from "@/app/api/auth/forgot-password/route";
import { POST as sendVerification } from "@/app/api/auth/send-verification/route";
import { POST as changeEmail } from "@/app/api/auth/request-email-change/route";
import { POST as invite } from "@/app/api/teams/[id]/invites/route";
import { mail, mailControl } from "../helpers/mail";
import { makeUser, makeTeam } from "../helpers/factories";
import { actAs } from "../helpers/session";
import { req, run, ctx } from "../helpers/call";

let n = 0;
const ip = () => ({ "x-forwarded-for": `10.7.7.${++n}` });

describe("when the mail service is down (EMAIL-03)", () => {
  it("EMAIL-03 password reset, verification resend, email change and team invite each answer with a plain error (502) and send nothing", async () => {
    const u = await makeUser({ emailVerifiedAt: null });
    mailControl.fail = true;
    const f = await run(() => forgot(req("/x", { json: { email: u.email }, headers: ip() })));
    expect(f.status).toBe(502);
    expect(f.body.error).toMatch(/try again/);
    await actAs(u);
    const v = await run(() => sendVerification(req("/x", { method: "POST", headers: ip() })));
    expect(v.status).toBe(502);
    const c = await run(() => changeEmail(req("/x", { json: { newEmail: "new@example.com", currentPassword: "password123" }, headers: ip() })));
    expect(c.status).toBe(502);
    const owner = await makeUser(); const t = await makeTeam(owner);
    await actAs(owner);
    const i = await run(() => invite(req("/x", { json: { email: "guest@example.com" } }), ctx({ id: t.id })));
    expect(i.status).toBe(502);
    expect(mail).toHaveLength(0);
  });

  it("EMAIL-03b registration still succeeds when the verification email cannot be sent (the person can ask for another), and the same calls work once the service is back", async () => {
    mailControl.fail = true;
    const r = await run(() => register(req("/x", { json: { name: "Ann", email: "ann@example.com", password: "password123", username: "ann_x", acceptedTerms: true }, headers: ip() })));
    expect(r.status).toBe(201);
    mailControl.fail = false;
    const u = await makeUser();
    const f = await run(() => forgot(req("/x", { json: { email: u.email }, headers: ip() })));
    expect(f.status).toBe(200);
    expect(mail.map((m) => m.kind)).toEqual(["reset"]);
  });
});
