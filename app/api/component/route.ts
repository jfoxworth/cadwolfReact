import { textBlockTooLong, trimLargeResults } from "@/utils/blockLimits";
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/utils/db";
import { componentToBlock } from "@/utils/transformers";
import { getSessionUser } from "@/utils/getSessionUser";
import { checkPermission } from "@/utils/checkPermission";
import { embedComponent } from "@/utils/embedComponent";
import { deriveIsRequirement } from "@/utils/requirementFlag";
import { VALID_COMPONENT_TYPE_IDS, badRequest, positiveId, readJson } from "@/utils/inputChecks";
import { checkedOutByOther } from "@/utils/checkoutLock";

// POST /api/component — add a block to a document
export async function POST(req: NextRequest) {
  const { userId } = await getSessionUser();
  const body = await readJson(req);
  const { componentTypeId, content, order, itemid, name } = body;
  const fileId = positiveId(body.fileId);
  if (fileId === null) return badRequest("Invalid file id");
  if (name !== undefined && name !== null && (typeof name !== "string" || name.length > 200)) return badRequest("Invalid name");
  if (itemid !== undefined && itemid !== null && (typeof itemid !== "string" || itemid.length === 0 || itemid.length > 100)) return badRequest("Invalid block id");

  if (!VALID_COMPONENT_TYPE_IDS.has(componentTypeId)) return badRequest("Unknown block type");
  if (content !== undefined && content !== null && typeof content !== "string") return badRequest("Block content must be text");
  if (order !== undefined && !Number.isInteger(order)) return badRequest("Invalid order");
  const tooLong = textBlockTooLong(componentTypeId, content);
  if (tooLong) return badRequest(tooLong);

  const canEdit = await checkPermission(fileId, userId, "edit");
  if (!canEdit) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const locked = await checkedOutByOther(fileId, userId);
  if (locked) return locked;

  // The page has already set the position of every block and saves each one with its own order, so
  // the order is stored exactly as sent. Nothing is shifted here.
  const component = await db.component.create({
    data: {
      fileId,
      componentTypeId,
      content: typeof content === "string" ? trimLargeResults(content) : (content ?? {}),
      order,
      itemid: itemid ?? crypto.randomUUID(),
      name: name ?? null,
      isRequirement: deriveIsRequirement(componentTypeId, content),
      inEdit: 1,
    },
  });

  // Fire-and-forget: keep the RAG index current without making the save wait on it, or
  // making it fail if Voyage is unavailable — the component itself is already saved, which
  // is what actually matters; a stale/missing embedding just means it won't surface in
  // search until the next successful (re-)embed.
  embedComponent(db, component).catch((err) => {
    console.error(`embedComponent failed for component ${component.id}:`, err);
  });

  return NextResponse.json(componentToBlock(component), { status: 201 });
}
