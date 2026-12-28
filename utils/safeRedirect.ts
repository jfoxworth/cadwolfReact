// Where to go after signing in. The address comes from the link (`/login?from=...`), so it is only used when it is a
// path on this site: one slash, and then neither another slash nor a backslash (those mean "another website"),
// with no control characters. Anything else falls back to `fallback`.
export function safeRedirectPath(value: string | null | undefined, fallback = "/app"): string {
  if (!value) return fallback;
  // eslint-disable-next-line no-control-regex
  return /^\/(?![/\\])[^\u0000-\u001f\u007f\\]*$/.test(value) ? value : fallback;
}
