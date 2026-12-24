"use client";

import React from "react";
import { X } from "lucide-react";
import { useComments } from "./CommentsContext";
import { CommentThread, NewComment, threadsOf } from "./CommentThread";

/** Comments on the whole document, and comments on blocks that have since been deleted. Block comments are
 *  shown on their blocks. */
export default function CommentsPanel({ onClose, blockIds }: { onClose: () => void; blockIds: Set<number> }) {
  const { comments, showResolved, setShowResolved } = useComments();
  const general = comments.filter((c) => c.componentId === null);
  const orphaned = comments.filter((c) => c.componentId !== null && !blockIds.has(c.componentId));
  const g = threadsOf(general, showResolved);
  const o = threadsOf(orphaned, showResolved);

  return (
    <div className="fixed inset-0 z-[60] flex justify-end pointer-events-none">
      <div className="pointer-events-auto flex h-full w-80 flex-col border-l border-gray-200 bg-white shadow-xl">
        <div className="flex items-center justify-between border-b border-gray-200 px-4 py-3">
          <span className="text-sm font-semibold text-gray-700">Comments</span>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-600"><X size={16} /></button>
        </div>
        <div className="flex-1 overflow-y-auto px-4 py-3">
          <label className="mb-3 flex items-center gap-2 text-xs text-gray-600">
            <input type="checkbox" checked={showResolved} onChange={(e) => setShowResolved(e.target.checked)} />
            Show resolved
          </label>
          <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-gray-500">On the whole document</p>
          {g.length === 0 && <p className="text-xs italic text-gray-400">None.</p>}
          {g.map(({ top, replies }) => <CommentThread key={top.id} top={top} replies={replies} />)}
          <NewComment componentId={null} />
          {o.length > 0 && (
            <>
              <p className="mb-1 mt-5 text-xs font-semibold uppercase tracking-wide text-gray-500">On deleted blocks</p>
              {o.map(({ top, replies }) => <CommentThread key={top.id} top={top} replies={replies} />)}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
