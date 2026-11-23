import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const privateClone = path.join(root, "public", "MASTER_SSOT_STITCH_VIEWER_TEST", "MASTER_SSOT_STITCH_VIEWER.html");
const outputDir = path.join(root, "public", "MASTER_SSOT_STITCH_VIEWER_RUN_TEMPLATE");
const outputPath = path.join(outputDir, "MASTER_SSOT_STITCH_VIEWER_BASE.html");

function locateDiv(html, start) {
  const tags = /<!--[\s\S]*?-->|<\/?div\b[^>]*>/gi;
  tags.lastIndex = start;
  let depth = 0;
  let match;
  let foundStart = false;
  while ((match = tags.exec(html))) {
    if (match[0].startsWith("<!--")) continue;
    if (/^<\/div/i.test(match[0])) {
      depth -= 1;
      if (foundStart && depth === 0) return { start, openEnd: html.indexOf(">", start) + 1, closeStart: match.index, end: tags.lastIndex };
    } else {
      depth += 1;
      foundStart = true;
    }
  }
  throw new Error("HTML_DIV_NOT_CLOSED");
}

function replaceDiv(html, selector, replacement) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const opening = new RegExp(`<div\\b[^>]*${escaped}[^>]*>`, "i");
  const match = opening.exec(html);
  if (!match) throw new Error(`HTML_DIV_NOT_FOUND:${selector}`);
  const bounds = locateDiv(html, match.index);
  return html.slice(0, bounds.start) + replacement + html.slice(bounds.end);
}

function replaceTimelineContent(html, replacementInner) {
  const opening = /<div\b[^>]*id="timelineStream"[^>]*>/i.exec(html);
  const tail = html.indexOf("<!-- MODAL VIEWER -->", opening?.index || 0);
  if (!opening || tail < 0) throw new Error("TIMELINE_STREAM_BOUNDARY_NOT_FOUND");
  const streamClose = html.lastIndexOf("</div>", html.lastIndexOf("</div>", tail - 1) - 1);
  if (streamClose < opening.index) throw new Error("TIMELINE_STREAM_CLOSE_NOT_FOUND");
  const innerStart = opening.index + opening[0].length;
  return html.slice(0, innerStart) + replacementInner + html.slice(streamClose);
}

let html = await readFile(privateClone, "utf8");
html = html.replace(/<title>[\s\S]*?<\/title>/i, "<title>MASTER SSOT · Timeline Run</title>");
html = html.replace(/<span class="at-desc">[\s\S]*?<\/span>/g, "<span class=\"at-desc\">มุมมองจาก Run เดียวกัน</span>");
html = replaceDiv(html, 'class="st-title"', '<div class="st-title"><span>🏛️ Timeline · หลักฐานและเหตุการณ์จาก Run ที่เลือก</span></div>');

const safeHeader = `<div class="top-header">
  <div class="header-sub">ข้อมูลและรายการด้านล่างมาจาก Run ที่เลือกในแอป</div>
  <div class="stats-grid">
    <div class="stat-card"><div class="stat-val">0</div><div class="stat-label">แหล่งหลักฐาน</div></div>
    <div class="stat-card"><div class="stat-val">0</div><div class="stat-label">รายการซ้ำ</div></div>
    <div class="stat-card"><div class="stat-val">0</div><div class="stat-label">เหตุการณ์</div></div>
    <div class="stat-card"><div class="stat-val">0</div><div class="stat-label">รอตรวจทาน</div></div>
    <div class="stat-card"><div class="stat-val">0</div><div class="stat-label">ข้อความ OCR</div></div>
    <div class="stat-card"><div class="stat-val">0</div><div class="stat-label">ไฟล์ต้นทาง</div></div>
  </div>
  <div class="controls-bar">
    <button class="btn-filter active" type="button">ดูทั้งหมด</button>
    <button class="btn-filter" type="button">ยืนยันแล้ว</button>
    <button class="btn-filter" type="button">รอตรวจทาน</button>
    <button class="btn-filter" type="button">ไม่พบข้อมูล</button>
    <button class="btn-filter" type="button">ไฟล์ซ้ำ</button>
    <input type="text" class="search-input" id="searchBox" placeholder="ค้นหาใน Run ที่เลือก…">
  </div>
  <div class="perf-toolbar"><div class="pagination-controls" id="paginationControls">
    <button class="btn-page" id="btnPrevPage" type="button">◀ ก่อนหน้า</button>
    <span class="page-info-label" id="pageInfoLabel">รอข้อมูลจาก Run</span>
    <button class="btn-page" id="btnNextPage" type="button">ถัดไป ▶</button>
  </div></div>
</div>`;
html = replaceDiv(html, 'class="top-header"', safeHeader);
html = replaceTimelineContent(html, '<p class="header-sub">กำลังรอข้อมูล Timeline จาก Run ที่เลือกในแอป…</p>\n    ');
html = html.replace(/[ \t]+\r?$/gm, "");

const sensitiveMarkers = [/file:\/\//i, /[A-Z]:\\Users\\/i, /LINE_capture_\d+/i, /IMG_\d+\.(?:png|jpe?g)/i, /จำเลยที่\s*[๑-๙0-9]/];
const leaked = sensitiveMarkers.flatMap((pattern) => {
  const match = pattern.exec(html);
  return match ? [{ pattern: String(pattern), excerpt: html.slice(Math.max(0, match.index - 90), match.index + match[0].length + 90) }] : [];
});
if (leaked.length) throw new Error(`PUBLIC_TEMPLATE_SENSITIVE_CONTENT:${JSON.stringify(leaked)}`);

await mkdir(outputDir, { recursive: true });
await writeFile(outputPath, html, "utf8");
console.log(JSON.stringify({ output: path.relative(root, outputPath), bytes: Buffer.byteLength(html), private_source_modified: false, sensitive_markers_found: 0 }));
