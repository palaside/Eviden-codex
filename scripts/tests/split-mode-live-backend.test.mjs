import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import test from "node:test";

const baseUrl = process.env.E2E_BASE_URL;
const imagePath = process.env.E2E_IMAGE_PATH;
assert.ok(baseUrl, "Set E2E_BASE_URL to the production-mode staging origin.");
assert.ok(imagePath, "Set E2E_IMAGE_PATH to one real image from the authorized For Test set.");
const source = await readFile(imagePath);
const sourceHashBefore = createHash("sha256").update(source).digest("hex");

test("production staging serves the current evidence UI", async () => {
  const response = await fetch(new URL("/", baseUrl), { redirect: "error" });
  assert.equal(response.status, 200, "staging homepage must return HTTP 200");
  assert.match(response.headers.get("content-type") || "", /text\/html/i);
  const html = await response.text();
  assert.match(html, /DIGITAL EVIDENCE/i, "expected the Digital Evidence UI shell");
});

test("real image reaches the local derived-image backend without changing its source bytes", async () => {
  const body = new FormData();
  const mimeType = /\.png$/i.test(imagePath) ? "image/png" : /\.webp$/i.test(imagePath) ? "image/webp" : "image/jpeg";
  body.append("image", new Blob([source], { type: mimeType }), imagePath.split(/[\\/]/).at(-1));
  body.append("scale", "2");
  body.append("model", "upscayl-standard-4x");

  const response = await fetch(new URL("/api/derived-image/upscayl", baseUrl), { method: "POST", body, signal: AbortSignal.timeout(60_000) });
  assert.equal(response.status, 200, "backend must return a handled outcome, including review-only fallback");
  const payload = await response.json();
  assert.equal(typeof payload.success, "boolean");
  assert.equal(payload.reviewOnly, true, "derived image must remain review-only");
  if (payload.success) {
    assert.match(payload.derivedImage || "", /^data:image\/png;base64,/);
    assert.equal(payload.metadata?.engine, "opencv-forensic-fallback", "production backend must use Python/OpenCV as the primary image engine");
    assert.match(payload.metadata?.sourceSha256 || "", /^[a-f0-9]{64}$/i);
    assert.match(payload.metadata?.derivedSha256 || "", /^[a-f0-9]{64}$/i);
  }
  else assert.ok(["unavailable", "invalid", "failed"].includes(payload.status), "backend failure must have a bounded fallback status");
  assert.equal(createHash("sha256").update(await readFile(imagePath)).digest("hex"), sourceHashBefore, "original test evidence must remain byte-identical");
});

test("production derived-image backend rejects unsupported files with a bounded contract response", async () => {
  const body = new FormData();
  body.append("image", new Blob(["not an image"], { type: "text/plain" }), "invalid.txt");
  const response = await fetch(new URL("/api/derived-image/upscayl", baseUrl), { method: "POST", body, signal: AbortSignal.timeout(10_000) });
  assert.equal(response.status, 415);
  const payload = await response.json();
  assert.deepEqual({ success: payload.success, status: payload.status, reviewOnly: payload.reviewOnly }, { success: false, status: "invalid", reviewOnly: true });
});
