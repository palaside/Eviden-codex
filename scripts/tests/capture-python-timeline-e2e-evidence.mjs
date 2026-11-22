import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { chromium } from "@playwright/test";

const [baseUrl, imagePath, evidenceDir] = process.argv.slice(2);
assert.ok(baseUrl && imagePath && evidenceDir, "Usage: node capture-python-timeline-e2e-evidence.mjs <baseUrl> <imagePath> <evidenceDir>");
const source = await readFile(imagePath);
const sourceSha256 = createHash("sha256").update(source).digest("hex");
const runId = randomUUID();
const events = [];
const record = (event, details = {}) => events.push({ at: new Date().toISOString(), run_id: runId, event, ...details });
await mkdir(evidenceDir, { recursive: true });

const contractTests = spawnSync(process.execPath, ["--test", "src/utils/__tests__/split-mode-run-contract.test.mjs", "scripts/tests/split-mode-e2e-contract.test.mjs"], { encoding: "utf8" });
const contractOutput = `${contractTests.stdout ?? ""}${contractTests.stderr ?? ""}`;
const contractSummary = contractOutput.match(/ℹ tests (\d+)[\s\S]*?ℹ pass (\d+)[\s\S]*?ℹ fail (\d+)/);
assert.equal(contractTests.status, 0, "split-mode contract fixture tests must pass");
assert.ok(contractSummary && contractSummary[1] === contractSummary[2] && contractSummary[3] === "0", "expected all split-mode contract fixture tests to pass");
await writeFile(path.join(evidenceDir, "contract-tests.txt"), contractOutput);
record("split_mode_contract_fixtures_validated", { status: "PASS", total: Number(contractSummary[1]), passed: Number(contractSummary[2]), failed: Number(contractSummary[3]), source: "synthetic fixtures and boundary tests" });

const home = await fetch(new URL("/", baseUrl));
assert.equal(home.status, 200);
const html = await home.text();
assert.match(html, /DIGITAL EVIDENCE/i);
record("ui_shell_loaded", { status: home.status, bytes: Buffer.byteLength(html) });

const form = new FormData();
const mime = /\.png$/i.test(imagePath) ? "image/png" : /\.webp$/i.test(imagePath) ? "image/webp" : "image/jpeg";
form.append("image", new Blob([source], { type: mime }), path.basename(imagePath));
form.append("scale", "2");
form.append("model", "upscayl-standard-4x");
const started = performance.now();
const derivedResponse = await fetch(new URL("/api/derived-image/upscayl", baseUrl), { method: "POST", body: form, signal: AbortSignal.timeout(60_000) });
const derived = await derivedResponse.json();
const elapsedMs = Math.round(performance.now() - started);
assert.equal(derivedResponse.status, 200);
assert.equal(derived.success, true, `Python enhancement failed: ${derived.message || derived.status}`);
assert.equal(derived.reviewOnly, true);
assert.equal(derived.metadata.engine, "opencv-forensic-fallback");
assert.equal(derived.metadata.sourceSha256, sourceSha256);
assert.match(derived.metadata.derivedSha256, /^[a-f0-9]{64}$/i);
assert.match(derived.derivedImage, /^data:image\/png;base64,/);
assert.equal(createHash("sha256").update(await readFile(imagePath)).digest("hex"), sourceSha256);
record("python_derived_image_created", {
  endpoint: "/api/derived-image/upscayl",
  http_status: derivedResponse.status,
  engine: derived.metadata.engine,
  elapsed_ms: elapsedMs,
  source_sha256: sourceSha256,
  derived_sha256: derived.metadata.derivedSha256,
  source_dimensions: derived.metadata.sourceDimensions,
  derived_dimensions: derived.metadata.derivedDimensions,
  review_only: derived.reviewOnly,
});

const badForm = new FormData();
badForm.append("image", new Blob(["not an image"], { type: "text/plain" }), "invalid.txt");
const badResponse = await fetch(new URL("/api/derived-image/upscayl", baseUrl), { method: "POST", body: badForm, signal: AbortSignal.timeout(10_000) });
const bad = await badResponse.json();
assert.equal(badResponse.status, 415);
assert.equal(bad.status, "invalid");
assert.equal(bad.reviewOnly, true);
record("invalid_input_rejected", { endpoint: "/api/derived-image/upscayl", http_status: badResponse.status, status: bad.status, review_only: bad.reviewOnly });

const browser = await chromium.launch({ headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 1600, height: 1000 }, deviceScaleFactor: 1 });
  await page.goto(baseUrl, { waitUntil: "networkidle", timeout: 30_000 });
  const title = await page.title();
  const pageText = await page.locator("body").innerText();
  const hasTimeline = /\bTimeline\b|ไทม์ไลน์/i.test(pageText);
  await page.screenshot({ path: path.join(evidenceDir, "staging-ui.png"), fullPage: true });
  record("browser_snapshot", { title, screenshot: "staging-ui.png", timeline_ui: hasTimeline ? "FOUND" : "NOT_FOUND" });
} finally {
  await browser.close();
}

