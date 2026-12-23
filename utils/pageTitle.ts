import { db } from "@/utils/db";
import { getSessionUserOrNull } from "@/utils/getSessionUser";
import { resolveFileRoute } from "@/utils/resolveRoute";
import { checkPermission } from "@/utils/checkPermission";

export type ItemPageType = "document" | "workspace" | "dataset" | "part-tree";

/** The words in front of the item's name in the browser tab. */
const PREFIX: Record<ItemPageType, string> = {
  document: "Engentic document",
  workspace: "Workspace",
  dataset: "Dataset",
  "part-tree": "Part tree",
};

const NANOID_RE = /^[A-Za-z0-9_-]{10}$/;

/** Finds the item the same way the page does (the dataset page has its own lookup). */
async function findItemId(type: ItemPageType, slug: string[], userId: number): Promise<number | null> {
  if (type !== "dataset") return (await resolveFileRoute(type, slug, userId))?.id ?? null;

  const single = slug.length === 1 ? slug[0] : null;
  if (single && /^\d+$/.test(single)) return Number(single);
  if (single && NANOID_RE.test(single)) {
    return (await db.file.findUnique({ where: { slug: single }, select: { id: true } }))?.id ?? null;
  }
  const f = await db.file.findFirst({
    where: { name: { equals: slug[slug.length - 1], mode: "insensitive" }, userId, deletedAt: null, fileTypeId: "Dataset" },
    select: { id: true },
  });
  return f?.id ?? null;
}

/** The browser tab title for an item page: "<type> - <name>". The name is shown only if the person
 *  looking is allowed to view the item, so a private item's name never reaches the title. */
export async function itemPageTitle(type: ItemPageType, slug: string[]): Promise<string> {
  const prefix = PREFIX[type];
  const session = await getSessionUserOrNull();
  const userId = session?.userId ?? 0;

  const id = await findItemId(type, slug, userId);
  if (!id) return `${prefix} - not found`;
  if (!(await checkPermission(id, userId, "view"))) return `${prefix} - not found`;

  const file = await db.file.findUnique({ where: { id }, select: { name: true } });
  return file?.name ? `${prefix} - ${file.name}` : `${prefix} - not found`;
}
