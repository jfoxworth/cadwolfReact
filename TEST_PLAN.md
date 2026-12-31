# Test Plan: every test needed before we sell licenses

## Purpose

Build end-to-end tests, and the other tests listed here, that prove everything works before we go live and sell licenses. The deliverable is the tests themselves: a suite we can run at any time that shows what works and what does not. The areas to cover are the ones in the original request: login (password, Google, Facebook), teams, permissions, documents (every block and every math function), workspaces, datasets, part trees, AI (keys, charging, per-run cost, misuse), and billing (levels, who pays for seats, limits), plus the extra areas below.

How the work goes: build the tests, run them, and report what passes and what fails. A failing test is a finding, not a task to fix on my own; code fixes happen only when you ask for them.

## What this list is

This is the single list of tests to build and run. Each line is one test (or one tight group of cases) with an ID, so we can build them one by one and say "AUTH-12 is done". The list is exhaustive but not finite: add lines whenever something new comes up, using the next free number in a section. The one exception is solver math (section MATH), where a line names a whole category and the detail lives in `solver/__tests__/TEST_CATALOG.md`.

Update this file in the same change whenever you add a test or a feature in these areas.

## Where things stand (last run: API suite, 834 tests: 759 pass, 75 fail)

Built and running: the API test harness (`pnpm test:api`: each test file gets its own empty in-memory Postgres, real route handlers, Stripe/email/S3/embeddings replaced by recorders) and 12 test files in `tests/api/`: auth, teams (incl. seats), permissions, billing and webhook, AI credits and charging, the AI chat route with a fake model, OAuth (Google and Facebook), datasets, uploads, documents and accounts, and a sweep that calls every API route with no login. The solver, `lib/` and `graphs/` unit tests run with `pnpm test` as before.
Not built yet: browser end-to-end tests (Playwright is not installed), manual launch checks, and the parts of each section still marked `[ ]`.
A line marked `[!]` now means a test exists and FAILS today, i.e. a confirmed problem (listed at the end).

## How to read it

Status: `[x]` test exists and passes · `[~]` partly covered · `[ ]` not built yet · `[!]` we expect this to FAIL today because of a problem seen while reading the code (see "Known problems" at the end); building the test confirms it, and the result is reported to you.

Layer (how it is tested): **U** unit (vitest, one function) · **A** API (vitest, calls the real route handler against a real throwaway database, so it exercises the server end to end; harness to be built) · **E** end-to-end (Playwright in a real browser; not installed yet) · **M** manual (a person, on staging or live).

Actors used in the tests: **Owner** (owns the file), **Admin/Editor/Commenter/Viewer** (granted that level), **Member** (on the team), **Outsider** (logged in, no access), **Anon** (not logged in).

## What the owner has said (tests follow this)

1. Plans unlock nothing for now, with one exception: image upload needs Pro or Business (this stays, to avoid one-off uploads). Every other feature works for every user. Users are on the honor system to pay only if they use the platform to make money. Storage is still charged.
2. A deleted team is gone.
3. AI is meant to be open to everyone and paid for ahead of time, but stays limited to the one allow-listed user until everything else is verified. A surcharge of about 2% may be added later.

---

## AUTH. Login, registration, sessions

Password login
- [x] AUTH-01 A: Correct email and password logs in and sets the session cookie.
- [x] AUTH-02 A: Wrong password returns an error and no cookie.
- [x] AUTH-03 A: Unknown email returns the same error as a wrong password (no account enumeration).
- [x] AUTH-04 A: Email is matched case-insensitively and trimmed.
- [x] AUTH-05 A: A user created by Google/Facebook with no password cannot log in by password and gets a clear message.
- [x] AUTH-06 A: 6th attempt within 15 minutes from one IP returns 429; the limit resets after the window.
- [x] AUTH-07 A: Login response and server log contain no password; logs do not print the email or user id. [!] (login route logs both)
- [x] AUTH-08 A: Unverified email can log in but is flagged (banner) and cannot use cost-bearing features (AI, checkout).

Registration
- [x] AUTH-10 A: Valid registration creates the user, a hashed password (not plain), a root workspace with default permissions, and sends the verification email.
- [x] AUTH-11 A: Duplicate email (different case) is refused.
- [x] AUTH-12 A: Duplicate or reserved username is refused; username rules enforced (length, characters).
- [~] AUTH-13 A: Password minimum is 8 everywhere (register, reset, profile change; decided by the owner). Weak or empty password, bad email format, and missing fields are refused.
- [x] AUTH-14 A: More than 5 registrations per hour per IP return 429.
- [x] AUTH-15 A: `username-check` rate limit (30 per minute) and correct available/taken answers.
- [ ] AUTH-16 E: Register in the browser, land in the new workspace, see the verify banner.

Email verification
- [x] AUTH-20 A: Valid token verifies once; reusing it fails.
- [x] AUTH-21 A: Expired or tampered token fails.
- [!] AUTH-22 A: Resend verification is rate limited and sends to the current address.

Password reset
- [x] AUTH-30 A: Forgot-password for a known and an unknown email gives the same response; only the known one gets an email.
- [!] AUTH-31 A: Reset token works once, expires, and a new request invalidates older tokens.
- [!] AUTH-32 A: Reset changes the password; old password no longer works; other sessions are signed out. [!] (not confirmed)
- [x] AUTH-33 A: Rate limits on forgot (3 per hour) and reset (10 per 15 minutes).

Google
- [x] AUTH-40 U: `publicOrigin` returns the forwarded host and protocol, falls back to `host`, uses http only for localhost.
- [x] AUTH-41 A: Google start route redirects with a `redirect_uri` equal to `https://<forwarded host>/api/auth/google/callback` and sets a `state`.
- [x] AUTH-42 A: Callback with a missing or wrong `state` is refused. The state is a random value kept in a cookie for 10 minutes; it works once, per provider, and is checked before the provider is asked anything (AUTH-42b to 42d, 50c).
- [x] AUTH-43 A: Callback for a new Google email creates a verified user and goes to choose-username.
- [x] AUTH-44 A: Callback for an email that already has an account never creates a duplicate account. If the existing account never verified its email, its password is removed when the owner signs in with the provider (AUTH-44b, 44c, 50e). Limit: a session the squatter already opened stays valid, because sessions cannot be cancelled from the server.
- [x] AUTH-45 A: Callback for a returning Google user logs in.
- [ ] AUTH-46 M: On staging and live, Google sign-in succeeds with no `redirect_uri_mismatch` (www and non-www).

Facebook
- [x] AUTH-50 U/A: Same cases as AUTH-41 to AUTH-45 for Facebook. Facebook now builds its redirect from the public address (AUTH-50d).
- [ ] AUTH-51 M: Facebook sign-in works on staging and live.

CAD connections (not login, but OAuth)
- [x] AUTH-55 A: Onshape and Fusion start/callback: FIXED 2026-12-29 (`tests/api/cadAuth.test.ts`): they did not use the `state` check the Google and Facebook sign-ins use, built the return address from the server's own address (wrong behind Heroku) and crashed with no login. Now: a random state kept in this browser, the public address, a signed-in person required, the provider's refusal gives the error page and stores nothing. Both the live callbacks (`/cadAuth`, `/CAD`) and the older ones under `/api/auth/*/callback`.
- [x] AUTH-56 A: Disconnect works for the signed-in person only and removes only their own tokens (AUTH-56).

Session and logout
- [x] AUTH-60 A: `/api/auth/me` returns the user when signed in and 401 when not.
- [x] AUTH-61 A: Logout destroys the session; the cookie no longer authorizes any route.
- [ ] AUTH-62 E: Signed-in landing page shows "Log Out" and "Open Engentic" and no Log In/Create Account; signed-out shows the reverse; no flash of the wrong one.
- [ ] AUTH-63 E: Logout button on the profile page returns to the login page.
- [x] AUTH-64 A: Cookie is httpOnly, secure in production, sameSite set.
- [x] AUTH-65 A: A session for a deleted user is rejected.
- [ ] AUTH-66 E: Visiting a private page signed out redirects to login; a public page does not.
- [x] AUTH-67 A: A session past its lifetime, or sealed with another secret, is not a login (AUTH-67). The lifetime is the library default (14 days); no setting of ours.
- [x] AUTH-68 A: A protected route called with no login answers 401 (checked in a real running server for four routes, and for every route by the route sweep). `getSessionUser` stops the request with `unauthorized()`, enabled by `experimental.authInterrupts` in `next.config.mjs`. A page that calls it signed out now shows Next's plain 401 page instead of an error page.

## ACCT. Account and profile

- [x] ACCT-01 A: Request email change sends a link to the new address; the old address still works until confirmed.
- [x] ACCT-02 A: Confirm-email-change token works once and expires; email already in use is refused.
- [x] ACCT-03 A: Profile update (`tests/api/profile.test.ts`): fields saved and cleared, login needed, extra fields (plan, email, storage) ignored, AI company/model/effort checked as a set. FIXED 2026-12-29: the username rules on the profile were weaker than at registration (no 3 to 30 limit, and a name equal to another once case, `_` and `-` are ignored was accepted, so two people could own the same workspace address). Limits set 2026-12-29 (ACCT-03j): name 100, title 100, organization 150, location 150, phone 40, website 300, photo address 500, bio 2000 characters; the name cannot be empty. A company with no API key can be saved as the choice (the picker hides it; chat refuses it, see AI-14).
- [x] ACCT-04 A: Claim-username after OAuth: valid, taken, invalid.
- [x] ACCT-05 A: Delete account needs the password and the word DELETE; wrong ones refused.
- [~] ACCT-06 A: Delete account (decided by the owner): files the person made in someone else's workspace are handed to that workspace's owner; files in their own workspaces are deleted with their blocks, versions, comments, locks, sharing and CAD links; comments they wrote anywhere are deleted with the replies under them; their access to others' files is removed (ACCT-06, 06d); the pictures of their Image files are deleted from S3 (only under their own uploads/<id>/ folder, never one that another Image file which stays also names; an S3 failure is logged and does not undo the deletion) (ACCT-06h, 06i). The app's AWS user is allowed to delete under `uploads/*` (policy AccessCadwolfS3, checked 2026-12-28); a real delete on the live bucket is not yet tried. NOT DONE: AI credit, usage and purchase records are kept (no foreign key; needs a decision on keeping billing records).
- [x] FILE-08 A: Deleting an Image file removes its picture from S3 (even if a document block shows it, which then shows nothing); deleting a folder or workspace removes the pictures of the Image files inside it, subfolders included; deleting a document removes nothing from S3 and does not touch Image files; a picture that another live Image file also names is kept; an S3 failure is logged and never undoes the deletion (FILE-08 to 08d). The image block's Upload tab was removed (2026-12-28): a block takes a URL or an Image file already in a workspace, so every uploaded picture has an Image file. Any picture uploaded through that tab before the change has no Image file and stays in S3; not yet counted.
- [x] ACCT-07 A: Delete account cancels the user's Pro subscription in Stripe.
- [x] ACCT-08 A: A team the person owns that nobody else is in is deleted with the account and its subscription cancelled (ACCT-08). If the team still has members, the deletion is refused with 409 and nothing is cancelled or deleted (ACCT-08b).
- [x] ACCT-09 A: Delete account when the user is a member of another team: removed from it and the owner's seat count drops.
- [ ] ACCT-11 E: Profile page tabs, saving, and the sign-out button.

## TEAM. Teams

Create and manage
- [x] TEAM-01 A: Create a team: owner set, creator is a member with role admin.
- [x] TEAM-02 A: A team name must be 6 to 50 characters after trimming (decided by the owner); empty, whitespace, 5, 51, huge, missing and non-text names are refused with 400 on create and on rename. (TEAM-02a, which checks the 6 and 50 character names are accepted, fails today only because of problem 1)
- [x] TEAM-04 A: Rename and edit description: owner/admin only; member and Outsider refused.
- [x] TEAM-05 A: Delete team: owner only; the team, its memberships, pending invites and every grant to it are removed; members lose access that came through it at once; files owned by members are kept; the Stripe subscription is cancelled.
- [x] TEAM-06 A: Team list returns teams the user owns or belongs to, and no others.
- [x] TEAM-07 A: Team detail visible to members only.

