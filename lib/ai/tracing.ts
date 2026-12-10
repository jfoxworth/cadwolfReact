// LangSmith. LangChain and LangGraph send traces by themselves when LANGSMITH_TRACING is "true",
// read while the server runs: changing it takes a restart, not a rebuild. Off unless set.
// LANGSMITH_HIDE_INPUTS and LANGSMITH_HIDE_OUTPUTS keep content out and still record timing.
import type { Provider } from "./catalog";

export function tracingOn(): boolean {
  return process.env.LANGSMITH_TRACING === "true";
}

/** The tags and metadata a run is filed under. Ids only: no names or email addresses. */
export function traceConfig(runName: string, info: {
  userId: number;
  teamId: number | null;
  fileId: number | null;
  page: string;
  mode: string | undefined;
  provider: Provider;
  model: string;
  effort: string;
}) {
  const metadata = {
    userId: info.userId, teamId: info.teamId, fileId: info.fileId, page: info.page,
    mode: info.mode ?? null, brand: info.provider, model: info.model, effort: info.effort,
  };
  const tags = Object.entries(metadata)
    .filter(([, value]) => value !== null)
    .map(([key, value]) => `${key}:${value}`);
  return { runName, tags, metadata };
}
