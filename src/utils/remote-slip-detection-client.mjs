const PROVIDERS = [
  { endpoint: "/api/slips/extract", name: "Gemini" },
  { endpoint: "/api/slips/typhoon", name: "OpenTyphoon typhoon-ocr" },
];
let nextTyphoonRequestAt = 0;

async function waitForTyphoonRequestSlot() {
  const now = Date.now();
  const waitMs = Math.max(0, nextTyphoonRequestAt - now);
  nextTyphoonRequestAt = Math.max(now, nextTyphoonRequestAt) + 3100;
  if (waitMs > 0) await new Promise((resolve) => setTimeout(resolve, waitMs));
}

function isDetectionResult(body) {
  return body?.success === true && body.metadata && Array.isArray(body.candidates)
    && body.candidates.every((item) => Array.isArray(item.bbox_1000)
      && item.bbox_1000.length === 4
      && item.bbox_1000.every((n) => Number.isFinite(n) && n >= 0 && n <= 1000)
      && item.bbox_1000[2] > item.bbox_1000[0]
      && item.bbox_1000[3] > item.bbox_1000[1]
      && Array.isArray(item.visual_cues)
      && item.data && typeof item.data === "object")
    && Array.isArray(body.chat_lines)
    && body.chat_lines.every((line) => typeof line.text === "string"
      && Array.isArray(line.bbox_1000) && line.bbox_1000.length === 4
      && line.bbox_1000.every((n) => Number.isFinite(n) && n >= 0 && n <= 1000)
      && Number.isFinite(line.confidence) && line.confidence >= 0 && line.confidence <= 1);
}

export async function detectSlipsWithFallback(file, { fetchImpl = fetch } = {}) {
  const failures = [];
  for (const provider of PROVIDERS) {
    if (provider.name === "OpenTyphoon typhoon-ocr") await waitForTyphoonRequestSlot();
    const form = new FormData();
    form.append("file", file, file.name || "evidence.png");
    form.append("mode", "detect");
    form.append("externalOcrConsent", "confirmed");
    try {
      const response = await fetchImpl(provider.endpoint, {
        method: "POST",
        headers: { "x-evidence-upload-consent": "confirmed", "Cache-Control": "no-store" },
        body: form,
        cache: "no-store",
      });
      const body = await response.json();
      if (!response.ok) {
        failures.push(`${provider.name}: ${body?.message || `HTTP ${response.status}`}`);
        continue;
      }
      if (!isDetectionResult(body)) throw new Error(`${provider.name} ส่งผลไม่ตรงสัญญา detection`);
      return { ...body, provider: provider.name };
    } catch (error) {
      if (error instanceof Error && error.message.includes("ไม่ตรงสัญญา detection")) throw error;
      failures.push(`${provider.name}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  throw new Error(`สกัดสลิปไม่สำเร็จทั้ง Gemini และ OpenTyphoon: ${failures.join(" · ")}`);
}

export function excludeSlipTextLines(chatLines, slips) {
  return chatLines.filter((line) => {
    const [top, left, bottom, right] = line.bbox_1000;
    const lineArea = (bottom - top) * (right - left);
    if (lineArea <= 0) return false;
    const centerY = (top + bottom) / 2;
    const centerX = (left + right) / 2;
    return !slips.some((slip) => {
      const [slipTop, slipLeft, slipBottom, slipRight] = slip.bbox_1000;
      const overlapHeight = Math.max(0, Math.min(bottom, slipBottom) - Math.max(top, slipTop));
      const overlapWidth = Math.max(0, Math.min(right, slipRight) - Math.max(left, slipLeft));
      return (overlapHeight * overlapWidth) / lineArea >= 0.5
        || (centerY >= slipTop && centerY <= slipBottom && centerX >= slipLeft && centerX <= slipRight);
    });
  });
}
