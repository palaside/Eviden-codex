import { readFile, writeFile } from "node:fs/promises";

const baselinePath = new URL("../public/MASTER_SSOT_STITCH_VIEWER_RUN_TEMPLATE/MASTER_SSOT_STITCH_VIEWER_BASE.html", import.meta.url);
const outputPath = new URL("../public/MASTER_SSOT_STITCH_VIEWER_RUN_TEMPLATE/MASTER_SSOT_STITCH_VIEWER_RUN.html", import.meta.url);
const baseline = await readFile(baselinePath, "utf8");
const marker = "</head>";
if (!baseline.includes(marker)) throw new Error("Viewer baseline has no closing </head> tag.");
let runViewer = baseline.replace(marker, "  <script src=\"./master-ssot-run-bridge.js\"></script>\n</head>");
await writeFile(outputPath, runViewer, "utf8");
console.log(JSON.stringify({ output: outputPath.pathname, baseline_bytes: Buffer.byteLength(baseline), run_viewer_bytes: Buffer.byteLength(runViewer) }));