const manifest = {
  protocol: "E2E SHIFT-LEFT TESTING & CONTRACT VALIDATION",
  run_id: runId,
  created_at: new Date().toISOString(),
  staging_origin: baseUrl,
  input: { file_name: path.basename(imagePath), source_sha256: sourceSha256, bytes: source.byteLength },
  python_primary_backend: {
    status: "PASS",
    engine: derived.metadata.engine,
    elapsed_ms: elapsedMs,
    source_sha256: derived.metadata.sourceSha256,
    derived_sha256: derived.metadata.derivedSha256,
    review_only: derived.reviewOnly,
  },
  invalid_input_contract: { status: "PASS", http_status: badResponse.status, result: bad.status },
  data_driven_contract_validation: { status: "PASS", total: Number(contractSummary[1]), passed: Number(contractSummary[2]), failed: Number(contractSummary[3]), evidence_level: "synthetic fixtures and boundary tests; separate from real-image endpoint test" },
  timeline: { status: "NOT_FOUND", reason: "No Timeline UI or run-result reader exists in this checkout; no run record can be opened in Timeline." },
  cloud_ocr: { status: "NOT_RUN", reason: "This run exercised local Python/OpenCV image enhancement only; no Gemini/Typhoon call was made." },
  evidence_files: ["manifest.json", "events.jsonl", "contract-tests.txt", "results-summary.html", "results-summary.png", "staging-ui.png"],
};
await writeFile(path.join(evidenceDir, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
await writeFile(path.join(evidenceDir, "events.jsonl"), `${events.map((event) => JSON.stringify(event)).join("\n")}\n`);
const reportHtml = `<!doctype html><html lang="th"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Python / Timeline E2E</title><style>
*{box-sizing:border-box}body{margin:0;background:#07111e;color:#e7f1ff;font:16px/1.5 Segoe UI,Tahoma,sans-serif;padding:38px}.wrap{max-width:1120px;margin:auto}.eyebrow{color:#6ccfff;letter-spacing:.12em;font-size:13px;font-weight:700}.head{display:flex;justify-content:space-between;align-items:center;border-bottom:1px solid #29445c;padding-bottom:20px}.head h1{margin:4px 0;font-size:30px}.run{font:13px Consolas,monospace;color:#9eb6cb}.grid{display:grid;grid-template-columns:1fr 1fr;gap:16px;margin-top:24px}.card{background:#101e30;border:1px solid #284560;border-radius:14px;padding:22px;min-height:145px}.label{font-size:13px;color:#a9c1d7}.status{font-size:24px;font-weight:750;margin:9px 0}.pass{color:#3be1ad}.missing{color:#ffd166}.muted{color:#a9c1d7}.wide{grid-column:1/-1}.meta{display:flex;gap:28px;flex-wrap:wrap;margin-top:14px;font:13px Consolas,monospace}.foot{color:#8ca6bd;font-size:13px;margin-top:20px}
</style><body><main class="wrap"><header class="head"><div><div class="eyebrow">DIGITAL EVIDENCE · LOCAL E2E</div><h1>Python หลัก · ผลตรวจ Timeline</h1><div class="muted">Production build · ${manifest.staging_origin}</div></div><div class="run">Run ID<br>${manifest.run_id}</div></header><section class="grid"><article class="card"><div class="label">ภาพจริง → Python/OpenCV API</div><div class="status pass">PASS</div><div>${manifest.input.file_name} · ${manifest.python_primary_backend.elapsed_ms} ms</div><div class="meta"><span>Source SHA-256 ${manifest.input.source_sha256.slice(0, 20)}…</span><span>Derived SHA-256 ${manifest.python_primary_backend.derived_sha256.slice(0, 20)}…</span></div></article><article class="card"><div class="label">Data-Driven contract fixtures</div><div class="status pass">PASS · ${manifest.data_driven_contract_validation.passed}/${manifest.data_driven_contract_validation.total}</div><div class="muted">ทดสอบโครงสร้างและขอบเขตข้อมูลจำลอง แยกจากภาพจริง</div></article><article class="card"><div class="label">ตรวจสัญญาไฟล์ไม่รองรับ</div><div class="status pass">PASS · HTTP 415</div><div class="muted">สถานะ invalid · review-only คง true</div></article><article class="card"><div class="label">ปลายทาง Timeline</div><div class="status missing">NOT FOUND</div><div class="muted">Checkout นี้ไม่มี Timeline UI / ตัวอ่านผล run_id</div></article><article class="card"><div class="label">OCR Cloud</div><div class="status muted">NOT RUN</div><div class="muted">ไม่ได้เรียก Gemini หรือ Typhoon</div></article><article class="card wide"><div class="label">ความสมบูรณ์ของต้นฉบับ</div><div class="status pass">SHA-256 ต้นฉบับตรงกัน · review-only</div><div class="muted">ไฟล์ต้นฉบับไม่ได้ถูกเขียนทับ · ภาพอนุพันธ์แยก hash · แหล่งทดสอบ ${manifest.input.bytes.toLocaleString()} bytes</div></article></section><div class="foot">หลักฐานรายละเอียด: manifest.json · events.jsonl · contract-tests.txt · staging-ui.png</div></main></body></html>`;
await writeFile(path.join(evidenceDir, "results-summary.html"), reportHtml);
const reportBrowser = await chromium.launch({ headless: true });
try {
  const reportPage = await reportBrowser.newPage({ viewport: { width: 1280, height: 820 }, deviceScaleFactor: 1 });
  await reportPage.setContent(reportHtml, { waitUntil: "load" });
  await reportPage.screenshot({ path: path.join(evidenceDir, "results-summary.png"), fullPage: true });
} finally {
  await reportBrowser.close();
}
console.log(JSON.stringify(manifest, null, 2));
