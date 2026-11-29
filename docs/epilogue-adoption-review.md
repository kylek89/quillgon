# Epilogue adoption review for the Quillgon fork

Reviewed 2026-11-28.

This document compares the fork of Quillgon with the current local Epilogue workspace and turns the useful differences into an implementation backlog. It is intentionally not a request to copy Epilogue wholesale. Quillgon already has several systems that should remain authoritative, and the two applications use different architectures.

## Audit baseline

- Fork: `kylek89/quillgon`
- Local checkout: `C:\Users\Kyle\ClaudeProjects\quillgon`
- Review branch: `codex/epilogue-adoption-review`
- Quillgon baseline: `726c88e2e9378d084225646c939c1d675c2c4c5c`, the upstream default branch at review time
- Epilogue baseline: the local `C:\Users\Kyle\ClaudeProjects\Epoluge` workspace as it existed on 2026-11-28
- Quillgon source reviewed: the desktop app, server routes, schemas, graph store, Git layer, index, context builder, generation pipeline, ripple engine, agents, quality systems, CLI, packaging, tests, docs, all remote branch tips, and all upstream pull requests
- Epilogue source reviewed: PRD and coverage register, UAT record, API actions, UI surfaces, storage, run engine, context and retrieval, continuity and canon, revision and ripple systems, archives and backups, publication, provider routing, launcher, packaging, and test inventory

Epilogue is not a Git checkout, so this comparison is a dated source snapshot rather than a commit-to-commit diff.

## Executive conclusion

Quillgon is a strong engine prototype, not an empty shell. Its graph-first model, plain Markdown/YAML ownership, Git-backed changes, obligations ledger, style enforcement, both-order judging, idea divergence, ripple workflow, life-story mode, and evaluation harness are worth preserving.

Epilogue is substantially stronger in the parts surrounding the engine: a persistent director conversation, revision-specific citations, explicit working-versus-approved editions, multi-file review transactions, evidence provenance, book and series management, source imports, historical navigation, portable recovery, provider setup, and Windows release verification.

The best fork is therefore Quillgon's TypeScript/Electron engine plus selected Epilogue product invariants. Port behavior and acceptance tests, not Python modules, database tables, React components, or Docker packaging.

The first feature slice should be:

1. stabilize the Windows baseline and reconcile the unmerged upstream work;
2. introduce stable book, revision, and run identities;
3. add a library plus portable backups;
4. add Director Chat with revision-pinned citations;
5. route every proposed write through a recoverable, reviewable transaction;
6. build the accepted-edition and scene-approval workflow on those foundations.

## What Quillgon already does well

These are overlaps with Epilogue that should be extended, not rebuilt.

| Capability | Quillgon implementation | Decision |
| --- | --- | --- |
| Plain-file books | Markdown/YAML graph in a book-owned Git repository | Keep as the source of truth. Do not replace it with Epilogue's operational SQLite model. |
| Change impact and ripple review | `impact.ts`, `engine/ripple.ts`, reviewable card/prose diffs, Git commits and reverts | Extend with evidence, transaction history, and cross-book edges. |
| Character knowledge by scene | character state snapshots and knowledge grid | Extend to sourced beliefs, uncertainty, supersession, and disclosure boundaries. |
| Planning | idea board, intent, plot points, three structures, scene-card alternatives | Keep. Add persistent discussion, saved rationale, and exact historical sources. |
| Setup and payoff tracking | obligations ledger, writer context, extraction checks | Keep; it is more explicit than Epilogue's generic thread handling. |
| Style and voice | deterministic style sheet, span repair, learned rules, voice reports | Keep; integrate with accepted revisions and authorship records. |
| Reader and continuity checks | outline/prose reader, twist checks, mechanical/model continuity | Extend into a unified report workspace with evidence and finding decisions. |
| Versioning | Git commits, history, reverts, what-if branches | Keep. Add stable application transactions and portable restore points above Git. |
| Covers | story-grounded generation and version gallery | Keep. Add selected-cover export and archive behavior rather than a second cover system. |
| Dictation | OpenAI, whisper.cpp, offline stand-in, cleanup guardrails | Keep. Add read-aloud and Windows verification separately. |
| True-story mode | interviews, provenance safeguards, revisions, sharing review | Keep isolated from novel-only and adult-only features. |
| Local API security | loopback binding, launch token, Host/Origin checks, validated Git refs | Keep and regression-test as new upload and credential endpoints are added. |

## Current baseline findings

### Repository and release state

