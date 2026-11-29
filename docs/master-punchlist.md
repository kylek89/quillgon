# Quillgon fork master punchlist

The [adoption review](epilogue-adoption-review.md) defines the full acceptance criteria for each QG-EP item. This checklist groups implementation work into batches. After implementing a batch, run its focused regressions and exercise its normal application entry points in Docker. Record the commands and observed results below. Check an item when its full acceptance criteria pass, including applicable Windows release checks.

## A. Runtime and baseline

- [x] Run Quillgon and its offline test workflows in an isolated Compose project. Publish the UI on loopback and persist books across container replacement.
- [x] QG-EP-000. Fix Windows ripple rollback, eval timing, the default-cards race, and hook warnings. Run the full offline suite and the new-book browser flow twice from a fresh Windows checkout. Add Windows CI.
- [x] QG-EP-001. Decide all six post-default commits and the older desktop fixes, integrate the selected changes, and establish the fork's stable branch and upstream sync procedure.
- [x] QG-EP-002. Split server route registration and CLI commands along domain boundaries and keep new workspace views in their own modules.

## B. Authoring and the erotic scene planner

- [x] QG-EP-029. Expand character dossiers with physical stats, appearance, personality, psychological profiles and a distinct dialogue voice per character. Track changes to these traits at scene boundaries and compare the entering and leaving character. Verify older bios, unit-preserving edits, multiple speakers, and earlier scenes insulated from later changes in Docker.
  - [x] Give individual changes an optional expiry in story time. Cite the exact approved words behind a change. Restore a second-generation fork on its own with the speaker, temporary and permanent changes, citation and later working draft intact.

- [x] QG-EP-027. Enable the planner per adult novel. Mark existing cards, count rolling chapter coverage, expose unplaced cards, compare encounter options, save the chosen reason, and pass purpose and boundaries to the writer. Exercise repeated chapter names and out-of-order planning. Verify the approved coverage view with batch C. Include participant goals and a post-draft review of the intended relationship change.
  - [x] Working-outline planning and coverage, participant goals, writer integration, and revision-aware draft comparison.
  - [x] Reopen the immutable approved passage and compare its coverage with the current outline.

## C. Library, editions, and recovery

- [x] QG-EP-003. Assign stable book IDs, register and relocate folders, order and fork books, recover trash, and preview series membership changes.
- [x] QG-EP-005. Pin approved text and placement to immutable revisions and preserve original/import/copy identity through edits, renames, archive, and restore.
- [x] QG-EP-004. Snapshot and restore books and series with checksums, retention, diagnostics, and crash recovery. Repair a historical citation while keeping the later draft.
- [x] QG-EP-006. Persist runs, individual calls, partial progress and retry state. Recover after restart and announce completion across views.
- [x] QG-EP-007. Configure device credentials, provider profiles, probes and task-specific routes, with bounded fallback and portable book references.

## D. Director, sources, and edits

- [x] QG-EP-008. Add book-wide Director Chat with persistent drafts, attachments, exact targeting, and schema-validated actions. Reopen and blend older planning choices.
- [x] QG-EP-009. Cite file revisions and exact spans throughout chat, reports, and call details. Reopen the assessed text after edits or moves.
- [x] QG-EP-010. Review and atomically apply independent groups, reject stale bases, preserve concurrent author edits, and recover interrupted writes.
- [x] QG-EP-011. Search passages, aliases, settings, commands, reports and history. Restore filters, focus, chart point, and composer on Back.
- [x] QG-EP-012. Import and retain original sources, extract searchable text, link subjects, and manage temporary chat pins independently of book attachments.
- [x] QG-EP-013. Accept an exact scene with its entering state, viewpoint, position, and evidence. Keep exploratory scenes provisional until confirmed.
- [x] QG-EP-014. Direct edits at the cursor, across long passages and multiple scenes. Enforce POV, cast, exact requested quantities, passage and scene limits, and flashback-aware handoffs.
- [x] QG-EP-015. Review discoveries before adding them to canon, resolve revision-anchored passage notes, and export passage authorship.

## E. Story evidence and series

