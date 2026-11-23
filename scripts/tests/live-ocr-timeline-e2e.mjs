import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { chromium } from "@playwright/test";
import { validateEvidenceTimelineRun } from "../../src/utils/evidence-timeline-run.mjs";
import { getModeProcessingNotice } from "../../src/utils/evidence-detection-pipeline.mjs";

const [baseUrl, imagePath, evidenceDir] = process.argv.slice(2);
assert.ok(baseUrl && imagePath && evidenceDir, "Usage: node scripts/tests/live-ocr-timeline-e2e.mjs <baseUrl> <imagePath> <evidenceDir>");
const bytes = await readFile(imagePath);
const sourceSha256 = createHash("sha256").update(bytes).digest("hex");
const fileName = path.basename(imagePath);
const evidenceId = randomUUID();
const providerCalls = [];
const browserErrors = [];
await mkdir(evidenceDir, { recursive: true });

const browser = await chromium.launch({ headless: true });
try {
  const context = await browser.newContext({ viewport: { width: 1600, height: 1000 }, deviceScaleFactor: 1 });
  const page = await context.newPage();
  page.setDefaultTimeout(240_000);
  page.on("pageerror", (error) => browserErrors.push(error.message));
  page.on("response", async (response) => {
    let pathname;
    try { pathname = new URL(response.url()).pathname; } catch { return; }
    if (!/^\/api\/slips\/(extract|typhoon)$/.test(pathname)) return;
    const record = { endpoint: pathname, http_status: response.status(), success: null, model: null, source_sha256: null, candidate_count: null, chat_line_count: null };
    try {
      const body = await response.json();
      record.success = body?.success === true;
      record.model = body?.metadata?.model || (pathname.endsWith("/typhoon") ? "typhoon-ocr" : null);
      record.source_sha256 = body?.metadata?.sha256 || null;
      record.candidate_count = Array.isArray(body?.candidates) ? body.candidates.length : null;
      record.chat_line_count = Array.isArray(body?.chat_lines) ? body.chat_lines.length : null;
    } catch { record.success = false; }
    providerCalls.push(record);
  });

  await page.goto(baseUrl, { waitUntil: "domcontentloaded", timeout: 30_000 });
  await page.locator("#evidence-file-input").setInputFiles(imagePath);
  await page.getByText(fileName, { exact: false }).first().waitFor({ state: "visible" });
  const modeNotice = page.getByTestId("mode-processing-notice");
  await modeNotice.waitFor({ state: "visible", timeout: 15_000 });
  const assertModeNotice = async (mode) => {
    const visibleText = await modeNotice.innerText();
    assert.ok(visibleText.includes(getModeProcessingNotice(mode)), `Expected the visible notice for ${mode}; received: ${visibleText}`);
  };
  await page.getByRole("button", { name: "CHAT (แชท)" }).click();
  await assertModeNotice("CHAT");
  await page.getByRole("button", { name: "SLIP (สลิป)" }).click();
  await assertModeNotice("SLIP");
  await page.getByRole("button", { name: "CHAT (แชท)" }).click();
  await assertModeNotice("CHAT");
  const processButton = page.getByRole("button", { name: /เริ่มประมวลผลพยานหลักฐาน/ });
  await processButton.click();
  await page.getByText(/กำลังประมวลผลแบบ Cross-Matching/).waitFor({ state: "visible", timeout: 10_000 });
  await processButton.waitFor({ state: "visible", timeout: 300_000 });
  await page.waitForFunction(() => {
    const button = [...document.querySelectorAll("button")].find((node) => node.textContent?.includes("เริ่มประมวลผลพยานหลักฐาน"));
    return Boolean(button && !button.disabled && !button.textContent?.includes("กำลังประมวลผล"));
  }, null, { timeout: 300_000 });
  await page.getByTestId("timeline-open").click();
  const dialog = page.getByRole("dialog", { name: /Timeline/ });
  await dialog.waitFor({ state: "visible" });
  await dialog.getByText(/Run ID:/).waitFor({ state: "visible" });
  const dialogText = await dialog.innerText();
  const runId = dialogText.match(/Run ID:\s*(run-[a-zA-Z0-9-]+)/)?.[1];
  assert.ok(runId, "Timeline must expose the Run ID created by processing the uploaded image.");
  assert.ok(dialogText.includes(fileName), "Timeline must link the run back to the original filename.");

  const persistedRun = await page.evaluate((targetRunId) => new Promise((resolve, reject) => {
    const request = indexedDB.open("digital-evidence-local", 1);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const database = request.result;
      const get = database.transaction("workspace", "readonly").objectStore("workspace").get(`timeline-run:${targetRunId}`);
      get.onsuccess = () => { resolve(get.result || null); database.close(); };
      get.onerror = () => { reject(get.error); database.close(); };
    };
  }), runId);
  assert.ok(persistedRun, "Timeline run must be persisted in IndexedDB under its Run ID.");
  const validation = validateEvidenceTimelineRun(persistedRun);
  assert.deepEqual(validation, { ok: true, errors: [] });
  assert.equal(persistedRun.sources[0]?.sha256, sourceSha256, "Timeline must preserve the original source SHA-256.");
  assert.ok(providerCalls.some((call) => call.endpoint === "/api/slips/extract" && call.http_status === 200 && call.success), "A successful live Gemini API response must be observed from the UI flow.");

  await page.screenshot({ path: path.join(evidenceDir, "timeline-live-ocr.png"), fullPage: true });
  const summary = {
    protocol: "Live UI E2E: upload → Gemini/OpenTyphoon OCR → Timeline",
    evidence_id: evidenceId,
    run_id: runId,
    origin: baseUrl,
    mode: "CHAT",
    input: { file_name: fileName, bytes: bytes.byteLength, sha256: sourceSha256 },
    provider_calls: providerCalls,
    timeline: {
      status: persistedRun.status,
      stage: persistedRun.stage,
      source_count: persistedRun.summary.source_count,
      duplicate_count: persistedRun.summary.duplicate_count,
      transaction_count: persistedRun.summary.transaction_count,
      confirmed_count: persistedRun.summary.confirmed_count,
      review_required_count: persistedRun.summary.review_required_count,
      event_kinds: [...new Set(persistedRun.events.map((event) => event.kind))],
      contract_valid: validation.ok,
    },
    browser_errors: browserErrors,
    assertions: {
      chat_mode_notice_visible: "PASS",
      slip_mode_notice_visible: "PASS",
      real_image_uploaded_through_ui: "PASS",
      live_gemini_response_from_ui_flow: "PASS",
      timeline_run_created_and_rendered: "PASS",
      run_persisted_in_indexeddb: "PASS",
      source_hash_round_trip: "PASS",
      timeline_contract: "PASS",
    },
    note: "provider_calls contains endpoint, HTTP status, model, hashes, and counts only; OCR payload text and credentials are intentionally omitted.",
  };
  await writeFile(path.join(evidenceDir, "e2e-result.json"), `${JSON.stringify(summary, null, 2)}\n`);
  assert.deepEqual(browserErrors, [], `browser errors: ${browserErrors.join(" | ")}`);
  await writeFile(path.join(evidenceDir, "events.jsonl"), `${JSON.stringify({ timestamp: new Date().toISOString(), event: "live_ocr_timeline_e2e_passed", evidence_id: evidenceId, run_id: runId, source_sha256: sourceSha256 })}\n`);
  console.log(JSON.stringify({ evidence_id: evidenceId, run_id: runId, input_sha256: sourceSha256, providers: providerCalls.map(({ endpoint, http_status, success, model, candidate_count, chat_line_count }) => ({ endpoint, http_status, success, model, candidate_count, chat_line_count })), timeline: summary.timeline, browser_error_count: browserErrors.length }, null, 2));
} finally {
  await browser.close();
}
