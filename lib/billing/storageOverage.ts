// Storage above the included amount is charged on the next invoice. Pure arithmetic, no database.

const GB_BIGINT = BigInt(1_073_741_824);

/** Storage included with each paid plan. A Business team shares one allowance whatever its number of members. */
export const INCLUDED_STORAGE_BYTES = { pro: GB_BIGINT * BigInt(2), business: GB_BIGINT * BigInt(20) } as const;

/** Overage prices in dollars per GB. Placeholders: change them here. */
export const OVERAGE_DOLLARS_PER_GB = { images: 0.25, content: 1.0 } as const;

const BYTES_PER_GB = 1_073_741_824;

export interface Overage {
  imageBytes: bigint;
  contentBytes: bigint;
}

/** The bytes over the included amount, split between pictures and database content in proportion to
 *  how much of each is stored. Nothing is over if the total fits in the allowance. */
export function splitOverage(images: bigint, content: bigint, included: bigint): Overage {
  const total = images + content;
  if (total <= included) return { imageBytes: BigInt(0), contentBytes: BigInt(0) };
  const over = total - included;
  const imageBytes = (over * images) / total;
  return { imageBytes, contentBytes: over - imageBytes };
}

/** Invoice amount in cents for a number of bytes at a dollars-per-GB price. */
export function overageCents(bytes: bigint, dollarsPerGb: number): number {
  return Math.round((Number(bytes) / BYTES_PER_GB) * dollarsPerGb * 100);
}
