import { redirect } from "next/navigation";
import { getSessionUser } from "@/utils/getSessionUser";
import { db } from "@/utils/db";
import LogoutButton from "@/components/LogoutButton";
import ProfileForm from "@/components/profile/ProfileForm";
import ProfileSideMenu, { type ProfileTab } from "@/components/profile/ProfileSideMenu";
import { AiUsageTab, AiPurchasesTab } from "@/components/profile/AiHistoryTabs";
import { getBalanceCredits, unitsToCredits } from "@/utils/aiCredits";
import { brandLabel } from "@/lib/ai/catalog";

const ROW_LIMIT = 100;

const HEADINGS: Record<ProfileTab, { title: string; subtitle: string }> = {
  profile: { title: "Profile", subtitle: "Manage your account information" },
  usage: { title: "AI usage", subtitle: "What your AI requests have cost" },
  purchases: { title: "AI purchases", subtitle: "Money you have added to your AI balance" },
};

/** Start of the current calendar month (UTC), the same boundary the team member limits use. */
function monthStart(): Date {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
}

export const metadata = { title: "Profile - Engentic" };

export default async function ProfilePage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string }>;
}) {
  let session;
  try {
    session = await getSessionUser();
  } catch {
    redirect("/login");
  }

  const { tab: tabParam } = await searchParams;
  const tab: ProfileTab = tabParam === "usage" || tabParam === "purchases" ? tabParam : "profile";
  const { title, subtitle } = HEADINGS[tab];

  let body;
  if (tab === "profile") {
    const user = await db.user.findUnique({
      where: { id: session.userId },
      select: {
        id: true,
        name: true,
        email: true,
        username: true,
        photoUrl: true,
        title: true,
        bio: true,
        organization: true,
        location: true,
        website: true,
        phone: true,
      },
    });
    if (!user) redirect("/login");
    // The form keeps its original width inside the wider page.
    body = <div className="max-w-2xl"><ProfileForm user={user} /></div>;
  } else {
    const userId = session.userId;
    // Rows can belong to the user's own credits (teamId null) or to a team they were charged to.
    const memberships = await db.teamMember.findMany({
      where: { userId },
      include: { team: { select: { id: true, name: true } } },
    });
    const teamNames = new Map(memberships.map((m) => [m.teamId, m.team.name]));
    const accountName = (teamId: number | null) =>
      teamId === null ? "Your balance" : teamNames.get(teamId) ?? `Team ${teamId}`;
    const balance = await getBalanceCredits({ userId, teamId: null });

    if (tab === "usage") {
      const [rows, month, total] = await Promise.all([
        db.aiUsageLog.findMany({ where: { userId }, orderBy: { id: "desc" }, take: ROW_LIMIT + 1 }),
        db.aiUsageLog.aggregate({ where: { userId, createdAt: { gte: monthStart() } }, _sum: { costUnits: true } }),
        db.aiUsageLog.aggregate({ where: { userId }, _sum: { costUnits: true } }),
      ]);
      // Links use each item's slug. An item without one, or since removed, keeps its numeric id.
      const fileIds = rows.flatMap((u) => (u.fileId === null ? [] : [u.fileId]));
      const files = await db.file.findMany({ where: { id: { in: fileIds } }, select: { id: true, slug: true } });
      const slugs = new Map(files.map((f) => [f.id, f.slug]));
      body = (
        <AiUsageTab
          balance={balance}
          monthCredits={unitsToCredits(month._sum.costUnits ?? BigInt(0))}
          totalCredits={unitsToCredits(total._sum.costUnits ?? BigInt(0))}
          truncated={rows.length > ROW_LIMIT}
          rows={rows.slice(0, ROW_LIMIT).map((u) => ({
            id: u.id,
            createdAt: u.createdAt.toISOString(),
            account: accountName(u.teamId),
            pageType: u.pageType,
            fileRef: u.fileId === null ? null : slugs.get(u.fileId) || String(u.fileId),
            source: u.source,
            brand: brandLabel(u.provider),
            model: u.model,
            credits: unitsToCredits(u.costUnits),
            inputTokens: u.inputTokens + u.cacheReadTokens + u.cacheWriteTokens,
            outputTokens: u.outputTokens,
          }))}
        />
      );
    } else {
      const [rows, total] = await Promise.all([
        db.aiCreditPurchase.findMany({ where: { userId }, orderBy: { id: "desc" }, take: ROW_LIMIT + 1 }),
        db.aiCreditPurchase.aggregate({ where: { userId }, _sum: { units: true } }),
      ]);
      body = (
        <AiPurchasesTab
          balance={balance}
          totalCredits={unitsToCredits(total._sum.units ?? BigInt(0))}
          truncated={rows.length > ROW_LIMIT}
          rows={rows.slice(0, ROW_LIMIT).map((p) => ({
            id: p.id,
            createdAt: p.createdAt.toISOString(),
            account: accountName(p.teamId),
            description: p.description ?? p.source,
            credits: unitsToCredits(p.units),
          }))}
        />
      );
    }
  }

  return (
    // relative z-10: the hexagon background is a fixed layer at z-index 0, which paints over page
    // content that is not positioned, so the cards looked see-through.
    <div className="relative z-10 min-h-screen py-12 flex justify-center">
      <div className="w-full max-w-6xl px-4">
        <ProfileSideMenu active={tab} />
        <div className="mb-8 flex items-start justify-between gap-4">
          <div>
            <h1 className="text-3xl font-bold text-gray-900 mb-2">{title}</h1>
            <p className="text-gray-500">{subtitle}</p>
          </div>
          <LogoutButton className="shrink-0 rounded-lg border border-gray-300 bg-white px-4 py-2 text-sm font-medium text-gray-700 transition hover:bg-gray-50 disabled:opacity-60">
            Sign out
          </LogoutButton>
        </div>
        {body}
      </div>
    </div>
  );
}
