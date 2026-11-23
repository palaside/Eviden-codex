import assert from "node:assert/strict";
import { createEvidenceTimelineRun } from "../../src/utils/evidence-timeline-run.mjs";

const baseUrl = process.env.EVIDENCE_E2E_BASE_URL || "http://127.0.0.1:3472";
const runId = `run-api-e2e-${Date.now()}`;
const sha = "a".repeat(64);
const run = createEvidenceTimelineRun({
  runId,
  mode: "CHAT",
  stage: "RESULTS_PERSISTED",
  status: "COMPLETED",
  startedAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
  queue: [{
    id: "fixture-chat-1",
    processingRunId: runId,
    file: { name: "synthetic-chat-fixture.png", size: 128 },
    category: "CHAT",
    status: "done",
    meta: { sha256: sha },
    chatEvidenceLayers: [{ pageNumber: 1, layer2: [{
      text: "ช่วยโอนก่อน เดี๋ยวคืนเงิน",
      confidence: 0.99,
      bounds: { x: 10, y: 20, width: 100, height: 20 },
      sourceReferences: [{ sourceItemId: "fixture-chat-1", fileName: "synthetic-chat-fixture.png", sha256: sha, bounds: { x: 10, y: 20, width: 100, height: 20 } }],
    }] }],
    embeddedSlips: [{
      id: "fixture-transaction-1",
      sourceItemId: "fixture-chat-1",
      sourceFileName: "synthetic-chat-fixture.png",
      sourceSha256: sha,
      sourceBounds: { x: 200, y: 300, width: 250, height: 350 },
      chatPageNumber: 1,
      isConfirmed: false,
      data: { transaction: { date: "2026-11-22", time: "19:41", amount: 13500, reference_no: "SYNTHETIC-REF", note: "fixture" }, sender: { name: "ผู้โอนทดสอบ" }, receiver: { name: "ผู้รับทดสอบ" } },
    }],
  }],
});

const response = await fetch(`${baseUrl}/api/evidence-runs/${encodeURIComponent(runId)}/external-pipeline`, {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(run),
});
const result = await response.json();
assert.equal(response.status, 200, JSON.stringify(result));
assert.equal(result.run_id, runId);
assert.equal(result.implementation, "app_run_projection_plus_isolated_original_agents");
assert.equal(result.python_agents.run_id, runId);
assert.equal(result.python_agents.implementation, "original_agents_isolated_copy");
assert.deepEqual(result.python_agents.stages.map((stage) => stage.agent_id), ["agent1_vault", "agent2", "agent3", "agent4", "agent5", "agent6"]);
assert.ok(result.python_agents.stages.every((stage) => stage.run_id === runId && stage.status === "COMPLETED"));
assert.equal(result.artifacts.audit.source_count, 1);
assert.equal(result.artifacts.transactions[0].transaction_id, "fixture-transaction-1");
assert.equal(result.artifacts.chat_cues[0].status, "CANDIDATE_REVIEW_REQUIRED");
assert.equal(result.artifacts.timeline_11d[0].dimensions.dim_2_source_reference.value.sha256, sha);
assert.equal(result.artifacts.timeline_11d[0].dimensions.dim_8_law_reference.status, "NOT_ASSESSED");
console.log(JSON.stringify({ status: "PASS", endpoint: "/api/evidence-runs/[runId]/external-pipeline", run_id: result.run_id, source_count: result.artifacts.audit.source_count, transaction_count: result.artifacts.audit.transaction_count, agent_stages: result.python_agents.stages.length, timeline_event_count: result.artifacts.audit.timeline_event_count, fixture: "synthetic-only" }, null, 2));
