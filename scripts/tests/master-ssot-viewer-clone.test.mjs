import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";

const root = process.cwd();
const publicTemplate = path.join(root, "public", "MASTER_SSOT_STITCH_VIEWER_RUN_TEMPLATE", "MASTER_SSOT_STITCH_VIEWER_BASE.html");
const runView = path.join(root, "public", "MASTER_SSOT_STITCH_VIEWER_RUN_TEMPLATE", "MASTER_SSOT_STITCH_VIEWER_RUN.html");
const bridge = path.join(root, "public", "MASTER_SSOT_STITCH_VIEWER_RUN_TEMPLATE", "master-ssot-run-bridge.js");

test("public MASTER SSOT template keeps the Run viewer shell and excludes source case data", async () => {
  const html = await readFile(publicTemplate, "utf8");
  assert.match(html, /id="timelineStream"/);
  assert.match(html, /id="searchBox"/);
  assert.match(html, /class="stats-grid"/);
  assert.match(html, /กำลังรอข้อมูล Timeline จาก Run ที่เลือกในแอป/);
  assert.doesNotMatch(html, /file:\/\//i);
  assert.doesNotMatch(html, /[A-Z]:\\Users\\/i);
  assert.doesNotMatch(html, /LINE_capture_\d+/i);
  assert.doesNotMatch(html, /IMG_\d+\.(?:png|jpe?g)/i);
  assert.doesNotMatch(html, /จำเลยที่\s*[๑-๙0-9]/);
  assert.doesNotMatch(html, /SSOT_STREAM_ASSETS/);
  assert.doesNotMatch(html, /class="node-card/);
});

test("public Run viewer injects the same-origin Run bridge", async () => {
  const [html, bridgeSource] = await Promise.all([readFile(runView, "utf8"), readFile(bridge, "utf8")]);
  assert.match(html, /\.\/master-ssot-run-bridge\.js/);
  assert.match(bridgeSource, /digital-evidence:timeline-run/);
  assert.match(bridgeSource, /event\.origin !== window\.location\.origin/);
});