- The upstream default branch has no open or closed GitHub issues and seven merged pull requests. Most product history is concentrated in large PRs rather than a maintained issue backlog.
- The upstream default branch name is `ccr-c6ab75dd-8lzqn8`; `main` points at an older squashed root. The fork should eventually use a deliberate stable branch name, but only after its ancestry is cleaned up.
- The remote branch `claude/ai-autobiography-voice-transcription-iuh1ax` contains six commits after the default branch: research/guide books, a Research view, guide initialization, AI-writing-habit detection and cleanup, prompt house rules, and UI/report exposure. The delta is 76 files, 4,287 insertions and 239 deletions. It must be reviewed and integrated or rejected explicitly before building overlapping source/research features.
- The branch `cursor/desktop-app-logic-bugs-ca93` contains a useful-looking bug-fix commit but is based on an older, differently squashed history. Do not merge or cherry-pick it blindly; inspect and reimplement its individual fixes against the current baseline.
- Windows and macOS installed builds are documented as unverified. This matters because the current fork is being developed on Windows.

### Code shape

- Quillgon has about 28,852 TypeScript/TSX lines across 174 source and test files, plus CSS and docs. Epilogue has about 53,311 Python/TypeScript/TSX lines across 154 source and test files before its browser scripts and PowerShell release checks are counted.
- Quillgon's largest concentration points are `packages/server/src/index.ts`, `apps/desktop/src/views/scene.tsx`, `packages/cli/src/main.ts`, the agent contracts, `build.tsx`, `ripple.tsx`, the schema file, and the graph store. New work should extract route groups and domain-specific UI modules instead of growing these files further.
- The disposable SQLite index is correctly non-authoritative. Any new search, citation, or relation projection must remain rebuildable from book files and durable receipts.
- Export currently assembles all current prose and supports Markdown, DOCX, and EPUB. It has no approved-edition pointer, PDF output, publication profile, or snapshot-pinned export.
- Provider credentials are environment-variable names stored in book configuration. There is no device-level encrypted credential vault, account connection flow, connection probe history, or task-level routing UI comparable to Epilogue.

### Verification run on Windows

| Check | Result |
| --- | --- |
| `pnpm install --frozen-lockfile` | Passed |
| `pnpm typecheck` | Passed |
| `pnpm build` | Passed; main JS bundle is about 1.04 MB before gzip |
| `pnpm site:build` / `pnpm site:check` | Passed; 10 pages and 208 internal links/assets checked |
| `pnpm lint` | Passed with 23 React hook warnings |
| `pnpm scale-check --max-prompt 8000` | Passed on 96 scenes / 33,720 words / 409 facts; largest sampled prompt about 5,969 tokens; one store card write about 10.5 ms |
| `pnpm test` | 286 passed, 2 failed, 1 skipped |
| Isolated eval test with a 60-second budget | Passed: 5/5 in 18.84 seconds. Its suite failure is a 20-second timeout under parallel load. |
| Isolated ripple-state test | Consistently failed on Windows because a post-revert file uses CRLF while the captured expected string uses LF |
| `pnpm e2e` | The existing-book ripple scenario passed. The new-book flow reached scene cards, then timed out waiting for prose; the screenshot showed only one of the remaining chapters defaulted. Diagnose job completion/state refresh rather than increasing the timeout blindly. |

No live paid model call or installer build was run for this audit.

## Adoption backlog

Sizes are relative engineering scope, not calendar estimates: S, M, L, and XL. Priorities are P0 (baseline blocker), P1 (core fork), P2 (strong follow-up), and P3 (optional or product-positioning decision).

### Wave 0: make the fork a trustworthy baseline

#### QG-EP-000 — Windows correctness and deterministic quality gates

**Priority / size:** P0 / M

Normalize line endings at Git and application boundaries, fix the all-or-nothing ripple-revert assertion on Windows, give the eval test a realistic isolated budget or lower its work, diagnose the partial `default-cards` E2E run, and resolve the 23 React hook warnings. Add Windows CI for unit tests and at least the offline E2E flow.

**Done when:** a fresh Windows clone passes install, lint without warnings, typecheck, unit tests, build, scale check, and offline E2E twice consecutively; the test run leaves the worktree clean.

#### QG-EP-001 — Reconcile post-default upstream work and branch history

**Priority / size:** P0 / M

Review the six post-default commits individually. The guide/research model overlaps Epilogue's imported sources and adaptable materials, while the AI-writing-habit work overlaps voice and editorial reports. Integrate only after the Windows baseline is green. Reimplement relevant parts of the old-history desktop bug-fix commit rather than merging that branch.

**Done when:** every remote-only change has an explicit adopt/defer/reject decision, the selected changes are covered by the normal gates, and the fork has a clearly named stable default branch with documented upstream-sync procedure.

#### QG-EP-002 — Establish domain boundaries before adding routes

**Priority / size:** P0 / M

Split server routes by domain, split the CLI command dispatcher, and keep new chat, library, series, source, history, and publication views out of the existing monolithic scene/build/ripple files. This is a prerequisite for safely absorbing Epilogue-sized workflow surface.

**Done when:** route registration, contracts, and UI views have explicit module owners; no new feature in this backlog requires adding another large block to `server/src/index.ts`.

### Wave 1: durable identity, library, and revisions

#### QG-EP-003 — Book library, trash, and stable series registry

**Priority / size:** P1 / L