- [x] QG-EP-016. Track sourced facts and conflicting beliefs, supersession, and independent A-to-B and B-to-A relationships over time.
- [x] QG-EP-017. Separate reading order, occurrence, disclosure, knowledge, and off-page events in the timeline.
- [x] QG-EP-018. Reopen historical ripples at their original graph state and retain decision, finding, undo, and restore history.
- [x] QG-EP-019. Restrict retrieval by accepted revision, reader/POV knowledge, scope, and permission. Support pin/exclude, lexical fallback and projection repair.
- [x] QG-EP-020. Link series identities and sourced canon across volumes. Respect prequel disclosure limits and preserve evidence after a prior volume changes.
- [x] QG-EP-021. Create custom world and material types, fields, aliases, relations and reviewable changes to book navigation.

## F. Editorial, publishing, and delivery

- [x] QG-EP-022. Save scoped editorial reports and actionable findings, including scenes affected by narration changes. Return to historical findings after correction.
- [x] QG-EP-023. Read and export the approved edition to Markdown, DOCX, EPUB and PDF with cover, order and disclosure intact. Enforce intra-scene word cutoffs for reader questions, citations and follow-ups.
- [x] QG-EP-024. Review, scope, retract and restore learned procedures and preferences. Save planning alternatives and editable rationale with explicit writer sharing.
- [x] QG-EP-025. Provide passage and reading-copy playback, pause and resume. Verify local dictation, microphone and navigation in the installed app.
- [x] QG-EP-028. Manage versioned covers, portraits and reference art with briefs, costs, source entities, selection, archive, and export.
- [x] QG-EP-026. Exercise offline Windows install/update, native SQLite, first launch, credentials, save/export/reopen/recover, native announcements, and review at 400% zoom.
- [x] Run the combined release workflow and verify each item against its acceptance case, including the 96-scene context ceiling, secret/audio exclusions, and portable restore.

## Batch verification log

