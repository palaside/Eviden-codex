import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { chromium } from "@playwright/test";
import { createEvidenceTimelineRun, validateEvidenceTimelineRun } from "../../src/utils/evidence-timeline-run.mjs";

const [baseUrl = "http://127.0.0.1:3472", evidenceDir = "artifacts/shared-document-run-e2e"] = process.argv.slice(2);
const runId = `run-shared-docs-${Date.now()}`;
const sourceId = "fixture-slip-source";
const sha256 = createHash("sha256").update("shared-run-e2e-fixture").digest("hex");
const run = createEvidenceTimelineRun({
  runId,
  mode: "SLIP",
  stage: "COMPLETE",
  status: "COMPLETED",
  startedAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
  queue: [{
    id: sourceId,
    file: { name: "shared-run-fixture-slip.png", size: 2048 },
    category: "SLIP",
    status: "done",
    processingRunId: runId,
    meta: { sha256 },
    isConfirmed: true,
    data: {
      transaction: { date: "2026-11-23", time: "10:15", amount: 1250, reference_no: "REF-SHARED-001", note: "fixture memo" },
      sender: { name: "ผู้โอนทดสอบ", bank: "ธนาคารทดสอบ", account_no: "111-1-11111-1" },
      receiver: { name: "ผู้รับทดสอบ", bank: "ธนาคารตัวอย่าง", account_no: "222-2-22222-2" },
    },
  }],
});
assert.deepEqual(validateEvidenceTimelineRun(run), { ok: true, errors: [] });
await mkdir(evidenceDir, { recursive: true });

