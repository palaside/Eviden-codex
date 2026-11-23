# Unified Evidence Pipeline Implementation Plan

> **สถานะ:** แผนสำหรับสถาปัตยกรรมเป้าหมาย ไม่ใช่คำอธิบาย Runtime ปัจจุบัน Agent 1 คือ Vault `evidence_vault.jsonl`; Agent 2–6 คือสคริปต์ Python ที่เสนอให้ประสานผ่าน worker แยก ห้ามสื่อว่าแอปเรียกองค์ประกอบเหล่านี้แล้วจนกว่าจะมี implementation และหลักฐาน E2E จาก runtime จริง

> **For agentic workers:** REQUIRED SUB-SKILL: Use `executing-plans` to implement this plan task-by-task with checkpoints. Work only in a cloned working copy; preserve the source projects and the existing 5500/5501 URLs.

**Goal:** Make one upload and one processing action create one `case_id`/`run_id` consumed by Digital Evidence and a separate worker that uses the Vault plus Agent 2–6 scripts, with Timeline reading the same run and its source-linked results.

**Architecture:** Keep Digital Evidence as the intake/orchestrator and keep its OCR, QR, ledger, recipient summary, four cards, evidence table, and five pillars as their existing owners. Launch the external scripts in a separate worker process using the same immutable evidence manifest and the existing Vault; persist worker status/output by `run_id`. Timeline reads that run and never starts OCR or creates another run.

**Tech Stack:** Existing Next.js 16.4.6 / React 19 app, TypeScript, current IndexedDB queue persistence and Node test runner; external worker runtime is determined from the cloned source inventory before implementation. Do not add dependencies in this plan.

## Global Constraints

- Preserve source images, SHA-256, provenance, original URLs, and existing legal/evidence systems.
- Create isolated copies of source files before integration or testing; never edit originals under `[external-tools-root]` or the active Digital Evidence checkout.
- One user processing action creates one `case_id`/`run_id`; Timeline only reads that run.
- Keep Digital Evidence results, worker outputs, and human-curated artifacts separate, linked by IDs and provenance.
- Do not infer a relationship from names, hardcoded lists, or similarity alone; unknown values remain unknown and unresolved links remain reviewable.
- Do not install dependencies, change service/environment/security configuration, or introduce a database migration without a separately approved change.
- Preserve existing untracked files, especially `docs/EVIDENCE_PIPELINE_SPEC.md`, `src/types/evidence-contract.d.ts`, `scripts/export-vector-evidence-contract.py`, and `docs/fixtures/`.

---

## File and Component Map

| Path | Responsibility in the plan |
|---|---|
| `src/app/page.tsx` | Existing intake, `executeUnifiedBatch`, run ID state, Digital Evidence UI, and Timeline entry point. Integrate orchestration without rewriting the page's existing modules. |
| `src/utils/evidence-queue-persistence.ts` | Current IndexedDB persistence (`digital-evidence-local`, `workspace`, `processed-evidence-queue`). Extend only if the current run envelope can be stored compatibly; keep queue snapshot migration/version behavior explicit. |
| `src/types/evidence-contract.d.ts` | Existing dossier contract is an untracked user file. Read it as a compatibility input; do not overwrite. Add a separate versioned run contract in a new file. |
| `src/types/evidence-run-contract.ts` (new) | Typed `case_id`, `run_id`, digest, manifest, source refs, provenance, Digital Evidence result reference, worker/agent state, and versioned run envelope. |
| `src/utils/evidence-run-contract.mjs` and `src/utils/__tests__/evidence-run-contract.test.mjs` (new) | Runtime validation/normalization for persisted and worker JSON; reject invalid hashes, duplicate IDs, invalid states, and unsafe source paths without converting missing evidence into facts. |
| `src/lib/server/evidence-run-store.ts` (new) | Server-side run persistence/read boundary. First inspect existing storage options; do not introduce a new database. If no durable server-side store exists, record that as a design blocker rather than silently relying on client memory. |
| `src/lib/server/evidence-pipeline-orchestrator.ts` (new) | Create run from an intake snapshot, compute input digest, start existing Digital Evidence flow and dispatch worker once, update per-agent/run statuses, and make dispatch idempotent for the same run. |
| `src/lib/server/evidence-worker-adapter.ts` (new) | Allowlisted process boundary for the cloned external worker: JSON request/response, timeout, exit/error capture, and no import of side-effectful PDF/report generators. |
| `src/app/api/evidence-runs/route.ts` (new) | Create/dispatch one run from the validated manifest and return `case_id`/`run_id` plus initial state. |
| `src/app/api/evidence-runs/[runId]/route.ts` (new) | Read a run and its latest status/results without dispatching OCR or a worker. |
| `src/app/api/evidence-runs/[runId]/agents/[agentId]/route.ts` (new, only if worker callbacks are required) | Accept narrowly validated worker state updates; do not expose arbitrary filesystem paths or trust worker-supplied source data without validation. Prefer polling worker output if that fits the existing local service boundary. |
| `src/components/UnifiedTimelineModal.tsx` (new) | Read-only presentation of run status, Vault and Agent 2–6 processing status, evidence-backed events, provenance classes, and links to original source references. Opening/refreshing it must not create work. |
| `src/app/page.tsx` | Add the Timeline modal trigger under the existing review summary and wire it to the active `run_id`; retain existing cards/table/five pillars and their independent behavior. |
| `scripts/unified-evidence-worker.mjs` (new only if Node is the correct launch boundary) | Validate the worker invocation and run the allowlisted adapter against the cloned pipeline. Choose the actual wrapper after inspecting the copied worker entry points; never guess an Agent CLI. |
| `src/utils/__tests__/evidence-run-contract.test.mjs` (new) | Contract, idempotency, state transitions, provenance, source-reference, failure/resume, and unknown amount tests. |
| `scripts/tests/unified-evidence-pipeline-e2e.test.mjs` (new) | Local integration/e2e using synthetic or approved fixture data and a fake worker; no Gemini or external network calls. |
| `docs/superpowers/specs/2026-11-21-unified-evidence-pipeline-design.md` | Approved design. Read-only implementation reference; do not revise it as part of execution unless the user approves a spec change. |

