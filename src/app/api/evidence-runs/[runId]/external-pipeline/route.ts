import { spawn } from "node:child_process";
import path from "node:path";
import { validateEvidenceTimelineRun } from "@/utils/evidence-timeline-run.mjs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_BODY_BYTES = 36 * 1024 * 1024;
const MAX_RESULT_BYTES = 14 * 1024 * 1024;
const RUN_ID = /^run-[a-zA-Z0-9-]{8,100}$/;

export async function POST(request: Request, context: { params: Promise<{ runId: string }> }) {
  const { runId } = await context.params;
  if (!RUN_ID.test(runId)) return Response.json({ error: "RUN_ID_INVALID" }, { status: 400 });

  const origin = request.headers.get("origin");
  if (origin) {
    try {
      if (new URL(origin).origin !== new URL(request.url).origin) return Response.json({ error: "ORIGIN_REJECTED" }, { status: 403 });
    } catch {
      return Response.json({ error: "ORIGIN_INVALID" }, { status: 400 });
    }
  }

  const declaredLength = Number(request.headers.get("content-length") || 0);
  if (declaredLength > MAX_BODY_BYTES) return Response.json({ error: "RUN_PAYLOAD_TOO_LARGE" }, { status: 413 });
  const raw = await request.text();
  if (Buffer.byteLength(raw, "utf8") > MAX_BODY_BYTES) return Response.json({ error: "RUN_PAYLOAD_TOO_LARGE" }, { status: 413 });

  let payload: unknown;
  try { payload = JSON.parse(raw); } catch { return Response.json({ error: "JSON_INVALID" }, { status: 400 }); }
  const run = payload && typeof payload === "object" && !Array.isArray(payload) && "run" in payload
    ? (payload as { run: unknown }).run
    : payload;
  if (!run || typeof run !== "object" || (run as { run_id?: unknown }).run_id !== runId) {
    return Response.json({ error: "RUN_ID_MISMATCH" }, { status: 400 });
  }
  const validation = validateEvidenceTimelineRun(run);
  if (!validation.ok) return Response.json({ error: "TIMELINE_RUN_INVALID", details: validation.errors }, { status: 422 });

  const workerPath = path.join(process.cwd(), "scripts", "external-evidence-pipeline-worker.mjs");
  const child = spawn(process.execPath, [workerPath], { stdio: ["pipe", "pipe", "pipe"], windowsHide: true, shell: false });
  const stdout: Buffer[] = [];
  const stderr: Buffer[] = [];
  let outputBytes = 0;
  let settled = false;
  const result = await new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((resolve, reject) => {
    const timer = setTimeout(() => {
      child.kill();
      if (!settled) { settled = true; clearTimeout(timer); reject(new Error("WORKER_TIMEOUT")); }
    }, 150_000);
    child.stdout.on("data", (chunk: Buffer) => {
      outputBytes += chunk.length;
      if (outputBytes > MAX_RESULT_BYTES) {
        child.kill();
        if (!settled) { settled = true; clearTimeout(timer); reject(new Error("WORKER_RESULT_TOO_LARGE")); }
      } else stdout.push(chunk);
    });
    child.stderr.on("data", (chunk: Buffer) => { if (Buffer.concat(stderr).length < 4096) stderr.push(chunk); });
    child.once("error", (error) => {
      if (!settled) { settled = true; clearTimeout(timer); reject(error); }
    });
    child.once("close", (code, signal) => {
      if (!settled) { settled = true; clearTimeout(timer); resolve({ code, signal }); }
    });
    child.stdin.end(raw);
  }).catch((error: unknown) => ({ code: -1, signal: null, error } as { code: number; signal: null; error: unknown }));

  if (result.code !== 0) {
    const error = "error" in result ? result.error : null;
    return Response.json({ error: error instanceof Error ? error.message : "WORKER_FAILED", detail: Buffer.concat(stderr).toString("utf8").slice(0, 4096) }, { status: 500 });
  }
  try {
    const output = JSON.parse(Buffer.concat(stdout).toString("utf8")) as { run_id?: string };
    if (output.run_id !== runId) return Response.json({ error: "WORKER_RUN_ID_MISMATCH" }, { status: 502 });
    return Response.json(output, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return Response.json({ error: "WORKER_OUTPUT_INVALID" }, { status: 502 });
  }
}
