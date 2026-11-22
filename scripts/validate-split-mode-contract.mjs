import { readFile } from "node:fs/promises";
import { validateSplitModeRequest, validateSplitModeResult } from "../src/utils/split-mode-run-contract.mjs";

const [kind, payloadPath, requestPath] = process.argv.slice(2);
if (!(["request", "result"].includes(kind)) || !payloadPath || (kind === "result" && !requestPath)) {
  process.stderr.write("Usage: node scripts/validate-split-mode-contract.mjs request <payload.json>\n");
  process.stderr.write("   or: node scripts/validate-split-mode-contract.mjs result <result.json> <request.json>\n");
  process.exitCode = 2;
} else {
  try {
    const payload = JSON.parse(await readFile(payloadPath, "utf8"));
    const validation = kind === "request"
      ? validateSplitModeRequest(payload)
      : validateSplitModeResult(JSON.parse(await readFile(requestPath, "utf8")), payload);
    process.stdout.write(`${JSON.stringify({ event: "split_mode.contract_validation", kind, ok: validation.ok, errors: validation.errors }, null, 2)}\n`);
    if (!validation.ok) process.exitCode = 1;
  } catch (error) {
    process.stdout.write(`${JSON.stringify({ event: "split_mode.contract_validation", kind, ok: false, errors: [{ code: "PAYLOAD_READ_FAILED", message: error instanceof Error ? error.message : String(error), fallback: "REVIEW_REQUIRED" }] }, null, 2)}\n`);
    process.exitCode = 1;
  }
}
