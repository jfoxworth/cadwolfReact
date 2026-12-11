"use client";

import { useEffect, useRef, useState, KeyboardEvent } from "react";
import { usePathname } from "next/navigation";
import { Bot, X, Send, Trash2, MessageCircle, Eye, Hammer, Lock } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import ReactMarkdown from "react-markdown";
import { BRANDS, EFFORTS, MODELS, findModel, modelName, type EffortKey, type Provider } from "@/lib/ai/catalog";
import { useChat, type BlockProposal, type ChatMode, type SolveMode, type LastUsage } from "@/context/ChatContext";
import PartTreeBuildPanel from "./PartTreeBuildPanel";
import { formatCreditsAsDollars } from "@/utils/formatMoney";

// Mirrors derivePageType() in app/api/chat/route.ts — same fallback ("workspace" for an
// unrecognized path) and the same four route segments (utils/resolveRoute.ts's TYPE_ROUTE
// values), duplicated locally rather than imported since that file also imports the Prisma
// client (@/utils/db), which can't be pulled into a client bundle.
const PAGE_TYPES = new Set(["document", "dataset", "part-tree", "workspace"]);
function derivePageType(pathname: string | null): string {
  const segment = pathname?.split("/").filter(Boolean)[0];
  return segment && PAGE_TYPES.has(segment) ? segment : "workspace";
}

// Hexagon geometry/technique reproduced from the main nav hexagons
// (components/side-menu/SideMenuNew.tsx: HEX_CLIP / HexNav / NBRS)
const HEX_CLIP = "polygon(50% 0%, 100% 25%, 100% 75%, 50% 100%, 0% 75%, 0% 25%)";
const HEX_W = 76;
const HEX_H = (HEX_W * 2) / Math.sqrt(3); // ≈ 64.66 — pointy-top hexagon aspect ratio
const WINDOW_W = 600;

// ─── simple toggle (Workspace/Dataset/Part Tree) ───────────────────────────
// The mode-switcher cluster below is Document-only — everywhere else keeps the original
// single-hexagon toggle exactly as it was before that redesign (bottom-right, connecting line,
// docked full-height panel with a header), since none of Overview/Inspect/Build has any
// meaning on a page that has no selectable blocks in the first place.
const HEX_BOTTOM = 24;
const HEX_RIGHT = 24;
const LINE_GAP = 30;
const LINE_BOTTOM = HEX_BOTTOM + HEX_H;

// ─── mode-switcher cluster (upper-right) ───────────────────────────────────
// Same honeycomb-neighbor math as SideMenuNew's main cluster. Build sits at the center slot —
// the old standalone chat-toggle hexagon's spot — with Overview/Inspect at two of its six
// honeycomb-adjacent slots (Left / LowerLeft, so the cluster only grows down-and-left, away
// from its top-right anchor). All three are always shown; Build no longer disappears when
// !canBuild — it stays clickable, and the "not checked out" notice further down explains why
// nothing happens yet, rather than hiding the option outright.
const CLUSTER_TOP = 24;
const CLUSTER_RIGHT = 24;
const NBR_DTOP = (HEX_W * Math.sqrt(3)) / 2;
const NBR_DLEFT = HEX_W / 2;
const CENTER_POS: [number, number] = [0, HEX_W];
const MODE_POS: Record<ChatMode, [number, number]> = {
  overview: [0, 0],
  inspect: [NBR_DTOP, NBR_DLEFT],
  build: CENTER_POS,
};
const CLUSTER_W = HEX_W * 2 + NBR_DLEFT;
const CLUSTER_H = NBR_DTOP + HEX_H;

const MODE_ICONS: Record<ChatMode, LucideIcon> = {
  overview: MessageCircle,
  inspect: Eye,
  build: Hammer,
};

// Color maps to risk/consequence, not just distinctness (per the design discussion): Overview is
// pure talk (cool blue, safest), Inspect can edit one existing item (amber, in between), Build
// adds new blocks unprompted (red) — reusing the exact "red accent" palette SideMenuNew.tsx
// already uses for its own consequential action (the Save hex's `accent: "red"` variant),
// rather than inventing a new destructive-action color.
interface ModeColor {
  glow: string;
  halo: string;
  litBg: string;
  active: string;
  /** Flat light background for panel content sections (the hex badges use `litBg`'s gradient
   *  instead — this is for plain UI chrome like the selected-block chip). */
  soft: string;
  /** Pill/chip border color. */
  border: string;
  /** Primary label text color (mode's -900 shade). */
  text: string;
  /** Secondary/muted text color (mode's -600 shade). */
  textMuted: string;
}
const MODE_COLORS: Record<ChatMode, ModeColor> = {
  overview: {
    glow: "rgba(37,99,235,0.65)",
    halo: "rgba(37,99,235,0.15)",
    litBg: "linear-gradient(145deg, #eff6ff 0%, #dbeafe 100%)",
    active: "#2563eb",
    soft: "#eff6ff",
    border: "#93c5fd",
    text: "#1e3a8a",
    textMuted: "#2563eb",
  },
  inspect: {
    glow: "rgba(217,119,6,0.65)",
    halo: "rgba(217,119,6,0.15)",
    litBg: "linear-gradient(145deg, #fffbeb 0%, #fef3c7 100%)",
    active: "#d97706",
    soft: "#fffbeb",
    border: "#fcd34d",
    text: "#78350f",
    textMuted: "#d97706",
  },
  build: {
    glow: "rgba(220,38,38,0.65)",
    halo: "rgba(220,38,38,0.15)",
    litBg: "linear-gradient(145deg, #fff0f0 0%, #fee2e2 100%)",
    active: "#dc2626",
    soft: "#fef2f2",
    border: "#fca5a5",
    text: "#7f1d1d",
    textMuted: "#dc2626",
  },
};

