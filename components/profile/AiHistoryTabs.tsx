import Link from "next/link";
import { formatCreditsAsDollars } from "@/utils/formatMoney";

export interface UsageRow {
  id: number;
  createdAt: string;
  account: string;
  /** document, dataset, workspace or part-tree. */
  pageType: string;
  /** The item the money was spent on. The Type links to it by this id. Null when the request was not on a specific item. */
  fileId: number | null;
  source: string;
  /** The company: Claude, OpenAI, ... */
  brand: string;
  model: string;
  /** Cost, in credits (the API unit). Shown as dollars. */
  credits: number;
  /** Everything sent to the model, including cached input. */
  inputTokens: number;
  outputTokens: number;
}

export interface PurchaseRow {
  id: number;
  createdAt: string;
  account: string;
  description: string;
  credits: number;
}

function formatWhen(iso: string) {
  return new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

function Stat({ label, value, negative }: { label: string; value: string; negative?: boolean }) {
  return (
    <div className="bg-white rounded-2xl border border-gray-200 p-4">
      <p className="text-xs font-semibold text-gray-500 uppercase">{label}</p>
      <p className={`text-2xl font-bold mt-1 ${negative ? "text-red-600" : "text-gray-900"}`}>{value}</p>
    </div>
  );
}

const TYPE_LABELS: Record<string, string> = {
  document: "Document",
  dataset: "Dataset",
  workspace: "Workspace",
  "part-tree": "Part tree",
};

const SHOWN_NOTE ="Showing the most recent 100 entries.";

export function AiUsageTab({
  balance, monthCredits, totalCredits, rows, truncated,
}: {
  balance: number;
  monthCredits: number;
  totalCredits: number;
  rows: UsageRow[];
  truncated: boolean;
}) {
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <Stat label="Your balance" value={formatCreditsAsDollars(balance)} negative={balance <= 0} />
        <Stat label="Spent this month" value={formatCreditsAsDollars(monthCredits)} />
        <Stat label="Spent in total" value={formatCreditsAsDollars(totalCredits)} />
      </div>
      <p className="text-xs text-gray-500">
        What your requests cost, whether they were charged to your own balance or to a team&apos;s. Each cost is worked out from the model&apos;s token prices.
        The balance is your own. Team balances are on the <Link href="/billing" className="text-blue-600 hover:underline">Billing</Link> page.
      </p>

      <div className="bg-white rounded-2xl border border-gray-200 p-6">
        {rows.length === 0 ? (
          <p className="text-sm text-gray-500">No AI use yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-gray-700">
              <thead>
                <tr className="text-left text-gray-500 uppercase">
                  <th className="pb-2 pr-3 font-semibold">When</th>
                  <th className="pb-2 pr-3 font-semibold">Type</th>
                  <th className="pb-2 pr-3 font-semibold">Charged to</th>
                  <th className="pb-2 pr-3 font-semibold">What</th>
                  <th className="pb-2 pr-3 font-semibold">Brand</th>
                  <th className="pb-2 pr-3 font-semibold">Model</th>
                  <th className="pb-2 pr-3 text-right font-semibold">Tokens in</th>
                  <th className="pb-2 pr-3 text-right font-semibold">Tokens out</th>
                  <th className="pb-2 text-right font-semibold">Cost</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((u) => (
                  <tr key={u.id} className="border-t border-gray-100">
                    <td className="py-1.5 pr-3 whitespace-nowrap">{formatWhen(u.createdAt)}</td>
                    <td className="py-1.5 pr-3 whitespace-nowrap">
                      {u.fileId !== null ? (
                        <Link href={`/${u.pageType}/${u.fileId}`} className="text-blue-600 hover:underline">
                          {TYPE_LABELS[u.pageType] ?? u.pageType}
                        </Link>
                      ) : (
                        <span>{TYPE_LABELS[u.pageType] ?? u.pageType}</span>
                      )}
                    </td>
                    <td className="py-1.5 pr-3">{u.account}</td>
                    <td className="py-1.5 pr-3">{u.source.replace(/_/g, " ")}</td>
                    <td className="py-1.5 pr-3">{u.brand}</td>
                    <td className="py-1.5 pr-3">{u.model}</td>
                    <td className="py-1.5 pr-3 text-right whitespace-nowrap">{u.inputTokens.toLocaleString()}</td>
                    <td className="py-1.5 pr-3 text-right whitespace-nowrap">{u.outputTokens.toLocaleString()}</td>
                    <td className="py-1.5 text-right whitespace-nowrap">-{formatCreditsAsDollars(u.credits)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {truncated && <p className="text-xs text-gray-400 mt-3">{SHOWN_NOTE}</p>}
      </div>
    </div>
  );
}

export function AiPurchasesTab({
  balance, totalCredits, rows, truncated,
}: {
  balance: number;
  totalCredits: number;
  rows: PurchaseRow[];
  truncated: boolean;
}) {
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <Stat label="Your balance" value={formatCreditsAsDollars(balance)} negative={balance <= 0} />
        <Stat label="Added in total" value={formatCreditsAsDollars(totalCredits)} />
      </div>
      <p className="text-xs text-gray-500">
        Money you added to your AI balance, or were given. To add more, go to the <Link href="/billing" className="text-blue-600 hover:underline">Billing</Link> page.
      </p>

      <div className="bg-white rounded-2xl border border-gray-200 p-6">
        {rows.length === 0 ? (
          <p className="text-sm text-gray-500">No purchases yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-gray-700">
              <thead>
                <tr className="text-left text-gray-500 uppercase">
                  <th className="pb-2 pr-3 font-semibold">When</th>
                  <th className="pb-2 pr-3 font-semibold">Added to</th>
                  <th className="pb-2 pr-3 font-semibold">What</th>
                  <th className="pb-2 text-right font-semibold">Amount</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((p) => (
                  <tr key={p.id} className="border-t border-gray-100">
                    <td className="py-1.5 pr-3 whitespace-nowrap">{formatWhen(p.createdAt)}</td>
                    <td className="py-1.5 pr-3">{p.account}</td>
                    <td className="py-1.5 pr-3">{p.description}</td>
                    <td className="py-1.5 text-right whitespace-nowrap">+{formatCreditsAsDollars(p.credits)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {truncated && <p className="text-xs text-gray-400 mt-3">{SHOWN_NOTE}</p>}
      </div>
    </div>
  );
}
