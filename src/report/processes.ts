export interface ProcInput {
  pid: number;
  threadId: number;
  ppid: number;
  startedAt: number;
  argv: string[];
  /** 처음 불러온 프로젝트 JS 모듈의 라벨. 없으면 null */
  mainFile: string | null;
}

export interface ProcNode {
  kind: "process";
  index: number;
  role: string;
  detail: string;
  children: ProcRow[];
}

export interface ProcGroup {
  kind: "group";
  key: string;
  role: string;
  members: ProcNode[];
}

export type ProcRow = ProcNode | ProcGroup;

/**
 * entry 스크립트(argv[1])로 사람이 읽는 역할 이름을 붙인다.
 * relaunches: 자식 중에 같은 entry가 있다 (Next CLI가 자기 자신을 다시 띄우는 경우).
 * 브라우저 스크립트에 toString()으로 들어가므로 바깥을 참조하지 않는다.
 */
export function processRole(argv: string[], relaunches: boolean): string {
  const entry = (argv[1] ?? "").replace(/\\/g, "/");
  if (/\/next\/dist\/bin\/next$/.test(entry)) return relaunches ? "Next CLI" : "Next 빌드";
  // tsc --showConfig는 검사 없이 tsconfig의 최종 설정만 출력한다 (Next가 검사 전에 띄운다)
  if (/\/typescript\/bin\/tsc$/.test(entry) && argv.includes("--showConfig")) return "tsconfig 읽기 (tsc)";
  const known: [RegExp, string][] = [
    [/\/jest-worker\/processChild\.js$/, "Next 빌드 워커"],
    [/pool_entry-\[turbopack-node\]_transforms_postcss/, "Turbopack PostCSS 변환"],
    [/pool_entry-\[turbopack-node\]/, "Turbopack 변환"],
    [/\/typescript\/bin\/tsc$/, "타입 검사 (tsc)"],
    [/\/pnpm\/bin\/pnpm\.[cm]?js$/, "pnpm 실행기"],
    [/\/tsx\/dist\/cli\.m?js$/, "tsx 실행기"],
    [/\/tailwindcss\/(.*\/)?cli/, "Tailwind CSS"],
  ];
  for (const [pattern, name] of known) if (pattern.test(entry)) return name;
  if (entry === "") return "node";
  const base = entry.split("/").pop() || entry;
  const marker = "/node_modules/";
  const at = entry.lastIndexOf(marker);
  if (at === -1) return base;
  const parts = entry.slice(at + marker.length).split("/");
  const pkg = parts[0]?.startsWith("@") ? parts.slice(0, 2).join("/") : (parts[0] ?? "");
  return `${pkg} › ${base}`;
}

/**
 * 프로세스를 부모·자식 트리로 늘어놓고, 같은 부모 아래 같은 역할이 셋 이상이면 묶는다.
 * 브라우저 스크립트에 toString()으로 들어간다. 바깥에서는 processRole만 부른다.
 */
export function buildProcessTree(procs: ProcInput[]): ProcRow[] {
  const entryOf = (p: ProcInput) => (p.argv[1] ?? "").replace(/\\/g, "/");
  const parentOf = (i: number): number => {
    const p = procs[i] as ProcInput;
    const host = p.threadId !== 0 ? p.pid : p.ppid;
    const j = procs.findIndex((q) => q.pid === host && q.threadId === 0);
    return j === i ? -1 : j;
  };
  const kids = new Map<number, number[]>();
  const roots: number[] = [];
  procs.forEach((_, i) => {
    const parent = parentOf(i);
    if (parent < 0) roots.push(i);
    else kids.set(parent, [...(kids.get(parent) ?? []), i]);
  });
  const byStart = (a: number, b: number) => (procs[a] as ProcInput).startedAt - (procs[b] as ProcInput).startedAt;

  const group = (nodes: ProcNode[], parent: number): ProcRow[] => {
    const byRole = new Map<string, ProcNode[]>();
    for (const n of nodes) byRole.set(n.role, [...(byRole.get(n.role) ?? []), n]);
    const out: ProcRow[] = [];
    const placed = new Set<string>();
    for (const n of nodes) {
      const same = byRole.get(n.role) ?? [n];
      if (same.length < 3) out.push(n);
      else if (!placed.has(n.role)) {
        placed.add(n.role);
        out.push({ kind: "group", key: `${parent}:${n.role}`, role: n.role, members: same });
      }
    }
    return out;
  };

  const seen = new Set<number>();
  const build = (i: number): ProcNode | null => {
    if (seen.has(i)) return null;
    seen.add(i);
    const p = procs[i] as ProcInput;
    const childIndexes = [...(kids.get(i) ?? [])].sort(byStart);
    const relaunches = childIndexes.some((k) => entryOf(procs[k] as ProcInput) === entryOf(p));
    const children: ProcNode[] = [];
    for (const k of childIndexes) {
      const child = build(k);
      if (child) children.push(child);
    }
    return {
      kind: "process",
      index: i,
      role: processRole(p.argv, relaunches),
      detail: p.mainFile ?? p.argv.slice(2).join(" "),
      children: group(children, i),
    };
  };

  const top: ProcNode[] = [];
  for (const r of [...roots].sort(byStart)) {
    const n = build(r);
    if (n) top.push(n);
  }
  // 순환하는 ppid 때문에 뿌리에서 닿지 않은 것
  for (let i = 0; i < procs.length; i++) {
    const n = build(i);
    if (n) top.push(n);
  }
  return group(top, -1);
}