Epilogue supports create/open/fork, ordering, trash/restore, series membership, archived series, library history, and stable book IDs. Quillgon currently opens directories and remembers recent paths.

Add a device-level library registry that points to ordinary book folders without taking ownership of their content. Give books immutable IDs independent of path and title. Support recent/open, reorder, fork, trash/restore, series membership previews, and missing-folder repair.

**Epilogue evidence:** `studio/api.py` library actions, `studio/store.py`, `studio/series.py`, `ui/Library.tsx`, and `ui/SeriesMembership.tsx`.

**Quillgon landing zones:** a new library package or server domain, `welcome.tsx`, and the book schema for a stable ID.

**Done when:** moving or renaming a folder does not break book identity; trash is recoverable; a book can join, leave, or move within a series only after a preview lists affected volumes.

#### QG-EP-004 — Portable archives, backups, integrity, and recovery drills

**Priority / size:** P1 / L

Git history is not a backup strategy and does not carry device metadata, ignored audio, generated assets, run receipts, or series relationships by itself. Port Epilogue's behaviors for automatic snapshots, named restore points, archive import/export, checksum verification, interrupted-update recovery, file recovery, and diagnostic bundles.

Keep the book repo readable. Use a versioned manifest with hashes and explicit optional payloads rather than hiding authoritative content in a database. Series archives must preserve cross-book identities. Sensitive ignored audio should be opt-in.

**Epilogue evidence:** `studio/archives.py`, `studio/backups.py`, `studio/file_recovery.py`, `studio/migrations.py`, `ui/Memory.tsx`, and the recovery/package tests.

**Done when:** a book and a two-volume series round-trip to a fresh library with content, stable IDs, selected cover, approved revisions, history receipts, settings, sources, and checksums intact; a simulated interrupted restore either rolls back or resumes without a mixed state.

#### QG-EP-005 — Explicit working and approved revision identities

**Priority / size:** P1 / XL

Quillgon's scene status and prose lock describe workflow but the current prose file remains the only edition. Epilogue keeps a working draft separate from the exact revision accepted for reading, continuity, reports, citations, and export.

Add immutable revision IDs and an approved pointer per scene. Preserve original imports, working text, accepted text, and independent copies as distinct roles. A title, chapter, card, or narration edit must not silently change the previously approved reading copy. Avoid duplicating whole files where Git object IDs plus a durable receipt can provide the immutable source, but do not depend on an unpushed reflog.

**Epilogue evidence:** `studio/story.py`, `studio/revisions.py`, `studio/book_history.py`, `ui/ReadingCopy.tsx`, and approved-source regression tests.

**Done when:** editing an approved scene leaves exports and reader-bound queries on the approved revision until explicit reapproval; every citation can name a revision and still open it after later edits; archive/restore preserves those pointers.

#### QG-EP-006 — Recoverable run journal and cross-screen activity

**Priority / size:** P1 / L

Quillgon jobs are in-memory and later become `gone`. Epilogue persists runs, calls, progress, proposals, retry routes, pause/cancel state, source receipts, and completion announcements across page changes and restarts.

Add durable run and operation receipts with explicit states. Store portable, non-secret receipts with the book; keep ephemeral transport state under `.engine`. Make all long work observable from any screen and recover safe partial work after a restart.

**Epilogue evidence:** `studio/runs.py`, `studio/workspace_updates.py`, `ui/BookActivity.tsx`, Director run UATs, and partial-work recovery tests.

**Done when:** a run started on one page can finish while the author types elsewhere; restart never turns a known run into an unexplained `gone`; partial multi-step output is resumed or dismissed without duplicate writes.

#### QG-EP-007 — Device credential vault, provider connections, probes, and task routing

**Priority / size:** P1 / L

Move secrets out of book configuration and environment-only setup. Add device-level provider profiles, encrypted-at-rest credentials using the operating system vault, connection tests and probe history, model discovery, per-task routes, a fallback route, and clear retention/privacy explanations. Preserve Quillgon's Codex subscription path and provider adapters.

OpenRouter OAuth and local endpoint discovery should be reviewed, not assumed mandatory. The essential invariant is that portable books identify a route/profile without containing credentials.

**Epilogue evidence:** `studio/providers.py`, `studio/openrouter_auth.py`, `studio/routing.py`, `ui/Settings.tsx`, `ui/Routing.tsx`, and the Windows launcher credential handoff.

**Done when:** a copied book cannot leak or depend on another user's key; each agent/task reports its selected route; a failed primary can be retried on an allowed fallback without changing book content.

### Wave 2: the director workflow

#### QG-EP-008 — Persistent Director Chat across the whole workspace

**Priority / size:** P1 / XL

Quillgon has idea discussion and ghostwriter interview conversations, but no book-wide directing surface. Add a persistent, revision-aware Director Chat that can discuss planning, scenes, characters, sources, reports, and selected passages without owning the write path.

