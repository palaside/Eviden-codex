import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { chromium } from "@playwright/test";
import { validateEvidenceTimelineRun } from "../../src/utils/evidence-timeline-run.mjs";

const [baseUrl, imagePath, evidenceDir] = process.argv.slice(2);
assert.ok(baseUrl && imagePath && evidenceDir, "Usage: node scripts/tests/unified-timeline-e2e.mjs <baseUrl> <imagePath> <evidenceDir>");
const sourceBytes = await readFile(imagePath);
const sourceSha256 = createHash("sha256").update(sourceBytes).digest("hex");
const evidenceId = randomUUID();
const events = [];
const log = (event, details = {}) => events.push({ timestamp: new Date().toISOString(), evidence_id: evidenceId, event, ...details });
await mkdir(evidenceDir, { recursive: true });

const browser = await chromium.launch({ headless: true });
try {
  const context = await browser.newContext({ viewport: { width: 1600, height: 1000 }, deviceScaleFactor: 1 });
  const page = await context.newPage();
  page.setDefaultTimeout(180_000);
  const consoleErrors = [];
  const requestedPaths = [];
  page.on("pageerror", (error) => consoleErrors.push(error.message));
  page.on("request", (request) => {
    try { requestedPaths.push(new URL(request.url()).pathname); } catch { /* Ignore non-URL browser requests. */ }
  });
  await page.goto(baseUrl, { waitUntil: "domcontentloaded", timeout: 30_000 });
  await page.getByRole("button", { name: "CHAT (แชท)" }).click();
  log("mode_selected", { mode: "CHAT" });

  await page.locator("#evidence-file-input").setInputFiles(imagePath);
  await page.getByText(path.basename(imagePath), { exact: false }).first().waitFor({ state: "visible" });
  log("real_evidence_uploaded", { file_name: path.basename(imagePath), bytes: sourceBytes.byteLength, source_sha256: sourceSha256 });

  const start = page.getByRole("button", { name: /เริ่มประมวลผลพยานหลักฐาน/ });
  await start.click();
  await page.getByRole("button", { name: /เริ่มประมวลผลพยานหลักฐาน/ }).waitFor({ state: "visible" });
  await page.getByTestId("timeline-open").waitFor({ state: "visible" });
  const requestCountBeforeTimelineOpen = requestedPaths.length;
  await page.getByTestId("timeline-open").click();
  const dialog = page.getByRole("dialog", { name: /Timeline/ });
  await dialog.waitFor({ state: "visible" });
  await dialog.getByText(/Run ID:/).waitFor({ state: "visible" });
  const dialogText = await dialog.innerText();
  const runId = dialogText.match(/Run ID:\s*(run-[a-zA-Z0-9-]+)/)?.[1];
  assert.ok(runId, "Timeline must render the run_id created by the app processing action.");
  assert.ok(dialogText.includes(path.basename(imagePath)), "Timeline must show the original evidence filename.");
  const statusText = dialogText.includes("ประมวลผลเสร็จ") ? "COMPLETED" : dialogText.includes("เสร็จบางส่วน") ? "PARTIAL" : dialogText.includes("กำลังประมวลผล") ? "RUNNING" : "UNKNOWN";
  assert.ok(["COMPLETED", "PARTIAL"].includes(statusText), `expected persisted terminal run status; got ${statusText}`);
  const requestsFromTimelineOpen = requestedPaths.slice(requestCountBeforeTimelineOpen);
  assert.equal(requestsFromTimelineOpen.some((pathname) => /^\/api\/slips\/(extract|typhoon|slipvision)$/.test(pathname)), false, "opening Timeline must not invoke OCR APIs");
  log("timeline_opened_after_processing", { run_id: runId, status: statusText });

  const persistedRun = await page.evaluate(async (targetRunId) => new Promise((resolve, reject) => {
    const request = indexedDB.open("digital-evidence-local", 1);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const database = request.result;
      const get = database.transaction("workspace", "readonly").objectStore("workspace").get(`timeline-run:${targetRunId}`);
      get.onsuccess = () => { resolve(get.result || null); database.close(); };
      get.onerror = () => { reject(get.error); database.close(); };
    };
  }), runId);
  assert.ok(persistedRun, "Timeline run must exist in IndexedDB under its run ID.");
  assert.deepEqual(validateEvidenceTimelineRun(persistedRun), { ok: true, errors: [] });
  assert.equal(persistedRun.sources[0].sha256, sourceSha256);
  assert.equal(persistedRun.sources[0].image_enhancement?.engine, "opencv-forensic-fallback", "the actual app run must record Python/OpenCV as its image-enhancement engine");
  assert.equal(persistedRun.sources[0].image_enhancement?.review_only, true);
  assert.ok(dialogText.includes("opencv-forensic-fallback"), "Timeline must show the engine recorded for the evidence source.");
  log("indexeddb_run_contract_validated", { run_id: runId, source_sha256: persistedRun.sources[0].sha256, sources: persistedRun.summary.source_count, transactions: persistedRun.summary.transaction_count });

  await page.reload({ waitUntil: "domcontentloaded" });
  await page.getByTestId("timeline-open").waitFor({ state: "visible" });
  await page.getByTestId("timeline-open").click();
  const reopenedDialog = page.getByRole("dialog", { name: /Timeline/ });
  await reopenedDialog.waitFor({ state: "visible" });
  await reopenedDialog.getByText(runId, { exact: false }).waitFor({ state: "visible" });
  assert.ok((await reopenedDialog.innerText()).includes(path.basename(imagePath)), "reloaded Timeline must reopen the same source-linked run.");
  log("same_run_reopened_after_page_reload", { run_id: runId });
  await page.screenshot({ path: path.join(evidenceDir, "timeline-after-reload.png"), fullPage: true });

  const openSource = reopenedDialog.getByRole("button", { name: "เปิดภาพต้นฉบับ" }).first();
  await openSource.click();
  await reopenedDialog.waitFor({ state: "hidden" });
  assert.ok((await page.locator("body").innerText()).includes(path.basename(imagePath)), "open-source action must return to the source item in the app.");
  log("source_reference_opened_in_evidence_canvas", { run_id: runId, file_name: path.basename(imagePath) });
  await page.screenshot({ path: path.join(evidenceDir, "source-reopened.png"), fullPage: true });

  assert.deepEqual(consoleErrors, [], `browser errors: ${consoleErrors.join(" | ")}`);
  assert.equal(createHash("sha256").update(await readFile(imagePath)).digest("hex"), sourceSha256, "the source image must remain unchanged after UI processing");
  const summary = {
    protocol: "Data-Driven Workflow E2E → Timeline",
    evidence_id: evidenceId,
    run_id: runId,
    origin: baseUrl,
    mode: "CHAT",
    input: { file_name: path.basename(imagePath), bytes: sourceBytes.byteLength, sha256: sourceSha256 },
    app_run: { status: persistedRun.status, stage: persistedRun.stage, source_count: persistedRun.summary.source_count, duplicate_count: persistedRun.summary.duplicate_count, transaction_count: persistedRun.summary.transaction_count, image_engine: persistedRun.sources[0].image_enhancement.engine, image_engine_status: persistedRun.sources[0].image_enhancement.status, events: persistedRun.events },
    assertions: { actual_ui_upload: "PASS", one_click_process_to_run: "PASS", indexeddb_persistence: "PASS", timeline_after_reload_same_run: "PASS", source_reference_opens_canvas: "PASS", timeline_open_did_not_call_ocr: "PASS", python_opencv_engine_recorded: "PASS", source_hash_unchanged: "PASS", contract_validation: "PASS", browser_errors: consoleErrors.length },
    note: "This E2E uses the app's local CHAT workflow and local processing path; no Gemini/Typhoon request is made.",
  };
  await writeFile(path.join(evidenceDir, "e2e-result.json"), `${JSON.stringify(summary, null, 2)}\n`);
  await writeFile(path.join(evidenceDir, "events.jsonl"), `${events.map((entry) => JSON.stringify(entry)).join("\n")}\n`);
  console.log(JSON.stringify({ evidence_id: evidenceId, run_id: runId, status: persistedRun.status, summary: summary.assertions }, null, 2));
} finally {
  await browser.close();
}