Invites
- [x] TEAM-10 A: Admin invites by email: invite row created with a 7-day expiry and an email sent.
- [!] TEAM-11 A: Member (non-admin) and Outsider cannot invite.
- [x] TEAM-12 A: Invalid email refused; inviting a current member refused.
- [x] TEAM-13 A: Inviting again replaces the older pending invite.
- [x] TEAM-14 A: Invite `role` accepts only the allowed roles (member/admin); anything else refused.
- [x] TEAM-15 A: Pending invite list: admin only; expired and accepted ones not shown.
- [x] TEAM-16 A: Revoke an invite: admin only; the token no longer works.
- [x] TEAM-17 A: Accept as the invited email: becomes a member with the invited role.
- [x] TEAM-18 A: Accept while signed in as a different email is refused with the right message.
- [x] TEAM-19 A: Accept twice, accept after expiry, accept a revoked invite: each refused with the right status.
- [x] TEAM-20 A: Decline removes the invite; the person is not added.
- [x] TEAM-21 A: Pending-invites-for-me list shows only the signed-in user's invites.
- [ ] TEAM-22 E: Full invite flow in the browser: invite, open email link signed out (sent to login then back), accept, team appears.
- [ ] TEAM-23 M: Invite email arrives, link points to the right domain.

Members and roles
- [x] TEAM-30 A: Admin and owner can remove a member; the member loses access at once (see PERM-40 series).
- [x] TEAM-31 A: A member can remove themselves.
- [x] TEAM-32 A: A member cannot remove someone else.
- [x] TEAM-33 A: An admin cannot remove the owner.
- [x] TEAM-34 A: Removing a non-member returns 404, not a server error.
- [x] TEAM-35 A: BUILT 2026-12-29: `PATCH /api/teams/[id]/members/[userId]` with `{ role: "member" | "admin" }` and a role picker in the member list of the Teams page and in the Teams dialog (`TeamsModal`, added 2026-12-30; browser check still to do). Owner or admin only; the owner's role cannot change; only members; no change to the seat count or bill (TEAM-35 to 35e in `tests/api/teams.test.ts`). The small team window (`TeamsModal`) still only shows the role.
- [x] TEAM-36 A: The owner cannot be removed by anyone, and cannot leave (TEAM-33, 33b); there is no ownership transfer.
- [x] TEAM-38 A: A person on three teams sees all three and has the union of their access.
- [ ] TEAM-39 E: Teams page: create, invite, remove, change role, with the right buttons shown per role.

## PERM. Permissions

Core rules (`utils/checkPermission.ts`)
- [ ] PERM-01 U: Rank order view < comment < edit < admin; a higher level satisfies a lower one.
- [x] PERM-02 A: Owner has every level on every file they own, regardless of settings.
- [x] PERM-03 A: Mode `everyone` grants view to Anon and Outsider, never edit or admin.
- [x] PERM-04 A: Mode `inherit` takes the parent's result; walks several levels up; stops at the root with no access.
- [x] PERM-05 A: Mode `list` uses only explicit grants on that file and does not fall through to the parent.
- [x] PERM-06 A: Missing setting defaults to `inherit`.
- [x] PERM-07 A: A cycle in parent links returns false and does not hang.
- [x] PERM-08 A: A deleted or missing file returns false.
- [x] PERM-09 A: A stored document version cannot be edited or administered by anyone, including the owner; view and comment still follow the document.
- [x] PERM-10 A: Commenting needs comment or edit; edit alone is enough.

Grants
- [x] PERM-20 A: Grant a person view/comment/edit/admin; each takes effect on the next request.
- [x] PERM-21 A: Grant a team; every current member gets it, a member who joins later gets it, a person outside the team does not (`workspaces.test.ts`).
- [x] PERM-22 A: Change a grant's level up and down.
- [x] PERM-23 A: Remove a grant; access ends (PERM-22 and `workspaces.test.ts`).
- [x] PERM-24 A: The highest grant wins (decided by the owner): a person with a "view" user grant and an "admin" team grant gets admin, whichever row is read first.
- [x] PERM-25 A: Two grants for the same subject on one file are impossible or merge.
- [x] PERM-26 A: Only an admin (or the owner) can read or change the permissions of a file; Editor, Commenter, Viewer, Outsider, Anon cannot. The ordinary file save (`PUT /api/file/[id]`) keeps the stored view, comment, edit and admin settings whatever it is sent, so only the permissions route (admin needed) changes them; this also stops the document properties and dataset saves from wiping them (PERM-26b to 26e).
- [x] PERM-27 A: An admin cannot raise their own access above what the file allows, or grant on a file they cannot administer.
- [x] PERM-28 A: Granting to a non-existent user or team is refused.
- [x] PERM-29 A: Changing modes (everyone/inherit/list) takes effect immediately and does not lose existing grants.

Team access applied to each file type (run each case on Workspace, Folder, Document, Dataset, Part tree)
- [x] PERM-40 A: Team granted view: a Member can open it and cannot edit.
- [x] PERM-41 A: Team granted comment: Member can comment, cannot edit.
- [x] PERM-42 A: Team granted edit: Member can edit content, cannot change permissions.
- [x] PERM-43 A: Team granted admin: Member can change permissions and delete.
- [x] PERM-44 A: Member removed from the team loses access immediately; their own files remain theirs.
- [x] PERM-45 A: Member added to the team gains access immediately.
- [x] PERM-46 A: Grant on a workspace is inherited by folders and files under it when their mode is `inherit`, and not by those set to `list`.
- [x] PERM-47 A: A file moved to another workspace takes the new parent's access, and takes the old one back when moved back.
- [x] PERM-48 A: A copy of a file is owned by the person who copied it (WS-09).
- [x] PERM-49 A (datasets and datapoints): the same cases PERM-40 to 43 on dataset and datapoint routes. [!] (owner-only today)

Per-route enforcement (each route, called as Anon, Outsider, Viewer, Commenter, Editor, Admin, Owner; expected result listed in the route table to be written)
- [x] PERM-60 A: Sweep: every route under `app/api` called as Anon returns 401 (or is on an explicit public list). [!] (debug route, batch routes, CAD routes)
- [x] PERM-61 A: Sweep: every route under `file/[id]/`, and `file-browse/[id]/`, called by a stranger on a private file answers 403 or 404, leaks no name or value, and does not crash; signed out answers 401/403/404. A new route in those folders is swept automatically.
- [x] PERM-62 A: File read, update, delete, reorder, copy, rollup, series, solve-data, exported-values, function-blocks, function-settings, snapshot, checkin, checkout, discard, refresh-cad-properties, mark-dependents-stale, dependents: each checked at the right level.
- [x] PERM-63 A: Block create, update, delete: edit and admin may; comment, view, stranger, signed out may not.
- [x] PERM-64 A: Comments: create at comment level, edit and delete own comment only, delete any as admin.
- [x] PERM-65 A: Versions: list at view, create at edit (DOC-51); versions never editable (PERM-09). There is no "restore" route: a version opens as its own read-only document.
- [x] PERM-66 A: `file-browse`, `image-browse`, `workspace/browse`, `breadcrumb`, `rollup` return only what the person may view (found and fixed 2026-12-28: they listed the names inside any folder to any logged-in user, and the rollup added up values of documents the person could not view). `dataset-browse` and `file-browse-functions` list only the person's own files, so they cannot leak. Search is PERM-81.
- [x] PERM-67 A: `playground/*` needs login and view permission (swept in SEC-01 and PERM-61 style tests); `debug/document/[slug]` was removed.
- [x] PERM-68 A: `file-import/batch` and `cad-connection/batch` return rows only for files the caller may view (SEC-20, `batchRoutes.test.ts`).
- [x] PERM-69 A: A public ("everyone" view) file can be read by a signed-out visitor (permission check, breadcrumb) and changed by nobody without edit: rename, delete and block create are refused.

Not leaking
- [x] PERM-80 A: Denied and missing files give the same response (no hint a private file exists).
- [x] PERM-81 A: Document search, similar part trees and similar documents inside a tree return only what the person may view and never deleted files (`searchAndTree.test.ts`; the embedding model is faked, rows are stored by hand).
- [x] PERM-82 A: What the AI chat can read: `read_document` refuses private, deleted and missing documents and no longer shows deleted blocks; `read_part_tree` refuses private trees and leaves out items under the tree the person may not view (both fixed 2026-12-28). The open page's text is sent by the browser from a page the person already opened. NOT TESTED: the document and part tree build graphs reading other files (needs the AI build tests, PT-09 onward).
- [ ] PERM-83 E: Permission UI: add a person, add a team, change a level, remove, set "everyone", and see the result as the other user.

## WS. Workspaces and folders

- [x] WS-01 A: Create a root workspace: owner admin grant, `viewPerm` everyone, edit/admin `list`; a stranger can view and cannot edit.
- [x] WS-02 A: Create folders and nested folders: parent set, position is the next one, edit needed on the parent, a deleted or missing parent is refused. (`lft`/`rgt` are always 0 and never read; the tree is `parentId`.)
- [x] WS-04 A: Names: unicode, spaces (trimmed), slashes and HTML kept as text; empty, blank, over the length limit and non-text refused.
- [x] WS-05 A: Route resolving: by id, slug, username and case-insensitive name path scoped to the person; unknown and deleted not found.
- [x] WS-06 A: Rename keeps the id and slug (old links work); the new name resolves and the old one does not.
- [x] WS-07 A: Move a file or folder: not into itself or inside itself (400), edit needed on the destination (403, also for an editor of the file).
- [x] WS-08 A: Reorder siblings up and down; stops at the ends.
- [x] WS-09 A: Copy: only documents can be copied (a folder answers 400, as built); the copy is owned by the copier with new ids for the file and its blocks; needs view on the document and edit on its folder. Copying a whole folder is not a feature today.
- [x] WS-10 A: Delete a folder with contents: soft delete of the subtree; undelete restores it.
- [x] WS-11 A: Many files created at once in one folder all land under the right parent and get different positions (fixed 2026-12-28: they all got the same position; creation is now one at a time per folder); a delete in the middle leaves no live file under a deleted parent. Copy takes turns the same way (WS-11c).
- [x] WS-12 A: Rollup totals add the documents under a folder, drop deleted blocks and deleted documents, and leave out documents the person cannot view (fixed 2026-12-28).
- [x] WS-13 A: Breadcrumb: nothing for a file the person cannot view; only the viewable parts of the path for a person who can view the file but not its folders (fixed 2026-12-28, it showed every name to any logged-in user).
- [~] WS-14 A: File browser listing shows only viewable children (PERM-66). Sorting by type then name; there is no paging, so a folder with thousands of items is not tested (see WS-18).
- [x] WS-15 A: Pictures in a folder count toward the uploader; deleting the folder or the workspace gives the space back; deleting a document in it does not.
- [ ] WS-16 E: Create, rename, move (drag), delete, restore in the UI.
- [ ] WS-17 E: A workspace shared with a team shows in the Member's list.
- [ ] WS-18 M: A workspace with 1,000+ files loads in reasonable time.

## DOC. Documents (everything except the math)