The composer draft, attachments, focus, and conversation must survive navigation and relaunch. Structured operations returned by the model go to review; chat text never writes manuscript files directly. Reuse the existing agent adapter and add a director contract rather than letting a general chat bypass schemas.

**Epilogue evidence:** `studio/runs.py`, `studio/context.py`, `studio/chat_approval.py`, `ui/main.tsx`, and the chat citation/attachment/approval UATs.

**Done when:** the author can name or select an exact scene, ask a question or request an edit, inspect the sources and model route, navigate to a citation, return to the same message with the unsent composer intact, and review any proposed write before application.

#### QG-EP-009 — Revision-pinned citations and a saved-source reader

**Priority / size:** P1 / L

Every model answer, report finding, continuity claim, and change explanation should cite the exact file revision and passage it used. Following a citation opens that saved revision beside the originating conversation or report, highlights the passage, warns when a newer working revision exists, and offers an explicit jump to current text.

Define one citation contract for scenes, cards, facts, imported sources, reports, and historical events. Use stable revision IDs from QG-EP-005, not mutable paths alone.

**Epilogue evidence:** `ui/CitedPassage.tsx`, `ui/WritingSources.tsx`, `studio/context.py`, `studio/git_history.py`, and citation UATs.

**Done when:** changing, moving, renaming, or deleting the current entry does not break a citation to a preserved revision; a run details screen reconstructs the exact bounded context supplied to each call.

#### QG-EP-010 — Reviewable, atomic operation protocol

**Priority / size:** P1 / XL

Generalize Quillgon's ripple decisions into an operation envelope for any AI-proposed change: base revisions, target identities, source receipts, file patches, dependency preview, validation result, cost/model record, and grouped decision state.

Allow partial acceptance where groups are independent, but apply each accepted group atomically. Detect stale bases, checkpoint unrelated author edits, and recover after process loss. This should be the only path from Director Chat or reports to book writes.

**Epilogue evidence:** `studio/revisions.py`, `studio/revision_passages.py`, `studio/runs.py`, `ui/EditReview.tsx`, and grouped-edit/crash-recovery tests.

**Done when:** killing the process between file writes cannot leave a partially applied group; an author's concurrent edit is never swept into or overwritten by an AI transaction; accepted and rejected groups remain inspectable.

#### QG-EP-011 — Exact targeting, global search, and navigation return state

**Priority / size:** P1 / M

Extend the command palette into Epilogue's Find Anything behavior: scene numbers, stable IDs, aliases, passages, settings, reports, history, series, and commands. Resolve ambiguous names before model work begins. Preserve the origin, collection filters, scroll/focus target, open report, chat draft, and revision stack when following links.

**Epilogue evidence:** `studio/file_index.py`, `studio/book_history.py`, `ui/WorkspaceSearch.tsx`, navigation logic in `ui/main.tsx`, and search/history UATs.

**Done when:** opening a source and pressing Back returns to the exact originating result or chart point; repeated chapter titles and character aliases cannot silently select the wrong target.

#### QG-EP-012 — Imported sources, attachments, and adaptable book materials

**Priority / size:** P1 / L

Add Markdown, text, DOCX, and later image/PDF source imports with original-file retention, extracted text, hashes, entity links, and revision-pinned citations. Let authors add typed custom materials and choose where they appear. A chat pin is temporary; a subject link is durable.

Review the six remote-only guide/research commits before designing this schema. Their research mode may supply a useful starting point, but it must converge with a general source model rather than creating a second silo.

**Epilogue evidence:** `studio/archives.py` import paths, `studio/file_index.py`, `studio/context.py`, `ui/BookMaterials.tsx`, and source attachment UATs.

**Done when:** an imported original can be downloaded unchanged, its extracted text can be cited, removing a chat pin does not remove its durable subject link, and archive/restore preserves both.

#### QG-EP-013 — Scene acceptance, Story Start boundaries, and exploratory scenes

**Priority / size:** P1 / L

Build an approval workflow on QG-EP-005. Support a standing book policy and per-scene override for starting facts, entering scene, viewpoint, manuscript position, and allowed continuity sources. Exploratory drafts remain visibly non-canon until accepted.

Quillgon's existing `approve` and lock fields should map to a reviewed revision receipt rather than only a mutable status value.

**Epilogue evidence:** `studio/exploration.py`, `studio/chat_approval.py`, `studio/scene_window.py`, `studio/story.py`, and scene-approval UATs.

**Done when:** a later-chapter experiment cannot contaminate canon or approved exports before acceptance; approval displays and records the exact passage and source boundary used.

#### QG-EP-014 — Passage and multi-scene direction

**Priority / size:** P1 / L

Support selected-passage revisions, continuation at a cursor, copying/moving scenes while preserving identity rules, and different directions for multiple named scenes in one request. Oversized passages should be split into bounded model calls and reassembled into one review. Each scene receives its own card, knowledge boundary, word constraints, and call receipt.