## Implementation Tasks

### Task 1: Create and inventory isolated source copies

**Files:**
- Create working copies under `[shared-test-evidence-root]\unified-evidence-pipeline\Digital-Evidence` and `...\External-Pipeline` (or an equivalent new isolated directory if that target already exists; never overwrite it).
- Copy the shared test evidence folders from the existing `[shared-test-evidence-root]` into `...\Shared-Evidence\For-Test`; both cloned apps must reference this one read-only copy during integration tests.
- Read only the supplied compatibility materials: `[external-tools-root]\COMPATIBILITY_HANDOFF\PIPELINE_MAP.md`, `DATA_SEMANTICS.md`, `EVIDENCE_CHECK.md`, and `PROVENANCE_MAP.csv`.
- Record a source-to-copy inventory in the new working copy at `docs/integration/source-copy-manifest.md`.

- [ ] Copy the active app worktree and the external pipeline's named code/data inputs into a newly created test directory; keep `.env`, API keys, generated case data, and secrets out of the copy unless a separately approved test requires them.
- [ ] Compare source/copy file lists and SHA-256 for copied source files; write the comparison method/results in `source-copy-manifest.md`.
- [ ] Identify the Vault schema and the real Agent 2–6 entry points, arguments, runtime, output paths, side effects, and environment assumptions from the copies. Mark missing or hand-authored data explicitly.
- [ ] Confirm the cloned Digital Evidence app can run on a test port without binding to or restarting the user's 3461 service or either 5500/5501 service.
- [ ] Stop before implementation if the source copy is incomplete, the worker cannot run without modifying originals, or a required secret/configuration change is discovered; report the precise blocker.

**Acceptance:** All exploratory commands and later tests point to the isolated copy; originals and active service state are unchanged; the worker's actual launch interface and artifacts are documented from source.

### Task 2: Lock the run contract and validators

**Files:**
- Create `src/types/evidence-run-contract.ts`.
- Create `src/utils/evidence-run-contract.mjs`.
- Create `src/utils/__tests__/evidence-run-contract.test.mjs`.
- Use existing `src/types/evidence-contract.d.ts` as read-only compatibility context.

- [ ] Define `EvidenceRunEnvelope` with `schema_version`, `case_id`, `run_id`, `input_digest`, timestamps, run status, manifest entries, Digital Evidence result reference, `agent_runs`, event candidates, and provenance. Define the manifest fields from the approved spec: stable `evidence_id`, original file name/MIME, SHA-256, category, page/dimensions when known, and `duplicate_of`.
- [ ] Define exact status unions from the spec: run `queued | running | partial | completed | failed | cancelled`; Agent `blocked | queued | running | completed | partial | failed | skipped`.
- [ ] Define source references with source SHA-256, original file/page/bounds, and `linked | unverified | missing`; distinguish `raw_ocr`, `algorithmic`, `model_generated`, `human_curated`, and `unknown` provenance.
- [ ] Implement `validateEvidenceRunEnvelope(value)` to return either `{ ok: true, value }` or `{ ok: false, errors }`; require unique evidence/event/agent IDs, valid status values, and normalized SHA-256 syntax. Do not require unavailable bounds or amount to be populated.
- [ ] Implement `buildInputDigest(manifest)` as deterministic SHA-256 over a stable serialization of manifest identity/order and original hashes; duplicate upload occurrences remain represented while content duplicates point to `duplicate_of`.
- [ ] Add focused tests for valid/invalid envelopes, duplicate IDs, malformed hash, missing coordinates, amount text such as `ตามยอดสลิป`, provenance preservation, and stable digest across object-key ordering.
- [ ] Run `node --test src/utils/__tests__/evidence-run-contract.test.mjs`; first confirm the new tests fail before implementation, then pass after the minimal implementation.

