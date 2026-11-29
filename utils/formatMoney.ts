// Client-safe display helpers for AI money. The server and the API still count in "credits"
// (1 credit = $0.001, see utils/aiCredits.ts). The UI shows dollars, so a user never sees the credit unit.

export const CREDITS_PER_DOLLAR = 1000;

export function creditsToDollars(credits: number): number {
  return credits / CREDITS_PER_DOLLAR;
}

/** Dollars for display: two decimals from $1 up, and up to four below it, so that a request costing
 *  a fraction of a cent still shows a value ($0.0101, not $0.01). */
export function formatDollars(dollars: number): string {
  const abs = Math.abs(dollars);
  const text = abs.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: abs >= 1 ? 2 : 4,
  });
  return `${dollars < 0 ? "-" : ""}$${text}`;
}

/** An amount held in credits, shown as dollars. */
export function formatCreditsAsDollars(credits: number): string {
  return formatDollars(creditsToDollars(credits));
}