**Epilogue evidence:** `studio/revision_passages.py`, `studio/scene_file_edits.py`, `studio/scene_handoff.py`, `studio/run_scope.py`, and passage/grouped-edit tests.

**Done when:** one blocked scene does not prevent accepting an independent scene; the review shows per-scene word count, context, sources, and proposed diff; stale source text blocks application.

#### QG-EP-015 — Discovery, passage notes, and authorship disclosure

**Priority / size:** P2 / L

Add reviewable discovery of characters, relationships, facts, and world entries from prose; anchored passage comments with resolve/reopen; and a passage-level authorship/provenance report distinguishing imported, author-written, generated, and revised text.

**Epilogue evidence:** `studio/discovery.py`, `studio/annotations.py`, `studio/authorship.py`, `ui/DiscoveryReview.tsx`, `ui/PassageNotes.tsx`, and `ui/Authorship.tsx`.

**Done when:** discoveries never become canon without selection; notes reopen the exact revision and survive later edits with a clear stale anchor; disclosure exports with the book.

### Wave 3: evidence, continuity, and series reasoning

#### QG-EP-016 — Sourced facts, beliefs, uncertainty, and supersession

**Priority / size:** P1 / XL

Quillgon's `knows` arrays are useful but flatten objective facts, suspicions, lies, conflicting claims, and evidence. Add claim identities, subject/predicate/object, holder or viewpoint, confidence/status, effective boundary, source revision/span, and optional superseded claim.

Keep character state snapshots as a projection of claims rather than hand-maintaining two competing truths. The UI should show what a character believes at a scene and why, including conflicting evidence.

**Epilogue evidence:** `studio/canon.py`, `studio/belief_directions.py`, `studio/continuity.py`, `ui/FactFlow.tsx`, `ui/BibleConnections.tsx`, and belief tests.

**Done when:** two characters can hold contradictory sourced beliefs about one fact; replacing an earlier belief preserves its evidence and history; writer context respects the selected scene boundary.

#### QG-EP-017 — Change ledger, off-page state, and dual chronology

**Priority / size:** P2 / L

Represent what changed, when it happened in story time, when it was disclosed in reading order, who knew, and which passage established it. Support relative dates, calendar dates, ranges, overlaps, and off-page events. Keep reading order independent from story chronology.

**Epilogue evidence:** `studio/ledger.py`, `studio/continuity.py`, `ui/Timeline.tsx`, character change views, and off-page-state tests.

**Done when:** moving a reveal does not move the underlying event; timeline and reader-knowledge views can answer occurrence, disclosure, and belief as separate questions.

#### QG-EP-018 — Historical ripple and finding lifecycle

**Priority / size:** P2 / L

Extend ripple records so an old transaction can be reopened against the graph and revisions that existed at that time. Persist source, added, and removed dependency edges; applied/deferred/rejected decisions; known inconsistency reasons; and later undo/restore events. Report findings need intentional/deferred/resolved states with author notes.

**Epilogue evidence:** `studio/ripple_history.py`, `studio/continuity_findings.py`, `ui/RippleChanges.tsx`, and ripple-history/recovery tests.

**Done when:** tracing an old change does not include facts introduced later; restoring through history is visible as a new event rather than erasing the prior decision.

#### QG-EP-019 — Retrieval, context inspection, and projection recovery

**Priority / size:** P1 / L

Extend Quillgon's local hashed scene embeddings to all eligible materials and immutable revisions. Combine exact IDs, graph edges, lexical matches, and semantic matches; enforce working/approved, scene-time, disclosure, series, and permission boundaries before ranking. Allow pin/exclude decisions and expose the exact context budget.

Add automatic invalidation and deterministic rebuild for corrupt or stale entity, relation, fact, and vector projections. A lexical fallback must work when embeddings fail.

**Epilogue evidence:** `studio/memory.py`, `studio/local_embeddings.py`, `studio/vectors.py`, `studio/context.py`, retrieval tests, and index-recovery tests.

**Done when:** a retcon invalidates affected context without damaging other books; the same recorded request can be reconstructed; every included source explains why it was selected and which boundary admitted it.

#### QG-EP-020 — Cross-book series canon and disclosure

**Priority / size:** P1 / XL

Add explicit cross-volume entity identities, volume order, published/approved canon, prequel and reader-exposure policy, source-volume evidence, and disclosure checks. Keep each volume's local dossier while linking it to a shared identity. Ripple traversal must be opt-in and reviewable across books.

**Epilogue evidence:** `studio/series.py`, `studio/canon.py`, `ui/SeriesCanon.tsx`, `ui/SeriesMembership.tsx`, and series disclosure/reader tests.

**Done when:** a sequel can use only facts available under its reader policy; rewriting an earlier volume preserves the accepted evidence a published sequel depended on; series archive restore keeps all identities and links.

#### QG-EP-021 — Custom world types, relationships, and book-specific workspace

**Priority / size:** P2 / L

