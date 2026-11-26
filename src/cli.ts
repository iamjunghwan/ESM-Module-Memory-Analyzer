#!/usr/bin/env node
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { constants as osConstants, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { buildReport } from "./collect.ts";
import { readRecords } from "./record.ts";
import { renderHtml } from "./report/html.ts";

export type CliArgs =
  | { kind: "run"; heap: boolean; out: string; command: string[] }
  | { kind: "report"; dir: string; out: string }
  | { kind: "help"; error?: string };

export const USAGE = `사용법:
  esm-viz [--heap] [--out esm-report.html] -- <명령> [인자...]
  esm-viz report <기록 폴더> [--out esm-report.html]

  --heap   종료 직전 힙 스냅샷을 떠서 모듈별 heap을 추정한다 (스냅샷은 수백 MB일 수 있다)
  --out    리포트 파일 경로 (기본 esm-report.html)`;

export function parseArgs(argv: string[]): CliArgs {
  const dash = argv.indexOf("--");
  const own = dash === -1 ? argv : argv.slice(0, dash);
  const command = dash === -1 ? [] : argv.slice(dash + 1);
  let heap = false;
  let out = "esm-report.html";
  const rest: string[] = [];
  for (let i = 0; i < own.length; i++) {
    const arg = own[i] as string;
    if (arg === "--heap") heap = true;
    else if (arg === "--out") {
      const value = own[++i];
      if (!value) return { kind: "help", error: "--out 뒤에 파일 경로가 필요하다" };
      out = value;
    } else if (arg === "-h" || arg === "--help") return { kind: "help" };
    else rest.push(arg);
  }
  if (rest[0] === "report") {
    if (rest.length !== 2) return { kind: "help", error: "report에는 기록 폴더 하나가 필요하다" };
    return { kind: "report", dir: rest[1] as string, out };
  }
  if (rest.length > 0) return { kind: "help", error: `알 수 없는 인자: ${rest.join(" ")}` };
  if (command.length === 0) return { kind: "help", error: "-- 뒤에 실행할 명령이 필요하다" };
  return { kind: "run", heap, out, command };
}

export function toShellCommand(parts: string[], platform: NodeJS.Platform = process.platform): string {
  // POSIX 셸에서 \는 이스케이프 문자라 win32에서만 그대로 둔다
  const safe = platform === "win32" ? /^[\w@+=:,./\\-]+$/ : /^[\w@+=:,./-]+$/;
  return parts
    .map((part) => {
      if (safe.test(part)) return part;
      return platform === "win32" ? `"${part.replace(/"/g, '""')}"` : `'${part.replace(/'/g, "'\\''")}'`;
    })
    .join(" ");
}

export function withRegister(nodeOptions: string | undefined, registerUrl: string): string {
  return [nodeOptions?.trim(), `--import ${registerUrl}`].filter(Boolean).join(" ");
}

/** src에서 돌면 register.ts, dist에서 돌면 register.js */
function registerUrl(): string {
  const ext = import.meta.url.endsWith(".ts") ? ".ts" : ".js";
  return new URL(`./register${ext}`, import.meta.url).href;
}

function runCommand(command: string[], env: NodeJS.ProcessEnv): Promise<number | null> {
  return new Promise((resolveExit) => {
    // 터미널의 Ctrl-C는 자식에게도 간다. 우리는 죽지 않고 남아서 부분 리포트를 쓴다
    const ignore = () => {};
    const signals = ["SIGINT", "SIGTERM"] as const;
    for (const name of signals) process.on(name, ignore);
    const done = (code: number | null) => {
      for (const name of signals) process.off(name, ignore);
      resolveExit(code);
    };
    // Windows의 .cmd 셈(tsx, pnpm)을 찾으려고 셸을 거친다. 인자는 직접 감싸 한 줄로 넘긴다
    const child = spawn(toShellCommand(command), { stdio: "inherit", env, shell: true });
    child.on("error", (error) => {
      process.stderr.write(`esm-viz: 명령을 실행하지 못했다: ${error.message}\n`);
      done(127);
    });
    child.on("exit", (code, signal) => {
      const number = signal ? osConstants.signals[signal] : undefined;
      done(code ?? (number !== undefined ? 128 + number : signal ? 1 : null));
    });
  });
}

function writeReport(dir: string, out: string, command: string[], exitCode: number | null): void {
  const records = readRecords(dir, (message) => process.stderr.write(`esm-viz: ${message}\n`));
  const data = buildReport(records, { cwd: process.cwd(), command, exitCode });
  const file = resolve(out);
  writeFileSync(file, renderHtml(data));
  const modules = data.processes.reduce((s, p) => s + p.modules.length, 0);
  process.stderr.write(`esm-viz: 리포트 ${file} (프로세스 ${data.processes.length}개, 모듈 ${modules}개)\n`);
}

export async function main(argv: string[]): Promise<number> {
  const args = parseArgs(argv);
  if (args.kind === "help") {
    process.stderr.write(`${args.error ? `esm-viz: ${args.error}\n\n` : ""}${USAGE}\n`);
    return args.error ? 2 : 0;
  }
  if (args.kind === "report") {
    writeReport(resolve(args.dir), args.out, [], null);
    return 0;
  }

  const dir = mkdtempSync(join(tmpdir(), "esm-viz-"));
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    ESM_VIZ_DIR: dir,
    NODE_OPTIONS: withRegister(process.env.NODE_OPTIONS, registerUrl()),
  };
  if (args.heap) env.ESM_VIZ_HEAP = "1";
  else delete env.ESM_VIZ_HEAP;

  const code = await runCommand(args.command, env);
  try {
    writeReport(dir, args.out, args.command, code);
  } catch (error) {
    process.stderr.write(`esm-viz: 리포트를 만들지 못했다: ${error instanceof Error ? error.message : String(error)}\n기록은 ${dir}에 남겨 두었다\n`);
    return code === null || code === 0 ? 1 : code;
  }
  try {
    rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
  } catch {
    process.stderr.write(`esm-viz: 임시 기록 ${dir}을 지우지 못했다\n`);
  }
  return code ?? 1;
}

if ((import.meta as ImportMeta & { main?: boolean }).main) {
  main(process.argv.slice(2)).then(
    (code) => {
      process.exitCode = code;
    },
    (error: unknown) => {
      process.stderr.write(`esm-viz: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`);
      process.exitCode = 1;
    },
  );
}
