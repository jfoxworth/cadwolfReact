"use client";

import React, { useState } from "react";
import { MessageSquare } from "lucide-react";
import { useComments } from "./CommentsContext";
import { CommentThread, NewComment, threadsOf } from "./CommentThread";

/** The comment icon on a block, and the thread box it opens. Only people who may comment see it. Only people
 *  with edit permission see how many comments there are. */
export default function BlockCommentButton({ blockId }: { blockId: string }) {
  const { enabled, canEdit, comments, showResolved } = useComments();
  const [open, setOpen] = useState(false);
  const componentId = Number(blockId);
  if (!enabled || !Number.isInteger(componentId)) return null; // a block not saved yet has nothing to comment on

  const here = comments.filter((c) => c.componentId === componentId);
  const openCount = here.filter((c) => c.parentId === null && !c.resolved).length;
  const threads = threadsOf(here, showResolved);

  return (
    <div className="absolute top-1 right-14 z-10">
      <button
        onClick={(e) => { e.stopPropagation(); setOpen((o) => !o); }}
        title="Comments"
        className={`flex items-center gap-0.5 rounded p-1 text-xs text-gray-400 hover:bg-gray-100 hover:text-blue-600 transition-opacity ${
          open || (canEdit && openCount > 0) ? "opacity-100" : "opacity-0 group-hover/block:opacity-100"
        }`}
      >
        <MessageSquare size={15} />
        {canEdit && openCount > 0 && <span className="font-medium text-blue-600">{openCount}</span>}
      </button>
      {open && (
        <div
          className="absolute right-0 top-8 z-30 w-80 max-h-96 overflow-y-auto rounded-lg border border-gray-200 bg-white p-3 shadow-xl"
          onClick={(e) => e.stopPropagation()}
        >
          {threads.length === 0 && <p className="text-xs italic text-gray-400">No comments on this block yet.</p>}
          {threads.map(({ top, replies }) => <CommentThread key={top.id} top={top} replies={replies} />)}
          <NewComment componentId={componentId} />
        </div>
      )}
    </div>
  );
}
