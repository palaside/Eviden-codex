import { createHash } from "node:crypto";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { spawnSync } from "node:child_process";

const root = process.cwd();
const fixtureDir = resolve(root, "docs/testing/split-mode-contract-2026-11-23");
const evidenceDir = resolve(process.env.DATA_DRIVEN_EVIDENCE_DIR || fixtureDir);
const outputDir = resolve(evidenceDir, "data-driven-workflow");
await mkdir(outputDir, { recursive: true });

const scenarios = [
  { id: "chat-not-found", mode: "CHAT", request: resolve(fixtureDir, "chat-request.json"), result: resolve(fixtureDir, "chat-result.json") },
  { id: "slip-not-found", mode: "SLIP", request: resolve(outputDir, "slip-request.json"), result: resolve(outputDir, "slip-result.json") },
];

const chatRequest = JSON.parse(await readFile(scenarios[0].request, "utf8"));
const chatResult = JSON.parse(await readFile(scenarios[0].result, "utf8"));
const slipRequest = structuredClone(chatRequest);
slipRequest.run_id = "synthetic-contract-demo-slip-001";
slipRequest.selected_mode = "SLIP";
slipRequest.files[0].evidence_id = "synthetic-slip-001";
slipRequest.files[0].file_name = "synthetic-slip.png";
const slipResult = structuredClone(chatResult);
slipResult.run_id = slipRequest.run_id;
slipResult.files[0].evidence_id = slipRequest.files[0].evidence_id;
await writeFile(scenarios[1].request, `${JSON.stringify(slipRequest, null, 2)}\n`);
await writeFile(scenarios[1].result, `${JSON.stringify(slipResult, null, 2)}\n`);

const sha256 = async (path) => createHash("sha256").update(await readFile(path)).digest("hex");
const test = spawnSync(process.execPath, ["--test", "src/utils/__tests__/split-mode-run-contract.test.mjs", "scripts/tests/split-mode-e2e-contract.test.mjs"], { cwd: root, encoding: "utf8" });
const testOutput = `${test.stdout ?? ""}${test.stderr ?? ""}`;
await writeFile(resolve(outputDir, "test-output.txt"), testOutput);
const testSummary = testOutput.match(/ℹ tests (\d+)[\s\S]*?ℹ pass (\d+)[\s\S]*?ℹ fail (\d+)/);
if (test.status !== 0 || !testSummary || testSummary[2] !== testSummary[1] || testSummary[3] !== "0") {
  throw new Error("Contract test suite did not pass; workflow evidence was not finalized.");
}

const rows = [];
for (const scenario of scenarios) {
  const request = JSON.parse(await readFile(scenario.request, "utf8"));
  const result = JSON.parse(await readFile(scenario.result, "utf8"));
  const requestValidation = spawnSync(process.execPath, ["scripts/validate-split-mode-contract.mjs", "request", scenario.request], { cwd: root, encoding: "utf8" });
  const requestCheck = JSON.parse(requestValidation.stdout);
  if (requestValidation.status !== 0 || !requestCheck.ok) throw new Error(`${scenario.id} request contract failed.`);
  const validation = spawnSync(process.execPath, ["scripts/validate-split-mode-contract.mjs", "result", scenario.result, scenario.request], { cwd: root, encoding: "utf8" });
  const check = JSON.parse(validation.stdout);
  if (validation.status !== 0 || !check.ok) throw new Error(`${scenario.id} result contract failed.`);
  const uniqueFiles = request.files.filter((file) => file.duplicate_of == null).length;
  const duplicateFiles = request.files.length - uniqueFiles;
  rows.push({
    scenario: scenario.id,
    selected_mode: request.selected_mode,
    engine_policy: request.engine_policy,
    intake: { files: request.files.length, unique_files: uniqueFiles, duplicate_files: duplicateFiles },
    extraction: { files: result.files.map(({ evidence_id, detection_status, status }) => ({ evidence_id, status, detection_status })), chat_messages: result.chat_messages.length, transactions: result.transactions.length, links: result.links.length },
    request_contract: requestCheck,
    contract: check,
    provenance: { request_sha256: await sha256(scenario.request), result_sha256: await sha256(scenario.result) },
  });
}

const report = {
  title: "Data-Driven Workflow Pipeline — Split-Mode Contract Trial",
  generated_at: new Date().toISOString(),
  evidence_level: "SYNTHETIC_CONTRACT_AND_HARNESS_ONLY",
  external_ocr_calls: 0,
  real_app_ui_e2e: "NOT_RUN",
  test_suite: { total: Number(testSummary[1]), passed: Number(testSummary[2]), failed: Number(testSummary[3]) },
  workflow_stages: [
    { id: "intake", trigger: "user uploads one or more image files and selects CHAT or SLIP", checked_by: "request contract", outcome: "PASS" },
    { id: "deduplicate", trigger: "matching SHA-256 with an earlier representative", checked_by: "contract suite duplicate cases", outcome: "PASS; duplicate occurrence is read-only and skipped" },
    { id: "route", trigger: "selected_mode and engine_policy are present", checked_by: "synthetic harness", outcome: "PASS; mode separation checked; engine choice mocked" },
    { id: "extract", trigger: "engine result records FOUND / NOT_FOUND / UNRESOLVED", checked_by: "CHAT and SLIP fixtures", outcome: "PASS; both fixtures intentionally return NOT_FOUND, so no message/transaction is fabricated" },
    { id: "contract-boundary", trigger: "worker result is returned", checked_by: "standalone result validator", outcome: "PASS for both fixtures" },
    { id: "review-output", trigger: "missing, uncertain, or conflicting field", checked_by: "contract tests", outcome: "PASS; preserve NOT_FOUND / REVIEW_REQUIRED fallback" },
  ],
  scenarios: rows,
  caveat: "Synthetic payloads and mocked routing only. This trial does not establish integration with the real app, OCR engines, persistent state, or UI.",
};

