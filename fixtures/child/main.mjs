import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const child = spawnSync(process.execPath, [fileURLToPath(new URL("./child.mjs", import.meta.url))], { stdio: "inherit" });
process.exitCode = child.status ?? 1;
