# Engentic — Outstanding Work

---

## Priority 1: Blocking / Security

- [x] **Password reset / forgot password** — implemented via Resend; needs `RESEND_API_KEY` set in production env
- [x] **Admin role enforcement** — `/admin` now checks `ADMIN_EMAILS` env var (comma-separated); redirects to `/` if not listed
- [x] **Loop solver implementation** — implemented in `solver/worker/document-solver.ts` (`solveLoop`, `solveWhileLoop`, `solveIfElse`); stub files in `solver/structures/` are dead code

---

## Priority 2: Core Missing Features

### Payments / Billing

- [x] Install Stripe SDK
- [x] Add `stripeCustomerId` + `stripeSubscriptionId` to User and Team DB models
- [x] Create `/api/stripe/checkout` route
- [x] Create `/api/stripe/portal` route (manage subscription)
- [x] Create `/api/webhook` route for Stripe events
- [x] Create `/api/stripe/seats` route (adjust business seat count)
- [x] Build pricing / upgrade UI page (`/pricing`)
- [x] Build billing management page (`/billing`)
- [ ] **Image upload feature** — build `/api/upload` endpoint (S3 or similar), enforce tier gate (free users blocked, pro/business allowed), track `storageUsed`, enforce `storageQuota` before accepting; surface upload UI in image block and workspace
- [ ] Enforce tier-based feature gates in API (tier field exists but is never read) — blocked on image upload above

### User Account

