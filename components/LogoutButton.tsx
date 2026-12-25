"use client";

import { useState } from "react";

/** Ends the session, then goes to `redirectTo`. A full page load is used on purpose, so nothing the signed-in
 *  user saw stays in the browser's page cache. */
export default function LogoutButton({ className, redirectTo = "/login", children = "Log Out" }: {
  className?: string;
  redirectTo?: string;
  children?: React.ReactNode;
}) {
  const [busy, setBusy] = useState(false);
  async function logout() {
    setBusy(true);
    try {
      await fetch("/api/auth/logout", { method: "POST" });
    } finally {
      window.location.assign(redirectTo);
    }
  }
  return (
    <button type="button" onClick={logout} disabled={busy} className={className}>
      {children}
    </button>
  );
}
