import assert from "node:assert/strict";
import { test } from "node:test";
import { parseArgs, toShellCommand, withRegister } from "./cli.ts";

test("parseArgs는 -- 뒤를 실행할 명령으로 받는다", () => {
  assert.deepEqual(parseArgs(["--", "tsx", "scripts/build.ts"]), { kind: "run", heap: false, out: "esm-report.html", command: ["tsx", "scripts/build.ts"] });
  assert.deepEqual(parseArgs(["--heap", "--out", "r.html", "--", "node", "--heap", "a.js"]), {
    kind: "run", heap: true, out: "r.html", command: ["node", "--heap", "a.js"],
  });
});

test("parseArgs는 report 하위 명령을 받는다", () => {
  assert.deepEqual(parseArgs(["report", ".esm-viz"]), { kind: "report", dir: ".esm-viz", out: "esm-report.html" });
  assert.deepEqual(parseArgs(["report", "d", "--out", "x.html"]), { kind: "report", dir: "d", out: "x.html" });
});

test("parseArgs는 잘못된 입력에 이유를 붙여 도움말로 보낸다", () => {
  assert.equal(parseArgs([]).kind, "help");
  assert.match((parseArgs([]) as { error?: string }).error ?? "", /명령/);
  assert.match((parseArgs(["--out"]) as { error?: string }).error ?? "", /--out/);
  assert.match((parseArgs(["report"]) as { error?: string }).error ?? "", /기록 폴더/);
  assert.match((parseArgs(["build"]) as { error?: string }).error ?? "", /build/);
  assert.deepEqual(parseArgs(["--help"]), { kind: "help" });
});

test("toShellCommand는 공백·따옴표가 있는 인자만 감싼다", () => {
  assert.equal(toShellCommand(["tsx", "scripts/build.ts"], "win32"), "tsx scripts/build.ts");
  assert.equal(toShellCommand(["C:\\Program Files\\nodejs\\node.exe", "a b.js"], "win32"), '"C:\\Program Files\\nodejs\\node.exe" "a b.js"');
  assert.equal(toShellCommand(['say "hi"'], "win32"), '"say ""hi"""');
  assert.equal(toShellCommand(["echo", "it's"], "linux"), "echo 'it'\\''s'");
  assert.equal(toShellCommand([""], "linux"), "''");
  assert.equal(toShellCommand(["printf", "a\\b"], "linux"), "printf 'a\\b'");
  assert.equal(toShellCommand(["C:\\tools\\x.exe"], "win32"), "C:\\tools\\x.exe");
});

test("withRegister는 기존 NODE_OPTIONS 뒤에 --import를 붙인다", () => {
  assert.equal(withRegister(undefined, "file:///r.js"), "--import file:///r.js");
  assert.equal(withRegister("  --max-old-space-size=4096 ", "file:///r.js"), "--max-old-space-size=4096 --import file:///r.js");
});
