export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  if (process.env.NEXT_PHASE === "phase-production-build") return;
  const { ensureMemoryLogger } = await import("./lib/memory");
  ensureMemoryLogger();
  const { ensureStorageLogger } = await import("./lib/storage-guard");
  ensureStorageLogger();
  const { ensureRefreshLoop } = await import("./lib/refresh");
  ensureRefreshLoop();
}
