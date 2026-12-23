// import SideMenu from "@/components/side-menu/SideMenu"; // hidden — kept for reference
import SideMenuNew from "@/components/side-menu/SideMenuNew";
import HexBackground from "@/components/HexBackground";
import VerificationBanner from "@/components/VerificationBanner";
import StorageBanner from "@/components/StorageBanner";
import { storageStatus } from "@/utils/storageUsage";
import { getSessionUserOrNull } from "@/utils/getSessionUser";
import { db } from "@/utils/db";
import { SideMenuAddProvider } from "@/context/SideMenuAddContext";
import { ChatProvider } from "@/context/ChatContext";
import ChatPanel from "@/components/chat/ChatPanel";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const session = await getSessionUserOrNull();

  let emailVerified = true;
  let storageUsedGb: string | null = null;
  let storageIncludedGb = "";
  let sideMenuUser: { id: number; name: string; email: string; username: string | null } | null = null;

  if (session) {
    const dbUser = await db.user.findUnique({
      where: { id: session.userId },
      select: { emailVerifiedAt: true },
    });
    emailVerified = !!dbUser?.emailVerifiedAt;
    const storage = await storageStatus(session.userId).catch(() => null);
    if (storage && storage.used >= storage.included) {
      storageUsedGb = (Number(storage.used) / 1_073_741_824).toFixed(2);
      storageIncludedGb = String(Number(storage.included) / 1_073_741_824);
    }
    sideMenuUser = { id: session.userId, name: session.userName, email: session.userEmail, username: session.userUsername ?? null };
  }

  const allowedChatUserId = process.env.ALLOWED_CHAT_USER_ID
    ? parseInt(process.env.ALLOWED_CHAT_USER_ID)
    : null;
  const showChat = allowedChatUserId !== null && session?.userId === allowedChatUserId;

  return (
    <SideMenuAddProvider>
      <ChatProvider>
        <div className="flex min-h-screen bg-gray-50">
          <HexBackground />
          {/* SideMenuNew is position:fixed — takes no layout space */}
          <SideMenuNew user={sideMenuUser} />
          {/* min-w floor (not min-w-0) so the docked chat column can never squeeze main's
              content past this point — below it the page gains a horizontal scrollbar
              instead, since flex siblings can't overlap but an unbounded floor could crush
              main to an unusable sliver next to the chat column. */}
          <main className="flex-1 min-w-[1000px] h-screen overflow-y-auto">
            {session && !emailVerified && <VerificationBanner email={session.userEmail} />}
            {storageUsedGb && <StorageBanner usedGb={storageUsedGb} includedGb={storageIncludedGb} />}
            {children}
          </main>
          {showChat && <ChatPanel />}
        </div>
      </ChatProvider>
    </SideMenuAddProvider>
  );
}
