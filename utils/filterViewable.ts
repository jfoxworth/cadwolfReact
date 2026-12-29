import { checkPermission } from "@/utils/checkPermission";

/** The items (anything with an `id` that is a file id) the person may view, in the same order. */
export async function filterViewable<T extends { id: number }>(items: T[], userId: number): Promise<T[]> {
  const ok = await Promise.all(items.map((i) => checkPermission(i.id, userId, "view")));
  return items.filter((_, i) => ok[i]);
}
