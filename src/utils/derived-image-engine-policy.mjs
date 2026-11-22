export function pythonPrimaryDerivedImageEnv(env = process.env) {
  return {
    ...env,
    UPSCAYL_PREFER_CPU_FALLBACK: "true",
    UPSCAYL_ENABLE_CPU_FALLBACK: "true",
  };
}
