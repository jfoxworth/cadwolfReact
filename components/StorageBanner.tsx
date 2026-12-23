import Link from "next/link";

/** Shown to a paying user whose storage has reached the storage that is included. Going over is allowed;
 *  the extra is added to the next invoice. */
export default function StorageBanner({ usedGb, includedGb }: { usedGb: string; includedGb: string }) {
  return (
    <div className="w-full bg-amber-50 border-b border-amber-200 px-4 py-2 flex items-center justify-center gap-3 text-sm text-amber-800">
      <span>
        You have reached your included storage ({usedGb} GB used of {includedGb} GB). Anything above it is added to your next invoice.
      </span>
      <Link href="/billing" className="underline font-medium hover:text-amber-900">
        Billing
      </Link>
    </div>
  );
}
