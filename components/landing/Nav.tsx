"use client";

import { useEffect, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import LogoutButton from "@/components/LogoutButton";

/** `workspaceHref` is the signed-in user's workspace, `null` when nobody is signed in. A page that already knows
 *  (the landing page reads the session on the server) passes it. Left out, the nav asks the server itself, and shows
 *  neither the sign-in nor the sign-out links until it has the answer, so the wrong ones never flash. */
export default function Nav({ workspaceHref }: { workspaceHref?: string | null }) {
  const [fetched, setFetched] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    if (workspaceHref !== undefined) return;
    let cancelled = false;
    fetch("/api/auth/me")
      .then((r) => (r.ok ? r.json() : null))
      .then((u: { userId: number; username: string | null } | null) => {
        if (!cancelled) setFetched(u ? `/workspace/${u.username ?? u.userId}` : null);
      })
      .catch(() => { if (!cancelled) setFetched(null); });
    return () => { cancelled = true; };
  }, [workspaceHref]);
  const href = workspaceHref !== undefined ? workspaceHref : fetched;
  return (
    <header className="fixed top-0 w-full z-50 bg-gray-900/90 backdrop-blur-sm">
      <div className="container mx-auto px-6 h-16 flex items-center justify-between">
        <Link href="/">
          <Image src="/engenticWhite.png" alt="Engentic" width={140} height={60} />
        </Link>
        <nav className="hidden md:flex items-center gap-8 text-sm text-gray-300">
          <a href="#how-it-works" className="hover:text-white transition-colors">How It Works</a>
          <a href="#demos" className="hover:text-white transition-colors">Demos</a>
          <a href="/modules" className="hover:text-white transition-colors">Modules</a>
          <a href="/accounts" className="hover:text-white transition-colors">Pricing</a>
          {href === undefined ? null : href ? (
            <>
              <LogoutButton redirectTo="/" className="hover:text-white transition-colors">Log Out</LogoutButton>
              <a
                href={href}
                className="bg-blue-600 text-white px-4 py-2 rounded-full hover:bg-blue-500 transition-colors"
              >
                Open Engentic
              </a>
            </>
          ) : (
            <>
              <a href="/login" className="hover:text-white transition-colors">Log In</a>
              <a
                href="/register"
                className="bg-blue-600 text-white px-4 py-2 rounded-full hover:bg-blue-500 transition-colors"
              >
                Create Account
              </a>
            </>
          )}
        </nav>
      </div>
    </header>
  );
}
