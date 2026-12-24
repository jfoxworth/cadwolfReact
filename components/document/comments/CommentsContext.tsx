"use client";

import React, { createContext, useCallback, useContext, useMemo, useState } from "react";
import type { CommentDto } from "@/utils/documentComments";

// State and actions for the comments of the document on the page. Only people who may comment get a provider
// with `enabled`; everyone else gets the default (disabled) value, so the comment controls do not render.

interface CommentsValue {
  enabled: boolean;
  /** Edit permission: sees counts, can resolve threads and delete any comment. */
  canEdit: boolean;
  userId: number;
  comments: CommentDto[];
  showResolved: boolean;
  setShowResolved: (v: boolean) => void;
  add: (body: string, componentId: number | null, parentId: number | null) => Promise<string | null>;
  edit: (id: number, body: string) => Promise<string | null>;
  remove: (id: number) => Promise<string | null>;
  resolve: (id: number, resolved: boolean) => Promise<string | null>;
}

const DISABLED: CommentsValue = {
  enabled: false, canEdit: false, userId: 0, comments: [], showResolved: false,
  setShowResolved: () => {},
  add: async () => "Comments are off", edit: async () => "Comments are off",
  remove: async () => "Comments are off", resolve: async () => "Comments are off",
};

const Ctx = createContext<CommentsValue>(DISABLED);
export const useComments = () => useContext(Ctx);

async function errorOf(res: Response): Promise<string> {
  const body = await res.json().catch(() => ({})) as { error?: string };
  return body.error ?? "Something went wrong.";
}

export function CommentsProvider({
  fileId, initial, canEdit, userId, children,
}: { fileId: number; initial: CommentDto[]; canEdit: boolean; userId: number; children: React.ReactNode }) {
  const [comments, setComments] = useState<CommentDto[]>(initial);
  const [showResolved, setShowResolved] = useState(false);

  const add = useCallback(async (body: string, componentId: number | null, parentId: number | null) => {
    const res = await fetch(`/api/file/${fileId}/comments`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ body, componentId, parentId }),
    });
    if (!res.ok) return errorOf(res);
    const made = await res.json() as CommentDto;
    setComments((c) => [...c, made]);
    return null;
  }, [fileId]);

  const edit = useCallback(async (id: number, body: string) => {
    const res = await fetch(`/api/comments/${id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ body }) });
    if (!res.ok) return errorOf(res);
    setComments((c) => c.map((x) => (x.id === id ? { ...x, body, editedAt: new Date().toISOString() } : x)));
    return null;
  }, []);

  const remove = useCallback(async (id: number) => {
    const res = await fetch(`/api/comments/${id}`, { method: "DELETE" });
    if (!res.ok) return errorOf(res);
    setComments((c) => c.filter((x) => x.id !== id && x.parentId !== id));
    return null;
  }, []);

  const resolve = useCallback(async (id: number, resolved: boolean) => {
    const res = await fetch(`/api/comments/${id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ resolved }) });
    if (!res.ok) return errorOf(res);
    setComments((c) => c.map((x) => (x.id === id ? { ...x, resolved } : x)));
    return null;
  }, []);

  const value = useMemo<CommentsValue>(
    () => ({ enabled: true, canEdit, userId, comments, showResolved, setShowResolved, add, edit, remove, resolve }),
    [canEdit, userId, comments, showResolved, add, edit, remove, resolve],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
