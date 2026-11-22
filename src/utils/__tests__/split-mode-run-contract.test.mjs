import assert from "node:assert/strict";
import test from "node:test";

const contract = await import("../split-mode-run-contract.mjs").catch(() => null);

test("split-mode runtime contract module exists before boundary assertions", () => {
  assert.ok(contract, "expected src/utils/split-mode-run-contract.mjs to implement the approved split-mode contract");
});

const shaA = "a".repeat(64);
const shaB = "b".repeat(64);

function request(mode = "CHAT") {
  return {
    schema_version: "digital-evidence.split-mode.v1",
    run_id: "run-contract-001",
    selected_mode: mode,
    engine_policy: "AUTO_GEMINI_OR_TYPHOON",
    files: [
      { evidence_id: "chat-1", file_name: "chat.png", mime_type: "image/png", sha256: shaA, width: 1000, height: 2000, duplicate_of: null },
      { evidence_id: "chat-copy", file_name: "chat-copy.png", mime_type: "image/png", sha256: shaA, width: 1000, height: 2000, duplicate_of: "chat-1" },
      { evidence_id: "chat-2", file_name: "chat-2.webp", mime_type: "image/webp", sha256: shaB, width: 900, height: 1800, duplicate_of: null },
    ],
  };
}

function output(input = request()) {
  const notFound = { value: null, status: "NOT_FOUND" };
  return {
    schema_version: input.schema_version,
    run_id: input.run_id,
    files: [
      { evidence_id: "chat-1", status: "COMPLETED", engine: "GEMINI", detection_status: "FOUND" },
      { evidence_id: "chat-copy", status: "READ_ONLY_DUPLICATE", engine: null, detection_status: "NOT_RUN" },
      { evidence_id: "chat-2", status: "COMPLETED", engine: "TYPHOON", detection_status: "NOT_FOUND" },
    ],
    duplicate_notices: [{ master_evidence_id: "chat-1", duplicate_evidence_ids: ["chat-copy"], file_names: ["chat.png", "chat-copy.png"] }],
    chat_messages: input.selected_mode === "CHAT" ? [
      { message_id: "msg-1", source_evidence_id: "chat-1", source_sha256: shaA, page_number: 1, bounds: { x: 10, y: 20, width: 180, height: 44 }, text: "พรุ่งนี้คืนเงิน", status: "EXTRACTED" },
    ] : [],
    transactions: [
      {
        transaction_id: "txn-embedded-1",
        source_kind: input.selected_mode === "CHAT" ? "EMBEDDED_SLIP_IN_CHAT" : "STANDALONE_SLIP",
        source_evidence_id: "chat-1",
        source_sha256: shaA,
        page_number: input.selected_mode === "CHAT" ? 1 : null,
        bounds: input.selected_mode === "CHAT" ? { x: 200, y: 300, width: 500, height: 700 } : { x: 0, y: 0, width: 900, height: 1200 },
        fields: {
          sender_prefix: notFound,
          sender_name: { value: "สมชาย", status: "EXTRACTED" },
          sender_bank: notFound,
          sender_account: notFound,
          receiver_prefix: notFound,
          receiver_name: { value: "น.ส.ตัวอย่าง", status: "EXTRACTED" },
          receiver_bank: notFound,
          receiver_account: notFound,
          amount: { value: "13500.00", status: "EXTRACTED" },
          datetime: notFound,
          reference_id: { value: null, status: "NOT_FOUND" },
          memo: notFound,
        },
        review_status: "REVIEW_REQUIRED",
      },
    ],
    links: [],
  };
}

if (contract) {
test("accepts a chat-mode contract with separate message and embedded-slip records", () => {
  assert.equal(contract.validateSplitModeRequest(request()).ok, true);
  assert.equal(contract.validateSplitModeResult(request(), output()).ok, true, JSON.stringify(contract.validateSplitModeResult(request(), output()).errors));
});

test("rejects mode contamination between chat messages and standalone slip runs", () => {
  const slipRequest = request("SLIP");
  const contaminated = output(slipRequest);
  contaminated.chat_messages = [{ message_id: "msg-1", source_evidence_id: "chat-1", source_sha256: shaA, page_number: 1, bounds: { x: 0, y: 0, width: 10, height: 10 }, text: "leak", status: "EXTRACTED" }];
  assert.equal(contract.validateSplitModeResult(slipRequest, contaminated).ok, false);
});

test("keeps duplicate occurrences read-only and requires a single processed representative", () => {
  const input = request();
  const valid = output(input);
  assert.equal(contract.validateSplitModeResult(input, valid).ok, true, JSON.stringify(contract.validateSplitModeResult(input, valid).errors));
  const duplicateWasProcessed = structuredClone(valid);
  duplicateWasProcessed.files[1] = { evidence_id: "chat-copy", status: "COMPLETED", engine: "GEMINI", detection_status: "FOUND" };
  assert.equal(contract.validateSplitModeResult(input, duplicateWasProcessed).ok, false);
  const missingNotice = structuredClone(valid);
  missingNotice.duplicate_notices = [];
  assert.equal(contract.validateSplitModeResult(input, missingNotice).ok, false);
});

test("rejects source bounds outside the original image and mismatched source hashes", () => {
  const input = request();
  const outOfBounds = output(input);
  outOfBounds.transactions[0].bounds = { x: 900, y: 1900, width: 200, height: 200 };
  assert.equal(contract.validateSplitModeResult(input, outOfBounds).ok, false);
  const wrongHash = output(input);
  wrongHash.transactions[0].source_sha256 = shaB;
  assert.equal(contract.validateSplitModeResult(input, wrongHash).ok, false);
});

test("represents missing fields as NOT_FOUND and blocks numeric overflow with a review fallback", () => {
  const input = request();
  const missing = output(input);
  assert.equal(contract.validateSplitModeResult(input, missing).ok, true, JSON.stringify(contract.validateSplitModeResult(input, missing).errors));
  const overflow = output(input);
  overflow.transactions[0].fields.amount = { value: "90071992547409.92", status: "EXTRACTED" };
  const intercepted = contract.validateSplitModeResult(input, overflow);
  assert.equal(intercepted.ok, false);
  assert.ok(intercepted.errors.some((error) => error.code === "AMOUNT_OVERFLOW" && error.fallback === "REVIEW_REQUIRED"));
  const lockEvent = [];
  const locked = contract.interceptSplitModeResult(input, overflow, contract.createContractEventLogger((event) => lockEvent.push(event)));
  assert.equal(locked.state, "LOCKED");
  assert.equal(locked.value, null);
  assert.equal(locked.fallback, "REVIEW_REQUIRED");
  assert.equal(lockEvent[0].outcome, "LOCKED");
});

test("emits structured, content-safe events for critical contract boundaries", () => {
  const events = [];
  const logger = contract.createContractEventLogger((event) => events.push(event));
  logger({ run_id: "run-contract-001", stage: "INTAKE_VALIDATION", outcome: "PASS", evidence_id: "chat-1" });
  assert.equal(events.length, 1);
  assert.equal(events[0].event, "split_mode.contract_boundary");
  assert.equal(events[0].run_id, "run-contract-001");
  assert.equal(Object.hasOwn(events[0], "raw_text"), false);
});
}
