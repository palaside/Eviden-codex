import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { chromium } from "@playwright/test";
import { validateEvidenceTimelineRun } from "../../src/utils/evidence-timeline-run.mjs";

const [baseUrl, primaryPath, duplicatePath, evidenceDir] = process.argv.slice(2);
assert.ok(baseUrl && primaryPath && duplicatePath && evidenceDir,
  "Usage: node scripts/tests/unified-app-modules-e2e.mjs <baseUrl> <primaryImage> <exactDuplicateImage> <evidenceDir>");

const [primaryBytes, duplicateBytes] = await Promise.all([readFile(primaryPath), readFile(duplicatePath)]);
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
const primaryHash = sha256(primaryBytes);
const duplicateHash = sha256(duplicateBytes);
assert.equal(primaryHash, duplicateHash, "The duplicate fixture must be byte-identical to the primary source.");
const primaryName = path.basename(primaryPath);
const runEvidenceId = randomUUID();
const providerCalls = [];
const browserErrors = [];
const checks = {};
await mkdir(evidenceDir, { recursive: true });

const browser = await chromium.launch({ headless: true });
let page;
try {
  const context = await browser.newContext({ viewport: { width: 1600, height: 1000 }, deviceScaleFactor: 1 });
  page = await context.newPage();
  page.setDefaultTimeout(30_000);
  if (process.env.E2E_BLOCK_TYPHOON === "1") {
    await page.route("**/api/slips/typhoon", async (route) => route.fulfill({
      status: 403,
      contentType: "application/json",
      body: JSON.stringify({ success: false, message: "Typhoon blocked by this E2E authorization scope" }),
    }));
  }
  page.on("pageerror", (error) => browserErrors.push(error.message));
  page.on("response", async (response) => {
    let pathname;
    try { pathname = new URL(response.url()).pathname; } catch { return; }
    if (!/^\/api\/slips\/(extract|typhoon)$/.test(pathname)) return;
    const call = { endpoint: pathname, status: response.status(), success: false, model: null, candidate_count: null, chat_line_count: null };
    try {
      const body = await response.json();
      call.success = body?.success === true;
      call.model = body?.metadata?.model || (pathname.endsWith("/typhoon") ? "typhoon-ocr" : null);
      call.candidate_count = Array.isArray(body?.candidates) ? body.candidates.length : null;
      call.chat_line_count = Array.isArray(body?.chat_lines) ? body.chat_lines.length : null;
    } catch { /* Record only status when response is not JSON. */ }
    providerCalls.push(call);
  });

  await page.goto(baseUrl, { waitUntil: "domcontentloaded", timeout: 30_000 });
  await page.getByRole("button", { name: "CHAT (แชท)" }).click();
  await page.locator("#evidence-file-input").setInputFiles([primaryPath, duplicatePath]);
  await page.getByText(primaryName, { exact: false }).first().waitFor({ state: "visible" });
  await page.getByText(/พบ 1 กลุ่มไฟล์ที่เหมือนกันทุกไบต์/).waitFor({ state: "visible" });
  await page.screenshot({ path: path.join(evidenceDir, "01-intake-duplicate.png"), fullPage: true });
  checks.intake = { status: "PASS", mode: "CHAT", exact_duplicate_hashes_match: true, duplicate_notice_visible: true };

  const processButton = page.getByRole("button", { name: /เริ่มประมวลผลพยานหลักฐาน/ });
  await processButton.click();
  await page.getByText(/กำลังประมวลผลแบบ Cross-Matching/).waitFor({ state: "visible", timeout: 15_000 });
  await page.waitForFunction(() => {
    const button = [...document.querySelectorAll("button")].find((node) => node.textContent?.includes("เริ่มประมวลผลพยานหลักฐาน"));
    return Boolean(button && !button.disabled && !button.textContent?.includes("กำลังประมวลผล"));
  }, null, { timeout: 300_000 });

  await page.getByTestId("timeline-open").click();
  let timeline = page.getByRole("dialog", { name: /Timeline/ });
  await timeline.waitFor({ state: "visible" });
  const timelineText = await timeline.innerText();
  const runId = timelineText.match(/Run ID:\s*(run-[a-zA-Z0-9-]+)/)?.[1];
  assert.ok(runId, "The UI must show the run created by the process action.");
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
  assert.ok(persistedRun, "The Run must persist in app IndexedDB.");
  const contract = validateEvidenceTimelineRun(persistedRun);
  assert.deepEqual(contract, { ok: true, errors: [] });
  const hasFailedOcrCall = providerCalls.some((call) => call.endpoint === "/api/slips/extract" && (!call.success || call.status >= 400));
  assert.equal(persistedRun.status, hasFailedOcrCall ? "PARTIAL" : "COMPLETED",
    "Timeline must expose a partial run when any OCR page failed.");
  assert.equal(persistedRun.summary.source_count, 2);
  assert.equal(persistedRun.summary.duplicate_count, 1);
  assert.equal(persistedRun.summary.transaction_count, 1);
  assert.equal(persistedRun.summary.confirmed_count, 0, "OCR must not auto-confirm the candidate.");
  assert.equal(persistedRun.sources.find((item) => item.file_name === primaryName)?.sha256, primaryHash);
  assert.ok(providerCalls.some((call) => call.endpoint === "/api/slips/extract" && call.status === 200 && call.success),
    "The UI flow must make a successful live Gemini request.");
  checks.timeline = {
    status: "PASS", run_id: runId, run_status: persistedRun.status, stage: persistedRun.stage,
    sources: persistedRun.summary.source_count, duplicates_read_only: persistedRun.summary.duplicate_count,
    transactions: persistedRun.summary.transaction_count, confirmed: persistedRun.summary.confirmed_count,
    review_required: persistedRun.summary.review_required_count, contract_valid: contract.ok,
  };
  await page.screenshot({ path: path.join(evidenceDir, "02-timeline-run.png"), fullPage: true });
  await timeline.getByRole("button", { name: "ปิด Timeline" }).click();

  const cardLabels = [
    "1. ยอดรวมรายการที่ยืนยัน (ก่อนตรวจ Ref ซ้ำ)",
    "2. ยอดรายการของบุคคลที่เกี่ยวข้อง",
    "3. สัญญาณแชท–สลิป",
    "4. Ref ID ตรงกัน",
  ];
  const cardText = {};
  for (const label of cardLabels) {
    const heading = page.getByText(label, { exact: true });
    await heading.waitFor({ state: "visible" });
    cardText[label] = await heading.locator("xpath=../..").innerText();
  }
  checks.four_cards = { status: "PASS", visible_cards: Object.keys(cardText).length, displayed_values: cardText };
  await page.screenshot({ path: path.join(evidenceDir, "03-four-cards.png"), fullPage: true });

  await page.getByRole("button", { name: /ตารางสรุปหลักฐาน/ }).click();
  const ledgerHeading = page.getByText(/ตารางสรุปรายการทางการเงินที่ตรวจพบ \(13 คอลัมน์\)/);
  await ledgerHeading.waitFor({ state: "visible" });
  const ledgerModal = page.locator("div.glass-modal").filter({ has: ledgerHeading });
  const ledgerRows = await ledgerModal.locator("table tbody tr").allInnerTexts();
  assert.ok(ledgerRows.length > 0, "The evidence table must show app-produced record rows.");
  checks.evidence_table = { status: "PASS", heading_visible: true, rows_visible: ledgerRows.length, row_text: ledgerRows };
  await page.screenshot({ path: path.join(evidenceDir, "04-evidence-table.png"), fullPage: true });
  await ledgerModal.getByRole("button", { name: "ปิดหน้าต่าง" }).click();

  await page.getByRole("button", { name: /ตรวจสอบความเชื่อมโยง/ }).click();
  const linkageHeading = page.getByText("ข้อเสนอการเชื่อมโยงแชทกับสลิปจาก OCR", { exact: true });
  await linkageHeading.waitFor({ state: "visible" });
  const linkageModal = page.locator("div.glass-modal").filter({ has: linkageHeading });
  const linkageText = await linkageModal.innerText();
  const linkageSummary = await linkageModal.locator(".grid.grid-cols-3.gap-3 > div").first().innerText();
  const linkedCandidateCount = Number(linkageSummary.match(/(\d+) candidate/)?.[1]);
  const cardCandidateCount = Number(cardText["3. สัญญาณแชท–สลิป"].match(/(\d+) candidate/)?.[1]);
  const embeddedSlipCandidateCount = Number(linkageText.match(/พบ candidate (\d+) รายการ \(สกัดในเครื่อง\)/)?.[1] || 0);
  assert.ok(Number.isInteger(linkedCandidateCount), "Linkage modal must show its OCR corroboration candidate count.");
  assert.equal(linkedCandidateCount, cardCandidateCount, "Card 3 and the linkage candidate summary must report the same count.");
  checks.corroboration = { status: "PASS", heading_visible: true, linked_candidate_count: linkedCandidateCount, card_3_candidate_count: cardCandidateCount, embedded_slip_detection_candidate_count: embeddedSlipCandidateCount, note: "Embedded-slip detections and chat-to-slip corroboration candidates are separate counts." };
  await page.screenshot({ path: path.join(evidenceDir, "05-linkage.png"), fullPage: true });
  await linkageModal.getByRole("button", { name: "ปิดหน้าต่าง" }).click();

  const pillarViews = [
    { label: /หน้าปกแฟ้มหลักฐาน/, view: "COVER_PAGE", proof: /หน้าปก|แฟ้มพยานหลักฐาน/ },
    { label: /บัญชีคุมแฮช/, view: "HASH_MANIFEST", proof: /บัญชีคุมลายนิ้วมือดิจิทัล|SHA-256/ },
    { label: /สรุปผู้บริหาร/, view: "EXECUTIVE_SUMMARY", proof: /Executive Summary Sheet|ยอดรวมหลังตรวจรายการซ้ำ/ },
  ];
  const pillarResults = [];
  for (const pillar of pillarViews) {
    await page.getByRole("button", { name: pillar.label }).first().click();
    await page.getByText(new RegExp(`VIEW: ${pillar.view}`)).waitFor({ state: "visible" });
    const bodyText = await page.locator("body").innerText();
    assert.match(bodyText, pillar.proof, `${pillar.view} must render its app view content.`);
    pillarResults.push({ view: pillar.view, status: "PASS" });
    await page.screenshot({ path: path.join(evidenceDir, `06-${pillar.view.toLowerCase()}.png`), fullPage: true });
  }

  await page.getByRole("button", { name: /รายการกฎหมายที่อาจเกี่ยวข้อง/ }).click();
  const legalDialog = page.getByRole("dialog", { name: "รายการกฎหมายที่อาจเกี่ยวข้อง" });
  await legalDialog.waitFor({ state: "visible" });
  pillarResults.push({ view: "LEGAL_REFERENCE", status: "PASS_UI_OPENED" });
  await legalDialog.getByRole("button").first().click();

  await page.getByRole("button", { name: /รวมเล่มเอกสารประกอบหลักฐาน/ }).click();
  const masterHeading = page.getByText(/DIGITAL EVIDENCE — แฟ้มพยานหลักฐาน/);
  await masterHeading.waitFor({ state: "visible" });
  pillarResults.push({ view: "MASTER_DOSSIER_PREVIEW", status: "PASS_UI_OPENED" });
  await page.screenshot({ path: path.join(evidenceDir, "07-master-dossier-preview.png"), fullPage: true });
  const masterModal = page.locator("div.fixed.inset-0").filter({ has: masterHeading }).first();
  await masterModal.getByRole("button", { name: "✕" }).click();
  await masterHeading.waitFor({ state: "hidden" });
  checks.document_outputs = { status: "PASS_UI_OPENED", views: pillarResults };

  await page.getByTestId("timeline-open").click();
  timeline = page.getByRole("dialog", { name: /Timeline/ });
  await timeline.waitFor({ state: "visible" });
  const originalButton = timeline.getByRole("button", { name: "เปิดภาพต้นฉบับ" }).first();
  await originalButton.click();
  await timeline.waitFor({ state: "hidden" });
  await page.getByText(primaryName, { exact: false }).first().waitFor({ state: "visible" });
  checks.reversibility = { status: "PASS", timeline_source_hash: primaryHash, source_opened_in_canvas: true };
  await page.screenshot({ path: path.join(evidenceDir, "08-source-reopened.png"), fullPage: true });

  assert.deepEqual(browserErrors, [], `Browser errors: ${browserErrors.join(" | ")}`);
  const result = {
    status: "PASS",
    protocol: "Real UI E2E: intake/dedup → Gemini OCR → four cards → evidence table → linkage → document views → Timeline source",
    evidence_id: runEvidenceId,
    origin: baseUrl,
    input: { primary: { file_name: primaryName, bytes: primaryBytes.byteLength, sha256: primaryHash }, exact_duplicate: { file_name: path.basename(duplicatePath), bytes: duplicateBytes.byteLength, sha256: duplicateHash } },
    live_provider_calls: providerCalls,
    run: { run_id: runId, mode: persistedRun.mode, status: persistedRun.status, stage: persistedRun.stage, source_count: persistedRun.summary.source_count, duplicate_count: persistedRun.summary.duplicate_count, transaction_count: persistedRun.summary.transaction_count, confirmed_count: persistedRun.summary.confirmed_count, review_required_count: persistedRun.summary.review_required_count, event_kinds: [...new Set(persistedRun.events.map((event) => event.kind))] },
    modules: checks,
    browser_errors: browserErrors,
    conclusion: "These checks exercise the app's actual UI modules and persisted data. The six-agent names are test roles; this does not assert six autonomous agents exist in runtime.",
  };
  await writeFile(path.join(evidenceDir, "suite-result.json"), `${JSON.stringify(result, null, 2)}\n`);
  console.log(JSON.stringify({ evidence_id: runEvidenceId, run_id: runId, run: result.run, checks: Object.fromEntries(Object.entries(checks).map(([key, value]) => [key, value.status])), provider_calls: providerCalls.map(({ endpoint, status, success, model, candidate_count }) => ({ endpoint, status, success, model, candidate_count })), browser_error_count: browserErrors.length }, null, 2));
} catch (error) {
  if (page) await page.screenshot({ path: path.join(evidenceDir, "failure-state.png"), fullPage: true }).catch(() => {});
  await writeFile(path.join(evidenceDir, "suite-result.json"), `${JSON.stringify({ status: "FAILED", evidence_id: runEvidenceId, input: { primary: primaryName, sha256: primaryHash }, provider_calls: providerCalls, checks, error: error instanceof Error ? error.message : String(error), browser_errors: browserErrors }, null, 2)}\n`);
  throw error;
} finally {
  await browser.close();
}
