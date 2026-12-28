import { checkPermission } from "@/utils/checkPermission";

const MAX_IDS = 500;

/** The ids from a request that are whole numbers and name a file the person (userId, or null when signed
 *  out) may view. Public files are included. Anything else is dropped without saying why. */
export async function viewableFileIds(ids: unknown, userId: number | null): Promise<number[]> {
  if (!Array.isArray(ids)) return [];
  const wanted = [...new Set(ids.slice(0, MAX_IDS).map(Number).filter((n) => Number.isInteger(n) && n > 0))];
  const ok = await Promise.all(wanted.map((id) => checkPermission(id, userId ?? 0, "view")));
  return wanted.filter((_, i) => ok[i]);
}