// The original 4 block tools are the only ones with an edit-vs-add distinction
// (targetBlockId present/absent) — every tool added since is a one-shot action, so this set
// is what gates showing that "· edit"/"· add" suffix at the render site below.
const BLOCK_TOOLS = new Set<BlockProposal["tool"]>([
  "equation_block", "symbolic_equation_block", "text_block", "header_block", "if_else_block",
]);

const MODE_LABELS: Record<ChatMode, string> = {
  overview: "Overview mode",
  inspect: "Inspect mode",
  build: "Build mode",
};

const PROPOSAL_LABELS: Record<BlockProposal["tool"], string> = {
  equation_block: "Equation",
  symbolic_equation_block: "Symbolic equation",
  text_block: "Text",
  header_block: "Header",
  if_else_block: "If/Else",
  create_file: "New file",
  rename_file: "Rename",
  move_file: "Move",
  delete_file: "Delete",
  configure_dataset_parsers: "Parser config",
  edit_dataset_content: "Dataset content",
  edit_dataset_metadata: "Dataset title/description",
};

function proposalPreview(p: BlockProposal): string {
  if (p.tool === "if_else_block") {
    const input = p.input as { branches?: { type: string; conditions?: { flagText: string; conditionText: string; dependentText: string }[]; equations?: string[] }[] };
    return (input.branches ?? [])
      .map((br) => {
        const cond = br.type === "else" || !br.conditions?.length
          ? br.type
          : `${br.type} (${br.conditions.map((c) => `${c.flagText} ${c.conditionText} ${c.dependentText}`).join(" ")})`;
        return `${cond}: ${(br.equations ?? []).join(", ") || "(no equations)"}`;
      })
      .join(" / ");
  }
  if (p.tool === "create_file") {
    const input = p.input as { fileTypeId?: string; name?: string };
    return `${input.fileTypeId ?? "?"}${input.name ? `: "${input.name}"` : " (default name)"}`;
  }
  if (p.tool === "rename_file") {
    const input = p.input as { targetId?: string; name?: string };
    return `#${input.targetId ?? "?"} → "${input.name ?? ""}"`;
  }
  if (p.tool === "move_file") {
    const input = p.input as { targetId?: string; destinationId?: string };
    return `#${input.targetId ?? "?"} → folder #${input.destinationId ?? "?"}`;
  }
  if (p.tool === "delete_file") {
    const input = p.input as { targetId?: string };
    return `#${input.targetId ?? "?"}`;
  }
  if (p.tool === "configure_dataset_parsers") {
    const input = p.input as { parsers?: { label: string; separator: string }[] };
    return (input.parsers ?? []).map((parser) => `${parser.label} (${JSON.stringify(parser.separator)})`).join(", ") || "(no parsers)";
  }
  if (p.tool === "edit_dataset_content") {
    const input = p.input as { rawText?: string };
    const text = input.rawText ?? "";
    return text.length > 200 ? `${text.slice(0, 200)}…` : text;
  }
  if (p.tool === "edit_dataset_metadata") {
    const input = p.input as { name?: string; description?: string };
    return [input.name && `title: "${input.name}"`, input.description && `description: "${input.description}"`].filter(Boolean).join(", ");
  }
  const input = p.input as { raw?: string; expression?: string; text?: string };
  return input.raw ?? input.expression ?? input.text ?? "";
}

// Quick-action suggestions, keyed by the selected block's type label (see BLOCK_TYPE_LABELS in
// documentWrapper.tsx). Only defined for the block types April can currently act on — an
// unlisted selected type (e.g. a plot) just shows the chip with no suggestions.
const SELECTED_SUGGESTIONS: Record<string, string[]> = {
  Equation: [
    "What's wrong with this equation?",
    "Add text before this explaining it",
    "Add text after this explaining the result",
  ],
  "Symbolic Equation": [
    "What's wrong with this equation?",
    "Add text before this explaining it",
    "Add text after this explaining the result",
  ],
  Text: [
    "Add an equation after this",
    "Add a symbolic equation after this",
    "Does this match the equations around it?",
  ],
  Header: [
    "What should this section contain?",
    "Add an equation under this heading",
    "Summarize this section",
  ],
  // Part-tree selection types (see components/part-tree/PartTreeWrapper.tsx's selected-block
  // effect and utils/partTreeToText.ts's itemTypeLabel) — same dictionary, no collision since
  // document and part-tree never render each other's type strings.
  Part: [
    "What does this part need to satisfy?",
    "Add a requirements document next to this",
    "Change this part's quantity",
  ],
  Subsystem: [
    "What's in this subsystem?",
    "Add a part to this subsystem",
    "Summarize this subsystem's mass",
  ],
  "Requirements Document": [
    "What variables does this define?",
    "Which parts import from this?",
  ],
  "Part Tree Root": [
    "Summarize this part tree",
    "Add a new subsystem",
  ],
};

