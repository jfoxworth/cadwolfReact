// What the server adds around the user's latest chat message: the page they are on, its contents
// and images. Used by the chat graph and by Document Build.
import { TYPE_ROUTE } from "@/utils/resolveRoute";

const PAGE_TYPES = new Set<string>(Object.values(TYPE_ROUTE));

// pagePath's first segment already matches resolveRoute.ts's own route segments
// ("document" | "dataset" | "part-tree" | "workspace") — no separate client-side
// page-type signal needed. Anything unrecognized (root "/", other misc routes)
// falls back to the workspace prompt/tools, the most generic of the four.
export function derivePageType(pagePath: string | undefined): string {
  const segment = pagePath?.split("/").filter(Boolean)[0];
  return segment && PAGE_TYPES.has(segment) ? segment : "workspace";
}

export interface PageInfo {
  pagePath?: string;
  pageContext?: string;
  selectedBlockContext?: string;
  pageImages?: string[];
  mode?: string;
  /** The document is not checked out, so nothing in it can change. */
  readOnly?: boolean;
}

/** The text of the latest user message: the page context, then the user's own words, marked as
 *  theirs so the model can tell them apart from what the server adds around them.
 *
 *  It goes on the LAST message (the turn the model is actually about to answer), not the first.
 *  pageContext is rebuilt fresh and resent by the client on every turn, so anchoring it to the
 *  newest message means the model always sees the document's actual current state. */
export function withPageContext(prompt: string, page: PageInfo): string {
  const { pagePath, pageContext, selectedBlockContext, mode, readOnly } = page;
  const pageType = derivePageType(pagePath);

  // Tells the model what "this"/"it" refers to when the user doesn't spell it out. Block
  // selection is purely an editor convenience now (it drives where a new block gets inserted)
  // and is independent of chat mode, so it's not a reliable signal of what the user means in
  // conversation — always assume they mean the document as a whole. Not authoritative on its
  // own (a user can still explicitly ask about something else), just a default assumption.
  // The one exception is Inspect mode on a document: there the user's selected block is the thing being
  // worked on, so the browser's note naming it (id, type, name, content) is passed to the model and "this"
  // means that block. In every other mode the note is not sent on, because those modes work on the whole page.
  const inspectSelection =
    pageType === "document" && mode === "inspect"
    && selectedBlockContext?.startsWith("[User has this block selected")
      ? selectedBlockContext
      : null;
  // In Overview the model is told its mode outright. It has no block tools there, and without this it has to
  // work that out from its tool list, so a request to change something could get a vague or wrong answer.
  const readOnlyNote =
    pageType === "document" && readOnly
      ? `[This document is not checked out. You cannot change it in any mode. Explain and discuss it. If the user asks you to add, edit or delete anything, say plainly that they need to check the document out first.]`
      : null;
  const overviewNote =
    pageType === "document" && mode === "overview" && !readOnly
      ? `[Mode: Overview. You cannot change the document in this mode. If the user asks you to add, edit or delete anything, say plainly that Overview is read-only and that they can switch to Inspect or Build.]`
      : null;
  const referentHint = inspectSelection
    ? `[If the user says "this" or "it" without naming something specific, they mean the selected block.]`
    : `[If the user says "this" or "it" without naming something specific, they mean the document as a whole.]`;

  const prefix = [
    pagePath ? `[User is on page: ${pagePath}]` : null,
    referentHint,
    readOnlyNote,
    overviewNote,
    inspectSelection,
    pageContext ? `[Current page contents:\n${pageContext}\n]`
      // An empty document sends an empty string. Without this line the model sees no page
      // contents at all and reads that as "the document was not provided".
      : pageContext === "" && pageType === "document" ? `[Current page contents: the document is empty. This is a blank document, not a missing one.]`
      : null,
  ].filter(Boolean).join("\n");

  return `${prefix}\n\nUser prompt:\n${prompt}`;
}

/** The message content: the text, followed by the page's images if it has any. An image is either a
 *  public URL, which the company fetches itself, or a `data:` address holding the picture, which the
 *  server fills in for private uploads (app/api/chat/route.ts). */
export function withImages(text: string, pageImages: string[] | undefined) {
  const images = (pageImages ?? [])
    .filter((url) => url.length > 0)
    .map((url) => {
      const data = /^data:([^;,]+);base64,(.*)$/s.exec(url);
      return data
        ? { type: "image" as const, source: { type: "base64" as const, media_type: data[1], data: data[2] } }
        : { type: "image" as const, source: { type: "url" as const, url } };
    });
  return images.length > 0 ? [{ type: "text" as const, text }, ...images] : text;
}
