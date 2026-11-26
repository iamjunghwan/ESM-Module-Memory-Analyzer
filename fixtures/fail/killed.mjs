import { loaded } from "./loaded.mjs";

console.error("스스로 강제 종료한다", loaded);
process.kill(process.pid, "SIGKILL");