Document lifecycle
- [x] DOC-01 A: Create a document; open it by id, slug, and path (DOC-01, 01b to 01f).
- [~] DOC-02 A: Rename, copy, move, delete (DOC-02, 02b to 02i; a junk id on reorder gave a server error, fixed). NOT POSSIBLE: undelete does not exist in the app (deleted files are hidden for good), see DOC-02j.
- [~] DOC-03 A: Save blocks: new, changed, reordered, and deleted blocks are all stored (DOC-03 to 03d, server side). The page's own save logic is not tested: see DOC-03e, 03f.
- [x] DOC-02j A: A deleted (soft) document, or one inside a deleted folder, does not open by id or slug and refuses saves, renames and new blocks, for everyone including its owner (fixed 2026-12-28: `utils/resolveRoute.ts`, `utils/checkPermission.ts`; DOC-02j, 02k). Undelete itself does not exist: listed in `TODO.md`.
- [~] DOC-03e E: Saving a changed block checks the server's answer; on a refusal or failure the page shows the save error and keeps the block marked unsaved (fixed 2026-12-28 in `components/document/documentWrapper.tsx`). Needs a hand check in the browser (block the request in the browser's Network tab, edit a block, save).
- [~] DOC-03f E: If one block fails during a save, the blocks that were created keep their new ids and are updated, not created again, by the next save (fixed 2026-12-28, same place). Needs a hand check: add two blocks, make the second request fail, save, then save again: no duplicates.
- [ ] DOC-04 A: Loading shows the last saved solutions and runs no solve ([x] `regression/no-solve-on-load` covers the solver side).
- [x] DOC-05 A: Two saves in a row, and a save from an old copy of the page (stale): defined behavior, no silent data loss.
- [ ] DOC-06 E: Two tabs open on one document: edit in one, the other updates or warns.
- [ ] DOC-07 E: Save failure (network off) shows a clear message and keeps the edits to retry.
- [ ] DOC-08 E: Autosave timing; leaving the page with unsaved edits warns.
- [ ] DOC-09 E: Read-only view (Viewer, Commenter, version) disables every editing control.

Blocks: for each type below the same set applies: create, edit, save and reload, reorder, delete, undo/redo, copy/paste, change width, appears in a version snapshot, appears in a copied document, respects read-only. Listed are the extra tests for each.
- [ ] DOC-20 E: Equation: type, solve, show result with units, error shown inline, rename a variable, results update dependents.
- [ ] DOC-21 E: Symbolic equation: render, simplify/solve operations that exist, errors.
- [ ] DOC-22 E: Solve (Given/Find): add equations and unknowns with guesses, run, result shown, no-solution and not-enough-equations errors, edit a guess.
- [ ] DOC-23 E: Slider: min, max, step, value, units; moving it re-solves dependents.
- [ ] DOC-24 E: Plot: every chart type (line, scatter, area, bar, pie, donut and any others in `plot/`); series add/remove, axis labels, legend, colors, secondary axis, empty series, mismatched lengths, large data.
- [ ] DOC-25 E: Dataset card: pick a dataset, show values, dataset deleted or no longer viewable.
- [ ] DOC-26 E: For loop: range, body blocks, results per iteration, loop variable, nested loops, zero iterations, runaway count limit.
- [ ] DOC-27 E: While loop: condition, body, ends, infinite-loop guard.
- [ ] DOC-28 E: If/else: branches, nested, else-if, no branch taken.
- [ ] DOC-29 E: Image: upload (Pro/Business), caption, resize, replace, delete (storage freed), broken image.
- [ ] DOC-30 E: Video: embed URL accepted, bad URL refused, no script injection.
- [ ] DOC-31 E: Text: formatting, links, lists, pasted HTML is sanitized.
- [ ] DOC-32 E: Header: levels, outline.
- [ ] DOC-33 E: Dropdown and select block: options, value flows into equations.
- [ ] DOC-34 E: Line break.
- [ ] DOC-35 E: Insert a block between two others, at the top, at the end; reorder by drag and by keyboard.
- [ ] DOC-36 E: Delete a block that other blocks depend on: dependents show the error and recover when restored.

Dependencies and imports
- [~] DOC-40 A: Import variables from another document: created only from a document you can view, into one you can edit; bad ids and empty names are 400 (DOC-40, 40b). Values arrive on page load: needs a hand check. A rename in the source is reported on the page (banner and File Inputs dialog; needs a hand check).
- [x] DOC-41 A: Source changes mark dependents stale (`mark-dependents-stale`): every importing document, old-style imports too, never a stored version, edit permission needed; the dependents list (DOC-41 to 41e in `tests/api/documentData.test.ts`). Re-solving on the page refreshes them: needs a hand check.
- [x] DOC-42 A: Circular imports are refused when added, directly, through other documents, and to itself (409 with a plain message; shown in the File Inputs dialog). Circles that already existed before this check are not touched (DOC-42).
- [~] DOC-43 A: Importing from a document the user cannot view is refused (403), and the import list gives no link to a source no longer viewable (DOC-43). Losing access, or deleting the source, later: the page keeps the last saved value and shows a warning banner and a warning in File Inputs (needs a hand check).
- [x] DOC-44 A: Function blocks and function settings: ports returned, null when none, junk in `itemData` is safe, only non-empty equation blocks, view permission, own function list with search (DOC-44 to 44e).
- [x] DOC-45 A: Exported values (name, value, units; unsolved, text, deleted and junk blocks left out; follows a change; view permission) and solve data (edit only, old-style import blocks left out) (DOC-45 to 45c). The series endpoint is DOC-55c.

Versions and comments
- [x] DOC-50 U: Version rules and comment rules (`lib/versions/__tests__`).
- [x] DOC-51 A: Check in a version, list versions, view one, restore one (new content, history kept).
- [x] DOC-52 A: A version is read-only for everyone including the owner: no new block, no edit or delete of a block, no rename, no delete, no version of a version; and it keeps what the document had when it was made (DOC-52, 52b).
- [~] DOC-53 A: Check out / discard / checkin flow and conflicts. DONE 2026-12-28: while one person holds the checkout the server refuses block saves from anyone else (409, names the holder), also after an old checkout was taken over (DOC-53, 53a); a document nobody holds is not refused (the part tree page saves without a checkout). Page changes needing a hand check: Check in stops and stays checked out if the save fails (DOC-53b); Discard throws away unsaved edits (everything since the last Save; saved edits stay) and reloads (DOC-53c). REMOVED 2026-12-28 at the owner's request: the 24-hour automatic release of a checkout. A checkout now lasts until the holder checks in or discards, or an admin releases it (DOC-53a). An admin of the document sees a "Release checkout" button when someone else holds it (DOC-53d for the rule; the button needs a hand check).
- [x] DOC-54 A: Comments: create on a block and on the document, reply, resolve, delete; comment-only user cannot edit; soft delete (`deletedAt`).
- [x] DOC-55 A: Comments on a version: allowed at the comment level, refused for view-only people and strangers, listed apart from the live document's comments; the series list (DOC-55 to 55c).
- [ ] DOC-56 E: Comments and versions panels in the UI.

Other
- [ ] DOC-60 E: Print or export view renders every block.
- [ ] DOC-61 E: Public link opens for Anon in read-only form.
- [~] DOC-62 A: A document with 500 blocks saves and loads in order (DOC-62). Checking in a version copies every block (DOC-62b) but only up to 150 blocks can be tested: the in-memory test database crashes on one copy of a few hundred blocks. NOT TESTED against real PostgreSQL. The copy writes all blocks in one statement with 13 values each, so a document of about 5000 blocks or more would hit PostgreSQL's limit of 65535 values per statement (see `utils/documentVersions.ts`, `app/api/file/[id]/copy/route.ts`).
- [x] DOC-63 A: Block content with huge text, unicode, emoji, and script tags is stored and rendered safely (SEC-20 series).
- [x] DOC-64 A: The search index follows saves: a new block is indexed, an edit replaces its rows, deleting a block or the document removes them, other documents keep theirs, a line break gets none (DOC-64 to 64c, with the embedding service replaced by a fake).
- [ ] DOC-65 E: Document page title and metadata are correct.

## MATH. Solver (kept at category level on purpose)

- [x] MATH-01 U: Every function in `solver/functions/*` (basic, calculus, data, linear-algebra, log, math, matrix, numerical, probability, signal, stats, trig, utility): scalar, vector, matrix, with units, error cases, in the pipeline. See `solver/__tests__/TEST_CATALOG.md`.
- [~] MATH-02 U: Code with no test folder of its own: fitting, `complex-*` functions, `elementwise`, `flatten-args`. Add tests per function.
- [x] MATH-03 U: Unit system: parsing, prefixes, compound units, cancellation, display units.
- [x] MATH-04 U: Matrices including 3 or more dimensions: indexing, assignment, element-wise arithmetic.
- [x] MATH-05 U: Pipeline steps, dependency propagation, solve block, beam example.
- [~] MATH-06 U: Loops, while loops, if/else through `solveDocument`.
- [x] MATH-07 U: Operator sweep: every operator (+ - * / ^ unary minus, comparisons, logical, factorial, percent, implicit multiplication) with every operand type (scalar, vector, matrix; with and without units; mixed units; zero, negative, huge, tiny, NaN, infinity). `integration/operators.test.ts` (72 tests). The language has + - * / ^ unary minus and `.*`; comparisons and logic are `IfElse` and the if/else block, `factorial()` is a function, and there is no percent or implicit multiplication (`2(3)`, `2 pi` are errors): these are checked to be refused. FIXED after being found: `5!` and `50%` (now errors), Infinity or NaN kept in a variable, `-(1e308*10)` display (`integration/wrong-number-fixes.test.ts`). `6 / -3`, `2 ^ -2` and `- - 4` are fixed too, so the file has no `it.fails` left.
- [x] MATH-08 U: Number formatting and display: precision, scientific notation, very large and very small, negative zero. `integration/number-display.test.ts` (42 tests): six significant digits shown with every digit stored, scientific notation, Infinity/NaN, zero, units, vectors, matrices, complex.
- [x] MATH-09 U: Constants and built-in material values. `units/constants-and-materials.test.ts` (145 tests): all 9 constants and all 129 material values (value, unit, ksi to Pa, reserved names, use in equations). `R`'s Base column in `constants.json` leaves out kelvin and mole (the solver goes by the unit text; noted in TODO.md).
- [x] MATH-10 U: Error messages: each error class gives a clear message that names the problem. `integration/error-messages.test.ts` (37 tests): 21 error kinds checked for a message that names the problem. The wrong-number mistakes (index past the end, extra or missing function arguments, ragged matrix, `1.2.3`, `det` of a non-square matrix, `factorial(-1)`, `ones(-1,2)`, side-by-side values) are fixed and tested in `integration/wrong-number-fixes.test.ts`. The three unclear messages (`sqrt(-4)`/`ln(-1)`/`asin(2)`, a variable that uses itself, an unknown name) are fixed too, so all 37 pass with no `it.fails`.
- [x] MATH-11 U: Performance: 500 equations, 1e5-element vectors, 200x200 matrices within a time budget. `integration/performance.test.ts` (8 tests; budgets about three times what was measured). Measured: 500 equations in one call about 1 s; a 1e5-element vector 5 lines about 19 s; a 200 by 200 matrix 3 lines about 11 s. SLOW SPOT FOUND (in TODO.md): solving one block at a time as the AI's solver does gets slower as the document grows (33 ms a block at 100 blocks, 460 ms at 500).
- [x] MATH-12 U: `A / (B*C)` unit cancellation: gives the same value and unit as the step-by-step division (`regression/unit-defects-todo.test.ts`). It no longer reproduced.
- [x] MATH-13 U: `250e6Pa` keeps its unit. FIXED 2026-12-29: the tokenizer (`solver/steps/01-get-variables.ts`) did not split a unit off a number written with an exponent (`regression/unit-defects-todo.test.ts`).
- [x] MATH-14 U: `fourier` works (full complex result, `signal/fourier.test.ts`; the AI prompt said "real part only" and was corrected). `squash` BUILT 2026-12-29 as the owner described it (takes out the dimensions of length 1; `linear-algebra/squash.test.ts`). It still has no row on the functions page (app/(app)/functions/page.tsx) or in `prompts/document.md`.
- [x] MATH-15 U: The worker handles messages for solve document, loop, while loop and if/else and reports errors without crashing. `worker/worker.test.ts` (16 tests): each message type, empty and runaway loops (10,000 pass cap), errors inside a pass, malformed messages answered with ERROR, next message still answered, unknown type ignored.
- [x] MATH-16 U: Results are the same in the browser worker and in the server solver used by the AI (`solveDocument`). `integration/worker-vs-ai-solver.test.ts` (5 tests): 24 mixed lines (units, vectors, matrices, functions, errors) give the same values, units, sizes and errors by the worker in one call, one block at a time, and by `solvePartEquations`.

