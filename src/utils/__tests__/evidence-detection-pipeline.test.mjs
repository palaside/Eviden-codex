import assert from "node:assert/strict";
import test from "node:test";
import { classifyUniqueEvidenceItems, getModeProcessingNotice } from "../evidence-detection-pipeline.mjs";

test("processing notice describes automatic CHAT extraction and slip detection", () => {
  assert.match(getModeProcessingNotice("CHAT"), /โหมดแชท.*Gemini.*OpenTyphoon/);
  assert.doesNotMatch(getModeProcessingNotice("CHAT"), /ปิดการตรวจสลิปอัตโนมัติ/);
});

test("processing notice describes standalone SLIP extraction without chat mixing", () => {
  const notice = getModeProcessingNotice("SLIP");
  assert.match(notice, /โหมดสลิป.*Gemini.*OpenTyphoon/);
  assert.doesNotMatch(notice, /ข้อความแชท/);
});

test("rechecks filename-classified slips with image signals and skips exact duplicates", async () => {
  const slipNamedChat = { id: "chat-named-slip", category: "SLIP", file: { name: "slip-proof.jpg" } };
  const duplicate = { id: "duplicate", category: "SLIP", isDuplicate: true, file: { name: "copy.jpg" } };
  const calls = [];

  const results = await classifyUniqueEvidenceItems([slipNamedChat, duplicate], async (file) => {
    calls.push(file.name);
    return { category: "CHAT", type: "TYPE_CHAT" };
  });

  assert.deepEqual(calls, ["slip-proof.jpg"]);
  assert.deepEqual(results, [["chat-named-slip", { category: "CHAT", type: "TYPE_CHAT" }]]);
});

test("selected CHAT mode routes every unique source to chat even when image detection suggests a standalone slip", async () => {
  const calls = [];
  const results = await classifyUniqueEvidenceItems([
    { id: "chat-1", file: { name: "chat-1.jpg" } },
    { id: "chat-2", file: { name: "chat-2.jpg" } },
    { id: "chat-duplicate", isDuplicate: true, file: { name: "chat-1-copy.jpg" } },
  ], async (file) => {
    calls.push(file.name);
    return { category: "SLIP", type: "TYPE_SLIP_SOLO", confidence: 0.99 };
  }, "CHAT");

  assert.deepEqual(calls, ["chat-1.jpg", "chat-2.jpg"]);
  assert.deepEqual(results.map(([id, detection]) => [id, detection.category]), [["chat-1", "CHAT"], ["chat-2", "CHAT"]]);
});

test("selected SLIP mode routes every unique source to slip even when image detection suggests chat", async () => {
  const results = await classifyUniqueEvidenceItems([
    { id: "slip-1", file: { name: "slip-1.jpg" } },
    { id: "slip-2", file: { name: "slip-2.jpg" } },
  ], async () => ({ category: "CHAT", type: "TYPE_CHAT", confidence: 0.9 }), "SLIP");

  assert.deepEqual(results.map(([id, detection]) => [id, detection.category]), [["slip-1", "SLIP"], ["slip-2", "SLIP"]]);
});
