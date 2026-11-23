const CRITICAL_SHARPNESS_THRESHOLD = 50;
const SHARPNESS_WARNING_THRESHOLD = 100;
const MINIMUM_WIDTH = 720;
const SAMPLE_SIZE = 192;

export function classifyImageQuality({ width, laplacianVariance }) {
  const flags = [];
  if (Number.isFinite(width) && width < MINIMUM_WIDTH) flags.push("LOW_RESOLUTION");
  if (!Number.isFinite(laplacianVariance)) {
    flags.push("SHARPNESS_NOT_MEASURED");
    return { status: "NOT_FOUND", flags, blocked: false };
  }
  if (laplacianVariance < CRITICAL_SHARPNESS_THRESHOLD) flags.push("LOW_SHARPNESS_CRITICAL");
  else if (laplacianVariance < SHARPNESS_WARNING_THRESHOLD) flags.push("LOW_SHARPNESS");

  return {
    status: flags.length ? "review_required" : "no_obvious_issue",
    flags,
    blocked: false,
  };
}

export function measureLaplacianVariance(imageData, width, height) {
  if (!imageData || !Number.isInteger(width) || !Number.isInteger(height) || width < 3 || height < 3) return null;
  const pixels = imageData.data || imageData;
  if (!pixels || pixels.length < width * height * 4) return null;

  const gray = new Float32Array(width * height);
  for (let i = 0, p = 0; i < gray.length; i += 1, p += 4) {
    gray[i] = pixels[p] * 0.299 + pixels[p + 1] * 0.587 + pixels[p + 2] * 0.114;
  }

  let sum = 0;
  let sumSquares = 0;
  let count = 0;
  for (let y = 1; y < height - 1; y += 1) {
    for (let x = 1; x < width - 1; x += 1) {
      const i = y * width + x;
      const value = 4 * gray[i] - gray[i - 1] - gray[i + 1] - gray[i - width] - gray[i + width];
      sum += value;
      sumSquares += value * value;
      count += 1;
    }
  }
  if (!count) return null;
  const mean = sum / count;
  return Math.max(0, sumSquares / count - mean * mean);
}

export async function inspectImageQuality(file) {
  let bitmap;
  try {
    if (typeof createImageBitmap !== "function" || typeof document === "undefined") {
      return { ...classifyImageQuality({ width: null, laplacianVariance: null }), width: null, height: null, laplacianVariance: null, sampledRegions: 0 };
    }
    bitmap = await createImageBitmap(file);
    const canvas = document.createElement("canvas");
    canvas.width = SAMPLE_SIZE;
    canvas.height = SAMPLE_SIZE;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) throw new Error("2D canvas is unavailable");

    const lastX = Math.max(0, bitmap.width - SAMPLE_SIZE);
    const lastY = Math.max(0, bitmap.height - SAMPLE_SIZE);
    const centerX = Math.floor(lastX / 2);
    const centerY = Math.floor(lastY / 2);
    const regions = [[0, centerY], [centerX, centerY], [lastX, centerY], [centerX, 0], [centerX, lastY]];
    const values = [];
    for (const [x, y] of regions) {
      const sourceWidth = Math.min(SAMPLE_SIZE, bitmap.width);
      const sourceHeight = Math.min(SAMPLE_SIZE, bitmap.height);
      context.clearRect(0, 0, SAMPLE_SIZE, SAMPLE_SIZE);
      context.drawImage(bitmap, x, y, sourceWidth, sourceHeight, 0, 0, sourceWidth, sourceHeight);
      const imageData = context.getImageData(0, 0, sourceWidth, sourceHeight);
      const value = measureLaplacianVariance(imageData, sourceWidth, sourceHeight);
      if (Number.isFinite(value)) values.push(value);
    }
    const laplacianVariance = values.length
      ? values.reduce((total, value) => total + value, 0) / values.length
      : null;
    return {
      ...classifyImageQuality({ width: bitmap.width, laplacianVariance }),
      width: bitmap.width,
      height: bitmap.height,
      laplacianVariance,
      sampledRegions: values.length,
    };
  } catch {
    return { ...classifyImageQuality({ width: bitmap?.width ?? null, laplacianVariance: null }), width: bitmap?.width ?? null, height: bitmap?.height ?? null, laplacianVariance: null, sampledRegions: 0 };
  } finally {
    bitmap?.close();
  }
}
