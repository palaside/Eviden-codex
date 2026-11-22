import assert from "node:assert/strict";
import test from "node:test";
import {
  createContractEventLogger,
  interceptSplitModeResult,
  validateSplitModeRequest,
} from "../../src/utils/split-mode-run-contract.mjs";

const SHA_A = "1".repeat(64);
const SHA_B = "2".repeat(64);
const fields = (amount = null) => ({
  sender_prefix: { value: null, status: "NOT_FOUND" },
  sender_name: { value: null, status: "NOT_FOUND" },
  sender_bank: { value: null, status: "NOT_FOUND" },
  sender_account: { value: null, status: "NOT_FOUND" },
  receiver_prefix: { value: null, status: "NOT_FOUND" },
  receiver_name: { value: null, status: "NOT_FOUND" },
  receiver_bank: { value: null, status: "NOT_FOUND" },
  receiver_account: { value: null, status: "NOT_FOUND" },
  amount: amount == null ? { value: null, status: "NOT_FOUND" } : { value: amount, status: "EXTRACTED" },
  datetime: { value: null, status: "NOT_FOUND" },
  reference_id: { value: null, status: "NOT_FOUND" },
  memo: { value: null, status: "NOT_FOUND" },
});

function makeRequest(mode, files) {
  return {
    schema_version: "digital-evidence.split-mode.v1",
    run_id: `synthetic-${mode.toLowerCase()}-run`,
    selected_mode: mode,
    engine_policy: "AUTO_GEMINI_OR_TYPHOON",
    files,
  };
}

async function runSyntheticBoundary(input) {
  const events = [];
  const log = createContractEventLogger((event) => events.push(event));
  const intake = validateSplitModeRequest(input);
  log({ run_id: input.run_id, stage: "INTAKE_VALIDATION", outcome: intake.ok ? "PASS" : "LOCKED", code: intake.errors[0]?.code });
  if (!intake.ok) return { state: "LOCKED", events, errors: intake.errors, engineCalls: [] };

  // Synthetic engine adapter: records routing decisions only; performs no network request.
  const engineCalls = [];
  const uniqueFiles = input.files.filter((file) => file.duplicate_of == null);
  const engineFor = (file) => file.mime_type === "image/webp" ? "TYPHOON" : "GEMINI";
  for (const file of uniqueFiles) engineCalls.push({ evidence_id: file.evidence_id, engine: engineFor(file) });
  log({ run_id: input.run_id, stage: "AUTO_ENGINE_ROUTING", outcome: "PASS" });

  const files = input.files.map((file) => file.duplicate_of == null
    ? { evidence_id: file.evidence_id, status: "COMPLETED", engine: engineFor(file), detection_status: "NOT_FOUND" }
    : { evidence_id: file.evidence_id, status: "READ_ONLY_DUPLICATE", engine: null, detection_status: "NOT_RUN" });
  const duplicateGroups = new Map();
  for (const file of input.files) {
    if (file.duplicate_of == null) continue;
    const group = duplicateGroups.get(file.duplicate_of) || [];
    group.push(file);
    duplicateGroups.set(file.duplicate_of, group);
  }
  const duplicateNotices = [...duplicateGroups].map(([masterId, duplicates]) => {
    const master = input.files.find((file) => file.evidence_id === masterId);
    return { master_evidence_id: masterId, duplicate_evidence_ids: duplicates.map((file) => file.evidence_id), file_names: [master.file_name, ...duplicates.map((file) => file.file_name)] };
  });

  const uniqueChatFiles = input.selected_mode === "CHAT" ? uniqueFiles : [];
  const chatMessages = uniqueChatFiles.map((file, index) => ({
    message_id: `synthetic-message-${index + 1}`,
    source_evidence_id: file.evidence_id,
    source_sha256: file.sha256,
    page_number: 1,
    bounds: { x: 4, y: 6, width: 100, height: 24 },
    text: `ข้อความจำลอง ${index + 1}`,
    status: "EXTRACTED",
  }));
  const transactionFiles = input.selected_mode === "CHAT" ? uniqueChatFiles.slice(0, 1) : uniqueFiles;
  for (const file of transactionFiles) files.find((entry) => entry.evidence_id === file.evidence_id).detection_status = "FOUND";
  const transactions = transactionFiles.map((file, index) => ({
    transaction_id: `synthetic-transaction-${index + 1}`,
    source_kind: input.selected_mode === "CHAT" ? "EMBEDDED_SLIP_IN_CHAT" : "STANDALONE_SLIP",
    source_evidence_id: file.evidence_id,
    source_sha256: file.sha256,
    page_number: input.selected_mode === "CHAT" ? 1 : null,
    bounds: input.selected_mode === "CHAT" ? { x: 200, y: 300, width: 400, height: 500 } : { x: 0, y: 0, width: file.width, height: file.height },
    fields: fields("2500.00"),
    review_status: "REVIEW_REQUIRED",
  }));
  const links = input.selected_mode === "CHAT" && chatMessages.length && transactions.length
    ? [{ message_id: chatMessages[0].message_id, transaction_id: transactions[0].transaction_id, basis: ["synthetic proximity signal"], status: "CANDIDATE" }]
    : [];
  const result = { schema_version: input.schema_version, run_id: input.run_id, files, duplicate_notices: duplicateNotices, chat_messages: chatMessages, transactions, links };
  const boundary = interceptSplitModeResult(input, result, log);
  return { ...boundary, result: boundary.value, events, engineCalls };
}

