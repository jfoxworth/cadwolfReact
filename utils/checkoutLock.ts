// The checkout of a document. While one person holds it, nobody else may save blocks into the document: the
// page already hides the editing controls from them, and this makes the server refuse too, so an old open page
// or a direct request cannot overwrite the holder's work. A document nobody has checked out is not refused.
import { NextResponse } from "next/server";
import { db } from "@/utils/db";

/** A 409 answer when someone other than `userId` holds the checkout of this file, otherwise null. */
export async function checkedOutByOther(fileId: number, userId: number): Promise<NextResponse | null> {
  const file = await db.file.findUnique({ where: { id: fileId }, select: { lockedBy: true } });
  if (!file || file.lockedBy === null || file.lockedBy === userId) return null;
  const holder = await db.user.findUnique({ where: { id: file.lockedBy }, select: { name: true } });
  return NextResponse.json(
    { error: `This document is checked out by ${holder?.name ?? "another user"}, so your changes were not saved.`, lockedBy: file.lockedBy },
    { status: 409 },
  );
}
