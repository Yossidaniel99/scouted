import { spawn, spawnSync } from "node:child_process";

if (process.env.NODE_ENV === "production" && !(process.env.DATABASE_URL ?? "").trim()) {
  console.error("DATABASE_URL is not set");
  process.exit(1);
}

const migrate = spawnSync(process.execPath, ["scripts/migrate.mjs"], {
  stdio: "inherit",
});
if (migrate.status !== 0) {
  process.exit(migrate.status ?? 1);
}

const port = process.env.PORT?.trim() || "3000";
const heap = process.env.NODE_OPTIONS?.includes("max-old-space-size")
  ? []
  : ["--max-old-space-size=384"];
const child = spawn(
  process.execPath,
  [...heap, "node_modules/next/dist/bin/next", "start", "-H", "0.0.0.0", "-p", port],
  { stdio: "inherit" },
);

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => {
    child.kill(signal);
  });
}

child.on("exit", (code, signal) => {
  if (signal) process.kill(process.pid, signal);
  process.exit(code ?? 1);
});