**Acceptance:** Existing dossier contract remains unchanged; runtime rejects malformed state while preserving unknown values and provenance exactly.

### Task 3: Persist one run and dispatch idempotently

**Files:**
- Create `src/lib/server/evidence-run-store.ts`.
- Create `src/lib/server/evidence-pipeline-orchestrator.ts`.
- Modify `src/app/api/evidence-runs/route.ts` and create `src/app/api/evidence-runs/[runId]/route.ts`.
- Extend `src/utils/evidence-queue-persistence.ts` only if Task 1 proves that compatible client-side snapshot linking is needed; add a backward-compatibility test alongside `src/utils/__tests__/evidence-queue-persistence.test.mjs`.

- [ ] Inspect current server storage and deployment lifecycle in the isolated copy. Use an existing durable store if present. Do not store authoritative run state only in process memory because the required refresh/restart behavior would be lost; if no approved durable store exists, pause this task and present the storage choice as a blocker.
- [ ] Implement run creation from the current staged queue snapshot, preserving original file bytes/hash/name/order and associating each queue record with the new `evidence_id` without mutating its original bytes.
- [ ] Implement the orchestrator API `createEvidenceRun(input): Promise<EvidenceRunEnvelope>` and `getEvidenceRun(runId): Promise<EvidenceRunEnvelope | null>`; validate every input/output with the contract validator.
- [ ] Enforce idempotency: the single UI action creates one `run_id`; repeated HTTP submission with the same `run_id`/digest returns the existing run and does not dispatch a second worker or OCR request.
- [ ] Dispatch only after initial run state is persisted as `queued`; record dispatch failures as `failed` or `partial` with a stable error code, retaining successful Digital Evidence/worker outputs independently.
- [ ] Add API tests for create/read, invalid input, repeated dispatch, missing run, and refresh/read returning the same persisted run.
- [ ] Run targeted tests and `npm run lint -- --no-warn-ignored` from the cloned app if that command is supported by the repository's ESLint version; use `npm run lint` if the additional flag is unsupported.

**Acceptance:** A run survives page reload and server process restart using the approved existing persistence mechanism; retrying creation cannot cause duplicate OCR/worker execution.

### Task 4: Adapt the separate Vault and Agent 2–6 worker chain to the run contract

**Files:**
- Create `src/lib/server/evidence-worker-adapter.ts`.
- Create `scripts/unified-evidence-worker.mjs` only if the copied source inventory confirms Node is the right parent launcher.
- Modify only copied worker files under `For Test\unified-evidence-pipeline\External-Pipeline` that are required to accept the adapter's manifest and return structured run-scoped output.
- Add/update `docs/integration/worker-adapter-protocol.md` in the cloned workspace.

- [ ] Map actual dependencies from source, then implement the verified sequence: Vault stores the hash/text records; Agent 2 consumes relevant slip evidence; Agent 3 consumes transcript/transaction inputs; Agent 4 consumes people/transactions/Agent 3 output; Agent 5 consumes source-linked event candidates; Agent 6 consumes Agent 5 output. Preserve real source entry point names and isolate top-level scripts in child processes.
- [ ] Invoke the worker as a separate process with a JSON request containing `case_id`, `run_id`, digest, manifest and explicit artifact directory. Restrict executable/script paths to a fixed allowlist inside the cloned project; reject absolute paths supplied by request data.
- [ ] Require structured JSON responses for per-agent state/output references. Capture stdout/stderr in run-scoped logs with secrets redacted; apply a bounded timeout and retain completed-agent results on later-agent failure.
- [ ] Keep existing hardcoded/curated items such as account catalogs and prebuilt event counts tagged `human_curated`; never copy them into a new run as OCR-derived facts or auto-link them to new evidence.
- [ ] Preserve current distinction between keyword/regex search and semantic/vector search; do not relabel one as the other.
- [ ] Implement resume from the first incomplete agent using persisted state and output references; do not rerun completed OCR/agents when not required by dependencies.
- [ ] Use a fake worker test to exercise success, partial failure, timeout, invalid JSON, missing output, retry/resume and path traversal rejection. No real Google API calls.

