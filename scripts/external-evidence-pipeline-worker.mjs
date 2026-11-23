import { runExternalEvidencePipelineReplacement } from "../src/utils/external-evidence-pipeline.mjs";
import { runAppSkillHooks } from "../src/utils/app-skill-hooks.mjs";
import { spawnSync } from "node:child_process";
import path from "node:path";

const MAX_INPUT_BYTES = 36 * 1024 * 1024;
const chunks = [];
let bytes = 0;
for await (const chunk of process.stdin) {
  bytes += chunk.length;
  if (bytes > MAX_INPUT_BYTES) {
    process.stderr.write("RUN_PAYLOAD_TOO_LARGE");
    process.exitCode = 2;
    break;
  }
  chunks.push(chunk);
}

if (process.exitCode !== 2) {
  try {
    const input = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    const run = input?.run && typeof input.run === "object" ? input.run : input;
    const sourceImages = Array.isArray(input?.source_images) ? input.source_images : [];
    const result = runExternalEvidencePipelineReplacement(run);
    const python = process.env.PYTHON_EXECUTABLE || "python";
    const runnerPath = path.join(process.cwd(), "scripts", "python-agent-runner.py");
    const agentRun = spawnSync(python, [runnerPath], {
      input: JSON.stringify({ run, source_images: sourceImages }),
      encoding: "utf8",
      timeout: 120_000,
      maxBuffer: 14 * 1024 * 1024,
      windowsHide: true,
      env: { ...process.env },
    });
    if (agentRun.status === 0) {
      try {
        const parsed = JSON.parse(agentRun.stdout);
        if (parsed.run_id === run.run_id) {
          result.python_agents = parsed;
          if (Array.isArray(parsed.artifacts?.timeline_11d)) result.artifacts.timeline_11d = parsed.artifacts.timeline_11d;
        }
        else result.python_agents = { run_id: run.run_id, status: "FAILED", error: "AGENT_RUN_ID_MISMATCH", stages: [] };
      } catch {
        result.python_agents = { run_id: run.run_id, status: "FAILED", error: "AGENT_OUTPUT_INVALID", stages: [] };
      }
    } else {
      result.python_agents = {
        run_id: run.run_id,
        status: "FAILED",
        error: agentRun.error?.message || `PYTHON_AGENT_EXIT_${agentRun.status ?? "UNKNOWN"}`,
        detail: (agentRun.stderr || agentRun.stdout || "").slice(0, 1000),
        stages: [],
      };
    }
    result.implementation = "app_run_projection_plus_isolated_original_agents";
    result.skill_hooks = runAppSkillHooks(run, { timeline11d: result.artifacts.timeline_11d });
    process.stdout.write(JSON.stringify(result));
  } catch (error) {
    process.stderr.write(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