- [x] Email change flow — inline form on profile page; sends confirmation email to new address; `/confirm-email-change` page processes token
- [x] Account deletion — "Delete Account" section on profile page; requires password + typing DELETE; wipes all user data
- [x] Email verification on registration — sends link on register; banner shown in app layout until verified; OAuth users auto-verified
- [ ] Unlink Google / Facebook OAuth accounts (Onshape + Fusion have disconnect; Google/Facebook don't)
- [x] Team invitations — token-based invite email flow; pending invites shown on teams page; accept/decline/revoke all implemented

---

## Priority 3: Platform Features

### Search

- [ ] Global full-text search across workspaces and documents
- [ ] Search by variable name across workspaces

### Export

- [ ] PDF export of documents
- [ ] CSV export of datasets
- [ ] JSON export

### Document

- [ ] Version history UI — API exists (`/api/file/[id]/versions`) but never surfaced in the UI
- [x] Public / shareable links — permissions work for named users/teams but no anonymous link sharing
- [ ] **Undelete (trash and restore)** — deleting a file, folder or workspace only hides it (`deletedAt`, cascaded to everything inside) and no one can bring it back except by editing the database. Needs a trash view, a restore action (restoring a folder restores what its delete hid), a decision on how long deleted files are kept before they are removed for good (and their S3 pictures, which are already removed at delete time and so cannot come back), and what storage quota does meanwhile.

### Part Tree

- [x] Part tree CRUD API — only `/api/part-tree/equation-values` exists; no create/update/delete/browse routes
- [ ] **Onshape live-fetch on document load** — `documentWrapper.tsx` fires a `useEffect` that fetches mass properties from Onshape on every page load when CAD connections exist; evaluate whether this should remain, be moved to on-demand, or be cached differently

---

## Priority 4: Solver Gaps

- [x] **Fourier transform** — works: step 07 returns the full complex result (`solver/__tests__/signal/fourier.test.ts`); the real-only code in `fourier.ts` is just a fallback.
- [x] **`squash`** — built 2026-12-29: takes out the dimensions of length 1 (`solver/__tests__/linear-algebra/squash.test.ts`). It now has a row on the functions page and in `prompts/document.md` (2026-12-30).
- [x] **(no longer happens; test `regression/unit-defects-todo.test.ts`) Unit cancellation leaves a spurious leftover unit for `A / (B * C)`** when `B` and `C` are
      both unit-bearing and the combination spans three independent base dimensions (mass,
      length, time) at once — even though the numerically identical computation done as
      sequential single divisions (`A / B / C`), or with `B * C` pre-resolved into its own named
      variable first, cancels correctly. Repro (via `solver/worker/document-solver.ts`'s
      `solveDocument`, confirmed same numeric value either way, only the reported `units` differ):
      `G = 79.3GPa; d = 2mm; D_mean = 18mm; F = 80N; delta_target = 8mm; k_target = F / delta_target`
      then `(G * power(4,d)) / power(3,D_mean) / k_target` → `units: ""` (correct) vs.
      `(G * power(4,d)) / (power(3,D_mean) * k_target)` → `units: "m^3"` (wrong, should also be
      `""`). Worked around for now in the spring-sizing document (`ai-docs`/Claude Artifact
      content, not app code) by stripping operands to plain SI numbers before dividing and not
      reattaching a unit (since the result is genuinely dimensionless) — not a real fix.
- [x] **(fixed in `solver/steps/01-get-variables.ts`, tested) A bare unit suffix is silently dropped after a scientific-notation literal with no
      space** (`250e6Pa`, `2.5e8Pa`) — the numeric value still comes out correct (magnitude is
      unaffected), but `units` comes back `""` instead of `"Pa"`, so every equation downstream
      that uses the value inherits wrong (not just missing) units. The same literal works
      correctly with a space before the unit (`250e6 Pa`), and a non-scientific literal with no
      space also works (`250000000Pa`) — only the no-space scientific-notation combination fails.
      Repro via `runPipeline(ctx("x = 250e6Pa"))` (`solver/pipeline.ts`) vs.
      `runPipeline(ctx("x = 250MPa"))` — same `real` value, but `units: ""` vs. `units: "Pa"`.
      Surfaced by an AI-generated document (`generate-document/route.ts`'s content-generation
      model) writing `allowable_stress = 250e6Pa`; worked around for now by telling the Stage 6
      prompt to avoid scientific notation in equations, not a real fix to the tokenizer.
- [ ] **Solver defects found by the MATH-07, 08, 10 and 11 tests (2026-12-29).** The ones still open have an `it.fails` test that goes red when it is fixed (then change it to `it`): `solver/__tests__/integration/operators.test.ts` and `error-messages.test.ts`.
      Wrong numbers with no error: FIXED 2026-12-29 (tests in `integration/wrong-number-fixes.test.ts`): `5!`, `50%`, `1.2.3`, out-of-range / negative / fractional indexes, wrong argument counts (table in `solver/functions/arity.ts`; functions not in the table check their own arguments), `factorial(-1)` and `factorial(2.5)`, `det` of a non-square matrix, `ones(-1, 2)`, ragged matrices, a matrix cell that cannot be solved (was stored as 0), `[1,2] [3,4]`, vectors of different sizes in `+` and `-` (was zero-padded), Infinity and NaN kept in a variable (became 0), `-1i` (refused alone, and `[1, -1i]` stored 0).
      Valid input that is refused: FIXED 2026-12-30: a minus sign right after `/` or `^` (`6 / -3`, `2 ^ -2`) and two signs in a row (`- - 4`), in `solver/steps/19-check-negatives.ts`.
      Display of `-(1e308*10)` and `0 * (1e308*10)`: FIXED.
      Messages that did not say what is wrong: FIXED 2026-12-30 (`sqrt(-4)`/`ln(-1)`/`asin(2)`, a variable that uses itself, an unknown name; `solver/steps/26-solve-postfix.ts`). A variable defined in a block further down now says so ("move that block above this one; if the two use each other that is a circular reference"), and one whose block above has an error says that (`solver/worker/document-solver.ts`).
      Speed (`integration/performance.test.ts`): one call solves 500 equations in about 1 s, but solving them one at a time, as the AI's solver does, costs 33 ms a block at 100 blocks and 460 ms a block at 500 (it grows with the document). A 1e5-element vector takes about 19 s for 5 lines, a 200 by 200 matrix about 11 s for 3 lines, and a 10,000-pass while loop about 4.5 s.
      Data: the `Base` column of `R` in `solver/units/constants.json` leaves out kelvin and mole although its unit text has them (the solver goes by the unit text, so nothing is wrong on screen).

---

## Priority 5: Nice to Have

- [ ] Two-factor authentication
- [ ] Real-time collaboration (WebSocket / live cursors)
- [ ] In-app notification system
- [ ] Email notifications (document shared, comment added, etc.)
- [ ] Activity / audit log
- [ ] Bulk operations (move/copy/delete multiple workspace items)
- [ ] Rate limiting on auth endpoints
- [ ] Login activity log

---

## Old Items (from pre-rebuild TODO)

- [ ] **Audit block content structure** — review what each block type actually needs in `definition` and strip out large legacy fields (`Page_lastposition`, `marginbottom`, `showClass`, `renderTo`, `isConnectedEquation`, etc.) that are saved back to DB on edit but serve no purpose in the new system
- [ ] **Deployment** — set `DATABASE_URL` and all env vars in production environment
