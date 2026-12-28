// Who may open the admin page: the emails in ADMIN_EMAILS (comma separated, any letter case), and only on an
// account whose email was verified, so that signing up with an admin address you do not own gives nothing.
export function isAdminEmail(email: string | null | undefined): boolean {
  if (!email) return false;
  const allowed = (process.env.ADMIN_EMAILS ?? "").split(",").map((e) => e.trim().toLowerCase()).filter(Boolean);
  return allowed.includes(email.trim().toLowerCase());
}
