import { NextRequest, NextResponse } from "next/server";
import { resolveAncestors } from "@/utils/resolveAncestors";
import { getSessionUserOrNull } from "@/utils/getSessionUser";
import { checkPermission } from "@/utils/checkPermission";
import { resolveFileRoute, TYPE_ROUTE } from "@/utils/resolveRoute";

export async function GET(req: NextRequest) {
  const session = await getSessionUserOrNull(); // Public files need no login
  const path = req.nextUrl.searchParams.get("path") ?? "";
  const [routeType, ...segments] = path.split("/").filter(Boolean).map(decodeURIComponent);
  if (
    (routeType !== "workspace" && routeType !== "document" && routeType !== "dataset" && routeType !== "part-tree") ||
    segments.length === 0
  ) {
    return NextResponse.json([]);
  }

  // Same lookup the pages use: id, slug, username or name path
  const file = await resolveFileRoute(routeType, segments, session?.userId ?? 0);
  if (!file) return NextResponse.json([]);

  let ancestors = await resolveAncestors(file.id);

  // Only names of files the person may view: nothing at all if they may not view this one
  const viewer = session?.userId ?? 0;
  if (!(await checkPermission(file.id, viewer, "view"))) return NextResponse.json([]);
  const visible = await Promise.all(ancestors.map((a) => checkPermission(a.id, viewer, "view")));
  ancestors = ancestors.filter((_, i) => visible[i]);

  return NextResponse.json(
    ancestors.map((a) => ({
      id:   a.id,
      name: a.name,
      type: a.type,
      href: `/${TYPE_ROUTE[a.type] ?? "workspace"}/${a.slug}`,
    })),
  );
}