## PY. Python solver on the user's computer

What it is: a local server the user downloads (`public/engentic-solver.zip`, built by `pysolver/make_zip.py` and linked from `/python-solver`; run with `python3 start.py`) or installs, which solves documents with NumPy and SciPy. The page finds it on load and uses it when it is running; otherwise the browser solves. Tests: `pysolver/tests/` (run with pytest in a Python that has NumPy, SciPy and pytest) and `solver/__tests__/python/`, `solver/__tests__/parity/`. Details: `pysolver/README.md` and `solver/__tests__/TEST_CATALOG.md`.

Answers
- [x] PY-01 U: Every case in the parity corpus gives the same answers (value, size, unit, error) in Python as in the browser solver. `pysolver/corpus/cases.json` (1,062 documents), compared with `corpus/expected.json`; the browser side keeps that file honest (`pnpm vitest run solver/__tests__/parity`). Last run: 1,056 passed, 6 handed to the browser, 24 known differences.
- [x] PY-02 U: Complex numbers work in every function and give the browser's answer (cases in the same corpus).
- [x] PY-03 U: Each known difference has a written reason (`pysolver/tests/known_differences.json`, 24 entries): the places where the browser solver is wrong and Python is right.
- [ ] PY-04 U: Fix the browser bugs the comparison found: `derivative()` drops the imaginary part when the data mixes real and complex values; complex `sinc`, `diag` and `fft` differ from the real versions; `erf`/`normcdf` are only good to about 1e-7; `gamma(-1)`; `Integrate` returns 0 under 5 points; `csnorm` with units; `svd` rounding noise.
- [x] PY-05 U: Units in function inputs: separate arguments keep their own unit; `ode4` with starting values of different units (`[0m, 0m/s]`) gives each state its own unit and returns plain SI numbers, in both solvers (`numerical/ode4.test.ts`, corpus `mu-*` and `ou-*`).
- [x] PY-06 U: `sign(x, pos, neg, zero)` in both solvers (`basic/sign-cases.test.ts`, corpus `sg-*`); the Bungee Jumper page's `Jumper2` ends at the value saved on that page.
- [ ] PY-07 U: Mixed units inside one matrix: both solvers still give every entry the first entry's unit (`[1 m, 2 m/s]` shows both in m). Owner decision needed on the rule before it is built.

The local server and the page
- [x] PY-10 A: The server answers only allowed sites, only for a request that names this computer, and solves only with the token; other sites, other hosts and requests without a token are refused (`pysolver/tests/test_server.py`, 15 tests).
- [x] PY-11 U: Large results (more than 10,000 values) come back as a summary and are still usable by the blocks below; a stored value is never used for changed text; a failure inside the solver is reported, never shown as an answer; a matrix of more than 250 million numbers is refused (`test_large.py`, `test_server.py`).
- [x] PY-12 U: The page's side: the message to the server, the answer shown on the page, the fall back to the browser with the reason, large results shown as a summary, loop and if/else blocks that use a large result stop with a message (`solver/__tests__/python/`, 19 tests; 3 live tests need a running server).
- [x] PY-13 U: The unit and constant data used by Python is the same file content as the browser's (`test_data_in_sync.py`).
- [~] PY-14 U: Nothing solves when a document page loads, in production or in the development build. `regression/no-solve-on-load.test.ts` checks the import, function and dataset effects; the CAD effect and the development build's double run are fixed in code but have no test.
- [ ] PY-15 E: The page finds the server on load and the Doc hexagon gets a green outline; it goes off when the server is stopped and the browser solves; picking Automatic, Python or JavaScript in Properties works and is not saved on the document. Checked by hand once (headless Chrome, 2026-12-31); no automated test.
- [~] PY-16 M: The server's terminal shows the page that opened, "Ready", each equation as it is solved and each error, and stays quiet when the browser drops a connection. Checked by hand; no automated test.