All 30 numbered items passed their acceptance cases. The final application build at `1928f10` passed 362 offline Docker tests, six Chromium workflows and all four [Windows and Linux CI jobs](https://github.com/kylek89/quillgon/actions/runs/46233029447). The [clean Windows install/update workflow](https://github.com/kylek89/quillgon/actions/runs/46233029501) verified microphone transcription, native accessibility announcements, a 400% review, EPUB export, credential persistence and citation recovery. The [Windows x64 installer and SHA-256 manifest](https://github.com/kylek89/quillgon/actions/runs/46233029501/artifacts/15299296737) belong to that tested commit.

- Historical evidence and editorial review passed 360 Docker tests and [Windows and Linux CI](https://github.com/kylek89/quillgon/actions/runs/46232234829). A report on the second chapter named *Homecoming* kept its cited passage after a rename and correction. The ripple test preserved a deferral, undo and restoration. Author procedures retained their evidence and earlier versions through scope changes, retraction and restoration.
- Installed Windows voice acceptance used an actual local speech engine and the bundled Whisper recognizer with a virtual microphone. A selected line and an approved reading copy played, paused and resumed across views. A spoken sentence survived leaving a scene mid-take. A 61-second interview produced multiple local transcripts and stored the recordings with the answer. Audio and device secrets remained outside ordinary manuscript history.

- Artwork and the final application build passed 362 Docker tests, both type checks, zero-warning lint and six Chromium workflows covering novels, life stories, guides, voice, responsive navigation and artwork. The optional live-provider test was skipped. A generated portrait retained the scene-specific physical description, exact prompt, route, model, usage and reported cost. An earlier scene did not display the later portrait. A full archive reproduced the selected EPUB cover byte for byte. A metadata-only restore retained the briefs and supported a subsequent backup.
- The 96-scene, 33,720-word fixture held 409 facts. The largest measured scene prompt was the final writer prompt at 5,969 estimated tokens against the 8,000-token ceiling.

- A clean [Windows install and update](https://github.com/kylek89/quillgon/actions/runs/46232510531) upgraded 0.1.1 to 0.1.2 with only system tools on PATH. The saved book and device credential reopened after the upgrade. The installed studio played selected and approved text, transcribed a one-minute interview locally, exported a valid EPUB and repaired a deliberately damaged citation. At an effective 320×256 viewport, Windows UI Automation exposed keyboard focus and announced the finished reader report. The author retained an unsent message while comparing and accepting a passage edit.

### Upstream decisions and branch maintenance

| Upstream commit | Fork decision |
| --- | --- |
| `c2a714d` | Adopt guide books, the research library, and its source-backed checks. These supply an existing home for the source workflow in batch D. |
| `977f528` | Adopt the Research view, book-local material, and the guide workflow. Keep the erotic planner restricted to adult novels. |
| `c17954e` | Adopt guide initialization and its CLI and user documentation. |
| `99359e5` | Adopt the writing-habit checks and guarded revisions. When assessing a scene, include the active speakers' example lines among the author's allowed usages. |
| `3e900f2` | Adopt book-specific house rules and the updated drafting and revision prompts. |
| `248cb74` | Adopt the settings, editor findings, reports and guide browser regression. Run the guide in isolated temporary book storage. |
| `2f6fd0b` | Reimplement all four fixes against the current desktop. Preserve the last loaded book on transient failures, finish expired jobs, show setup and payoff card differences, and draw direct impacts at the center of the graph. |

The fork develops on `fork/implementation` and promotes verified commits to `stable`. The `upstream` remote tracks the original project. Fetch it, inspect changes against the last integrated upstream commit, record adoption decisions here, and integrate them on the implementation branch. After the Docker regressions and Windows and Linux CI pass, fast-forward `stable` to the verified commit.

GitHub confirmed `stable` as the fork's default branch. The six-commit integration at `f8f93e2` was promoted after [Windows and Linux CI](https://github.com/kylek89/quillgon/actions/runs/46222193806) passed.

Starting revision `15936c5`. Earlier test results in the adoption review describe the upstream baseline.

- Series exposure, historical source recovery and local retrieval passed 356 Docker tests, the scale check, the novel, life-story, guide and keyboard workflows, and [Windows and Linux CI](https://github.com/kylek89/quillgon/actions/runs/46230656004). An earlier volume changed seven members to nine. The sequel retained its seven-member quotation after archive restore. Reordering the sequel as a prequel withdrew that evidence from new retrieval. Both missing original bytes and damaged extracted words were repaired without rolling back their replacement.

- Book search and bounded retrieval passed 354 Docker tests, the 96-scene scale check, three authoring workflows, the keyboard and layout workflow, and [Windows and Linux CI](https://github.com/kylek89/quillgon/actions/runs/46230063712). Exact scene titles retained direct keyboard navigation. A damaged local vector index rebuilt without changing a second book. A saved retrieval still reopened its original words after a retcon.

- Custom world materials passed 351 offline tests, all three authoring browser workflows and [Windows and Linux CI](https://github.com/kylek89/quillgon/actions/runs/46229368360). The author defined a numeric guild membership field, linked a character, reopened an earlier count after a rename and accepted a separate sidebar proposal. The verified build reached stable.

- Passage notes and authorship passed 350 Docker tests, the novel, guide and life-story browser workflows, and [Windows and Linux CI](https://github.com/kylek89/quillgon/actions/runs/46229270239). A resolved note reopened at its original words after a rewrite. The optional publication appendix retained imported, author-written and model-revised portions of the approved passage. A browser failure while choosing a range led to an exact-word selector that distinguishes repeated occurrences.

- Director discoveries and dialogue comparisons passed 349 Docker tests, all three browser workflows and [Windows and Linux CI](https://github.com/kylek89/quillgon/actions/runs/46228809333). The author requested two dossiers and one rule, accepted the first dossier, declined the second and adopted the rule independently. A test cast of 180 received distinct editable starting voices, including characters that initially drew the same combination. The release reached stable.

- Scene approval and scoped direction passed 347 Docker tests and all three browser workflows. A later-chapter experiment stayed out of the approved export until acceptance. Revising the speaker’s starting voice made the old approval stale, and opening the old experiment still showed her earlier voice. A flashback used the approved Day 2 passage and excluded Day 10, a newer working rewrite and a later conversation. [Windows and Linux CI](https://github.com/kylek89/quillgon/actions/runs/46228503682) passed all four jobs.

- Director Chat and passage direction reached stable after 345 Docker tests and all three browser workflows passed. A 7,504-word rewrite used eight bounded calls. The remaining work on Director actions covers individually reviewed dossiers and rules. [Windows and Linux CI](https://github.com/kylek89/quillgon/actions/runs/46228031401) passed all four jobs.

- Batches D and F, original source files and the citation reader. Docker passed 342 offline tests, both type checks, lint, scale and all three browser workflows. Native Windows imported real DOCX and PDF text. A restored book retained original bytes, an older highlighted excerpt, character links and independent chat pins. The guide browser also checked downloading an original after unpinning it. Replacing a research file exposed a Linux filesystem watch failure. The studio now follows the pathname after an atomic replacement. [Windows and Linux CI](https://github.com/kylek89/quillgon/actions/runs/46227543962) passed and the release reached stable.

- Grouped edit review reached stable after [Windows and Linux](https://github.com/kylek89/quillgon/actions/runs/46226982134) passed the test and browser jobs.

- The device connection release passed [all four Linux and Windows jobs](https://github.com/kylek89/quillgon/actions/runs/46226601248) and reached stable.

- Batch D, grouped edit review. Docker passed 340 offline tests, both type checks, zero-warning lint, the scale check and all three browser workflows. Chromium saved a passage proposal, accepted its group and reopened the recorded reason. After a forced process kill between writes, reopening finished both scenes together. Editing the second scene during the outage instead restored the first and preserved the author's change. A separately restored book retained accepted and rejected groups and the exact prior passage.

- Batch C, provider connections. Docker passed 336 offline tests, both type checks, zero-warning lint, the scale check and all three Chromium workflows. A loopback provider returned a temporary failure and the selected fallback was called exactly once. An authentication failure stayed on the primary. A restored book required device-local reassignment, and a native Windows test recovered a key with the current account's DPAPI. Saved and estimated costs used the assigned model and its local rates.

- [Windows and Linux CI](https://github.com/kylek89/quillgon/actions/runs/46225887483) passed the full test and browser jobs for book activity and recovery. The verified release reached stable.

- Batch C, book activity. Docker passed 334 offline tests, both type checks, zero-warning lint, the scale check and all three browser workflows. The recovery test killed the actual server after it saved the second passage, reopened the known run and finished extraction with exactly two writer calls for two scenes. A restored archive retained the completed run and its model requests. Chromium confirmed that completing a reader run leaves the question being typed on another screen in place and focused. Native Windows also passed the process-kill test.

- Windows and Linux passed all four jobs for [publication with long Windows paths](https://github.com/kylek89/quillgon/actions/runs/46225152423) and [story evidence](https://github.com/kylek89/quillgon/actions/runs/46225274495). Both releases reached the stable branch.

- Batch E, sourced beliefs and directed relationships. Docker passed 332 offline tests, both type checks, zero-warning lint and the 96-scene scale check. Chromium recorded a belief, opened its exact approved words and checked first disclosure. A later replacement preserved the conflicting earlier belief and the opposite relationship direction. A Day 4 flashback excluded the change on Day 10. New drafts, minimal rewrites and ripple revisions use the cast and viewpoint at their scene.

- Batches C and F, manuscript identity and publication. Docker passed 331 offline tests, type checks, zero-warning lint, the 96-scene scale check, and the novel, life-story and guide browser workflows. A fresh archive restore reproduced the same Markdown, DOCX, EPUB and PDF files byte for byte. Original imported bytes and independent copies retained their revision links after a working rewrite or removal. Reader questions, follow-ups and citations stopped at the selected word inside the approved scene.

- Character evolution across forks. Docker passed 328 offline tests, type checks, zero-warning lint and the updated browser workflow. A changed rhythm expired at the specified scene while a movement change persisted. A second-generation fork reopened in an empty library with the correct earlier voice and the original approved words establishing the change.

- Batch C, recovery. Docker passed 327 offline tests, both type checks and zero-warning lint. Chromium created a named point, downloaded its archive and checked integrity. A fresh library resumed an interrupted two-volume import with the same identities, sources, cover files, approved text, working text and history receipts. The recovery drill repaired a damaged immutable passage while keeping the later working draft. Automatic daily points retain the latest five per book. Named points remain available.

- Batch E, story time and character evolution. The novel timeline accepts scene and event ranges, off-page occurrences, first reader disclosure, and a separate learning scene for each character. A cited event retained its approved passage during a rewrite. A Day 4 flashback after a Day 10 chapter drew on the approved Day 2 handoff. Docker passed 326 offline tests and Chromium verified that the off-page event first appeared in the reader view at its disclosure.

- Batch C, book library. Docker passed 325 offline tests with one live test skipped, both type checks, and zero-warning lint. Chromium created a series, reviewed membership, forked a book, recovered the copy from Trash and opened it. The core tests relocated a legacy book, reopened its registry, rejected stale series previews, and preserved both an approved passage and its later working draft in the fork. A Windows UI run also exposed overlapping Git commits during a character save. Book writes now serialize per checkout, and the regression checks that three concurrent saves retain separate commit contents.

- Batch A, domain refactor. Compared route and command inventories before and after the move. All 159 original inline routes and all 32 CLI commands survived. Docker passed 322 offline tests, both type checks, zero-warning lint, and the novel, life-story and guide browser workflows.

- Batch A, upstream integration. Docker passed 322 offline tests (one live test skipped), both type checks, zero-warning lint and the 96-scene scale check. Chromium completed the novel, life-story and guide workflows. The guide flow checked a sourced lesson, a missing example, a numerical discrepancy and an author-initiated prose cleanup.

- Life-story regression. Chromium returned a scrolling result that React attempted to invoke as an effect cleanup after the first interview answer. The corrected effect passed the full Docker life-story flow, including speaker capture, dictation, chapter sign-off, publication and reopenable project files. The browser CI job now also runs this workflow.

- Batch B, evolving character dossiers. A fresh Docker build passed 292 tests with the optional live test skipped, type checking, and ESLint with zero warnings. Chromium saved height, coping response and voice rhythm, recorded a change at a scene, and reloaded the before-and-after values. The flashback regression verified two different speakers, scene-scoped dialogue and appearance, and a private fear withheld from another viewpoint. The 96-scene benchmark stayed below 8,000 estimated tokens.
- Batch A, Windows acceptance. Independent fresh Windows checkouts passed the full verification and browser jobs in [the first run](https://github.com/kylek89/quillgon/actions/runs/46220563248) and [the zero-warning run](https://github.com/kylek89/quillgon/actions/runs/46221156120). Ubuntu passed both job pairs as well.

- Batch B and the first edition feature from C. Docker passed both type checks and the expanded planner regressions. Chromium approved a passage, removed its working designation and reopened the original purpose and text from approved coverage. The integration test also changed the prose itself, reloaded the book and verified that both editions survived under the correct chapter ID.

- Batch A, hook cleanup. Docker passed ESLint with a zero-warning threshold, both type checks, 290 offline tests (one live test skipped), and the Chromium authoring flow including the encounter planner. The first [Windows and Linux CI run](https://github.com/kylek89/quillgon/actions/runs/46220563248) passed all four jobs. The second fresh Windows run is tracked on the implementation branch.

- Batch B, working-outline planner. Two Docker integration cases exercised repeated headings, an empty chapter across an act boundary, an unplaced card, a stale comparison, writer prompts, draft review after a prose change, and per-book opt-in. Type checking passed. Chromium enabled the planner, adopted the second alternative into chapter two, reloaded the book, recovered the rationale and removed the designation.

- Batch A, Docker on Windows. The studio served HTTP on loopback port 4317. Its 12-scene sample reopened at the same Git revision after replacing the container. The Linux test service passed 288 offline tests with one live test skipped, both type checks, and the 96-scene scale check (largest prompt 5,969 estimated tokens). Two Chromium runs completed the ripple workflow and an eight-scene novel through reader review. The second deliberately held the card-pick request and checked that the defaults action was disabled. The first lint run reported 23 hook warnings. Native Windows acceptance remains open.
