"use client";

import React, { useState } from "react";
import { Check, RotateCcw, Trash2, Pencil } from "lucide-react";
import type { CommentDto } from "@/utils/documentComments";
import { useComments } from "./CommentsContext";

function when(iso: string) {
  return new Date(iso).toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
}

function CommentRow({ c, isTop }: { c: CommentDto; isTop: boolean }) {
  const { userId, canEdit, edit, remove, resolve } = useComments();
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(c.body);
  const [error, setError] = useState<string | null>(null);
  const mine = c.authorId === userId;

  return (
    <div className="py-2">
      <div className="flex items-center justify-between gap-2 text-xs text-gray-500">
        <span><span className="font-medium text-gray-700">{c.authorName}</span> · {when(c.createdAt)}{c.editedAt ? " (edited)" : ""}</span>
        <span className="flex items-center gap-1">
          {isTop && canEdit && (
            <button
              title={c.resolved ? "Reopen" : "Resolve"}
              onClick={async () => setError(await resolve(c.id, !c.resolved))}
              className="p-0.5 text-gray-400 hover:text-green-600"
            >
              {c.resolved ? <RotateCcw size={13} /> : <Check size={13} />}
            </button>
          )}
          {mine && (
            <button title="Edit" onClick={() => { setText(c.body); setEditing((e) => !e); }} className="p-0.5 text-gray-400 hover:text-blue-600">
              <Pencil size={13} />
            </button>
          )}
          {(mine || canEdit) && (
            <button
              title="Delete"
              onClick={async () => { if (window.confirm("Delete this comment?")) setError(await remove(c.id)); }}
              className="p-0.5 text-gray-400 hover:text-red-600"
            >
              <Trash2 size={13} />
            </button>
          )}
        </span>
      </div>
      {editing ? (
        <div className="mt-1">
          <textarea value={text} onChange={(e) => setText(e.target.value)} rows={3} className="w-full rounded border border-gray-300 px-2 py-1 text-sm" />
          <button
            onClick={async () => { const err = await edit(c.id, text); setError(err); if (!err) setEditing(false); }}
            className="mt-1 rounded bg-blue-600 px-2 py-1 text-xs text-white hover:bg-blue-700"
          >
            Save
          </button>
        </div>
      ) : (
        <p className="mt-0.5 whitespace-pre-wrap text-sm text-gray-800">{c.body}</p>
      )}
      {c.resolved && isTop && (
        <p className="mt-0.5 text-xs text-green-700">Resolved{c.resolvedByName ? ` by ${c.resolvedByName}` : ""}</p>
      )}
      {error && <p className="mt-0.5 text-xs text-red-600">{error}</p>}
    </div>
  );
}

/** A top-level comment, its replies, and a reply box. */
export function CommentThread({ top, replies }: { top: CommentDto; replies: CommentDto[] }) {
  const { add } = useComments();
  const [reply, setReply] = useState("");
  const [error, setError] = useState<string | null>(null);

  return (
    <div className="border-b border-gray-100 last:border-0">
      <CommentRow c={top} isTop />
      {replies.length > 0 && (
        <div className="ml-3 border-l border-gray-200 pl-2">
          {replies.map((r) => <CommentRow key={r.id} c={r} isTop={false} />)}
        </div>
      )}
      <div className="mb-2 ml-3 flex gap-1">
        <input
          value={reply}
          onChange={(e) => setReply(e.target.value)}
          placeholder="Reply"
          className="min-w-0 flex-1 rounded border border-gray-200 px-2 py-1 text-xs"
          onKeyDown={async (e) => {
            if (e.key !== "Enter" || !reply.trim()) return;
            const err = await add(reply, top.componentId, top.id);
            setError(err);
            if (!err) setReply("");
          }}
        />
      </div>
      {error && <p className="mb-1 ml-3 text-xs text-red-600">{error}</p>}
    </div>
  );
}

/** A box for starting a new thread (on a block, or on the whole document when componentId is null). */
export function NewComment({ componentId }: { componentId: number | null }) {
  const { add } = useComments();
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  return (
    <div className="mt-2">
      <textarea
        value={text}
        onChange={(e) => setText(e.target.value)}
        rows={2}
        placeholder="Add a comment"
        className="w-full rounded border border-gray-300 px-2 py-1 text-sm"
      />
      <button
        disabled={busy || !text.trim()}
        onClick={async () => {
          setBusy(true);
          const err = await add(text, componentId, null);
          setBusy(false);
          setError(err);
          if (!err) setText("");
        }}
        className="mt-1 rounded bg-blue-600 px-3 py-1 text-xs text-white hover:bg-blue-700 disabled:opacity-50"
      >
        {busy ? "Posting…" : "Comment"}
      </button>
      {error && <p className="mt-1 text-xs text-red-600">{error}</p>}
    </div>
  );
}

/** Splits a flat list into threads (top comments with their replies), oldest first. */
export function threadsOf(comments: CommentDto[], showResolved: boolean) {
  const tops = comments.filter((c) => c.parentId === null && (showResolved || !c.resolved));
  return tops.map((top) => ({ top, replies: comments.filter((c) => c.parentId === top.id) }));
}