Generalize the fixed fact/location/character/thread views into user-defined world elements and material types with validated custom fields, relationships, aliases, display location, and scene boundary. Let Director Chat recommend useful book-specific materials, but require author review before changing navigation.

**Epilogue evidence:** `studio/layout.py`, `studio/file_index.py`, `studio/dossier_questions.py`, `ui/BookMaterials.tsx`, `ui/Inspector.tsx`, and world-type tests.

**Done when:** a custom faction, rule, object, or genre tracker behaves like a first-class searchable/citable entry without requiring a code change.

### Wave 4: editorial work, publication, and delivery

#### QG-EP-022 — Unified report workspace with actionable findings

**Priority / size:** P2 / L

Unify Reader, continuity, critique, voice, setup/payoff, and later tension reports behind saved, revision-pinned report identities. Support whole-book, act, chapter, scene, outline, and approved-edition scopes. Every finding opens evidence and can start a correction through QG-EP-010.

Preserve Quillgon's stronger two-sided twist and both-order judge behavior. Add Epilogue's chapter numbering for repeated titles, saved report revisions, intentional findings, and return-to-chart navigation.

**Epilogue evidence:** `studio/reports.py`, `studio/report_commands.py`, `studio/continuity_findings.py`, `ui/Editorial.tsx`, and report revision/UAT tests.

**Done when:** rerunning a report does not overwrite the old report; a finding always opens the exact assessed source; a correction remains linked to the finding and resulting transaction.

#### QG-EP-023 — Approved reading copy and publication pipeline

**Priority / size:** P2 / L

Build an accepted-scenes-only reading copy with chapter navigation and reader-bound questions. Export the selected approved edition to Markdown, DOCX, PDF, and EPUB with repeated-heading handling, selected cover, front matter, authorship disclosure, and series metadata. Remove the external-Pandoc-only assumption for the normal desktop release or package the dependency deliberately.

**Epilogue evidence:** `studio/exports.py`, `studio/publication.py`, `ui/ReadingCopy.tsx`, and publication UAT.

**Done when:** a working rewrite cannot leak into an approved export; all formats contain the same ordered scene revisions; an archive restored on another workstation reproduces the same publication hashes.

#### QG-EP-024 — Author procedures and transparent learned preferences

**Priority / size:** P2 / L

Quillgon already learns style rules from edits. Extend this into reviewable author procedures and book instructions with source, scope, confidence, last use, decay/staleness, accept/reject, restore, and conflict handling. Never turn model inference into a hidden permanent prompt.

**Epilogue evidence:** `studio/procedures.py`, `studio/memory.py`, `ui/Memory.tsx`, starter procedures, and memory tests.

**Done when:** the author can see why a preference is active, limit it to a book/task, retract it, and restore an earlier instruction; stale preferences are surfaced rather than silently enforced.

#### QG-EP-025 — Read-aloud and voice workflow completion

**Priority / size:** P3 / M

Add play/pause/resume read-aloud for selected passages and approved reading copy, using a local/offline engine where possible. Preserve Quillgon's stronger dictation pipeline. Verify mic permissions, long takes, cleanup, keyboard control, and playback in packaged Windows builds.

**Epilogue evidence:** `studio/offline_voice.py`, `ui/Voice.tsx`, push-to-talk and playback UATs.

**Done when:** dictation and playback work without data loss after navigation, expose which engine is used, and remain opt-in for cloud audio.

#### QG-EP-026 — Windows installation, offline package, accessibility, and recovery acceptance

**Priority / size:** P1 / L

Verify the Electron installer on a clean Windows profile, including native SQLite, opening an existing book, updates, app restart, credentials, microphone, file associations or launcher handoff, and recovery. Produce an offline-capable package if local operation without dependency downloads is a fork requirement.

Adopt Epilogue's native Windows UI Automation checks for announcements, focus, names, and controls; keep Quillgon's Chromium responsive tests. Add a release manifest and reproducible clean-machine smoke test.

**Epilogue evidence:** `Start-Epilogue.ps1`, `packaging/`, Windows UIA scripts, first-launch scripts, and recovery drills.

**Done when:** a non-developer can install, open or import a book, edit, approve, export, close, relaunch, and recover on Windows without Node/pnpm/Pandoc on PATH.

#### QG-EP-027 — Erotic scene planner for adult novels

**Proposed priority P1.** The working-outline planner can start as soon as the Windows planning flow is reliable. Approved-manuscript coverage depends on QG-EP-005. Enable the planner per book.

**What the author can do in Epilogue today**

1. Set the book's cadence. The default is one designated sex scene in every two consecutive chapters. In a three-chapter book, a scene in chapter two covers both adjacent pairs. Empty chapters and act breaks count. Unplaced scenes appear separately.
2. Mark an existing scene or choose a specific chapter and request two or three encounter alternatives. Each has a goal, turn, outcome, two to four beats, and a dramatic purpose explaining what changes between the characters or in the plot. The planner describes the tradeoffs and recommends an option.
3. Choose a card, save the reason, and place it in manuscript order, even between earlier chapters of a book with an approved ending. The chapter picker distinguishes repeated headings. The scene writer receives the chosen purpose alongside applicable POV, tense, tone, explicitness, and author boundaries.
4. Check the working outline and approved manuscript separately. An author can open the approved passage and see why that chapter counts, even after revising or unmarking the working scene.

