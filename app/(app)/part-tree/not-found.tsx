import Link from "next/link";
import type { Metadata } from "next";

export const metadata: Metadata = { title: "Part tree - not found" };

export default function NotFound() {
  return (
    <main className="min-h-screen flex flex-col items-center justify-center gap-3 px-6 text-center">
      <h1 className="text-2xl font-semibold text-gray-900">Not found</h1>
      <p className="text-gray-600">This part tree does not exist, or you do not have access to it.</p>
      <Link href="/" className="text-blue-600 underline">
        Go to the home page
      </Link>
    </main>
  );
}