**Acceptance:** Worker runs only from the clone, reports states against the same `run_id`, and cannot overwrite source evidence or treat curated data as newly extracted evidence.

### Task 5: Connect the one-click intake flow and Timeline reader

**Files:**
- Modify `src/app/page.tsx` around `executeUnifiedBatch` and the existing review-summary area.
- Create `src/components/UnifiedTimelineModal.tsx`.
- Create or update `src/app/api/evidence-runs/[runId]/route.ts` as read-only status endpoint.
- Add focused component/API tests under the established test locations.

- [ ] Wire the existing “เริ่มประมวลผล” action to create/activate one run and share its `case_id`/`run_id` with Digital Evidence processing and the worker dispatcher; do not add a second processing button or duplicate OCR flow.
- [ ] Keep OCR, recipient summary, four cards, evidence summary table, Legal Signal and five pillars owned by their existing code paths; worker data must not mutate those state objects.
- [ ] Add a Timeline button below “03 สรุปข้อมูลตรวจสอบ” and before the four cards, matching the approved placement. Disable or show a clear empty state if no run exists; if another run is active, display its identity rather than silently starting one.
- [ ] Make `UnifiedTimelineModal` fetch only `GET /api/evidence-runs/{runId}`. Refresh/polling may read status but must never POST, invoke Gemini, or create a new run.
- [ ] Present run status, Vault state, and Agent 2–6 statuses, then chronological event candidates grouped by evidence-backed date precision. Label evidence text, analysis, and counsel guidance separately; show provenance/status and keep unknown date/amount unknown.
- [ ] For each candidate, provide source link behavior only when source reference resolves to a safe in-clone source location; otherwise show `unverified`/`missing` and do not fabricate a link or coordinate.
- [ ] Ensure an Agent failure produces a partial result view without hiding outputs from completed agents; provide a retry/resume action only if it targets the existing `run_id` and schedules only incomplete work.
- [ ] Component tests assert opening and refreshing Timeline performs GET only and makes zero OCR/worker-start calls; test empty, queued, partial, completed and failed states.

**Acceptance:** One click starts both flows with the same run ID; Timeline can reopen the same run after reload and never starts OCR itself; all existing app modules remain independently rendered and unchanged in meaning.

### Task 6: End-to-end and regression verification in the clone

**Files:**
- Create `scripts/tests/unified-evidence-pipeline-e2e.test.mjs`.
- Update `docs/integration/source-copy-manifest.md` with test evidence and artifact paths.
- Do not edit original-project files as part of verification.

- [ ] Use only copied fixture evidence; include chat+slip pair, Part 2, unknown amount, duplicate Ref ID, other recipient, curated event, and worker failure/restart cases. Do not send evidence to Gemini or any external service.
- [ ] Drive the flow from cloned UI intake through one processing action, run persistence, fake/fixture OCR and worker adapter, Timeline GET, rendered result, and source-reference resolution.
- [ ] Assert one `case_id`/`run_id`, one manifest digest, no duplicate dispatch on refresh/retry, preservation of original SHA-256, and no event auto-link based only on name/similarity.
- [ ] Verify output distinguishes report page count from event/transfer count; Part 2 is not counted as another event; unknown amount is not totaled; missing bounds remain visibly unverified.
- [ ] Compare relevant pre/post cloned-app behavior for queue restore, OCR result state, ledger, four cards, evidence table, Legal Signal and five pillars using existing targeted tests plus the cloned UI flow.
- [ ] Run commands from the clone: `node --test src/utils/__tests__/evidence-run-contract.test.mjs scripts/tests/unified-evidence-pipeline-e2e.test.mjs src/utils/__tests__/evidence-queue-persistence.test.mjs`; then `npm run lint`; then `npm run build` (or `npm run build:enterprise` only if the staging-like verification requires that existing target).
- [ ] Launch the cloned app on a currently unused test port, verify the page and Timeline through browser UI, and record the URL/run ID/result in the manifest. Do not restart or alter the Windows service on 3461, 5500, or 5501.
- [ ] If any check fails, trace input → transform → run state → worker output → Timeline and fix the first failing layer in the clone, then rerun affected regression checks.

**Acceptance:** The cloned E2E reaches a visible Timeline result for the same run created by the one-click action and passes the relevant regression checks. Build success alone is not acceptance.

## Handoff Gates

- After Task 1, report actual worker entry points and any source-data gaps before choosing the adapter invocation.
- Before changing worker/service configuration, installing dependencies, adding persistent storage infrastructure, changing public contracts, or sending evidence to external APIs, stop for the required separate approval.
- After all tasks, report separately: implemented, checked, passed E2E, not tested, and blockers. Do not claim legal correctness or automated truth determination.
