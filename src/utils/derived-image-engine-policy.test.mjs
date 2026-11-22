import assert from "node:assert/strict";
import test from "node:test";

const policy = await import("./derived-image-engine-policy.mjs").catch(() => null);

test("primary derived-image route selects Python while preserving unrelated runtime settings", () => {
  assert.ok(policy, "expected a shared derived-image engine policy module");
  const env = policy.pythonPrimaryDerivedImageEnv({
    UPSCAYL_PREFER_CPU_FALLBACK: "false",
    UPSCAYL_ENABLE_CPU_FALLBACK: "false",
    PYTHON_EXECUTABLE: "python-test",
    KEEP_SETTING: "preserved",
  });
  assert.equal(env.UPSCAYL_PREFER_CPU_FALLBACK, "true");
  assert.equal(env.UPSCAYL_ENABLE_CPU_FALLBACK, "true");
  assert.equal(env.PYTHON_EXECUTABLE, "python-test");
  assert.equal(env.KEEP_SETTING, "preserved");
});

test("Python-first policy does not mutate the caller's environment object", () => {
  assert.ok(policy, "expected a shared derived-image engine policy module");
  const input = { UPSCAYL_PREFER_CPU_FALLBACK: "false" };
  policy.pythonPrimaryDerivedImageEnv(input);
  assert.deepEqual(input, { UPSCAYL_PREFER_CPU_FALLBACK: "false" });
});
