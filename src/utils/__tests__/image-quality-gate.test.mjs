import test from "node:test";
import assert from "node:assert/strict";
import { classifyImageQuality, measureLaplacianVariance } from "../image-quality-gate.mjs";

test("classifies the package's provisional Laplacian bands without blocking evidence", () => {
  assert.equal(classifyImageQuality({ width: 720, laplacianVariance: 100 }).status, "no_obvious_issue");
  assert.deepEqual(classifyImageQuality({ width: 720, laplacianVariance: 75 }).flags, ["LOW_SHARPNESS"]);
  assert.deepEqual(classifyImageQuality({ width: 720, laplacianVariance: 49 }).flags, ["LOW_SHARPNESS_CRITICAL"]);
});

test("marks low resolution and blur for review while retaining processability", () => {
  const result = classifyImageQuality({ width: 640, laplacianVariance: 20 });
  assert.equal(result.status, "review_required");
  assert.deepEqual(result.flags, ["LOW_RESOLUTION", "LOW_SHARPNESS_CRITICAL"]);
  assert.equal(result.blocked, false);
});

test("reports unavailable metrics as NOT_FOUND instead of treating them as clean", () => {
  assert.deepEqual(classifyImageQuality({ width: 1200, laplacianVariance: null }), {
    status: "NOT_FOUND",
    flags: ["SHARPNESS_NOT_MEASURED"],
    blocked: false,
  });
});

test("measures flat and high-edge-contrast samples deterministically", () => {
  const rgba = (gray) => Uint8ClampedArray.from(gray.flatMap((value) => [value, value, value, 255]));
  const flat = rgba(Array(64).fill(128));
  const checker = rgba(Array.from({ length: 8 }, (_, y) => Array.from({ length: 8 }, (_, x) => ((x + y) % 2 ? 255 : 0))).flat());
  assert.equal(measureLaplacianVariance(flat, 8, 8), 0);
  assert.ok(measureLaplacianVariance(checker, 8, 8) > 0);
  assert.equal(measureLaplacianVariance(flat, 2, 8), null);
});