const reportPath = resolve(outputDir, "workflow-run.json");
await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`);

const stageLabels = ["1  รับไฟล์ + เลือกโหมด", "2  ตรวจ SHA-256 / ไฟล์ซ้ำ", "3  ส่งเส้นทาง CHAT หรือ SLIP", "4  รับผลตรวจจับและสถานะข้อมูล", "5  ตรวจสัญญาผลลัพธ์", "6  ส่งรายการขาดไปทบทวน"];
const svg = `<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="1050" viewBox="0 0 1600 1050"><defs><linearGradient id="bg" x2="1" y2="1"><stop stop-color="#071322"/><stop offset="1" stop-color="#102441"/></linearGradient><style>.title{font:700 34px 'Segoe UI',sans-serif;fill:#f4f8ff}.sub{font:17px 'Segoe UI',sans-serif;fill:#9fb6d1}.head{font:700 18px 'Segoe UI',sans-serif;fill:#eaf3ff}.body{font:15px 'Segoe UI',sans-serif;fill:#bdcee2}.green{fill:#55e4b6}.amber{fill:#ffd47c}.box{fill:#10213a;stroke:#2d4d71;stroke-width:2}.line{stroke:#43c5df;stroke-width:3;fill:none}</style></defs><rect width="1600" height="1050" rx="26" fill="url(#bg)"/><text x="48" y="64" class="title">Data-Driven Workflow — แยกโหมดแชท / สลิป</text><text x="50" y="96" class="sub">ทดลองจาก contract fixtures และ test suite · ไม่ได้ส่งภาพจริงเข้า OCR</text><text x="50" y="137" class="head">เส้นทางข้อมูลที่ตรวจ</text>${stageLabels.map((label, i) => { const y=160+i*91; const detail=["trigger: upload + selected mode", "trigger: SHA-256 ตรงกับไฟล์ก่อนหน้า", "CHAT → ข้อความ/สลิปในแชท · SLIP → รายการจากสลิป", "fixture นี้ให้ NOT_FOUND จึงไม่สร้างข้อมูลธุรกรรม", "result validator ตรวจ mode, provenance, status", "ข้อมูลขาดคง NOT_FOUND และกำหนด REVIEW_REQUIRED"][i]; return `<rect x="50" y="${y}" width="930" height="70" rx="14" class="box"/><text x="72" y="${y+28}" class="head">${label}</text><text x="72" y="${y+52}" class="body">${detail}</text>${i<5?`<path d="M515 ${y+70}v18" class="line"/><path d="m508 ${y+82} 7 9 7-9" class="line"/>`:""}`; }).join("")}<rect x="1030" y="160" width="520" height="245" rx="18" class="box"/><text x="1060" y="202" class="head">ผลรันทดสอบ</text><text x="1060" y="245" class="green" style="font:700 28px 'Segoe UI'">${report.test_suite.passed}/${report.test_suite.total} ผ่าน</text><text x="1060" y="282" class="body">Contract + synthetic boundary tests</text><text x="1060" y="322" class="green" style="font:700 19px 'Segoe UI'">CHAT fixture: ${rows[0].contract.ok?"contract PASS":"FAIL"}</text><text x="1060" y="353" class="green" style="font:700 19px 'Segoe UI'">SLIP fixture: ${rows[1].contract.ok?"contract PASS":"FAIL"}</text><rect x="1030" y="430" width="520" height="300" rx="18" class="box"/><text x="1060" y="473" class="head">ข้อมูล fixture ที่ได้</text><text x="1060" y="515" class="body">CHAT: detection NOT_FOUND · ข้อความ 0 · ธุรกรรม 0</text><text x="1060" y="548" class="body">SLIP: detection NOT_FOUND · ข้อความ 0 · ธุรกรรม 0</text><text x="1060" y="596" class="body">ไม่มีการเติมผลสกัดที่ไม่มีใน fixture</text><text x="1060" y="628" class="body">ไฟล์ซ้ำถูกทดสอบแยก: read-only / ไม่ประมวลผล</text><text x="1060" y="660" class="body">engine routing: mock เท่านั้น</text><rect x="50" y="770" width="1500" height="215" rx="18" fill="#2a2116" stroke="#967443" stroke-width="2"/><text x="82" y="816" class="amber" style="font:700 21px 'Segoe UI'">ขอบเขตหลักฐาน</text><text x="82" y="856" class="body">นี่คือการทดลอง workflow ด้วยข้อมูลสังเคราะห์และ contract validator ไม่ใช่การทดสอบแอปจริง</text><text x="82" y="890" class="body">ไม่มี OCR ภายนอก, ไม่มี UI/API E2E, ไม่มีการตรวจ persistent state — จึงยังสรุปไม่ได้ว่า pipeline เชื่อมใช้งานจริงครบ</text><text x="82" y="940" class="sub">รายละเอียดและ SHA-256: docs/testing/split-mode-contract-2026-11-23/data-driven-workflow/</text></svg>`;
await writeFile(resolve(outputDir, "data-driven-workflow.svg"), svg);
process.stdout.write(JSON.stringify({ event: "data_driven_workflow.completed", report: reportPath, tests: report.test_suite, scenarios: rows.map(({ scenario, contract }) => ({ scenario, ok: contract.ok })), external_ocr_calls: 0, real_app_ui_e2e: "NOT_RUN" }, null, 2) + "\n");