const browser = await chromium.launch({ headless: true });
const checks = [];
const browserErrors = [];
let page;
try {
  const context = await browser.newContext({ viewport: { width: 1600, height: 1000 }, deviceScaleFactor: 1 });
  page = await context.newPage();
  page.setDefaultTimeout(20_000);
  page.on("pageerror", (error) => browserErrors.push(error.message));
  await page.goto(baseUrl, { waitUntil: "domcontentloaded" });
  await page.evaluate((serializedRun) => new Promise((resolve, reject) => {
    const request = indexedDB.open("digital-evidence-local", 1);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains("workspace")) request.result.createObjectStore("workspace");
    };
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
  await page.getByTestId("timeline-open").waitFor({ state: "visible" });

  const readRunFromVisibleView = async (label, open, dialog = false) => {
    await open();
    if (dialog) await page.getByRole("dialog", { name: dialog }).waitFor({ state: "visible" });
    const text = await page.locator("body").innerText();
    assert.ok(text.includes(runId), `${label} must show the selected Run ID ${runId}`);
    checks.push({ view: label, run_id: runId, status: "PASS" });
    await page.screenshot({ path: path.join(evidenceDir, `${String(checks.length).padStart(2, "0")}-${label.toLowerCase().replaceAll(/[^a-z0-9]+/g, "-")}.png`), fullPage: true });
    return text;
  };

  await readRunFromVisibleView("timeline", async () => {
    await page.getByTestId("timeline-open").click();
    await page.getByRole("dialog", { name: /Timeline/ }).waitFor({ state: "visible" });
  }, /Timeline/);
  const timeline = page.getByRole("dialog", { name: /Timeline/ });
  const timelineFrame = page.frameLocator('iframe[title^="MASTER SSOT Timeline"]');
  await timelineFrame.locator("#tabModePage").waitFor({ state: "visible" });
  await timelineFrame.locator("#tabModeAll").waitFor({ state: "visible" });
  await timelineFrame.locator(".controls-bar").waitFor({ state: "visible" });
  await timelineFrame.locator("#digital-evidence-run-view").waitFor({ state: "detached" });
  const timelineProjection = await timelineFrame.locator("#timelineStream").innerText();
  assert.ok((await timelineFrame.locator("#selectedRunBadge").innerText()).includes(runId));
  assert.equal(await timelineFrame.locator("#timelineStream .node-card").count(), 1, "The original SSOT timeline UI must display this Run's node, not its static 577-node dataset.");
  assert.ok(timelineProjection.includes("shared-run-fixture-slip.png"), "The original timeline node must come from the selected Run.");
  assert.match(await timelineFrame.locator("#pageInfoLabel").innerText(), /หน้า 1 \/ 1 \(โหนด 1 - 1 จาก 1\)/, "The baseline pagination controls must be recalculated from the selected Run nodes.");
  await timelineFrame.getByRole("button", { name: /รอตรวจทาน \(0\)/ }).click();
  assert.equal(await timelineFrame.locator("#timelineStream .node-card:visible").count(), 0, "The original filter controls must filter Run-projected nodes.");
  assert.equal(await timelineFrame.locator("#pageInfoLabel").innerText(), "ไม่พบโหนดที่ตรงเงื่อนไข");
  await timelineFrame.getByRole("button", { name: /ดูทั้งหมด \(1\)/ }).click();
  assert.equal(await timelineFrame.locator("#timelineStream .node-card:visible").count(), 1);
  await timelineFrame.locator("#searchBox").fill("shared-run-fixture-slip.png");
  assert.equal(await timelineFrame.locator("#timelineStream .node-card:visible").count(), 1, "Search must use the current Run nodes.");
  await timelineFrame.locator("#searchBox").fill("");
  assert.match(timelineProjection, /ผู้รับทดสอบ/);
  assert.match(timelineProjection, /1,250\.00|1250\.00/);
  await timeline.getByRole("button", { name: "ปิด Timeline" }).click();

  const documentViews = [
    { label: "cover-page", button: /หน้าปกแฟ้มหลักฐาน/, view: "COVER_PAGE" },
    { label: "hash-manifest", button: /บัญชีคุมแฮช/, view: "HASH_MANIFEST" },
    { label: "executive-summary", button: /สรุปผู้บริหาร/, view: "EXECUTIVE_SUMMARY" },
  ];
  for (const item of documentViews) {
    await page.getByRole("button", { name: item.button }).first().click();
    await page.getByText(`VIEW: ${item.view}`, { exact: true }).waitFor({ state: "visible" });
    const viewText = await readRunFromVisibleView(item.label, async () => {});
    if (item.label === "cover-page") {
      assert.match(viewText, /ผู้รับทดสอบ/);
      assert.match(viewText, /1,250\.00/);
    } else if (item.label === "hash-manifest") {
      assert.ok(viewText.includes("shared-run-fixture-slip.png"), "Hash manifest must list a source from the selected Run");
    } else if (item.label === "executive-summary") {
      assert.match(viewText, /ผู้รับทดสอบ/);
      assert.match(viewText, /1,250\.00/);
    }
  }

  await page.getByRole("button", { name: /รายการกฎหมายที่อาจเกี่ยวข้อง/ }).click();
  const legalDialog = page.getByRole("dialog", { name: "รายการกฎหมายที่อาจเกี่ยวข้อง" });
  await legalDialog.waitFor({ state: "visible" });
  assert.ok((await legalDialog.innerText()).includes(runId), "Legal reference view must identify the same Run");
  checks.push({ view: "legal-references", run_id: runId, status: "PASS" });
  await page.screenshot({ path: path.join(evidenceDir, "05-legal-references.png"), fullPage: true });
  await legalDialog.getByRole("button").first().click();

  await page.getByRole("button", { name: /รวมเล่มเอกสารประกอบหลักฐาน/ }).click();
  const masterHeading = page.getByText(/DIGITAL EVIDENCE — แฟ้มพยานหลักฐาน/);
  await masterHeading.waitFor({ state: "visible" });
  const masterModal = page.locator("div.fixed.inset-0").filter({ has: masterHeading }).first();
  const masterText = await masterModal.innerText();
  assert.ok(masterText.includes(runId), "Master dossier view must identify the same Run");
  assert.match(masterText, /ผู้รับทดสอบ/);
  assert.match(masterText, /1,250\.00|1250\.00/);
  checks.push({ view: "master-dossier", run_id: runId, status: "PASS" });
  await page.screenshot({ path: path.join(evidenceDir, "06-master-dossier.png"), fullPage: true });

  assert.deepEqual(browserErrors, []);
  assert.equal(new Set(checks.map((check) => check.run_id)).size, 1);
  const result = { status: "PASS", base_url: baseUrl, run_id: runId, contract_valid: true, checks, browser_errors: browserErrors, note: "Synthetic persisted Run fixture; no OCR provider request was made." };
  await writeFile(path.join(evidenceDir, "result.json"), `${JSON.stringify(result, null, 2)}\n`);
  console.log(JSON.stringify(result, null, 2));
} catch (error) {
  await page?.screenshot({ path: path.join(evidenceDir, "failure-state.png"), fullPage: true }).catch(() => {});
  const frames = await Promise.all((page?.frames() || []).map(async (frame) => ({
    url: frame.url(),
    body_text: await frame.locator("body").innerText().catch(() => ""),
    run_panel: await frame.locator("#digital-evidence-run-view").count().catch(() => -1),
    projection_debug: await frame.evaluate(() => ({
      refresh: typeof window.refreshMasterSsotRunProjection,
      cards: typeof allCards === "undefined" ? "undefined" : allCards.length,
      filtered: typeof filteredIndices === "undefined" ? "undefined" : filteredIndices.length,
      page_label: document.getElementById("pageInfoLabel")?.innerText || null,
    })).catch(() => null),
  })));
  await writeFile(path.join(evidenceDir, "result.json"), `${JSON.stringify({ status: "FAILED", run_id: runId, checks, error: error instanceof Error ? error.message : String(error), browser_errors: browserErrors, frames }, null, 2)}\n`);
  throw error;
} finally {
  await browser.close();
}