Install and platforms
- [~] PY-20 M: Download route: build the zip (`python3 make_zip.py`), unzip it, run `python3 start.py`. Checked on Python 3.12; NOT yet on Python 3.9 (the oldest supported) with NumPy and SciPy installed.
- [ ] PY-21 M: The same on Windows and on Linux.
- [ ] PY-22 M: From the real site (`https://engentic.tech` to the server on `127.0.0.1`): the browser's local-network permission prompt in Chrome, Edge and Brave; what Safari and Firefox do; the staging site's address in the allowed sites.
- [ ] PY-23 M: Install route: publish to PyPI (needs the owner's account; check the name is free), then `python3 -m pip install engentic-solver` and `engentic-solver`.
- [~] PY-24 M: The Python Solver page (`/python-solver`: what it is, download, install, what you will see, safety, limits) and the link and text in Document Properties are built and have not been checked in a browser by the owner. The PyPI link shows "Coming soon" until `PYPI_PUBLISHED` in `app/python-solver/page.tsx` is set to true. A licence file is still missing.
- [ ] PY-25 M: Security review of the local server by someone who did not write it.
- [ ] PY-26 M: The Bungee Jumper document and the Air Pressure document solve with no errors on the page with the server running, and give the same results with it stopped.

## DS. Datasets

- [x] DS-01 A: Create, rename, delete a dataset; owner set.
- [x] DS-02 A: Cells added, changed, removed (also a whole column or row) are stored exactly as sent; a save that is not a JSON object is refused (DS-02b). The dataset page saves the whole data through `PUT /api/file/[id]`; the old `/api/dataset` and `/api/datapoint` routes are used by no screen (see DS-L1).
- [x] DS-03 A: Editor (granted person or team Member) can edit; Viewer cannot; Outsider and Anon cannot read a private one. [!]
- [x] DS-04 A: CSV import: valid, quoted fields, empty cells, wrong delimiter, bad encoding, header only, 100,000 rows, over the size limit.
- [~] DS-05 A: The server keeps whatever text was typed (numbers, text, units, dates, empty cells); the sharing settings cannot be changed by a save. How the page and the solver read units and dates is checked in the browser (DS-10) and in the solver tests.
- [x] DS-06 A: A document keeps the values it copied when the dataset was imported. When the dataset's data is changed, the copies in live documents are marked stale (the "stale" label in Dataset Inputs); locked versions are not; re-saving the same data or renaming does not flag; importing again gives a fresh copy; a person with edit on the document can clear the flag (DS-06b). Decided by the owner 2026-12-29 (flag, not auto-refresh). The page shows the label only in the Dataset Inputs dialog; there is no refresh button, you import it again. Needs a hand check.
- [x] DS-07 A: Deleting a dataset leaves the document's copy as it was; the deleted dataset cannot be imported again (404).
- [x] DS-08 A: A dataset moves like any file (edit needed on the destination); copy is not offered for datasets (only documents can be copied: 400).
- [x] DS-09 A: Browse and search return only viewable datasets.
- [ ] DS-10 E: Dataset page: grid editing, add row/column, paste from a spreadsheet, undo.
- [x] DS-13 A: Two people saving the same dataset: the later save replaces the earlier whole, with no warning and no lock (the dataset page does not use checkout). Recorded as today's behaviour; see Known problems.
- [x] DS-14 A: `file-browse/resolve` (by id or slug) gives name, cells and size to someone who may view the dataset; 403 to others, 401 signed out, 404 for a document, a missing or a deleted one.
- [x] DS-11 A: Dataset size (the saved data in bytes) is counted toward storage for the person who made the dataset, in their Business team's pool if they are on one (the pool is remembered on the file and cannot be set from a save); it follows each save up and down and is given back when the dataset, its folder or its workspace is deleted. Not blocked over the limit, as for pictures (extra is billed). Datasets saved before 2026-12-29 are counted from their next save; an old one deleted before then gives back nothing. For the invoice and the banner, documents, datasets and versions were already counted by `measureStorage` (datasets added 2026-12-29, BILL-65); the billing page's bar now shows that same total (BILL-66).
- [x] DS-12 A: Dataset import: missing or wrong-typed fields are a plain 400, never a server error (fixed 2026-12-29: a missing dataset id or a number sent as text gave a server error); the dataset must exist, not be deleted, and be viewable by the person; changing or deleting an import needs edit on the document (DS-12, 12b, 12c).

## PT. Part trees

- [ ] PT-01 A: Create a part tree; add systems, parts, folders; rename, move, delete, undelete; tree stays consistent.
- [ ] PT-02 A: Permissions as in PERM-40 to PERM-47 on part trees and their items.
- [ ] PT-03 A: Requirement flag on documents (`utils/requirementFlag.ts`): set, clear, who may.
- [ ] PT-04 A: Import graph between items: add, remove, cycle detection.
- [ ] PT-05 A: Equation values endpoint returns correct values and respects view permission.
- [ ] PT-06 A: Snapshot of a part tree and restore.
- [ ] PT-07 A: Part tree to text for the AI (`partTreeToText`): complete, ordered, and only viewable items.
- [ ] PT-08 A: Similar part tree / document lookups (embeddings) respect permission.
- [ ] PT-09 A (AI, fake model): Build steps follow `PART_TREE_BUILD_PROCESS.md` in order; the coordinator, system coordinators and part agents each run; results saved.
- [ ] PT-10 A (AI): A document with human-written content is never overwritten (`aiBuilt` flag).
- [ ] PT-11 A (AI): One failing system does not stop its siblings; failure is reported.
- [ ] PT-12 A (AI): Depth limit (8 levels) and 300,000-character requirement limit stop the build with a clear message.
- [ ] PT-13 A (AI): Build needs edit permission on the tree; Viewer is refused.
- [ ] PT-14 A (AI): Build charges are recorded (AI-30 series) and the per-run cap stops a runaway build. [!]
- [ ] PT-15 E: Part tree page: navigate, expand, add, open an item, view the graph.
- [ ] PT-16 M: One real AI build on a small tree with a real provider key, checked by a person.
- [ ] PT-17 M: Large tree (500 items) loads and builds.
- [x] PT-20 A (AI, fake agents): A first build records every system and part as built (green) with what each cost, and the run as done. `tests/api/partTreeBuildState.test.ts`.
- [x] PT-21 A: A part that fails shows failed with the reason; the others still finish.
- [x] PT-22 A: The usage of a run is charged once.
- [x] PT-23 A: One chosen part runs one part agent and nothing else.
- [x] PT-24 A: A chosen system and what is beneath it run in order; nothing above it is rewritten.
- [x] PT-25 A: A redesigned system leaves the children it was not told to rebuild out of date (amber); rebuilding them clears it.
- [x] PT-26 A: Editing a system's requirements turns it amber; the main design stays green.
- [x] PT-27 A: "Only what is missing or out of date" builds nothing when everything is current, and only the changed items (not the main design) otherwise.
- [x] PT-28 A: A part document edited after the build is not replaced unless "Replace my edits" is sent.
- [x] PT-29 A: Disconnected items, items outside the tree, an empty choice, wrong types, or items together with "missing" are refused with 400; nothing runs.
- [x] PT-30 A: A branch whose top has no design document above it is refused in plain words.
- [x] PT-31 A: Someone who cannot edit one of the chosen items is refused (403).
- [x] PT-32 A: The plan (dry run) lists the items and the last recorded cost, calls no model and charges nothing.
- [x] PT-33 A: Items never built count as unknown in the plan; edited documents are listed for confirmation.
- [x] PT-34 A: A second run that overlaps one that is alive gets 409; a different branch, or a run gone quiet, does not.
- [x] PT-35 A: A run that stops partway is marked stopped; what it was doing shows as stopped, what had not started shows as not built.
- [x] PT-36 A: A run with no sign of life for two minutes is reported interrupted; a fresh one is running with its step.
- [x] PT-37 A: `part-tree/[id]/build-status`: anyone who can view the tree can read it; a stranger gets 404; a file that is not a part tree gets 404; a bad id gets 400.
- [x] PT-38 A: A background run answers 202 with a run id at once, goes on without the request, builds everything and is charged once.
- [x] PT-39 A: `part-tree/[id]/build-stop` stops a background run within moments: marked stopped, what it built is kept, it is charged, and a second run on the same tree is refused (409) while it goes.
- [x] PT-40b A: The stop route leaves a tab-tied build alone; a stranger or a viewer gets 403; a bad id gets 400.
- [x] PT-40 U: Build selection (`lib/part-tree/buildSelection.ts`): ticking a system ticks everything beneath it.
- [x] PT-41 U: Unticking unticks everything beneath it.
- [x] PT-42 U: With a branch ticked, items outside it cannot be ticked.
- [x] PT-43 U: Ticking the item above the top of the branch makes it the new top, with everything beneath ticked.
- [x] PT-44 U: An unticked child can be ticked again only while its parent is ticked.
- [x] PT-45 U: Clearing the last tick frees every item.
- [ ] PT-46 M: By hand on a real tree: tick a part, see the plan and cost, build, watch its light go blue then green while the others stay put; edit a requirement and see its system amber; close the tab mid-run and see Resume; the leave-page warning shows while running.

## FILE. Images, uploads, storage

- [!] FILE-01 A: Upload as Free is refused with the right message; Pro and Business accepted.
- [!] FILE-02 A: Allowed types and sizes; renamed `.exe` as `.png` refused (check the real content type).
- [x] FILE-03 A: Upload counts toward the user's storage, or the Business team pool for a team member; delete subtracts; never below zero.
- [x] FILE-04 A: A person on several Business teams uses the pool of the team they own, otherwise the oldest.
- [x] FILE-05 A: Over the included amount is allowed and billed (see BILL-60 series).
- [x] FILE-06 A: Deleting an image or its document removes the S3 object.
- [x] FILE-07 A: Uploaded images are private in S3 (no public ACL). Only our own pages can load one, through `/api/image/...` (checked by the browser's `Sec-Fetch-Site: same-origin`, or Referer on old browsers): anyone who can open a document sees its images, a public document works signed out, and an address opened on its own or from another website gets 404. Limit: a script that fakes those headers and has the unguessable address can still load it. (FILE-07, 07a, 07b, 07c, 07g, 07h; AI-60). Images uploaded before this change stay public until moved.
- [x] FILE-07i A: A saved S3 address of an upload (any form AWS uses) is rewritten to `/api/image/...`; stock pictures, other buckets and keys of the wrong shape are left alone. (`utils/legacyImageAddress.ts`)
- [x] FILE-07j A: Other addresses in the bucket are reported, not changed.
- [x] FILE-07k M: Old images (uploaded before they were private): DONE 2026-12-28 — script run with `--write` (31 addresses in 31 blocks), bucket policy narrowed to `stock/` plus four loose images, every `uploads/` object set private in CloudShell; all 12 distinct old addresses now give Access Denied. Old document opened locally: its image shows. NOTE: the live site shows these 31 images only after the new code is deployed (the `/api/image` route is not live yet). The 4 loose images (909, 908, 957, 32.jpeg) stay public.
- [x] FILE-08 A: The same picture twice is stored twice under different random names and counted twice; an empty file or a lone first byte is refused; the stored name never takes anything from the file name (`tests/api/uploadMore.test.ts`).
- [ ] FILE-09 U: `storageOverage` maths ([x] covered in `lib/billing/__tests__`).
- [x] FILE-10 A: Account deletion removes the person's own uploads from S3 (ACCT-06h, 06i).
- [x] FILE-11 A: The saved picture total equals what the recount script (`scripts/recount-storage.ts`, `measureStorage`) finds after uploads, a deletion and a folder deletion, for a person and for a Business pool (FILE-11 to 11c).

## AI. AI features: safety, cost, charging

Keys and exposure
- [ ] AI-01 M: Search the client JavaScript bundle and page source for any key or secret.
- [ ] AI-02 U: No `NEXT_PUBLIC_` variable holds a secret; a test lists them.
- [x] AI-03 A: Error responses and streamed errors never include keys, stack traces, or provider request bodies.
- [ ] AI-04 M: `git log -S` for key patterns shows no committed key; `.env*` files are ignored.
- [ ] AI-05 M: LangSmith: confirm what is sent (prompts and documents), and `LANGSMITH_HIDE_*` set for production, or documented in the privacy policy.
- [ ] AI-06 A: `playground`, `debug` and `ai-context` routes expose no secrets or private data.

Access
- [!] AI-10 A: Anon gets 401. While the allow-list is on, every AI route (chat, part-tree build, generate-document, playground) refuses a signed-in user who is not the allowed one with 403, and lets the allowed user through.
- [ ] AI-10c A: Release gate: before the allow-list is removed, every other test in this AI section and in BILL passes. Then, with it removed, any signed-in user with verified email and credit can use AI.
- [x] AI-10a A: A user with no credit ever bought gets 402 before any model call, in every AI route (chat, document build, part-tree build, generate-document).
- [ ] AI-11 A: Unverified email cannot use AI or buy credits (protects against throwaway accounts and chargebacks).
- [ ] AI-12 A: Chat on a file the user cannot view builds no context from it.
- [ ] AI-13 A: Build or chat tool edits are applied only where the user has edit permission.
- [ ] AI-14 A: A company with no API key is hidden from the picker and refused if requested directly.

Charging
- [ ] AI-20 U: Cost per model from tokens: input, cache read, cache write, output, reasoning; long-prompt price tiers; every model in the catalog has a price.
- [ ] AI-21 U: Rate dates: a price change keeps the old price for old dates.
- [ ] AI-21a U: If a surcharge is added: charged cost = provider cost x (1 + surcharge). (Not in the code today.)
- [x] AI-22 A: A run with zero tokens records nothing.
- [x] AI-23 A: A run records one usage row per model, with the user, team, file, source, tokens, rates and cost.
- [x] AI-24 A: The balance drops by exactly the recorded cost, taken from the oldest purchase first.
- [x] AI-25 A: Cost larger than the balance: the shortfall goes on the newest purchase and the balance goes negative; the books still add up (purchases minus usage equals balance).
- [x] AI-26 A: An account with no purchases records the debt as a zero-unit purchase, once.
- [x] AI-27 A: A request with a balance of zero or less is refused with 402 before any model call.
- [x] AI-27a A: The most a run may spend is the account's balance (for a team member also the room left under their monthly cap), never below zero.
- [x] AI-28 A: The charge goes to the team when the team is selected and the user is a member; a stale team (user removed) falls back to personal.
- [x] AI-29 A: A user passing a `teamId` they do not belong to is charged personally, never the other team.
- [x] AI-30 A: Team monthly cap per member: under cap allowed, at cap refused with the right message, resets on the first of the month (UTC), only the team's usage counts.
- [x] AI-31 A: Only an owner/admin can set a member's cap.
- [x] AI-32 A: A cancelled or failed request still charges the tokens already used.
- [x] AI-33 A: Two requests at once from one user do not double-spend or corrupt the balance.
- [!] AI-34 A: `ai-credits` account endpoints show the right balance and history, to the right people only.
- [ ] AI-35 A: Usage rows reconcile against the provider's own usage report (monthly manual check).

Limits on one run
- [x] AI-40 A + U: AI can only use what was prepaid (decided by the owner). Each run carries a budget equal to the balance; before every model call the run is stopped if it has spent it, with a plain message, and what was used is charged. A run can overspend by at most the one call in flight when the balance ran out. Covered for the chat graph (real graph, fake model), the chat route, and a team member's cap; the document build and part tree agents use the same check before each call (code only, no test of their own yet: PT-14).
- [ ] AI-41 A: Chat stops at the edit-round limit (12), the continuation limit (3) and the recursion limit; each ends with a plain message.
- [ ] AI-42 A: Document build limits: rounds, tokens, time.
- [ ] AI-43 A: Part-tree build and generate-document: a total cost ceiling across all agents and systems. [!]
- [ ] AI-44 A: Maximum output tokens per call is respected.
- [x] AI-45 A: Request size limits: number of messages, characters in page context, number and size of images; oversized request refused with 413 or 400.
- [x] AI-46 A: Rate limit per user on chat and builds (for example requests per minute and runs per day).
- [ ] AI-48 A: Tool loops that ask for the same tool forever are cut off.

Misuse
- [ ] AI-50 A: Prompt injection in a document, comment, dataset cell, imported file, or part-tree text cannot make the AI reveal another file, call tools outside the page, or ignore the system prompt (a set of fixed attack strings).
- [ ] AI-51 A: Requests for harmful or off-topic content get the product's refusal (system prompt rules).
- [ ] AI-53 A: Tool inputs are validated (plot and solve proposals reject bad names, unknown types, missing series).
- [ ] AI-54 E: Proposals auto-apply as one batch and can be undone; a failing proposal does not leave half-applied edits.
- [ ] AI-55 E: Chat UI: model/company/effort picker, balance display, out-of-credits message, stop button, error message.
- [ ] AI-56 A: Provider errors (rate limit, outage, bad key) give a plain message and no charge for failed calls.
- [ ] AI-57 M: One real call to each provider with a spend cap set in the provider's console; confirm the cap works.

## BILL. Plans, charging, seats, limits

Plans and access
- [x] BILL-01 A: New users are Free with the Free storage quota.
- [x] BILL-02 A: A Free account can make workspaces, folders, documents, datasets and part trees, add blocks, save a dataset, make a version, comment, share by email and make a team; only pictures need a paid plan (`billingPlans.test.ts`). AI with credit is in the AI section.
- [x] BILL-02b A: Free is refused picture upload with the right message; Pro and Business can upload (FILE-01).
- [x] BILL-03 A: While a person is on a Business team their storage counts to the team's pool; after they leave it counts to their own again (also BILL-52).
- [~] BILL-04 A: The billing page's data is right for a Free user, a Pro user, a team owner (plan, seats, subscription), a team admin (manages the team's AI credits, sees no team payment) and a member (nothing to manage, no subscription id) (`billingPlans.test.ts`, reads what the page hands the screen). The page has no "next invoice" line today. How it looks needs the browser.

Checkout
- [x] BILL-10 A: Pro checkout (monthly and yearly) creates a session with the right price, customer and metadata.
- [x] BILL-11 A: Business checkout: for an existing team the user owns, for a new auto-created team; the quantity equals billed seats; only the owner can buy.
- [x] BILL-12 A: A user who already has a subscription cannot start a second one for the same plan (409).
- [x] BILL-13 A: Checkout (plans and AI packs) needs a login and a verified email: an unverified account gets 403 "Verify your email address before buying…", which the pricing page and the billing page show; Stripe is not called, no team is made (decided by the owner 2026-12-29).
- [x] BILL-14 A: Customer portal opens for the right customer only.
- [ ] BILL-15 E (Stripe test mode): buy Pro with a test card; plan shows Pro after the webhook; storage quota is Pro.
- [ ] BILL-16 E (test mode): buy Business with 1, then 3 seats; plan shows Business.
- [ ] BILL-17 E (test mode): declined card, 3-D Secure card, expired card: the user sees a clear result and no plan change.

Webhook
- [x] BILL-20 A: Bad or missing signature returns 400 and changes nothing.
- [x] BILL-21 A: `checkout.session.completed` for a subscription: finds the owner (by saved subscription, metadata, then customer id) and sets tier, quota, ids.
- [x] BILL-22 A: `customer.subscription.updated`: active, trialing, past_due keep access; unpaid, canceled, incomplete_expired remove it; incomplete changes nothing.
- [x] BILL-23 A: `customer.subscription.deleted` returns the owner to Free and clears the subscription id.
- [x] BILL-24 A: Unknown price id or unknown owner: logged, no crash, 200 or 500 as designed.
- [x] BILL-25 A: The same event twice changes nothing the second time.
- [x] BILL-26 A: Events arriving out of order (updated before checkout completed) end in the right state.
- [x] BILL-27 A: A processing error returns 500 so Stripe retries.
- [x] BILL-28 A: Welcome credit: $5 once per user on first payment, never again on renewals or upgrades; for Business it goes to the team owner.
- [x] BILL-29 A: Credit-pack checkout completed: correct units, personal or team pool, once even if repeated; unpaid sessions grant nothing.

Seats (the owner pays, not the added person)
- [x] BILL-40 U: `billedSeats`: owner alone is 1; owner plus 3 members is 3; owner is never counted; minimum 1.
- [x] BILL-41 A: Accepting an invite on a Business team raises the team's Stripe quantity by 1 and `seatCount`.
- [x] BILL-42 A: Removing a member (by admin or by themselves) lowers it by 1.
- [x] BILL-43 A: The added person gets no subscription, no invoice and no charge of their own; their own Pro subscription, if any, is untouched.
- [x] BILL-44 A: Proration is created for the seat change (`create_prorations`).
- [x] BILL-45 A: A team with no subscription changes nothing in Stripe.
- [~] BILL-46 A: A Stripe failure during accept or remove does not undo the join or removal and is corrected by the next seat change. There is no separate reconcile job or admin button (not built, no scheduler).
- [x] BILL-47 A: Adding and removing the same person quickly leaves the right count.
- [x] BILL-48 A: After people join, leave on their own and are removed, the seat count in the database equals the quantity Stripe holds (`billingPlans.test.ts`). It can drift only after a Stripe failure (BILL-46) until the next change.
- [ ] BILL-49 E (test mode): add two people to a Business team and see the seat count and next invoice amount change on the billing page and in Stripe.

Cancel, downgrade, failure
- [x] BILL-50 A: Cancel at period end keeps Pro until Stripe ends the subscription, then Free; files stay.
- [x] BILL-51 A: Back to Free locks nothing: files, blocks, datasets stay and can still be edited; quota is the Free one; no "at your limit" banner. (A team's pool ending: BILL-52.)
- [x] BILL-52 A: Team downgrade sets `storageQuota` to 0; members fall back to their own plan rules.
- [x] BILL-53 A: Failed payment (past_due) keeps access; unpaid ends it but keeps the subscription id; paying later restores it (also BILL-22b, 22c).
- [ ] BILL-54 M: Refund and dispute handling: what the user keeps and what we do.
- [x] BILL-55 A: Account deletion cancels the subscription; if Stripe cannot, nothing is deleted (ACCT-07, 08).

Storage overage
- [x] BILL-60 A: At or under the included amount: no line added.
- [x] BILL-61 A: Over: image and document lines added to the draft invoice, in cents, rounded as designed.
- [x] BILL-62 A: The first invoice of a subscription is skipped; only renewals count (BILL-60/62).
- [x] BILL-63 A: A repeated `invoice.created` event adds the line with the same idempotency key, so Stripe keeps one.
- [x] BILL-64 A: Business counts the whole team pool (owner and members together); Pro counts the user only.

Limits
- [x] BILL-70 A: Nothing but picture upload is gated by plan: the plan is read in a fixed short list of files (a test fails if a new file starts reading it). Whether the pricing page says so is BILL-71.
- [x] BILL-65 A: What counts for the invoice and the "at your limit" banner (`measureStorage`): pictures, document blocks, dataset data and saved versions; deleted ones do not. (Found 2026-12-29: dataset data was missing; fixed.)
- [x] BILL-66 A: The billing page's storage bar shows the same total as the invoice and the banner (pictures, blocks, datasets, versions), for the person and for a team they own (fixed 2026-12-29).
- [ ] BILL-71 M: The pricing page and terms match how it works: honor system, storage charged, AI prepaid.
- [ ] BILL-72 M: Invoices and receipts show the right company name, address, taxes.
- [ ] BILL-73 M: Live mode: one real purchase and refund before launch.
- [ ] BILL-74 M: Stripe live keys and price ids are different from test and set on production; `NODE_ENV` picks the right key.

## SEC. Security (cross-cutting)

- [x] SEC-01 A: Sweep of all routes: every route refuses a signed-out call unless it is on the named public list (`tests/api/routeSweep.test.ts`, PERM-60, PERM-61).
- [x] SEC-02 A: CSRF: the session cookie is httpOnly, SameSite=Lax and secure in production, so a cross-site post carries no session; no GET route changes data (SEC-02, 02a in `tests/api/securityBasics.test.ts`). There is no separate Origin check.
- [~] SEC-03 M: Security headers added in `next.config.mjs` (SEC-03): nosniff, X-Frame-Options SAMEORIGIN, Referrer-Policy, HSTS for one year, Permissions-Policy, and the framework header is off. NOT ADDED: a Content-Security-Policy: it needs a pass in a browser first (Google Analytics, Stripe, images from S3, web workers, the video block). After deploying, check the headers on the live site.
- [x] SEC-04 A: Admin page allowed only for `ADMIN_EMAILS` (exact address, any letter case) and only on an account whose email is verified (SEC-04; list logic in `utils/isAdmin.ts`). The admin page has no actions, only statistics. The page gate itself needs a hand check.
- [x] SEC-10 A: SQL injection text and `../` in every id, query and body field of every route: no server error (SEC-13 sweep, `junkInput.test.ts`); every raw query is a tagged template with values sent separately, and a test fails if an `*Unsafe` call or string-built SQL appears in `app/`, `utils/`, `lib/` or `graphs/` (SEC-10). `scripts/run-sql-file.ts` runs migration files and is not reachable from the web.
- [x] SEC-11 A: Path traversal: the stored key of an upload is made by the server whatever the file name says (SEC-11); the image route accepts only the exact key shape (FILE-07g).
- [~] SEC-12 A: Very large JSON bodies: a request announcing a body over 10 MB (11 MB for an upload) is refused with 413 before any route reads it (`middleware.ts`, SEC-12); the chat has its own, lower limit. A request sent without a length is not caught here.
- [x] SEC-13 A: Ids as text, negatives, fractions, huge numbers; broken or wrong-type JSON; NUL characters; junk query values: no route answers 5xx. `tests/api/junkInput.test.ts` calls every route and method (about 400 pairs) with each of these as a signed-in user. Not swept (named in the test, with reasons): `chat`, `part-tree/build`, `part-tree/generate-document` (call AI models), `webhook` (needs a signed event), and the Onshape / Fusion / provider sign-in routes (reach the outside network; no fake yet). Shared helpers in `utils/inputChecks.ts` (`positiveId` caps ids at the database limit, `readJson` treats an unreadable body as empty and strips NUL characters). Fixed 2026-12-28: 72 route and method pairs answered 5xx.
- [ ] SEC-20 E: Script tags and event handlers in text blocks, headers, comments, names, dataset cells, tooltips and plot labels do not run.
- [ ] SEC-21 E: LaTeX and HTML in equations cannot inject script.
- [~] SEC-22 A: The server stores imported text as text and never returns it as a page. There is no CSV or spreadsheet export, so a cell starting with `=` cannot reach a spreadsheet. Whether the page shows imported cells safely is a browser check (SEC-20).
- [x] SEC-30 A: Open redirects: after sign-in only a path on this site is followed (`utils/safeRedirect.ts`, SEC-30; fixed 2026-12-28: `/login?from=https://other.site` used to send a signed-in or signing-in person there). The OAuth callbacks redirect only to the app's own origin.
- [x] SEC-31 A: Passwords use bcrypt cost 10 and no answer (register, login, me, profile) carries a password or hash (SEC-31); no route logs a password.
- [!] SEC-32 M: Dependency audit (`pnpm audit --prod`, 2026-12-28): 273 findings, 7 critical, 85 high. The ones that matter: Next.js 16.1.6 has 4 critical (remote code execution: image optimization API, `use cache`) and 14 high advisories, fixed in 16.4.1 or later; nodemailer, nanoid, tiptap have high ones with newer versions. The rest sit in dev or tooling packages (shadcn, prisma dev, langsmith, plotly). Needs the owner to upgrade (the lockfile must be changed with the owner's pnpm).
- [x] SEC-33 M: Secrets scan 2026-12-28: no env, key or credential file is tracked or was ever committed, and a pattern scan of all 114 commits (Stripe, Anthropic, OpenAI, AWS, Google, GitHub, Slack, private keys, Resend, `SECRET="..."` forms) found nothing. Pattern-based, so it cannot see an oddly shaped secret.
- [x] SEC-34 A: Rate limits: sign-in, register, reset, verify, username check, chat (already) and now team invites 20/hour, email change 5/hour, uploads 30/minute, Stripe checkout and credit packs 20/hour together, part tree build and document generation 10/minute (SEC-34a to 34f). The address used is the last `X-Forwarded-For` entry (the first can be forged; fixed 2026-12-28). The AI build limits were added and tested before any model is reached; their runs are otherwise untested.
- [ ] SEC-35 M: The in-memory rate limiter is correct with more than one dyno, or we run one.
- [x] SEC-36 A: Webhook endpoint accepts only Stripe-signed requests (BILL-20).
- [x] SEC-37 A: Email cannot be used to spam: invites 20/hour per person, email change 5/hour, verification 5/hour, reset requests limited (SEC-34b, 34c, AUTH tests).

## DATA. Data safety, backups, import and export

- [ ] DATA-01 M: Migrations apply cleanly on an empty database and on a copy of production.
- [ ] DATA-02 M: A backup of production exists on a schedule; a restore to a new database has been done and checked.
- [~] DATA-03 A: A deleted folder, document, image and workspace are missing from every list, and what was inside a deleted folder is deleted and does not open (`tests/api/dataIntegrity.test.ts`). NOT POSSIBLE: restore, there is no undelete.
- [x] DATA-04 A: After deleting an account with rows in every kind of table, no column holding a user id still holds theirs, except the AI usage log and the credit purchase and balance rows, which are kept on purpose so that charges can be shown if questioned (`dataIntegrity.test.ts`). The privacy page now says so (placeholder page, see UX-11).
- [~] DATA-05 A: The `lft` and `rgt` columns are always 0 and nothing reads them (the tree is `parentId`; CLAUDE.md is wrong on this). Checked instead after create, move, copy and delete: every file has a live parent, no loops, nothing live under something deleted. Decide whether to drop the columns.
- [ ] DATA-06 E: Network loss mid-save: edits survive and save later.
- [x] DATA-07 A: File imports and dataset imports come back exactly as saved (long numbers, units, a 2000-value matrix, quotes, new lines, unicode) (DATA-07, 07b).
- [ ] DATA-08 M: A user can export their data (PDF, CSV, JSON) once those exist; until then the privacy policy says how to ask for it.
- [x] DATA-09 A: Copying a document with versions makes a new document with its blocks and no history; the original keeps its versions; each can make its own. There is no restore (a version opens as its own read-only document).

## CAD. Onshape and Fusion

- [x] CAD-01 A: Every `onshape/*`, `fusion/*` and `cad-connection*` route refuses a signed-out call or answers an error and calls no CAD service (route sweep, ROUTE-41).
- [x] CAD-02 A: A connection is created (a second of the same kind updates the first), listed, changed and soft-deleted by people with edit; a viewer can list; strangers are refused; a stored version cannot be given one (`tests/api/cad.test.ts`).
- [x] CAD-03 A (mocked provider): Push finds the matching Onshape variable and writes value and unit; Fusion sends each named parameter with its unit; refreshing mass properties stores each mapped part and keeps other entries; one failing part is reported and the rest stored. The unit text is passed on as written: no conversion is done by the server.
- [x] CAD-04 A (mocked): An expired token is renewed and stored; a refresh the provider rejects is a sign-in-again answer (401 `reauth_required`), for Onshape and, FIXED 2026-12-29, for Fusion, whose push crashed with a 500.
- [x] CAD-05 A (mocked): A CAD service that refuses access gives a 502 with the reason, for Onshape and Fusion.
- [x] CAD-06 U: CAD import transformer, merge and replace.
- [ ] CAD-07 M: Real Onshape and Fusion accounts: connect, pull, push, disconnect.
- [x] CAD-08 A: Refreshing from the CAD service needs edit; viewers and strangers are refused and the service is not called; loading the saved connections never calls it. (Whether the page itself calls the service on load for editors is the open TODO.md live-fetch item.)

## OPS. Deploy and operations

- [ ] OPS-01 M: Environment-variable checklist on production and staging: Stripe live keys, price ids, webhook secret, `NEXT_PUBLIC_APP_URL`, Google/Facebook/Onshape/Fusion keys, AI keys, Resend, S3, `ADMIN_EMAILS`, session secret.
- [ ] OPS-02 M: Heroku build passes; no unrecognized config warnings (`trustHostHeader`). [!]
- [ ] OPS-03 M: Release order: migrations before code; rollback steps written and tried once on staging.
- [ ] OPS-04 M: Error monitoring installed, with an alert on 500s and on failed webhooks.
- [ ] OPS-05 M: Uptime check on the site and the webhook URL.
- [ ] OPS-06 M: Logs contain no passwords, tokens, keys, or document contents.
- [ ] OPS-07 M: Domains and TLS for `engentic.tech` and `www`; redirect rules; callbacks listed in Google and Facebook consoles.
- [ ] OPS-08 M: Admin tools: find a user, grant credits, fix a stuck subscription, with a record of who did it.
- [ ] OPS-09 M: Provider spending caps set (Anthropic, OpenAI, Google, xAI, Fireworks, Voyage); alert when daily spend jumps.
- [ ] OPS-10 M: Support address and a way for users to report a problem.
- [ ] OPS-11 M: Cost review: AI price charged to users is above provider cost for every model; the $5 welcome grant and pack margins are positive.
- [ ] OPS-12 M: Load test: N users editing at once on one dyno; database connection pool size; chat route with a fake model.
- [ ] OPS-13 M: Cold start time on Heroku.

## EMAIL. Emails

- [ ] EMAIL-01 M: Verification, reset, invite, email-change: each sends, renders in Gmail and Outlook and on a phone, links go to the right domain, text is correct.
- [ ] EMAIL-02 M: SPF, DKIM, DMARC pass for the sending domain; not in spam.
- [x] EMAIL-03 A: FIXED 2026-12-29: with the mail service down, password reset, email change and team invite crashed (500); now a plain 502 "try again" like the verification resend. Registration still succeeds and the person can ask for another verification email (`tests/api/email.test.ts`).
- [x] EMAIL-04 A: FIXED 2026-12-29: the team name and role were put into the invite email as HTML; now escaped. The other emails contain only links we make (`tests/api/email.test.ts`).

## UX. Experience, browsers, accessibility, public pages

- [ ] UX-01 M: Chrome, Safari, Firefox and Edge: login, document editing, plots, sliders.
- [ ] UX-02 M: Phone and tablet layouts for landing, login, workspace, document; touch for sliders and plots.
- [ ] UX-03 M: Keyboard-only use of login, forms, block editing; visible focus; labels on inputs.
- [ ] UX-04 M: Contrast and screen-reader pass on login and landing.
- [ ] UX-05 E: Landing page: the demo starts on scroll, replay works, reduced motion shows the finished state, one `h1`.
- [ ] UX-06 E: Empty states: a new user's workspace, a dataset with no rows, a document with no blocks.
- [ ] UX-07 E: 404, permission-denied, and expired-session pages, and what happens when the session ends mid-edit.
- [ ] UX-08 E: Quota-reached and out-of-credits messages are clear and say what to do.
- [ ] UX-09 M: Page titles, meta tags, social preview, sitemap and robots.
- [ ] UX-10 M: Pricing page matches the plans; every button leads to the right place for signed-in and signed-out users.
- [ ] UX-11 M: Terms, privacy policy and cookie notice are present and correct (analytics loaded; subprocessors listed: Anthropic, OpenAI, Google, xAI, Fireworks, Voyage, LangSmith, Resend, Stripe, AWS).
- [ ] UX-12 M: Tutorials, modules, about and accounts pages: links work; signed-in nav is correct.

---

## ROUTE. Every API route (nothing is skipped)

Every route below gets, at minimum: Anon refused (401) unless public by design; Outsider refused (403/404) on a private file; the normal case works for the right level; bad or missing input returns 400 (never 500); wrong id returns 404. The extra cases are listed. Tick a line only when all of its cases are built.

Auth: `auth/login`, `auth/register`, `auth/logout`, `auth/me`, `auth/send-verification`, `auth/verify-email`, `auth/forgot-password`, `auth/reset-password`, `auth/request-email-change`, `auth/confirm-email-change`, `auth/claim-username`, `auth/username-check`, `auth/google`, `auth/google/callback`, `auth/facebook`, `auth/facebook/callback`, `auth/onshape`, `auth/onshape/callback`, `auth/onshape/disconnect`, `auth/fusion`, `auth/fusion/callback`, `auth/fusion/disconnect`
- [x] ROUTE-01 A: each of the above has its cases in AUTH and ACCT; every auth route is also called by its own test (guard ROUTE-91). All AUTH/ACCT automated tests are built; the E and M ones are separate lines.

Files and documents
- [x] ROUTE-10 A: `file` (create, list), `file/[id]` (read, update, delete) with every level (`documents.test.ts`, `permissions.test.ts`, `workspaces.test.ts`, `dataIntegrity.test.ts`).
- [x] ROUTE-11 A: `file/[id]/copy`, `reorder`, `component/[id]/move` (cannot move into itself; tree stays valid). `documents.test.ts`, `dataIntegrity.test.ts` (DATA-05), `routesRemaining.test.ts` (ROUTE-11, 11b: move up and down, ends, junk, levels, never into another document).
- [x] ROUTE-12 A: `file/[id]/permissions` (PERM-20 to 29, all done).
- [x] ROUTE-13 A: `file/[id]/versions`, `versions/[version]`, `checkin`, `checkout`, `discard`, `snapshot` (`documents.test.ts`, `documentData.test.ts`, `routesRemaining.test.ts` ROUTE-13 to 13d: check-in by lock holder or admin and flags users of the file, part tree snapshot, reading a stored version).
- [x] ROUTE-14 A: `file/[id]/comments`, `comments/[id]` (`documentData.test.ts`, `routesRemaining.test.ts` ROUTE-14 to 14d: author-only edit, editor-only resolve, delete rules, access lost).
- [x] ROUTE-15 A: `dependents`, `mark-dependents-stale`, `exported-values`, `series`, `solve-data`, `rollup`, `function-blocks`, `function-settings`, `refresh-cad-properties` (`documentData.test.ts`, `cad.test.ts`).
- [x] ROUTE-16 A: `component` and `component/[id]` (create, update, delete at edit level; type ids valid). `routesRemaining.test.ts` (ROUTE-16 to 16e; rules in `blockLimits.test.ts`). FOUND AND FIXED 2026-12-29: a block name or block id that is not text, or a file id that is not a number, was a server error (now 400). BLOCK SIZE (added 2026-12-30, decided by the owner): a text block holds at most 50,000 characters of text (tags not counted; a longer one is a 400 with a plain message, on create and on save, and the page shows that message); a result of more than 10,000 cells is not saved, only the equation, size, units, display text and cell count (`utils/blockLimits.ts`, applied on the server in both routes and on the page before it sends); the values come back when the block is solved, and the page still never solves on load.
- [x] ROUTE-17 A: `file-import`, `file-import/[id]`, `file-import/batch` (create/remove an import; only files the user can view; batch returns only viewable). [!] `dataIntegrity.test.ts` (DATA-07), `batchRoutes.test.ts`, `tables.test.ts` (TABLE-02c).
- [x] ROUTE-18 A: `file-browse`, `file-browse/[id]/variables`, `file-browse/resolve`, `file-browse-functions`, `workspace/browse`, `breadcrumb`, `image-browse`, `dataset-browse` (only viewable items; resolve returns the same file for id, slug and path). `workspaces.test.ts`, `dataIntegrity.test.ts` (DATA-03), `documentData.test.ts`, `routesRemaining.test.ts` (ROUTE-18, 18b).
- [x] ROUTE-19 A: `bibliography` and `bibliography/[id]` (create, edit, delete references on a document; edit level; list only for viewable documents). `routesRemaining.test.ts` (ROUTE-19, 19b). FOUND AND FIXED 2026-12-29: fields were stored with no checks (an object or a 1 MB string was a server error or stored; a `javascript:` link was stored). New `utils/bibliographyChecks.ts`: text limits (authors 1000, title 500, source 500, doi 200, note 5000), year a whole number 0 to 3000, link must be http or https, at most 1000 references per document.
- [x] ROUTE-20 A: `upload` (FILE series, all done: `upload.test.ts`, `uploadMore.test.ts`, `images.test.ts`).
- [x] ROUTE-20b A: `image/[...path]` (FILE-07 series): serves only upload-shaped keys, only to our own pages, 404 otherwise.
- [x] ROUTE-21 A: `playground/browse`, `playground/context` (refused for everyone but admin/allowed user, or gone). [!] `routesRemaining.test.ts` (ROUTE-21, 21b): refused when the setting is missing, for a stranger and signed out; the allowed person still sees only what they may view.

Datasets
- [x] ROUTE-30 A: `dataset`, `dataset/[id]`, `dataset/[id]/datapoints`, `datapoint`, `datapoint/[id]` (DS series; edit by a team Member). [!] `datasets.test.ts` (File-type datasets, edit by a team Member), `tables.test.ts` (TABLE-06 to 06c: the older owner-only routes).
- [x] ROUTE-31 A: `dataset-import`, `dataset-import/[id]` (DS-04, DS-12, DATA-07b).

CAD
- [x] ROUTE-40 A: `cad-connection`, `cad-connection/[id]`, `cad-connection/[id]/push`, `cad-connection/batch` (CAD-02 to CAD-05).
- [x] ROUTE-41 A: `onshape/*` and `fusion/*` with a mocked provider: login required, each person's own token used, an error and no data when not connected or missing a parameter (ROUTE-41 to 41d).

Part trees
- [~] ROUTE-50 A: `part-tree/equation-values`, `part-tree/build`, `part-tree/generate-document` (PT series, AI series). `equation-values` DONE 2026-12-29 (`routesRemaining.test.ts` ROUTE-50, 50b): FOUND AND FIXED a hole: any signed-in person could read the value and unit of a variable in ANY file by its number; it now answers only for files the person may view (others look like no such variable). `build` and `generate-document` wait for PT-09 to PT-14 and the AI tests.

Teams
- [x] ROUTE-60 A: `teams`, `teams/[id]`, `teams/[id]/members`, `members/[userId]`, `teams/[id]/invites`, `invites/[inviteId]`, `invites/[token]`, `invites/[token]/accept`, `invites/[token]/decline`, `invites/pending` (TEAM series, all automated TEAM tests done; `teams.test.ts`, `tables.test.ts`).

AI and billing
- [~] ROUTE-70 A: `chat` (AI series), `ai-credits`, `ai-credits/account`, `ai-credits/limits` (AI-30, 31, 34). The three `ai-credits` routes are done (`aiCredits.test.ts`, `routesRemaining.test.ts` ROUTE-70: a team you are not in is refused and nothing changes). `chat` waits for the rest of the AI series.
- [x] ROUTE-71 A: `stripe/checkout`, `stripe/credits`, `stripe/portal`, `webhook` (BILL series, all automated BILL tests done).
- [x] ROUTE-72 A: `profile` (GET, PATCH, DELETE: ACCT series; `profile.test.ts`, `tables.test.ts`, `dataIntegrity.test.ts`).

Coverage guard
- [x] ROUTE-90 U: a test lists every `route.ts` under `app/api` and fails if its path is not named in this file, so a new route cannot be added without a test line.
- [x] ROUTE-91 U: the same for every `page.tsx` and every Prisma model: `routeSweep.test.ts` (ROUTE-91) fails if a route has no test file that calls it, if a page is not named in this file (ROUTE-91b) or if a database table is not named in this file (ROUTE-91c).

## PAGE. Every page loads and behaves (browser)

Each page: loads signed in and signed out with the right result (content, redirect to login, or denied), no console errors, works on a phone-width screen, and the page title is right.
- [ ] PAGE-01 E: `/` (landing), `/about`, `/accounts`, `/pricing`, `/modules`, `/tutorials`, `/privacy`, `/terms`: load, links go to real pages, nav correct signed in and out.
- [ ] PAGE-02 E: `/login`, `/register`, `/forgot-password`, `/reset-password`, `/verify-email`, `/confirm-email-change`, `/choose-username`, `/accept-invite`: each flow's happy path and its error path (bad or expired token).
- [ ] PAGE-03 E: `/workspace` and `/workspace/[...slug]`: own, shared, public, denied, not found.
- [ ] PAGE-04 E: `/document` and `/document/[...slug]`: same set, plus a version page.
- [ ] PAGE-05 E: `/dataset/[...slug]`, `/part-tree/[...slug]`: same set.
- [ ] PAGE-06 E: `/profile` (every tab), `/teams`, `/billing`: right content per role; `/admin` only for `ADMIN_EMAILS`.
- [ ] PAGE-07 E: reference pages `/constants`, `/units`, `/functions`: every listed constant, unit and function appears and matches the solver (U test compares the page's list to `solver/units` and `solver/functions`).
- [ ] PAGE-08 E: `/cadConnect`: connect and disconnect states.
- [ ] PAGE-09 E: `/ai-context`, `/ai/document`, `/ai/documentPlayground`, `/ai/partTree`: public ones expose no private data; playground limited to the allowed user.
- [ ] PAGE-10 E: side menu and hex navigation: every link, collapse, on phone.
- [ ] PAGE-11 E: banners: email-verification banner and storage banner appear and clear correctly.
- [ ] PAGE-12 E: 404 pages (`not-found`) for workspace, dataset, part-tree and the app.

## DOCUI. Document screen features beyond blocks (browser)

- [ ] DOCUI-01 E: Document properties modal (name, description, settings save and reload).
- [ ] DOCUI-02 E: Table of contents (`DocumentTableOfContents`, `DocumentTocModal`): lists headers, jumps, updates on edit.
- [ ] DOCUI-03 E: Hide/show modal: hidden blocks stay hidden after reload and in print; read-only viewers see the rule applied.
- [ ] DOCUI-04 E: File inputs modal and dataset inputs modal: add and remove an input; values flow into equations; losing access shows an error.
- [ ] DOCUI-05 E: Function modal and imported functions modal: define a function, import it into another document, call it.
- [ ] DOCUI-06 E: CAD modal: connect a model, map parameters, push and pull.
- [ ] DOCUI-07 E: Dependent files modal: lists documents that depend on this one.
- [ ] DOCUI-08 E: Bibliography modal: add, edit, remove, cite.
- [ ] DOCUI-09 E: Block settings modal for every block type.
- [ ] DOCUI-10 E: Version history panel and comments panel (DOC-50 to 56).
- [ ] DOCUI-11 E: Energy-unit setting (`EnergyUnitContext`) changes displayed units and persists.
- [ ] DOCUI-12 E: Chat panel on document, dataset, workspace and part-tree pages (AI-54, 55).
- [ ] DOCUI-13 E: Keyboard shortcuts and selection of several blocks, if present.

## PLOT. Every plot type (browser plus unit)

- [ ] PLOT-01 E: line, scatter, area, bar, pie, donut, bubble, combo, heatmap, surface (every folder under `components/document/blocks/plot`): renders from data, edit view works, saves and reloads, empty data shows a message, wrong-length series shows a message.
- [ ] PLOT-02 E: secondary y axis (`y2Axis`), color schemes, legend, titles, axis labels, log scale if offered, resize.
- [ ] PLOT-03 U: series and axis helpers (`types.ts`, `y2Axis.ts`, color scheme lookup) return the right values for edge inputs.
- [ ] PLOT-04 E: plot with 100,000 points stays responsive.

## TABLE. Every database table (data tests)

For each table: created by the right action, removed by the right action (including account deletion, file delete, team delete), no orphans left behind, unique and foreign-key rules hold.
- [x] TABLE-01 A: `User`, `OAuthAccount`, `EmailVerificationToken`, `PasswordResetToken`, `EmailChangeToken` (tokens are single use, expire, and are removed with the user). `tables.test.ts` (TABLE-01 to 01f): single use, expired, a guessed user id in the body is ignored, unique email/username/token/provider, removal with the account.
- [x] TABLE-02 A: `File`, `Component`, `FileImport`, `DatasetImport`, `Bibliography`, `PartTreeBuildState`, `PartTreeBuildRun` (removed with the file; tree columns stay valid). `tables.test.ts` (TABLE-02 to 02d): a deleted file's search rows go and no route returns what hangs off it; account deletion removes every attached row and keeps what is handed to another owner; strangers cannot read or write them; build state and runs cascade. Tree columns: DATA-05.
- [x] TABLE-03 A: `FileVersion`, `DocumentVersion`, `DocumentComment` (belong to one file; read-only rules; removed with the file). `tables.test.ts` (TABLE-03): one series number per file, a comment and a version always have a file; read-only rules DOC-52; removal DATA-04 and TABLE-02b.
- [x] TABLE-04 A: `FilePermission` (removed with the file, the user, and the team). `tables.test.ts` (TABLE-04, 04b): removed with the team, with the person, with a hard-deleted file; a grant never opens a deleted file.
- [x] TABLE-05 A: `Team`, `TeamMember`, `OrgInvite`, `TeamAiLimit` (removed with the team; one membership per person per team). `tables.test.ts` (TABLE-05 to 05e). FOUND AND FIXED 2026-12-29: accepting an invite lowered an admin to member (`invites/[token]/accept` now keeps the higher role); deleting a team left its member spending limits and left people's AI billing and current team pointing at it (`teams/[id]` now clears them).
- [x] TABLE-06 A: `Dataset`, `Datapoint` (removed together). `tables.test.ts` (TABLE-06 to 06c). FOUND AND FIXED 2026-12-29: deleting an account left the person's trashed datasets and their datapoints behind (`profile` DELETE now removes them too); renaming a dataset to a non-text or over-long name was a server error (`dataset/[id]` now refuses it).
- [x] TABLE-07 A: `CadConnection` (removed with the document and on disconnect). `tables.test.ts` (TABLE-07, TABLE-02): an editor connects, a viewer lists but cannot change or disconnect; disconnect hides it; removal with the account.
- [x] TABLE-08 A: `AiCreditPurchase`, `AiCreditBalance`, `AiUsageLog` (the books balance: purchases minus usage equals balances; a duplicate purchase reference is impossible). `tables.test.ts` (TABLE-08 to 08c) with `aiCredits.test.ts`: the books balance after purchases and uses and still after the account is gone; one balance per purchase; no one can read or change another person's rows.
- [x] TABLE-09 A: `BlockEmbedding`, `PartTreeEmbedding` (created on save, updated on edit, removed on delete, never searched across a permission boundary; direct writes by the AI builds that skip the hooks are caught). `tables.test.ts` (TABLE-09 to 09c): one chunk position per block, removed with the block and with the tree; TABLE-09c lists every code file that writes these rows (only `utils/embedComponent.ts` and `utils/embedPartTree.ts` do), so a new direct writer fails the test until added on purpose. Search across a permission boundary: PERM-81.

---

## Confirmed problems (a test fails today; fixing is a separate step you decide)

Server errors and missing checks
1. Creating a team and listing teams (`POST` and `GET /api/teams`) and renaming one (`PATCH /api/teams/[id]`) crash with a server error: the team record holds a number too large for the response format. The team page, the sharing dialog and the team list all use these routes. (TEAM-01, 02, 04, 06, 38)
2. (Fixed) Every route that needs a login now answers 401 when you are signed out, instead of a 500. (AUTH-68)
3. (Fixed) `debug/document/[slug]` was deleted (nothing used it). `file-import/batch` and `cad-connection/batch` now return only files the caller may view; `cad-connection/[id]/push` needs login and edit permission on the document. (SEC-20 to 24.) The other flagged routes are fine: `breadcrumb`, `file/[id]/series`, `cad-connection` check permission themselves and serve public files; `onshape/*` and `fusion/*` use the caller's own CAD login and fail signed out; the sign-in start/callback routes only redirect or need a provider code. The sweep now lists these with the reason.
4. (Fixed) Account deletion failed with a server error for anyone with commented or versioned documents. It now removes comments, versions, locks and sharing, and is refused with a plain message (409) when it would take other people's work: a team with members, other people's files in the person's workspaces, or files shared with others. (ACCT-06, 06d to 06f, 08, 08b)
5. (Fixed) Teams the person owns that nobody else is in are deleted; a team member's seat is released (ACCT-08, 09). Still to build: a way to hand a team or workspace to another person, and company-managed accounts the owner can switch off (proposed by the owner, not yet scoped).

Permissions and teams
7. (Fixed) An editor could change who can see a document through the ordinary file save. That save now ignores permission settings; also, the document properties and dataset saves had been wiping a file's permission settings on every save. (PERM-26b to 26e)
8. FIXED: permission changes with unknown levels or modes, or grants to people or teams that do not exist, are now a 400. (PERM-28, 28b)
9. FIXED: invite roles other than member or admin are a 400; the owner cannot be removed by anyone (including themselves); removing a non-member is a 404; deleting a team deletes the grants made to it. (TEAM-14, 33, 33b, 34, 05)
11. FIXED: file names must be 1 to 200 characters; a folder cannot be moved into itself or its own child; non-numeric ids and bad block content or type are a 400; deleting a missing block is a 404. (DOC-01c, 02b, 02c, 02d, 03c, 03d)
12. FIXED: uploads into a workspace you cannot edit are refused (403); a file whose first bytes are not the image type it claims is refused (415). (FILE-02b, 06)

Login and accounts
13. FIXED: login no longer logs emails or user ids, and a login error no longer sends internal text to the browser. (AUTH-07, 07b)
14. FIXED: registration refuses an email with no @. (AUTH-13b)
15. FIXED: resending the verification email is limited to 5 an hour per user. (AUTH-22b)
16. FIXED: a new password-reset link cancels the older ones. (AUTH-31c)
17. FIXED: a session for a deleted user is refused. (AUTH-65)
18. (Fixed) Google and Facebook sign-in now check a `state` value, an unverified pre-registered account loses its password when the real owner signs in with the provider, and Facebook builds its redirect from the public address. (AUTH-41 to 44, 50) Open: sessions cannot be cancelled from the server, so a session the squatter already opened stays valid.

Billing and AI
19. FIXED: a user who already has Pro gets a 409 on a second Pro checkout; an unknown plan or interval is a 400. (BILL-12b, 10b)
20. FIXED: the chat route refuses requests over 1.5 MB, over 50 messages, a message over 50,000 characters, page text over 500,000 characters, or more than 5 images (413), and allows 10 requests a minute per user (429). (AI-45, 45c, 45d, 46) (The overspend problem is fixed: AI-40.)
21. FIXED: creating a legacy dataset without a description works. (DS-L2)
22. (Fixed 2026-12-29, owner chose flagging) Datasets copied into a document go stale without warning (DS-06): now the copy is marked stale when the dataset's data changes. No refresh button: import it again.
23. Two people saving the same dataset overwrite each other with no warning (DS-13): the dataset page has no checkout and saves the whole data.

24. (Fixed 2026-12-29) The billing page's storage bar used a different count from the invoice and the banner. It now uses the same total (BILL-66).
25. (Fixed 2026-12-29) Checkout now requires a verified email (BILL-13). Still open: a refund or dispute changes nothing in the app, so credits already granted stay (BILL-54).

Not yet checked here, still `[ ]` in the plan: Onshape/Fusion data routes with a mocked provider, versions restore, comments edit/delete, workspace tree moves, part trees and the AI part-tree build, browser tests of every screen and block, load, emails in real inboxes, and the live Stripe test.
