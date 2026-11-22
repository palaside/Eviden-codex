import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import test from "node:test";
import { dirname, resolve as resolvePath } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const appRoot = resolvePath(dirname(fileURLToPath(import.meta.url)), "../../../../..");
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "next/server") return nextResolve("next/server.js", context);
    if (specifier.startsWith("@/")) {
      let target = resolvePath(appRoot, "src", specifier.slice(2));
      if (!existsSync(target)) {
        const extension = [".ts", ".mjs"].find((suffix) => existsSync(`${target}${suffix}`));
        if (extension) target += extension;
      }
      return nextResolve(pathToFileURL(target).href, context);
    }
    return nextResolve(specifier, context);
  },
});

const { POST } = await import("./route.ts");

const slip = {
  document_type: "bank_transfer_slip",
  bank: { name: "กรุงไทย", confidence: 0.9 },
  transaction: { date: "2026-11-20", time: "12:30", amount: 1500, currency: "THB", fee: 0, reference_no: "REF-1", transaction_id: null, note: null },
  sender: { name: "ผู้โอน", bank: "กรุงไทย", account_no: "xxx1" },
  receiver: { name: "ผู้รับ", bank: "กสิกรไทย", account_no: "xxx2" },
  confidence: { date: 0.9, time: 0.9, amount: 0.9, reference_no: 0.9, sender_name: 0.9, receiver_name: 0.9, sender_account: 0.9, receiver_account: 0.9 },
  raw_text: ["1500.00"],
  warnings: [],
};

function makeRequest(consent = true) {
  const form = new FormData();
  form.set("file", new File(["evidence"], "chat.png", { type: "image/png" }));
  form.set("mode", "detect");
  if (consent) form.set("externalOcrConsent", "confirmed");
  return new Request("http://localhost/api/slips/extract", {
    method: "POST",
    headers: consent ? { "x-evidence-upload-consent": "confirmed" } : {},
    body: form,
  });
}

test("requires explicit consent for Gemini batch detection before network access", async () => {
  const originalFetch = globalThis.fetch;
  const originalKey = process.env.GEMINI_API_KEY;
  let calls = 0;
  globalThis.fetch = async () => { calls += 1; throw new Error("unexpected network call"); };
  process.env.GEMINI_API_KEY = "test-key";
  try {
    const response = await POST(makeRequest(false));
    assert.equal(response.status, 400);
    assert.equal(calls, 0);
  } finally {
    globalThis.fetch = originalFetch;
    if (originalKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = originalKey;
  }
});

test("returns checked Gemini slip and chat boxes with the original upload hash", async () => {
  const originalFetch = globalThis.fetch;
  const originalKey = process.env.GEMINI_API_KEY;
  const responsePayload = {
    slips: [{ bbox_1000: [200, 100, 800, 900], visual_cues: ["สลิป"], data: slip }],
    chat_lines: [{ text: "เดี๋ยวคืน", bbox_1000: [50, 100, 100, 800], confidence: 0.85 }],
  };
  globalThis.fetch = async () => new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(responsePayload) }] } }] }));
  process.env.GEMINI_API_KEY = "test-key";
  try {
    const response = await POST(makeRequest());
    const body = await response.json();
    assert.equal(response.status, 200);
    assert.equal(body.success, true);
    assert.match(body.metadata.sha256, /^[a-f0-9]{64}$/);
    assert.deepEqual(body.candidates[0].bbox_1000, [200, 100, 800, 900]);
    assert.equal(body.chat_lines[0].text, "เดี๋ยวคืน");
  } finally {
    globalThis.fetch = originalFetch;
    if (originalKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = originalKey;
  }
});
