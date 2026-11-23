import assert from "node:assert/strict";
import test from "node:test";
import { APP_SKILL_HOOK_REGISTRY, runAppSkillHooks } from "../app-skill-hooks.mjs";

const run = {
  schema_version: "digital-evidence.timeline-run.v1",
  run_id: "run-skill-hooks-001",
  mode: "CHAT",
  status: "COMPLETED",
  stage: "RESULTS_PERSISTED",
  started_at: "2026-11-23T10:00:00.000Z",
  updated_at: "2026-11-23T10:01:00.000Z",
  sources: [
    { evidence_id: "chat-1", file_name: "chat-1.jpg", sha256: "a".repeat(64), category: "CHAT", processing_status: "DONE", duplicate_of: null, sequence: 1, page_count: 2 },
    { evidence_id: "chat-2", file_name: "chat-2.jpg", sha256: "a".repeat(64), category: "CHAT", processing_status: "READ_ONLY_DUPLICATE", duplicate_of: "#1 chat-1.jpg", sequence: 2, page_count: 1 },
  ],
  chat_messages: [
    { message_id: "m1", source_evidence_id: "chat-1", file_name: "chat-1.jpg", source_sha256: "a".repeat(64), page_number: 1, bounds: { x: 4, y: 5, width: 80, height: 14 }, text: "ขอยืม 1000 บาท เดี๋ยวคืน", status: "EXTRACTED" },
    { message_id: "m2", source_evidence_id: "chat-1", file_name: "chat-1.jpg", source_sha256: "a".repeat(64), page_number: 2, bounds: { x: 8, y: 20, width: 90, height: 14 }, text: "ยังไม่พบเลขอ้างอิง", status: "EXTRACTED" },
  ],
  events: [
    { event_id: "ev-1", transaction_id: "tx-1", kind: "TRANSACTION_CANDIDATE", title: "รายการ 1", sequence: 1, occurred_at: "2026-11-22T19:41:00", status: "REVIEW_REQUIRED", review_status: "REVIEW_REQUIRED", fields: { amount: { value: "1000.00", status: "EXTRACTED" }, receiver_name: { value: "ผู้รับ ก", status: "EXTRACTED" }, reference_no: { value: "REF-A", status: "EXTRACTED" } }, source: { evidence_id: "chat-1", file_name: "chat-1.jpg", sha256: "a".repeat(64), page_number: 2, bounds: { x: 10, y: 30, width: 120, height: 90 }, source_kind: "EMBEDDED_SLIP_IN_CHAT" } },
    { event_id: "ev-2", transaction_id: "tx-2", kind: "TRANSACTION_CANDIDATE", title: "รายการ 2", sequence: 2, status: "REVIEW_REQUIRED", review_status: "REVIEW_REQUIRED", fields: { amount: { value: null, status: "NOT_FOUND" }, receiver_name: { value: "ผู้รับ ก", status: "EXTRACTED" }, reference_no: { value: "REF-A", status: "EXTRACTED" } }, source: { evidence_id: "chat-1", file_name: "chat-1.jpg", sha256: "a".repeat(64), page_number: 2, bounds: { x: 140, y: 30, width: 120, height: 90 }, source_kind: "EMBEDDED_SLIP_IN_CHAT" } },
  ],
  summary: { source_count: 2, duplicate_count: 1, transaction_count: 2, confirmed_count: 0, review_required_count: 2 },
};

test("invokes all 11 app skill hooks from one validated Run and preserves provenance", () => {
  const before = structuredClone(run);
  const result = runAppSkillHooks(run, { timeline11d: run.events.map((event) => ({ event_id: event.event_id, run_id: run.run_id, dimensions: {} })) });
  const bySkill = Object.fromEntries(result.invocations.map((hook) => [hook.skill_id, hook]));

  assert.equal(result.run_id, run.run_id);
  assert.equal(result.trigger, "RUN_PIPELINE_FINALIZED");
  assert.equal(result.invocations.length, 11);
  assert.equal(APP_SKILL_HOOK_REGISTRY.length, 11);
  assert.deepEqual(result.invocations.map((hook) => hook.skill_id), [
    "amlc-asset-freezing-gateway", "chronological-11d-timeline", "forensic-dedup-optimizer",
    "forensic-flow-lens", "fraud-beneficiary-network", "individual-court-indictment",
    "killer-cross-examination", "master-strip-chunk-scanner", "Per_Diem_Pattern",
    "supplementary-court-motion", "vector-chat-rag-deepdive",
  ]);
  assert.ok(result.invocations.every((hook) => hook.run_id === run.run_id && hook.output_id.startsWith(`${run.run_id}:skill:`)));
  assert.ok(result.invocations.every((hook) => hook.evidence_ids.every((id) => run.sources.some((source) => source.evidence_id === id))));
  assert.equal(bySkill["amlc-asset-freezing-gateway"].artifacts.transfer_candidates.length, 2);
  assert.equal(bySkill["chronological-11d-timeline"].artifacts.timeline_event_count, 2);
  assert.equal(bySkill["forensic-dedup-optimizer"].artifacts.exact_hash_duplicate_groups.length, 1);
  assert.equal(bySkill["forensic-flow-lens"].artifacts.lineage.length, 6);
  assert.equal(bySkill["fraud-beneficiary-network"].artifacts.edges.length, 2);
  assert.equal(bySkill["individual-court-indictment"].artifacts.output_kind, "EVIDENCE_INDEX_ONLY");
  assert.ok(bySkill["killer-cross-examination"].artifacts.review_questions.length > 0);
  assert.equal(bySkill["master-strip-chunk-scanner"].artifacts.chat_pages.length, 2);
  assert.equal(bySkill.Per_Diem_Pattern.status, "NOT_APPLICABLE");
  assert.equal(bySkill["supplementary-court-motion"].artifacts.source_count, 2);
  assert.equal(bySkill["vector-chat-rag-deepdive"].status, "PARTIAL");
  assert.deepEqual(run, before);
});

test("rejects an invalid source reference instead of dispatching skill hooks", () => {
  const invalid = structuredClone(run);
  invalid.chat_messages[0].source_evidence_id = "missing-source";
  assert.throws(() => runAppSkillHooks(invalid), /CHAT_SOURCE_0/);
});
