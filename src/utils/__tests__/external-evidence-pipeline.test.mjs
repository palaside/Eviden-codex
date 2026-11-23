import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";
import test from "node:test";
import { runExternalEvidencePipelineReplacement, validateExternalPipelineInput } from "../external-evidence-pipeline.mjs";

const runId = "run-integration-001";
const sha = "a".repeat(64);
const fixture = {
  schema_version: "digital-evidence.timeline-run.v1",
  run_id: runId,
  mode: "CHAT",
  status: "COMPLETED",
  stage: "RESULTS_PERSISTED",
  started_at: "2026-11-23T10:00:00.000Z",
  updated_at: "2026-11-23T10:01:00.000Z",
  sources: [{ evidence_id: "e1", file_name: "chat.png", sha256: sha, category: "CHAT", duplicate_of: null, processing_status: "DONE" }],
  chat_messages: [{ message_id: `${runId}:chat:e1:1:1`, source_evidence_id: "e1", file_name: "chat.png", source_sha256: sha, page_number: 1, bounds: { x: 1, y: 2, width: 3, height: 4 }, text: "ช่วยโอนก่อน เดี๋ยวคืนเงิน", status: "EXTRACTED", provenance: "raw_ocr" }],
  events: [{ event_id: `${runId}:transaction:t1`, transaction_id: "t1", kind: "TRANSACTION_CANDIDATE", title: "รายการโอน", status: "REVIEW_REQUIRED", review_status: "REVIEW_REQUIRED", occurred_at: "2026-11-22T19:41", fields: { amount: { value: "13500.00", status: "EXTRACTED" }, receiver_name: { value: "ผู้รับทดสอบ", status: "EXTRACTED" } }, source: { evidence_id: "e1", file_name: "chat.png", sha256: sha, page_number: 1, bounds: { x: 4, y: 5, width: 6, height: 7 }, source_kind: "EMBEDDED_SLIP_IN_CHAT" } }],
  summary: { source_count: 1, duplicate_count: 0, transaction_count: 1, confirmed_count: 0, review_required_count: 1 },
};

test("replacement pipeline carries one run id, source hash, OCR provenance, and review-only chat-slip candidate", () => {
  assert.deepEqual(validateExternalPipelineInput(fixture), { ok: true, errors: [] });
  const result = runExternalEvidencePipelineReplacement(fixture);
  assert.equal(result.run_id, runId);
  assert.equal(result.implementation, "new_replacement_not_original_agents");
  assert.equal(result.artifacts.vault_records[0].sha256, sha);
  assert.equal(result.artifacts.vault_records[0].text, "ช่วยโอนก่อน เดี๋ยวคืนเงิน");
  assert.equal(result.artifacts.transactions[0].transaction_id, "t1");
  assert.equal(result.artifacts.chat_cues[0].status, "CANDIDATE_REVIEW_REQUIRED");
  assert.equal(result.artifacts.timeline_11d[0].dimensions.dim_8_law_reference.status, "NOT_ASSESSED");
  assert.equal(result.artifacts.audit.provenance_complete, true);
});

test("replacement pipeline leaves an absent hash explicit and marks the run partial", () => {
  const withoutHash = structuredClone(fixture);
  withoutHash.sources[0].sha256 = null;
  const result = runExternalEvidencePipelineReplacement(withoutHash);
  assert.equal(result.status, "PARTIAL");
  assert.deepEqual(result.artifacts.audit.missing_hash_evidence_ids, ["e1"]);
  assert.equal(result.artifacts.vault_records[0].sha256, null);
});

test("separate worker process returns results for the same app run", () => {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
  const worker = path.join(root, "scripts", "external-evidence-pipeline-worker.mjs");
  const child = spawnSync(process.execPath, [worker], { input: JSON.stringify(fixture), encoding: "utf8", timeout: 10_000 });
  assert.equal(child.status, 0, child.stderr);
  const result = JSON.parse(child.stdout);
  assert.equal(result.run_id, runId);
  assert.equal(result.artifacts.timeline_11d.length, 1);
  assert.equal(result.skill_hooks.run_id, runId);
  assert.equal(result.skill_hooks.invocation_count, 11);
  assert.ok(result.skill_hooks.invocations.every((hook) => hook.run_id === runId && hook.trigger === "RUN_PIPELINE_FINALIZED"));
});
