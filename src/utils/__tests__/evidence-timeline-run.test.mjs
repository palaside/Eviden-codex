import assert from "node:assert/strict";
import test from "node:test";

const timeline = await import("../evidence-timeline-run.mjs").catch(() => null);

test("creates a run record with transaction source coordinates and a stable run identity", () => {
  assert.ok(timeline, "expected the timeline run model");
  const run = timeline.createEvidenceTimelineRun({
    runId: "run-chat-001",
    mode: "CHAT",
    stage: "COMPLETED",
    status: "COMPLETED",
    startedAt: "2026-11-23T01:00:00.000Z",
    updatedAt: "2026-11-23T01:01:00.000Z",
    queue: [{
      id: "chat-evidence-1",
      processingRunId: "run-chat-001",
      file: { name: "chat.png", size: 123 },
      category: "CHAT",
      status: "done",
      meta: { sha256: "a".repeat(64) },
      enhancementArtifact: { status: "success", engine: "opencv-forensic-fallback", sourceSha256: "a".repeat(64), derivedSha256: "c".repeat(64), reviewOnly: true },
      chatSlices: ["page-1", "page-2"],
      chatEvidenceLayers: [{ pageNumber: 2, layer2: [{
        text: "โอนให้ก่อน เดี๋ยวคืนเงิน",
        confidence: 0.92,
        bounds: { x: 20, y: 30, width: 100, height: 20 },
        sourceReferences: [{
          sourceItemId: "chat-evidence-1",
          fileName: "chat.png",
          sha256: "a".repeat(64),
          bounds: { x: 120, y: 230, width: 100, height: 20 },
        }],
      }] }],
      embeddedSlips: [{
        id: "slip-candidate-1",
        sourceItemId: "chat-evidence-1",
        sourceFileName: "chat.png",
        sourceSha256: "a".repeat(64),
        sourceBounds: { x: 10, y: 20, width: 300, height: 400 },
        chatPageNumber: 2,
        isConfirmed: false,
        data: {
          transaction: { date: "2026-11-22", time: "19:41", amount: 13500, reference_no: "REF-12345", note: "คืนเงิน" },
          sender: { name: "ผู้โอน" },
          receiver: { name: "ผู้รับ" },
        },
      }],
    }],
  });

  assert.equal(run.run_id, "run-chat-001");
  assert.equal(run.status, "COMPLETED");
  assert.equal(run.sources[0].sha256, "a".repeat(64));
  assert.equal(run.sources[0].image_enhancement.engine, "opencv-forensic-fallback");
  assert.equal(run.events[0].transaction_id, "slip-candidate-1");
  assert.equal(run.events[0].source.page_number, 2);
  assert.deepEqual(run.events[0].source.bounds, { x: 10, y: 20, width: 300, height: 400 });
  assert.equal(run.events[0].fields.amount.value, "13500.00");
  assert.equal(run.events[0].review_status, "REVIEW_REQUIRED");
  assert.equal(run.chat_messages[0].text, "โอนให้ก่อน เดี๋ยวคืนเงิน");
  assert.equal(run.chat_messages[0].source_evidence_id, "chat-evidence-1");
  assert.deepEqual(run.chat_messages[0].bounds, { x: 120, y: 230, width: 100, height: 20 });
  assert.deepEqual(timeline.validateEvidenceTimelineRun(run), { ok: true, errors: [] });
  const tamperedRun = structuredClone(run);
  tamperedRun.sources[0].image_enhancement.source_sha256 = "d".repeat(64);
  assert.deepEqual(timeline.validateEvidenceTimelineRun(tamperedRun), { ok: false, errors: ["ENHANCEMENT_SOURCE_HASH_MISMATCH"] });
});

test("keeps unknown fields and duplicate files explicit without counting them as transfers", () => {
  assert.ok(timeline, "expected the timeline run model");
  const run = timeline.createEvidenceTimelineRun({
    runId: "run-slip-002",
    mode: "SLIP",
    stage: "COMPLETED",
    status: "COMPLETED",
    startedAt: "2026-11-23T01:00:00.000Z",
    updatedAt: "2026-11-23T01:01:00.000Z",
    queue: [
      { id: "slip-1", processingRunId: "run-slip-002", file: { name: "slip.jpg", size: 10 }, category: "SLIP", status: "done", meta: { sha256: "b".repeat(64) }, data: null },
      { id: "slip-dup", processingRunId: "run-slip-002", file: { name: "slip-copy.jpg", size: 10 }, category: "SLIP", status: "done", isDuplicate: true, duplicateOfRef: "#1 slip.jpg", meta: { sha256: "b".repeat(64) }, data: null },
    ],
  });

  assert.equal(run.sources.length, 2);
  assert.equal(run.summary.duplicate_count, 1);
  assert.equal(run.summary.transaction_count, 0);
  assert.equal(run.events[0].detection_status, "NOT_FOUND");
  assert.equal(run.sources[1].processing_status, "READ_ONLY_DUPLICATE");
  assert.equal(run.sources[1].duplicate_of, "#1 slip.jpg");
});

test("marks a run PARTIAL when an OCR page fails even if another page produced a candidate", () => {
  assert.equal(timeline.resolveEvidenceTimelineFinalStatus({
    queueSaved: true,
    queue: [{ status: "done", isDuplicate: false }, { status: "done", isDuplicate: true }],
    failedOcrPageCount: 1,
  }), "PARTIAL");
});

test("marks a run COMPLETED only when queue persistence and all processing stages succeed", () => {
  assert.equal(timeline.resolveEvidenceTimelineFinalStatus({
    queueSaved: true,
    queue: [{ status: "done", isDuplicate: false }],
    failedOcrPageCount: 0,
  }), "COMPLETED");
});
