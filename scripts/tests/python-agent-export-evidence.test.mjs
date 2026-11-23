import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import test from "node:test";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

test("PDF report contains the source Run ID and Python Agent stage provenance", async () => {
  const temp = await mkdtemp(path.join(os.tmpdir(), "digital-evidence-run-export-test-"));
  try {
    const input = path.join(temp, "payload.json");
    const output = path.join(temp, "report.pdf");
    await writeFile(input, JSON.stringify({
      caseNumber: "TEST-CASE",
      runId: "run-export-test-0001",
      generatedAt: "2026-11-23T00:00:00.000Z",
      exportPasswordSet: false,
      evidenceState: { slipCount: 0 },
      manifestEntries: [],
      stagedItems: [],
      slipRecords: [],
      pythonAgentPipeline: {
        status: "COMPLETED",
        stages: [
          { agent_id: "agent1_vault", name: "Vault sidecar จาก Run", status: "COMPLETED", run_id: "run-export-test-0001" },
          { agent_id: "agent2", name: "agent2_slip_miner.py", status: "COMPLETED", run_id: "run-export-test-0001" },
        ],
      },
      skillHooks: {
        runId: "run-export-test-0001",
        trigger: "RUN_PIPELINE_FINALIZED",
        status: "COMPLETED",
        invocationCount: 1,
        invocations: [{ skill_id: "forensic-flow-lens", status: "COMPLETED", trigger: "RUN_PIPELINE_FINALIZED", output_id: "run-export-test-0001:skill:forensic-flow-lens", evidence_ids: ["e1"] }],
      },
    }), "utf8");

    const generated = spawnSync("python", [path.join(root, "scripts", "encrypted_pdf_export.py"), "--input", input, "--output", output], {
      encoding: "utf8",
      timeout: 30_000,
      env: { ...process.env, PYTHONIOENCODING: "utf-8", PYTHONUTF8: "1" },
    });
    assert.equal(generated.status, 0, generated.stderr || generated.stdout);

    const extracted = spawnSync("python", ["-c", "from pypdf import PdfReader; import sys; print('\\n'.join(page.extract_text() or '' for page in PdfReader(sys.argv[1]).pages))", output], {
      encoding: "utf8",
      timeout: 15_000,
      env: { ...process.env, PYTHONIOENCODING: "utf-8", PYTHONUTF8: "1" },
    });
    assert.equal(extracted.status, 0, extracted.stderr || extracted.stdout);
    assert.match(extracted.stdout, /run-export-test-0001/);
    assert.match(extracted.stdout, /agent2_slip_miner\.py/);
    assert.match(extracted.stdout, /Vault sidecar/);
    assert.match(extracted.stdout, /forensic-flow-lens/);
    assert.match(extracted.stdout, /RUN_PIPELINE_FINALIZED/);
    assert.ok((await readFile(output)).byteLength > 1000);
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
});
