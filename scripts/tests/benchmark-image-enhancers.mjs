import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { performance } from "node:perf_hooks";
import { createUpscaledDerivedImage } from "../../src/utils/upscayl-enhancement.mjs";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const suiteDir = path.join(repoRoot, "docs/testing/python-upscayl-benchmark-2026-11-23");
const manifest = JSON.parse(await readFile(path.join(suiteDir, "inputs.json"), "utf8"));
const outputDir = path.join(suiteDir, "outputs");
await mkdir(outputDir, { recursive: true });

function sha256(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

function pngDimensions(bytes) {
  if (bytes.length < 24 || bytes.subarray(0, 8).toString("hex") !== "89504e470d0a1a0a") return null;
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

const runs = [];
for (const input of manifest.cases) {
  const inputPath = path.join(suiteDir, input.fixture);
  const original = await readFile(inputPath);
  if (sha256(original) !== input.sha256) throw new Error(`Fixture hash mismatch: ${input.id}`);

  // Alternate engine order between cases to reduce systematic warm-start bias.
  const engines = input.id === "chat-long" ? ["python", "upscayl"] : ["upscayl", "python"];
  for (const engine of engines) {
    const engineDir = path.join(outputDir, input.id, engine);
    await mkdir(engineDir, { recursive: true });
    const outputPath = path.join(engineDir, "derived.png");
    const env = {
      ...process.env,
      UPSCAYL_PREFER_CPU_FALLBACK: engine === "python" ? "true" : "false",
      UPSCAYL_ENABLE_CPU_FALLBACK: engine === "python" ? "true" : "false",
      // Force the real NCNN branch even for large inputs; Python remains a separate run.
      UPSCAYL_SKIP_LARGE_IMAGES: "false",
    };
    const startedAt = new Date().toISOString();
    const start = performance.now();
    let result;
    let thrown = null;
    try {
      result = await createUpscaledDerivedImage({
        sourcePath: inputPath,
        outputPath,
        sourceSha256: input.sha256,
        scale: 2,
        model: "upscayl-standard-4x",
        env,
        cwd: repoRoot,
        timeoutMs: 180_000,
      });
    } catch (error) {
      thrown = error instanceof Error ? error.message : String(error);
    }
    const elapsedMs = Math.round(performance.now() - start);
    const sourceAfter = await readFile(inputPath);
    const derived = result?.outputPath ? await readFile(result.outputPath).catch(() => null) : null;
    runs.push({
      input_id: input.id,
      engine_requested: engine,
      started_at: startedAt,
      elapsed_ms: elapsedMs,
      status: result?.status || "error",
      engine_used: result?.engine || null,
      error: thrown || result?.error || null,
      source_sha256_before: input.sha256,
      source_sha256_after: sha256(sourceAfter),
      source_unchanged: sha256(sourceAfter) === input.sha256,
      derived_sha256: derived ? sha256(derived) : null,
      derived_bytes: derived?.length || null,
      derived_dimensions: derived ? pngDimensions(derived) : null,
      review_only: result?.reviewOnly ?? null,
      output_path: result?.outputPath || null,
      metadata: result ? {
        source_dimensions: result.sourceDimensions,
        derived_dimensions: result.derivedDimensions,
        fallback_reason: result.fallbackReason || null,
      } : null,
    });
  }
}

const results = {
  schema: "digital-evidence.image-enhancer-benchmark-results.v1",
  run_date: new Date().toISOString(),
  method: "single run per engine/input via application createUpscaledDerivedImage helper; scale=2; no OCR/provider call",
  runtime: { node: process.version, platform: process.platform, arch: process.arch },
  cases: manifest.cases.map(({ id, source_file, sha256: sourceSha, bytes, width, height }) => ({ id, source_file, source_sha256: sourceSha, bytes, width, height })),
  runs,
};
const resultPath = path.join(suiteDir, "results.json");
await writeFile(resultPath, `${JSON.stringify(results, null, 2)}\n`, "utf8");
for (const run of runs) {
  console.log(JSON.stringify({ input: run.input_id, requested: run.engine_requested, used: run.engine_used, status: run.status, elapsed_ms: run.elapsed_ms, derived_bytes: run.derived_bytes, dimensions: run.derived_dimensions, error: run.error }));
}
console.log(`Results: ${resultPath}`);