test("synthetic CHAT run keeps text and embedded slip separate and skips duplicate engine work", async () => {
  const input = makeRequest("CHAT", [
    { evidence_id: "chat-1", file_name: "chat-a.png", mime_type: "image/png", sha256: SHA_A, width: 1000, height: 2000, duplicate_of: null },
    { evidence_id: "chat-dup", file_name: "chat-a-copy.png", mime_type: "image/png", sha256: SHA_A, width: 1000, height: 2000, duplicate_of: "chat-1" },
    { evidence_id: "chat-2", file_name: "chat-b.webp", mime_type: "image/webp", sha256: SHA_B, width: 900, height: 1800, duplicate_of: null },
  ]);
  const run = await runSyntheticBoundary(input);
  assert.equal(run.state, "ACCEPTED");
  assert.deepEqual(run.engineCalls.map((call) => call.evidence_id), ["chat-1", "chat-2"]);
  assert.deepEqual(run.engineCalls.map((call) => call.engine), ["GEMINI", "TYPHOON"]);
  assert.deepEqual(run.result.duplicate_notices[0].file_names, ["chat-a.png", "chat-a-copy.png"]);
  assert.equal(run.result.files[1].status, "READ_ONLY_DUPLICATE");
  assert.equal(run.result.chat_messages.length, 2);
  assert.equal(run.result.transactions.length, 1);
  assert.equal(run.result.transactions[0].source_kind, "EMBEDDED_SLIP_IN_CHAT");
  assert.equal(run.result.links[0].status, "CANDIDATE");
  assert.deepEqual(run.events.map((event) => event.stage), ["INTAKE_VALIDATION", "AUTO_ENGINE_ROUTING", "RESULT_CONTRACT_VALIDATION"]);
});

test("synthetic SLIP run emits standalone transactions and no chat records", async () => {
  const input = makeRequest("SLIP", [
    { evidence_id: "slip-1", file_name: "transfer.png", mime_type: "image/png", sha256: SHA_A, width: 1000, height: 1600, duplicate_of: null },
  ]);
  const run = await runSyntheticBoundary(input);
  assert.equal(run.state, "ACCEPTED");
  assert.equal(run.result.chat_messages.length, 0);
  assert.equal(run.result.transactions.length, 1);
  assert.equal(run.result.transactions[0].source_kind, "STANDALONE_SLIP");
  assert.equal(run.result.transactions[0].page_number, null);
});

test("unsafe or inconsistent results lock at the boundary and preserve a NOT_FOUND fallback", async () => {
  const input = makeRequest("SLIP", [
    { evidence_id: "slip-1", file_name: "transfer.png", mime_type: "image/png", sha256: SHA_A, width: 1000, height: 1600, duplicate_of: null },
  ]);
  const run = await runSyntheticBoundary(input);
  const tampered = structuredClone(run.result);
  tampered.transactions[0].fields.amount = { value: "999999999999999999999.00", status: "EXTRACTED" };
  const boundary = interceptSplitModeResult(input, tampered);
  assert.equal(boundary.state, "LOCKED");
  assert.equal(boundary.value, null);
  assert.equal(boundary.fallback, "REVIEW_REQUIRED");
  assert.ok(boundary.errors.some((error) => error.code === "AMOUNT_OVERFLOW"));
});