// Shown instead, when nothing is selected — page-wide asks rather than single-block ones,
// keyed by page type since each page type supports different things (documents: block Q&A;
// workspace: browse + create_file; dataset: read-only Q&A; part-tree: structure Q&A + build).
const GENERAL_SUGGESTIONS_BY_PAGE_TYPE: Record<string, string[]> = {
  document: [
    "How do I solve the problem in this document?",
    "Review this document for errors",
    "Summarize this document",
  ],
  dataset: [
    "Summarize this dataset",
    "How many rows does this have?",
    "Describe the structure of this dataset",
  ],
  workspace: [
    "Create a new document here",
    "Create a new dataset here",
    "What's in this workspace?",
  ],
  "part-tree": [
    "Summarize this part tree",
    "Add a new subsystem",
    "What's missing a requirements document?",
  ],
};

/** Small hex badge used for the header and per-message assistant avatar — always "lit" green. */
function HexBadge({ size, iconSize }: { size: number; iconSize: number }) {
  return (
    <div style={{ position: "relative", width: size, height: (size * 2) / Math.sqrt(3), flexShrink: 0 }}>
      <div
        style={{
          position: "absolute",
          inset: 0,
          clipPath: HEX_CLIP,
          background: "linear-gradient(145deg, #d1fae5 0%, #6ee7b7 100%)",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <div
          style={{
            position: "absolute",
            inset: 0,
            clipPath: HEX_CLIP,
            background: "linear-gradient(160deg, rgba(255,255,255,0.5) 0%, transparent 50%)",
            pointerEvents: "none",
          }}
        />
        <Bot size={iconSize} style={{ color: "#065f46", position: "relative" }} />
      </div>
    </div>
  );
}

/** One ring hexagon in the mode-switcher cluster — same visual technique (halo, gradient,
 *  glow filter) as the chat-toggle hexagon below and SideMenuNew's HexNav, just generalized
 *  for the three mode buttons instead of duplicating this block three times inline. */
function ModeHex({
  mode, pos, active, onClick,
}: { mode: ChatMode; pos: [number, number]; active: boolean; onClick: () => void }) {
  const [hov, setHov] = useState(false);
  const lit = hov || active;
  const [top, left] = pos;
  const Icon = MODE_ICONS[mode];
  const colors = MODE_COLORS[mode];
  return (
    <button
      onClick={onClick}
      onMouseEnter={() => setHov(true)}
      onMouseLeave={() => setHov(false)}
      title={MODE_LABELS[mode]}
      aria-label={MODE_LABELS[mode]}
      aria-pressed={active}
      style={{
        position: "absolute",
        top,
        left,
        width: HEX_W,
        height: HEX_H,
        cursor: "pointer",
        zIndex: lit ? 20 : 1,
        pointerEvents: "auto",
        transform: lit ? "scale(1.1) translateZ(0)" : "scale(1) translateZ(0)",
        transition: "transform 0.2s cubic-bezier(.34,1.56,.64,1), filter 0.2s ease",
        filter: lit
          ? `drop-shadow(0 0 12px ${colors.glow}) drop-shadow(0 4px 10px rgba(0,0,0,0.3))`
          : "drop-shadow(0 2px 5px rgba(0,0,0,0.14)) drop-shadow(0 1px 2px rgba(0,0,0,0.1))",
      }}
    >
      <div
        style={{
          position: "absolute",
          inset: -4,
          clipPath: HEX_CLIP,
          background: lit ? colors.halo : "transparent",
          transition: "background 0.2s",
        }}
      />
      <div
        style={{
          position: "absolute",
          inset: 2,
          clipPath: HEX_CLIP,
          background: lit ? colors.glow : "linear-gradient(145deg, #ffffff 0%, #c9ced6 100%)",
          transition: "background 0.2s",
        }}
      />
      <div
        style={{
          position: "absolute",
          inset: 3.5,
          clipPath: HEX_CLIP,
          background: lit ? colors.litBg : "linear-gradient(145deg, #ffffff 0%, #f2f2f2 100%)",
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          gap: 3,
          transition: "background 0.2s",
        }}
      >
        <div
          style={{
            position: "absolute",
            inset: 0,
            clipPath: HEX_CLIP,
            background: lit
              ? "linear-gradient(160deg, rgba(255,255,255,0.5) 0%, transparent 50%)"
              : "linear-gradient(160deg, rgba(255,255,255,0.85) 0%, transparent 50%)",
            pointerEvents: "none",
          }}
        />
        <Icon size={18} style={{ color: lit ? colors.active : "#374151", position: "relative", transition: "color 0.2s" }} />
        <span
          style={{
            fontSize: 8,
            fontFamily: "var(--font-geist-sans), ui-sans-serif, system-ui, sans-serif",
            fontWeight: 700,
            letterSpacing: "0.08em",
            color: lit ? colors.active : "#6b7280",
            textTransform: "uppercase",
            userSelect: "none",
            position: "relative",
            transition: "color 0.2s",
          }}
        >
          {mode}
        </span>
      </div>
    </button>
  );
}

/** Company, model and effort selectors shown directly above the message input. */
function ModelPicker({ lastUsage, conversationCost, balance, accounts, account, onAccountChange, solveMode, onSolveModeChange, disabled, className = "" }: {
  lastUsage: LastUsage | null;
  /** When given, a second line shows the estimated cost of the whole conversation. */
  conversationCost?: number;
  /** Credits left in the user's AI balance; null while it loads. */
  balance: number | null;
  /** Every account the user can charge. The switcher shows only when there is more than one. */
  accounts: { teamId: number | null; name: string; balance: number }[];
  /** The team being charged, or null for the user's own credits. */
  account: number | null;
  onAccountChange: (teamId: number | null) => void;
  /** Document Build only: how step 2 solves. The selector shows only when both are given. */
  solveMode?: SolveMode;
  onSolveModeChange?: (mode: SolveMode) => void;
  disabled: boolean;
  className?: string;
}) {
  const { provider, modelKey, setModel, providers, effortKey, setEffortKey } = useChat();
  const efforts = findModel(provider, modelKey)!.efforts;
  const selectClass = "rounded-md border border-gray-300 bg-white px-2.5 py-1.5 text-sm font-medium text-gray-800 outline-none focus:border-emerald-400 disabled:opacity-50";
  return (
    <div className={`flex flex-wrap items-center justify-end gap-2 px-4 pt-3 text-sm text-gray-500 shrink-0 ${className}`}>
      {(lastUsage || balance !== null) && (
        <span className="mr-auto flex min-w-0 flex-col text-xs text-gray-400">
          {balance !== null && (
            <span
              className={`truncate font-medium ${balance <= 0 ? "text-red-600" : "text-gray-600"}`}
              title="What is left of the AI balance you have added."
            >
              Balance: {formatCreditsAsDollars(balance)}
            </span>
          )}
          {accounts.length > 1 && (
            <select
              value={account === null ? "" : String(account)}
              onChange={(e) => onAccountChange(e.target.value === "" ? null : Number(e.target.value))}
              disabled={disabled}
              title="Whose balance pays for AI use: your own, or a team's shared balance."
              className="mt-0.5 max-w-[10rem] truncate rounded border border-gray-200 bg-white px-1 py-0.5 text-xs text-gray-600 outline-none focus:border-emerald-400 disabled:opacity-50"
            >
              {accounts.map((a) => (
                <option key={a.teamId ?? "personal"} value={a.teamId === null ? "" : String(a.teamId)}>
                  {a.name}
                </option>
              ))}
            </select>
          )}
          {lastUsage && (
            <span
              className="truncate"
              title={`${modelName(lastUsage.provider, lastUsage.model)}: tokens and estimated cost of the last request, summed over all its API calls. The cost is worked out from list prices, not your bill.`}
            >
              Last: {modelName(lastUsage.provider, lastUsage.model)} · {lastUsage.input.toLocaleString()} in · {lastUsage.output.toLocaleString()} out
              {lastUsage.cost !== null && ` · ~$${lastUsage.cost.toFixed(lastUsage.cost < 0.1 ? 4 : 2)}`}
            </span>
          )}
          {lastUsage && conversationCost !== undefined && (
            <span
              className="truncate"
              title="Estimated cost of every request in this conversation added together. It starts again from zero when you clear the chat. The cost is worked out from list prices, not your bill."
            >
              Conversation: ~${conversationCost.toFixed(conversationCost < 0.1 ? 4 : 2)}
            </span>
          )}
        </span>
      )}
      {solveMode && onSolveModeChange && (
        <>
          <label htmlFor="ai-solve-picker">Solve</label>
          <select
            id="ai-solve-picker"
            value={solveMode}
            onChange={(e) => onSolveModeChange(e.target.value as SolveMode)}
            disabled={disabled}
            title="How a Build solves the equations. One call: the model writes them all at once. Auto: one call, then batches only if that is cut off by the length limit. Batches: a few at a time, with the results back before the next. Batches can finish problems a smaller model can't do in one call, but the result may be less polished."
            className={selectClass}
          >
            <option value="one_call">One call</option>
            <option value="auto">Auto</option>
            <option value="batches">In batches</option>
          </select>
        </>
      )}
      <label htmlFor="ai-brand-picker">Brand</label>
      <select
        id="ai-brand-picker"
        value={provider}
        // A new company starts on its first model in the list.
        onChange={(e) => setModel(e.target.value as Provider, MODELS[e.target.value as Provider][0].key)}
        disabled={disabled}
        className={selectClass}
      >
        {providers.map((p) => <option key={p} value={p}>{BRANDS[p]}</option>)}
      </select>
      <label htmlFor="ai-model-picker">Model</label>
      <select
        id="ai-model-picker"
        value={modelKey}
        onChange={(e) => setModel(provider, e.target.value)}
        disabled={disabled}
        className={selectClass}
      >
        {MODELS[provider].map((m) => <option key={m.key} value={m.key}>{m.label}</option>)}
      </select>
      <label htmlFor="ai-effort-picker">Effort</label>
      <select
        id="ai-effort-picker"
        value={effortKey}
        onChange={(e) => setEffortKey(e.target.value as EffortKey)}
        disabled={disabled}
        className={selectClass}
      >
        {EFFORTS.filter((e) => efforts.includes(e.key)).map((e) => <option key={e.key} value={e.key}>{e.label}</option>)}
      </select>
    </div>
  );
}

export default function ChatPanel() {
  const {
    isOpen, messages, isLoading, selectedBlock, mode, canBuild, lastUsage, conversationCost, balance, accounts, account, switchAccount, solveMode, setSolveMode,
    toggleChat, openChat, setMode, sendMessage, clearMessages, clearSelectedBlock,
    approveProposal, rejectProposal, undoProposal,
  } = useChat();
  const [input, setInput] = useState("");
  const [hexHover, setHexHover] = useState(false);
  const bottomRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const pageType = derivePageType(usePathname());
  // Document and Part Tree both get the full Overview/Inspect/Build mode-switcher cluster;
  // Workspace/Dataset stay on the simpler single-hexagon toggle (no mode concept there).
  const usesModeCluster = pageType === "document" || pageType === "part-tree";
  const generalSuggestions = GENERAL_SUGGESTIONS_BY_PAGE_TYPE[pageType] ?? [];

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);


  useEffect(() => {
    if (isOpen) {
      textareaRef.current?.focus();
    }
  }, [isOpen]);


  const handleSend = async () => {
    const trimmed = input.trim();
    if (!trimmed || isLoading) return;
    setInput("");
    await sendMessage(trimmed, window.location.pathname);
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  };

  const handleSuggestion = (prompt: string) => {
    if (isLoading) return;
    sendMessage(prompt, window.location.pathname);
  };

  // Identical either way (nothing about the mode redesign touched this), so computed once and
  // shared by both branches below rather than duplicated.
  const messagesSection = (
    <div className="flex-1 overflow-y-auto px-5 py-5">
      {messages.length === 0 && (
        <p className="text-sm text-gray-400 text-center mt-8">
          Ask anything about Engentic or describe a structure you want to build.
        </p>
      )}
      <div className="flex flex-col gap-6">
        {messages.map((msg, i) =>
          msg.role === "user" ? (
            <div key={i} className="self-end max-w-[85%] border-r-2 border-emerald-400 pr-3 text-right">
              <p className="text-sm text-gray-900 whitespace-pre-wrap">{msg.content}</p>
            </div>
          ) : (
            <div key={i} className="flex gap-3">
              <HexBadge size={22} iconSize={11} />
              <div className="flex-1 min-w-0 text-sm text-gray-800 prose prose-sm max-w-none pt-0.5">
                {msg.understood && (
                  <details className="not-prose mb-3 rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 text-xs text-gray-700">
                    <summary className="cursor-pointer font-semibold text-gray-800">What I understood</summary>
                    {msg.scenario && (
                      <>
                        <div className="mt-2 font-semibold text-gray-800">Scenario</div>
                        <p className="mt-1 whitespace-pre-wrap">{msg.scenario}</p>
                      </>
                    )}
                    <div className="mt-2 font-semibold text-gray-800">Problem statement</div>
                    <p className="mt-1 whitespace-pre-wrap">{msg.understood}</p>
                  </details>
                )}
                {msg.content === "" && isLoading ? (
                  <span className="inline-block w-2 h-4 bg-gray-400 animate-pulse" />
                ) : (
                  <ReactMarkdown>{msg.content}</ReactMarkdown>
                )}
                {msg.proposals && msg.proposals.length > 0 && (() => {
                  // Successfully-applied adds (new blocks) get folded into one summary instead
                  // of a card each (still too noisy for a multi-block turn), but with a single
                  // "Undo all" reversing the whole batch in one click — reuses the exact same
                  // undoProposal() each individual edit's Undo button already calls, just once
                  // per proposal in this group.
                  const isAdd = (p: BlockProposal) => !p.input.targetBlockId;
                  const addedSummary = msg.proposals.filter((p) => isAdd(p) && p.status === "applied");
                  const individual = msg.proposals.filter((p) => !(isAdd(p) && p.status === "applied"));
                  return (
                    <div className="not-prose mt-3 flex flex-col gap-2">
                      {addedSummary.length > 0 && (
                        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs flex items-center justify-between gap-2">
                          <p className="font-semibold text-emerald-800">
                            Added {addedSummary.length} block{addedSummary.length === 1 ? "" : "s"}
                          </p>
                          <button
                            onClick={() => addedSummary.forEach((p) => undoProposal(i, p.id))}
                            className="shrink-0 rounded border border-gray-300 px-2 py-0.5 text-gray-600 hover:bg-gray-100 transition-colors"
                          >
                            Undo all
                          </button>
                        </div>
                      )}
                      {individual.map((p) => (
                        <div key={p.id} className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs">
                          <div className="mb-1 flex items-center justify-between gap-2">
                            <span className="font-semibold text-emerald-800">
                              {PROPOSAL_LABELS[p.tool]}
                              {BLOCK_TOOLS.has(p.tool) && <> · {p.input.targetBlockId ? "edit" : "add"}</>}
                            </span>
                            {p.status !== "pending" && (
                              <span className={
                                p.status === "approved" || p.status === "applied" ? "text-emerald-600" :
                                p.status === "failed" ? "text-red-500" : "text-gray-400"
                              }>
                                {p.status === "approved" || p.status === "applied" ? "Applied" :
                                 p.status === "failed" ? "Failed" :
                                 p.status === "undone" ? "Undone" : "Dismissed"}
                              </span>
                            )}
                          </div>
                          <p className="whitespace-pre-wrap break-words font-mono text-gray-700">
                            {proposalPreview(p)}
                          </p>
                          {p.status === "failed" && p.error && (
                            <p className="mt-1 text-red-500">{p.error}</p>
                          )}
                          {p.status === "pending" && (
                            <div className="mt-2 flex gap-2">
                              <button
                                onClick={() => approveProposal(i, p.id)}
                                className="rounded bg-emerald-600 px-2 py-1 text-white hover:bg-emerald-700 transition-colors"
                              >
                                Approve
                              </button>
                              <button
                                onClick={() => rejectProposal(i, p.id)}
                                className="rounded border border-gray-300 px-2 py-1 text-gray-600 hover:bg-gray-100 transition-colors"
                              >
                                Reject
                              </button>
                            </div>
                          )}
                          {/* Document edits only — applied automatically, no click needed;
                              this is the only way back until Save clears every flag. Adds
                              never reach here since a successfully-applied one is filtered
                              into addedSummary above, with no Undo offered. */}
                          {p.status === "applied" && (
                            <div className="mt-2 flex gap-2">
                              <button
                                onClick={() => undoProposal(i, p.id)}
                                className="rounded border border-gray-300 px-2 py-1 text-gray-600 hover:bg-gray-100 transition-colors"
                              >
                                Undo
                              </button>
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  );
                })()}
              </div>
            </div>
          ),
        )}
      </div>
      <div ref={bottomRef} />
    </div>
  );

  // ─── Workspace / Dataset: the original single-hexagon toggle, unchanged ───────────────────
  if (!usesModeCluster) {
    const lit = hexHover || isOpen;
    const iconColor = lit ? "#059669" : "#374151";
    return (
      <>
        {/* Connecting line — hex to chat window, matches the nav's hex-to-subcluster lines */}
        <div
          style={{
            position: "fixed",
            bottom: LINE_BOTTOM,
            right: HEX_RIGHT + HEX_W / 2 - 0.5,
            width: 1,
            height: LINE_GAP,
            background: "rgba(156,163,175,0.5)",
            zIndex: 48,
            pointerEvents: "none",
            opacity: isOpen ? 1 : 0,
            transition: "opacity 0.2s ease",
          }}
        />

        {/* Toggle button — hexagon, reproducing the main nav hexagon look */}
        <button
          onClick={toggleChat}
          onMouseEnter={() => setHexHover(true)}
          onMouseLeave={() => setHexHover(false)}
          aria-label="Toggle chat"
          style={{
            position: "fixed",
            bottom: HEX_BOTTOM,
            right: HEX_RIGHT,
            width: HEX_W,
            height: HEX_H,
            zIndex: 50,
            cursor: "pointer",
            transform: lit ? "scale(1.1) translateZ(0)" : "scale(1) translateZ(0)",
            transition: "transform 0.2s cubic-bezier(.34,1.56,.64,1), filter 0.2s ease",
            filter: lit
              ? "drop-shadow(0 0 12px rgba(16,185,129,0.65)) drop-shadow(0 4px 10px rgba(0,0,0,0.3))"
              : "drop-shadow(0 2px 5px rgba(0,0,0,0.14)) drop-shadow(0 1px 2px rgba(0,0,0,0.1))",
          }}
        >
          <div
            style={{
              position: "absolute",
              inset: -4,
              clipPath: HEX_CLIP,
              background: lit ? "rgba(16,185,129,0.15)" : "transparent",
              transition: "background 0.2s",
            }}
          />
          <div
            style={{
              position: "absolute",
              inset: 2,
              clipPath: HEX_CLIP,
              background: lit ? "rgba(16,185,129,0.65)" : "linear-gradient(145deg, #ffffff 0%, #c9ced6 100%)",
              transition: "background 0.2s",
            }}
          />
          <div
            style={{
              position: "absolute",
              inset: 3.5,
              clipPath: HEX_CLIP,
              background: lit
                ? "linear-gradient(145deg, #f0fdf9 0%, #d1fae5 100%)"
                : "linear-gradient(145deg, #ffffff 0%, #f2f2f2 100%)",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              transition: "background 0.2s",
            }}
          >
            <div
              style={{
                position: "absolute",
                inset: 0,
                clipPath: HEX_CLIP,
                background: lit
                  ? "linear-gradient(160deg, rgba(255,255,255,0.5) 0%, transparent 50%)"
                  : "linear-gradient(160deg, rgba(255,255,255,0.85) 0%, transparent 50%)",
                pointerEvents: "none",
              }}
            />
            {isOpen ? (
              <X size={30} style={{ color: iconColor, position: "relative", transition: "color 0.2s" }} />
            ) : (
              <Bot size={30} style={{ color: iconColor, position: "relative", transition: "color 0.2s" }} />
            )}
          </div>
        </button>

        {/* Chat panel — docked column: a normal flex sibling of <main>, not a floating
            overlay, so it reflows the page instead of covering it. */}
        {isOpen && (
          <div
            className="h-screen shrink-0 border-l border-gray-200 bg-white shadow-2xl flex flex-col overflow-hidden"
            style={{ width: WINDOW_W }}
          >
            {/* Header */}
            <div className="flex items-center justify-between px-5 py-4 bg-gradient-to-r from-emerald-900 to-emerald-800 text-white shrink-0">
              <div className="flex items-center gap-3">
                <HexBadge size={34} iconSize={16} />
                <span className="text-md font-semibold tracking-wide">April AI - Engentic Assistant</span>
              </div>
              <button
                onClick={clearMessages}
                className="text-emerald-200 hover:text-white transition-colors"
                aria-label="Clear conversation"
              >
                <Trash2 size={16} />
              </button>
            </div>

            {messagesSection}

            {/* Selected-block chip + quick actions, or general quick actions when nothing's selected */}
            {selectedBlock ? (
              <div className="border-t border-gray-100 shrink-0">
                <div className="flex items-center gap-2 px-4 py-2 bg-emerald-50 text-xs text-emerald-900">
                  <span className="font-semibold uppercase tracking-wide text-emerald-700 shrink-0">
                    {selectedBlock.type}
                  </span>
                  <span className="truncate flex-1 font-medium">{selectedBlock.name}</span>
                  <span className="text-emerald-600 truncate max-w-[35%] shrink-0">in &ldquo;{selectedBlock.location}&rdquo;</span>
                  <button
                    onClick={clearSelectedBlock}
                    className="text-emerald-500 hover:text-emerald-800 transition-colors shrink-0"
                    aria-label="Clear selection"
                  >
                    <X size={13} />
                  </button>
                </div>
                {SELECTED_SUGGESTIONS[selectedBlock.type]?.length ? (
                  <div className="flex flex-wrap gap-2 px-4 py-2 bg-emerald-50/60">
                    {SELECTED_SUGGESTIONS[selectedBlock.type].map((s) => (
                      <button
                        key={s}
                        onClick={() => handleSuggestion(s)}
                        disabled={isLoading}
                        className="rounded-full border border-emerald-300 bg-white px-3 py-1 text-xs text-emerald-800 hover:bg-emerald-100 transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                      >
                        {s}
                      </button>
                    ))}
                  </div>
                ) : null}
              </div>
            ) : generalSuggestions.length > 0 ? (
              <div className="flex flex-wrap gap-2 px-4 py-2 border-t border-gray-100 shrink-0">
                {generalSuggestions.map((s) => (
                  <button
                    key={s}
                    onClick={() => handleSuggestion(s)}
                    disabled={isLoading}
                    className="rounded-full border border-gray-200 bg-white px-3 py-1 text-xs text-gray-600 hover:bg-gray-50 transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                  >
                    {s}
                  </button>
                ))}
              </div>
            ) : null}

            <ModelPicker lastUsage={lastUsage} balance={balance} accounts={accounts} account={account} onAccountChange={switchAccount} disabled={isLoading} />
            {/* Input — larger compose area */}
            <div className="border-t border-gray-200 px-4 py-4 flex gap-2 items-end shrink-0">
              <textarea
                ref={textareaRef}
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={handleKeyDown}
                placeholder="Ask a question or describe a structure..."
                rows={3}
                className="flex-1 resize-none rounded-lg border border-gray-200 px-3 py-2.5 text-sm outline-none focus:border-emerald-400 max-h-48 overflow-y-auto"
                style={{ minHeight: "72px" }}
              />
              <button
                onClick={handleSend}
                disabled={!input.trim() || isLoading}
                className="w-10 h-10 rounded-lg bg-emerald-700 text-white flex items-center justify-center hover:bg-emerald-800 disabled:opacity-40 disabled:cursor-not-allowed transition-colors shrink-0"
                aria-label="Send"
              >
                <Send size={16} />
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  // ─── Document / Part Tree: mode-switcher cluster + docked column panel ─────────────────────
  // Used to be a floating card that locked onto the selected block's on-screen position in
  // Inspect mode (a blockAnchor-tracked connecting line, etc.) — replaced with a normal docked
  // flex-sibling column, same pattern as the Workspace/Dataset branch below, since that reads
  // better during actual back-and-forth use than a window that moves/covers the page. The
  // selected block is still shown via the chip further down; it just no longer repositions the
  // panel to follow it on screen.
  return (
    <>
      {/* Mode-switcher cluster — upper right, mirroring the always-present main nav cluster
          (SideMenuNew.tsx, lower left). There's no separate chat toggle — clicking any mode
          hexagon both sets that mode and opens the chat if it wasn't already; closing happens
          via the panel's own close button. */}
      <div
        style={{
          position: "fixed",
          top: CLUSTER_TOP,
          right: CLUSTER_RIGHT,
          width: CLUSTER_W,
          height: CLUSTER_H,
          zIndex: 50,
          pointerEvents: "none",
        }}
      >
        {(Object.keys(MODE_POS) as ChatMode[]).map((m) => (
          <ModeHex
            key={m}
            mode={m}
            pos={MODE_POS[m]}
            active={mode === m}
            onClick={() => { setMode(m); openChat(); }}
          />
        ))}
      </div>

      {/* Chat panel — docked column: a normal flex sibling of <main> (same pattern as the
          Workspace/Dataset branch above), full height, reflowing the page instead of covering
          it. No header bar — mode is already communicated by the cluster's color above, and the
          mode-tinted borders throughout this panel repeat that same signal. */}
      {isOpen && (
        <div
          className="relative h-screen shrink-0 border-l border-gray-200 bg-white shadow-2xl flex flex-col overflow-hidden"
          style={{ width: WINDOW_W }}
        >
          <div className="absolute top-2 right-2 z-10 flex items-center gap-1">
            <button
              onClick={clearMessages}
              className="text-gray-400 hover:text-gray-700 transition-colors bg-white/80 rounded-md p-1"
              aria-label="Clear conversation"
            >
              <Trash2 size={15} />
            </button>
            <button
              onClick={toggleChat}
              className="text-gray-400 hover:text-gray-700 transition-colors bg-white/80 rounded-md p-1"
              aria-label="Close chat"
            >
              <X size={15} />
            </button>
          </div>

          {messagesSection}

          {!canBuild && (
            <div
              className="flex items-center gap-1.5 px-4 py-2 text-xs shrink-0"
              style={{
                background: MODE_COLORS[mode].soft,
                color: MODE_COLORS[mode].textMuted,
                borderTop: `1px solid ${MODE_COLORS[mode].border}`,
              }}
            >
              <Lock size={12} className="shrink-0" />
              {pageType === "document"
                ? "You can look around and ask questions, but nothing can be changed until this document is checked out."
                : "You can look around and ask questions, but nothing can be changed without edit access."}
            </div>
          )}

          {/* Part Tree's Build mode: the agentic build (PART_TREE_BUILD_PROCESS.md). Document's
              Build mode (free-form block adds) doesn't use this, hence the pageType guard. */}
          {pageType === "part-tree" && mode === "build" && canBuild && <PartTreeBuildPanel />}

          {/* Input — larger compose area. Hidden entirely in Build mode without canBuild —
              there's nothing productive to type, since Build's whole point is adding/changing
              things and that's exactly what's blocked; the notice above already explains why. */}
          {!(mode === "build" && !canBuild) && (
            <>
            <ModelPicker lastUsage={lastUsage} conversationCost={conversationCost} balance={balance} accounts={accounts} account={account} onAccountChange={switchAccount} solveMode={pageType === "document" && mode === "build" ? solveMode : undefined} onSolveModeChange={setSolveMode} disabled={isLoading} className="pb-3" />
            {/* Part Tree Build has no prompt: it works only from the requirements documents. */}
            {!(pageType === "part-tree" && mode === "build") && (
            <div className="border-t border-gray-200 px-4 py-4 flex gap-2 items-end shrink-0">
              <textarea
                ref={textareaRef}
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={handleKeyDown}
                placeholder="Ask a question or describe a structure..."
                rows={6}
                className="flex-1 resize-none rounded-lg px-3 py-2.5 text-sm outline-none max-h-48 overflow-y-auto transition-colors"
                style={{ minHeight: "144px", border: `1.5px solid ${MODE_COLORS[mode].border}` }}
              />
              <button
                onClick={handleSend}
                disabled={!input.trim() || isLoading}
                className="w-10 h-10 rounded-lg text-white flex items-center justify-center hover:opacity-90 disabled:opacity-40 disabled:cursor-not-allowed transition-colors shrink-0"
                style={{ background: MODE_COLORS[mode].active }}
                aria-label="Send"
              >
                <Send size={16} />
              </button>
            </div>
            )}
            </>
          )}

          {/* Selected-block chip + quick actions, or general quick actions when nothing's selected */}
          {mode === "inspect" && selectedBlock ? (
            <div className="border-t border-gray-100 shrink-0">
              {SELECTED_SUGGESTIONS[selectedBlock.type]?.length ? (
                <div className="flex flex-wrap gap-2 px-4 py-2" style={{ background: MODE_COLORS[mode].soft }}>
                  {SELECTED_SUGGESTIONS[selectedBlock.type].map((s) => (
                    <button
                      key={s}
                      onClick={() => handleSuggestion(s)}
                      disabled={isLoading}
                      className="rounded-full bg-white px-3 py-1 text-xs transition-opacity hover:opacity-70 disabled:opacity-40 disabled:cursor-not-allowed"
                      style={{ border: `1px solid ${MODE_COLORS[mode].border}`, color: MODE_COLORS[mode].text }}
                    >
                      {s}
                    </button>
                  ))}
                </div>
              ) : null}
              <div
                className="flex items-center gap-2 px-4 py-2 text-xs"
                style={{ background: MODE_COLORS[mode].soft, color: MODE_COLORS[mode].text }}
              >
                {/* position/total is Document-only — a block's place in its linear sequence.
                    Part trees (and any future non-linear page type) have no such ordering. */}
                {pageType === "document" && (
                  <span className="font-mono shrink-0" style={{ color: MODE_COLORS[mode].textMuted }}>
                    {selectedBlock.position} / {selectedBlock.total}
                  </span>
                )}
                <span className="font-semibold uppercase tracking-wide shrink-0" style={{ color: MODE_COLORS[mode].active }}>
                  {selectedBlock.type}
                </span>
                <span className="truncate flex-1 font-medium">{selectedBlock.name}</span>
                <span className="truncate max-w-[35%] shrink-0" style={{ color: MODE_COLORS[mode].textMuted }}>
                  in &ldquo;{selectedBlock.location}&rdquo;
                </span>
                <button
                  onClick={clearSelectedBlock}
                  className="transition-opacity hover:opacity-60 shrink-0"
                  style={{ color: MODE_COLORS[mode].textMuted }}
                  aria-label="Clear selection"
                >
                  <X size={13} />
                </button>
              </div>
              {/* detail is also Document-only — for part-tree it's just a copy of the chip
                  line above (PartTreeWrapper.tsx sets detail = contextLine), so showing it here
                  would just repeat the same summary twice. */}
              {pageType === "document" && selectedBlock.detail && (
                <div
                  className="truncate px-4 pb-2 text-[11px]"
                  style={{ background: MODE_COLORS[mode].soft, color: MODE_COLORS[mode].textMuted }}
                >
                  {selectedBlock.detail}
                </div>
              )}
            </div>
          ) : mode !== "build" && generalSuggestions.length > 0 ? (
            <div className="flex flex-wrap gap-2 px-4 py-2 border-t border-gray-100 shrink-0">
              {generalSuggestions.map((s) => (
                <button
                  key={s}
                  onClick={() => handleSuggestion(s)}
                  disabled={isLoading}
                  className="rounded-full bg-white px-3 py-1 text-xs transition-opacity hover:opacity-70 disabled:opacity-40 disabled:cursor-not-allowed"
                  style={{ border: `1px solid ${MODE_COLORS[mode].border}`, color: MODE_COLORS[mode].text }}
                >
                  {s}
                </button>
              ))}
            </div>
          ) : null}
        </div>
      )}
    </>
  );
}
