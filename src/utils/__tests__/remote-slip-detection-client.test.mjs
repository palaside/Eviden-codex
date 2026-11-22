import assert from "node:assert/strict";
import test from "node:test";
import { detectSlipsWithFallback, excludeSlipTextLines } from "../remote-slip-detection-client.mjs";

const valid = { success: true, metadata: { sha256: "a".repeat(64) }, candidates: [], chat_lines: [] };

test("uses Gemini as the primary slip detector", async () => {
  const calls = [];
  const result = await detectSlipsWithFallback(new File(["image"], "chat.png", { type: "image/png" }), {
    fetchImpl: async (url) => { calls.push(url); return Response.json(valid); },
  });
  assert.deepEqual(calls, ["/api/slips/extract"]);
  assert.equal(result.provider, "Gemini");
});

test("falls back to OpenTyphoon only when Gemini fails", async () => {
  const calls = [];
  const result = await detectSlipsWithFallback(new File(["image"], "chat.png", { type: "image/png" }), {
    fetchImpl: async (url) => {
      calls.push(url);
      return url === "/api/slips/extract"
        ? Response.json({ success: false, message: "Unavailable" }, { status: 502 })
        : Response.json(valid);
    },
  });
  assert.deepEqual(calls, ["/api/slips/extract", "/api/slips/typhoon"]);
  assert.equal(result.provider, "OpenTyphoon typhoon-ocr");
});

test("does not try Typhoon when Gemini returned an invalid success contract", async () => {
  let calls = 0;
  await assert.rejects(detectSlipsWithFallback(new File(["image"], "chat.png", { type: "image/png" }), {
    fetchImpl: async () => { calls += 1; return Response.json({ success: true, metadata: {}, candidates: [{ bbox_1000: [0, 0, 2000, 2000] }] }); },
  }), /ไม่ตรงสัญญา detection/);
  assert.equal(calls, 1);
});

test("filters OCR lines inside an embedded slip while retaining surrounding chat", () => {
  const slips = [{ bbox_1000: [300, 200, 800, 700] }];
  const chatLines = [
    { text: "โอนแล้ว", bbox_1000: [400, 300, 450, 600], confidence: 0.9 },
    { text: "ช่วยโอนหน่อย", bbox_1000: [100, 100, 150, 700], confidence: 0.9 },
  ];
  assert.deepEqual(excludeSlipTextLines(chatLines, slips).map(({ text }) => text), ["ช่วยโอนหน่อย"]);
});