**Port into Quillgon.** Start with optional designation and purpose fields on its existing scene card, rolling coverage over structural chapter IDs, and a focused alternative request in its card planner. Pass the adopted purpose through `packages/core/src/context.ts` to the existing writer. Add the approved view when revision pointers are available. A dedicated encounter drafter with per-participant relationship goals and a post-draft comparison against the intended change would be a further fork feature. Epilogue's demonstrated drafting path uses its shared scene writer.

**Acceptance scenario.** Choose the second of two identically titled chapters, adopt one option, draft it, and approve it. A later working edit that clears the designation changes only working coverage. Reopening the approved result still yields the accepted passage and purpose.

Epilogue implementation and verification are in `studio/erotic_planner.py`, `studio/planning_workshop.py`, `studio/context.py`, `tests/test_erotic_planner.py`, `tests/erotic-planner-uat.cjs`, and `tests/manuscript-heading-planning-uat.cjs`.

#### QG-EP-028 — Asset and portrait provenance

**Priority / size:** P3 / M

Extend covers into a small asset system for portraits and reference art with generation brief, model/route, cost, source entity, version history, selection, download, and archive behavior. Keep binary files out of normal Git history by policy while preserving their manifest and optional archive inclusion.

**Epilogue evidence:** `studio/media.py`, cover and portrait API actions, `ui/BookCovers.tsx`, and cover tests.

**Done when:** the selected asset survives rename, archive/restore, and export; generated assets always retain their brief and provider receipt.

## Additional Epilogue behaviors to carry into the existing work items

These give the fork concrete acceptance cases for features already grouped under broader roadmap headings.

Epilogue also verifies an alternate novel across two generations of forks. The restored book retains the original speaker's reviewed voice, a temporary change expires at the chosen scene, and a permanent movement change continues. Unselected suggestions and later edits in the parent stay outside the restored draft. Its exact regression is `tests/test_character_profiles.py` and its live drafting walkthrough is `tests/character-profile-uat.cjs`. This applies to QG-EP-003, 004 and 029.

| Existing item | Implemented author workflow | Acceptance case for the fork | Epilogue evidence |
| --- | --- | --- | --- |
| 008 / 014 · Scene direction | Enforce POV, tense, cast limits, and separate word limits for the requested passage and resulting scene. Check exact counts of options and requested entry types. | Extend a four-word draft by five words against a nine-word scene limit. In a separate request, review two new dossiers and one rule individually. | `tests/test_writer_contract.py`, `tests/test_quantities.py` |
| 014 / 019 · Scene handoffs | Carry an accepted ending into a flashback using both story time and reading order. At the cursor, retrieve a relevant phrase from earlier in a long paragraph. | A Day 3 scene receives its viewpoint character's Day 2 handoff. Withhold the Day 8 reveal and the other viewpoint's private thoughts, including on follow-up calls. | `studio/scene_handoff.py`, `tests/test_writer_contract.py` |
| 008 / 024 · Planning decisions | Reopen an older comparison, blend options, edit the author's reason, and choose whether a linked scene writer sees that reason. | After changing scenes and reopening the book, adopt an earlier blend once. Preserve both source options, the reason, and the original prose. | `tests/test_planning_exchange.py`, `tests/planning-exchange-uat.cjs` |
| 016 / 017 · Directional relationships | Track multiple relationships between the same two people with distinct direction, status, evidence, and effective boundaries. | At an earlier scene, A trusts B while B protects A. At a later boundary, expire only the first link and preserve the evidence for both. | `studio/graph_views.py`, `tests/test_memory.py` |
| 019 / 023 · Reader knowledge | Ask what the reader knows at a manuscript percentage, including a cutoff inside an approved scene. Apply the same cutoff to follow-up retrieval and opened citations. | Place a setup and payoff on opposite sides of the cutoff in the same scene. The answer and the citation show only the setup. | `studio/manuscript_questions.py`, `tests/test_manuscript_questions.py` |
| 005 / 022 · Narration changes | Identify existing prose affected by a change in the book's default voice. Scene cards can override that default. | Change the book from past to present. List affected scenes, show the earlier prose, and leave a scene already set to present off the list. | `studio/voice_review.py`, `tests/test_release.py`, `tests/manuscript-uat.cjs` |
| 004 / 009 · Repair historical evidence | Recover a damaged approved revision or missing citation target from a saved backup while keeping subsequent edits. | Repair an approved source, reopen its citation and export the approved text, then reopen the later working draft. | `tests/test_index_recovery.py`, `tests/memory-recovery-uat.cjs` |
| 026 · Accessible review | Review and apply a change at 400% zoom. Windows announces a report finishing while the author types elsewhere. | At an effective 320×256 viewport, compare both passages, apply the edit, return to the composer and retain the unsent text. Check report announcements with native UI Automation. | `tests/reflow-uat.cjs`, `tests/windows-activity-uia.ps1`, `docs/UAT.md` |

