import type { Metadata } from "next";

export const metadata: Metadata = { title: "Tutorials - Engentic" };

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
