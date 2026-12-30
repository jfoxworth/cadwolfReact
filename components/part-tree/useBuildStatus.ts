"use client";

import { useCallback, useEffect, useRef } from "react";
import { useChat } from "@/context/ChatContext";

const POLL_MS = 3000;

/** Reads the status lights of a part tree: once on load, again whenever the build panel bumps
 *  the counter, and every few seconds while a run is going (from this tab or any other). */
export function useBuildStatus(partTreeId: number) {
  const { buildStatus, setBuildStatus, buildRunning, buildTick } = useChat();
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const alive = useRef(true);

  const read = useCallback(async () => {
    try {
      const res = await fetch(`/api/part-tree/${partTreeId}/build-status`, { cache: "no-store" });
      if (!res.ok || !alive.current) return null;
      const body = await res.json();
      if (alive.current) setBuildStatus(body);
      return body as { active: boolean };
    } catch {
      return null;
    }
  }, [partTreeId, setBuildStatus]);

  useEffect(() => {
    alive.current = true;
    const loop = async () => {
      const body = await read();
      if (!alive.current) return;
      if (body?.active || buildRunning) timer.current = setTimeout(loop, POLL_MS);
    };
    void loop();
    return () => {
      alive.current = false;
      if (timer.current) clearTimeout(timer.current);
    };
  }, [read, buildRunning, buildTick]);

  // Do not leave the status of this tree behind for another page.
  useEffect(() => () => setBuildStatus(null), [setBuildStatus]);

  return buildStatus;
}
