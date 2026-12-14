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

  // Logged-out visitors only get names of files that are publicly viewable
  if (!session) {
    if (!(await checkPermission(file.id, 0, "view"))) return NextResponse.json([]);
    const visible = await Promise.all(ancestors.map((a) => checkPermission(a.id, 0, "view")));
    ancestors = ancestors.filter((_, i) => visible[i]);
  }

  return NextResponse.json(
    ancestors.map((a) => ({
      id:   a.id,
      name: a.name,
      type: a.type,
      href: `/${TYPE_ROUTE[a.type] ?? "workspace"}/${a.slug}`,
    })),
  );
}