On November 28, 2026, 27 focused Epilogue backend checks passed across the erotic planner, writer contracts, manuscript questions, planning exchanges, exact quantities, and directional relationships. The browser, accessibility, and historical repair examples above also draw on Epilogue's existing acceptance record.

Epilogue's acceptance record also describes three cases for the fork's existing items.

- **Chapter reports (022).** Run a Reader Report on the second chapter named *Homecoming*. After a move or rename, the saved report retains its original title, scope and sources. A rerun follows the identified chapter. Evidence is in `tests/test_report_revisions.py` and `tests/chapter-reader-uat.cjs`.
- **Repairing legacy scene copies (005).** If an imported book contains two files carrying the same scene ID, assign an independent ID to the alternate and keep the earlier accepted revision in the edition. Evidence is in `tests/legacy-scene-copy-uat.cjs`.
- **Revising a long scene on a smaller model (014).** A 7,504-word scene was revised in eight passage calls. Opening a passage from Run details highlighted the exact source span before the author applied the edit. Evidence is in `tests/passage_revision_uat.py` and the acceptance record.

#### QG-EP-029 — Evolving character dossiers and dialogue

The fork adds author-editable physical attributes, personality, psychology and individual voice direction. Story start supplies the baseline. A scene can change a single detail while preserving the others. The inspector shows both sides of the change and the author's reason. The writer, dialogue checker and ripple reviser use the voice effective at that scene. Epilogue's PRD describes a character baseline and scene history, and its acceptance record reports verified physical continuity and disclosure. The fork's editable fields and dialogue behavior have their own Docker acceptance cases.

**Acceptance case.** Save a character's height with units, give two speakers different rhythms and sample lines, then change one speaker's gait, coping response and voice after a fall. Reopen the book. A flashback uses the earlier characterization and a later scene uses the changed characterization. The second speaker retains their own voice.

## Dependency order

```text
Windows baseline + upstream reconciliation
    -> working-outline erotic scene planner using existing cards and writer
    -> stable book/revision/run identities
        -> library + backups
        -> accepted edition
            -> approved erotic pacing and passage review
        -> Director Chat + citations
            -> transactional edits
                -> scene approval + passage/multi-scene work
                -> discovery + annotations + authorship
        -> sourced claims + retrieval
            -> historical ripple + reports
            -> series canon
        -> approved publication
```

QG-EP-005, QG-EP-006, QG-EP-008, QG-EP-009, and QG-EP-010 are the architectural center. Starting with surface features before those identities and receipts exist will create a second migration later.

## First implementation tranche

Create the first issues in this order:

1. Windows newline normalization and ripple-revert regression.
2. Default-cards E2E diagnosis and deterministic job completion.
3. React hook warning cleanup and Windows CI.
4. Remote-only commit decision record.
5. Revision identity and approved-pointer design spike with archive implications.
6. Stable book ID plus minimal library registry.
7. Archive manifest and one-book round-trip.
8. Durable run receipt schema and restart recovery.
9. Director Chat read-only questions with revision-pinned citations.
10. Transaction envelope for a single-scene proposed edit.

Do not start series canon, cross-book ripple, generalized custom materials, or publication formats until the revision and archive contracts have passed round-trip tests.

## Things not to port directly

- Do not copy Epilogue's Python server, Docker runtime, SQLite schema, or large React components. Recreate the workflow in Quillgon's packages and contracts.
- Do not make a database authoritative for book content. Quillgon's readable files and Git repo are a product advantage.
- Do not replace Quillgon's obligations, style engine, both-order judges, divergent ideation, true-story safeguards, or what-if branches with weaker equivalents.
- Do not expose adult planning in life-story, memoir, guide/research, or default novel workspaces.
- Do not store provider secrets, access tokens, or personal audio in portable book metadata by default.
- Do not allow Director Chat, report findings, or imported documents to bypass structured validation and review transactions.
- Do not equate a longer timeout with a fixed background-job race. Preserve the screenshot and reproduce the state transition.

## Release bar for the first fork milestone

The first milestone should not claim full-novel readiness. It is ready for a private fork preview when:

- all offline gates pass on Windows from a fresh clone;
- the installed Windows app opens and saves a real book;
- one book survives archive, deletion, restore, and integrity verification;
- an approved scene can be edited without changing the approved reading copy;
- Director Chat can answer with a revision-pinned citation and propose one reviewed edit;
- killing the app during that edit cannot produce a partial write;
- secrets and ignored audio are absent from Git and default archives;
- a 96-scene scale check stays within the current 8,000-token prompt ceiling;
- the README clearly separates verified offline behavior, live-provider behavior, and unverified quality claims.

