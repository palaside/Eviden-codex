import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import test from "node:test";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const agentRoot = process.env.EVIDENCE_AGENT_ROOT;
const runId = "run-python-agents-001";
const sha = "b".repeat(64);
const run = {
  schema_version: "digital-evidence.timeline-run.v1",
  run_id: runId,
  mode: "CHAT",
  status: "COMPLETED",
  stage: "RESULTS_PERSISTED",
  started_at: "2026-11-23T10:00:00.000Z",
  updated_at: "2026-11-23T10:01:00.000Z",
  sources: [{ evidence_id: "e-chat-1", file_name: "chat-fixture.jpg", file_size: 1024, sha256: sha, category: "CHAT", processing_status: "DONE", duplicate_of: null, page_count: 1 }],
  chat_messages: [{ message_id: `${runId}:chat:1`, source_evidence_id: "e-chat-1", file_name: "chat-fixture.jpg", source_sha256: sha, page_number: 1, bounds: { x: 10, y: 20, width: 50, height: 12 }, text: "ขอยืมเงินก่อน แล้วจะคืนให้", status: "EXTRACTED", provenance: "raw_ocr" }],
  events: [{ event_id: `${runId}:transaction:1`, transaction_id: "tx-1", kind: "TRANSACTION_CANDIDATE", title: "ผู้รับทดสอบ", status: "REVIEW_REQUIRED", review_status: "REVIEW_REQUIRED", sequence: 1, occurred_at: "2026-11-22T19:41:00", fields: { amount: { value: "1250.00", status: "EXTRACTED" }, receiver_name: { value: "ผู้รับทดสอบ", status: "EXTRACTED" }, reference_no: { value: null, status: "NOT_FOUND" } }, source: { evidence_id: "e-chat-1", file_name: "chat-fixture.jpg", sha256: sha, page_number: 1, bounds: { x: 100, y: 200, width: 300, height: 180 }, source_kind: "EMBEDDED_SLIP_IN_CHAT" } }],
  summary: { source_count: 1, duplicate_count: 0, transaction_count: 1, confirmed_count: 0, review_required_count: 1 },
};

test("original Agent 2-6 execute against one Run in an isolated workspace", { skip: !agentRoot }, async () => {
  const sources = [
    "agent2_slip_miner.py",
    "agent3_forensic_linguistics_miner.py",
    "agent4_court_indictment_packager.py",
    "agent5_chronological_11d_timeline.py",
    "agent6_president_supreme_court.py",
  ];
  const hashesBefore = new Map();
  for (const name of sources) {
    const bytes = await readFile(path.join(agentRoot, name));
    hashesBefore.set(name, createHash("sha256").update(bytes).digest("hex"));
  }

  const runner = path.join(root, "scripts", "python-agent-runner.py");
  const child = spawnSync("python", [runner], {
    input: JSON.stringify({ run, source_images: [{ evidence_id: "e-chat-1", file_name: "chat-fixture.png", mime_type: "image/png", content_base64: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=" }] }),
    encoding: "utf8",
    timeout: 120_000,
    env: { ...process.env, EVIDENCE_AGENT_ROOT: agentRoot },
  });
  assert.equal(child.status, 0, child.stderr || child.stdout);
  const result = JSON.parse(child.stdout);
  assert.equal(result.run_id, runId);
  assert.equal(result.implementation, "original_agents_isolated_copy");
  assert.deepEqual(result.stages.map((stage) => stage.agent_id), ["agent1_vault", "agent2", "agent3", "agent4", "agent5", "agent6"]);
  assert.ok(result.stages.every((stage) => stage.run_id === runId));
  assert.ok(result.stages.every((stage) => stage.status === "COMPLETED"), JSON.stringify(result.stages));
  assert.equal(result.source_images_processed_by_agent2, 1);
  assert.equal(result.artifacts.timeline_11d.length, 1);
  assert.equal(result.artifacts.timeline_11d[0].source.evidence_id, "e-chat-1");
  assert.equal(result.artifacts.transactions[0].transaction_id, "tx-1");

  for (const name of sources) {
    const bytes = await readFile(path.join(agentRoot, name));
    assert.equal(createHash("sha256").update(bytes).digest("hex"), hashesBefore.get(name), `${name} source must remain unchanged`);
  }
});
