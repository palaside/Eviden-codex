import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { chromium } from "@playwright/test";
import { createEvidenceTimelineRun, validateEvidenceTimelineRun } from "../../src/utils/evidence-timeline-run.mjs";

const [baseUrl = "http://127.0.0.1:3472", evidenceDir = "artifacts/app-skill-hooks-ui-e2e"] = process.argv.slice(2);
const runId = `run-skill-hooks-ui-${Date.now()}`;
const sourceHash = "c".repeat(64);
const run = createEvidenceTimelineRun({
  runId,
  mode: "CHAT",
  stage: "RESULTS_PERSISTED",
  status: "COMPLETED",
  startedAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
  queue: [{
    id: "skill-hooks-evidence-1",
    file: { name: "skill-hook-fixture-chat.png", size: 1024 },
    category: "CHAT",
    status: "done",
    processingRunId: runId,
    meta: { sha256: sourceHash },
    chatEvidenceLayers: [{ pageNumber: 1, layer1: [], layer2: [{ text: "ขอยืมเงิน เดี๋ยวคืน", bounds: { x: 8, y: 12, width: 100, height: 18 } }] }],
    embeddedSlips: [{ pageNumber: 1, bounds: { x: 25, y: 60, width: 220, height: 130 } }],
    isConfirmed: false,
    data: { transaction: { amount: 1350, date: "2026-11-22", time: "19:41", reference_no: "REF-HOOK-1" }, receiver: { name: "ผู้รับทดสอบ" } },
  }],
});
assert.deepEqual(validateEvidenceTimelineRun(run), { ok: true, errors: [] });
await mkdir(evidenceDir, { recursive: true });

const browser = await chromium.launch({ headless: true });
const browserErrors = [];
try {
  const context = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
  const page = await context.newPage();
  page.setDefaultTimeout(30_000);
  page.on("pageerror", (error) => browserErrors.push(error.message));
  const response = await page.request.post(`${baseUrl}/api/evidence-runs/${encodeURIComponent(runId)}/external-pipeline`, { data: { run, source_images: [] } });
  assert.equal(response.status(), 200, await response.text());
  const pipeline = await response.json();
  assert.equal(pipeline.run_id, runId);
  assert.equal(pipeline.skill_hooks.run_id, runId);
  assert.equal(pipeline.skill_hooks.invocation_count, 11);
  run.external_pipeline = pipeline;

  await page.goto(baseUrl, { waitUntil: "domcontentloaded" });
  await page.evaluate((serializedRun) => new Promise((resolve, reject) => {
    const request = indexedDB.open("digital-evidence-local", 1);
    request.onupgradeneeded = () => { if (!request.result.objectStoreNames.contains("workspace")) request.result.createObjectStore("workspace"); };
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      const tx = db.transaction("workspace", "readwrite");
      tx.objectStore("workspace").put(serializedRun, `timeline-run:${serializedRun.run_id}`);
      tx.oncomplete = () => { db.close(); resolve(); };
      tx.onerror = () => { db.close(); reject(tx.error); };
    };
  }), run);
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.getByTestId("timeline-open").click();
  const dialog = page.getByRole("dialog", { name: /Timeline/ });
  await dialog.waitFor({ state: "visible" });
  await dialog.getByText(/ผลวิเคราะห์ต่อจาก Run นี้/).click();
  const hooksPanel = dialog.getByText("Skill Hooks ที่แอปเรียกจาก Run นี้");
  await hooksPanel.waitFor({ state: "visible" });
  await dialog.getByText("RUN_PIPELINE_FINALIZED", { exact: false }).first().waitFor({ state: "visible" });
  await dialog.getByText("11 รายการ", { exact: false }).waitFor({ state: "visible" });
  const timelineFrame = page.frameLocator('iframe[title^="MASTER SSOT Timeline"]');
  await timelineFrame.locator("#selectedRunBadge").waitFor({ state: "visible" });
  assert.ok((await timelineFrame.locator("#selectedRunBadge").innerText()).includes(runId));
  assert.equal(await timelineFrame.locator("#timelineStream .node-card").count(), 1);
  assert.ok((await timelineFrame.locator("#timelineStream").innerText()).includes("skill-hook-fixture-chat.png"));
  await dialog.getByText("forensic-flow-lens", { exact: false }).first().click();
  await dialog.getByText(/SOURCE_SUPPORTS_EVENT/).waitFor({ state: "visible" });
  assert.equal(browserErrors.length, 0, browserErrors.join("\n"));
  const screenshot = path.join(evidenceDir, "timeline-skill-hooks.png");
  await page.screenshot({ path: screenshot, fullPage: true });
  const evidence = {
    status: "PASS",
    test_kind: "production_build_browser_and_live_app_api_with_synthetic_run_fixture",
    base_url: baseUrl,
    run_id: runId,
    trigger: pipeline.skill_hooks.trigger,
    invocation_count: pipeline.skill_hooks.invocation_count,
    run_ids_match: pipeline.skill_hooks.invocations.every((hook) => hook.run_id === runId),
    python_agent_status: pipeline.python_agents?.status || "NOT_FOUND",
    python_agent_stages: (pipeline.python_agents?.stages || []).map(({ agent_id, status }) => ({ agent_id, status })),
    api_http_status: response.status(),
    timeline_viewer_run_id_match: true,
    timeline_viewer_event_count: 1,
    timeline_rendered_hooks: true,
    artifact_visible: true,
    browser_errors: browserErrors,
    screenshot,
    external_ocr_called: false,
    note: "ทดสอบการเชื่อม UI/API/worker ด้วยข้อมูล fixture; ไม่ใช่ E2E OCR ภาพจริง",
  };
  await writeFile(path.join(evidenceDir, "result.json"), `${JSON.stringify(evidence, null, 2)}\n`);
  console.log(JSON.stringify(evidence, null, 2));
} catch (error) {
  await writeFile(path.join(evidenceDir, "result.json"), `${JSON.stringify({ status: "FAILED", run_id: runId, browser_errors: browserErrors, error: error instanceof Error ? error.message : String(error) }, null, 2)}\n`);
  throw error;
} finally {
  await browser.close();
}
