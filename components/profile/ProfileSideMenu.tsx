"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { User, Activity, Receipt } from "lucide-react";
import { useSideMenuAdd } from "@/context/SideMenuAddContext";

export type ProfileTab = "profile" | "usage" | "purchases";

/** Registers the profile page's submenu with the side menu. It opens from the existing Profile hex
 *  and holds the profile, AI usage and purchases pages, with the current one lit. Renders nothing. */
export default function ProfileSideMenu({ active }: { active: ProfileTab }) {
  const router = useRouter();
  const { setDocConfig } = useSideMenuAdd();

  useEffect(() => {
    setDocConfig({
      anchor: "profile",
      items: [
        { label: "Profile", icon: User, active: active === "profile", onAction: () => router.push("/profile") },
        { label: "AI Usage", icon: Activity, active: active === "usage", onAction: () => router.push("/profile?tab=usage") },
        { label: "Purchases", icon: Receipt, active: active === "purchases", onAction: () => router.push("/profile?tab=purchases") },
      ],
    });
    return () => setDocConfig(null);
  }, [active, router, setDocConfig]);

  return null;
}
