# esm-viz 설계

**날짜** 2026-11-26

Node 프로세스가 실행되는 동안(주로 빌드) 어떤 모듈이 로드·캐시되는지, 메모리가 어떻게 늘어나는지를 기록하고 HTML 리포트 하나로 시각화하는 CLI 라이브러리.

## 목표

| 알고 싶은 것 | 보여 주는 방법 |
|---|---|
| 무거운 의존성: 어떤 패키지가 모듈 수·소스·메모리를 많이 차지하나, 누가 끌어오나 | 트리맵, "왜 로드됐나" 경로 |
| 로드 과정: 언제 무엇이 로드되고 메모리가 어떻게 늘었나 | heapUsed·rss 시간축 + 모듈 로드 눈금 |

- 범용: 어떤 Node 명령에도 붙는다. 첫 검증 대상은 `../blog-vanilla`의 빌드(`tsx scripts/build.ts`), 그다음 `../blog`의 `next build`
- ESM과 CJS를 모두 기록하고 구분해 표시한다

## 범위 밖 (첫 버전)

- 실시간 대시보드
- 브라우저 번들 분석
- 여러 번 측정한 결과의 비교
- npm 배포

## 기술 조건

- TypeScript. 런타임 의존성 0개. 개발 의존성은 `typescript`, `tsx`, `@types/node`
- Node 24 이상 (`module.registerHooks`). 더 낮은 버전은 확인 후 넓힌다
- 테스트: `node:test` + `tsx`

## 1. 사용법

```text
esm-viz [--heap] [--out esm-report.html] -- <명령> [인자...]

예) esm-viz -- tsx scripts/build.ts
    → 빌드는 평소대로 돌고, 끝나면 esm-report.html 생성
```

- CLI 없이 `node --import esm-viz/register app.js`로 직접 붙여도 기록은 남는다 (이때 리포트는 `esm-viz report <기록 폴더>`로 만든다)

## 2. 구조

```text
esm-viz -- <명령>
   │
   ├─ 1. CLI: 임시 기록 폴더 생성, NODE_OPTIONS에 --import esm-viz/register 추가, 명령 실행
   │         (ESM_VIZ_DIR 환경변수로 기록 폴더를 알린다)
   │
   ├─ 2. 대상 프로세스 안 (register)
   │     module.registerHooks({ resolve, load })
   │       resolve: parent · specifier → url  (import 관계)
   │       load:    format, 소스 크기, 시각, 직후의 heapUsed·rss
   │     이벤트마다 <기록 폴더>/<pid>-<threadId>-<시작시각>.ndjson 에 한 줄씩 동기 쓰기
   │     --heap 이면 종료 직전 v8.writeHeapSnapshot() → <pid>-<threadId>-<시작시각>.heapsnapshot
   │
   ├─ 3. CLI: 명령 종료 후 .ndjson 들을 읽어 ProcessRecord로 조립
   │         --heap 이면 스냅샷을 스크립트별로 집계
   │
   └─ 4. report: 데이터를 넣은 HTML 파일 하나 생성
```

| 파일 | 역할 | 어디서 도나 |
|---|---|---|
| `src/register.ts` | 기록 파일을 열고 hook을 등록한다 (부수 효과만) | 대상 프로세스 |
| `src/hooks.ts` | resolve·load hook 본체, 형식·크기·동적 import 판별 (테스트 가능) | 대상 프로세스 |
| `src/record.ts` | NDJSON 줄 → `ProcessRecord` 조립 | CLI |
| `src/heap.ts` | 힙 스냅샷 → `HeapByScript[]` | CLI |
| `src/collect.ts` | 패키지 묶기, 재사용 횟수, 경로 계산 (순수 함수) | CLI |
| `src/report/` | HTML 템플릿, 브라우저 스크립트, 트리맵 배치(순수 함수) | CLI → 브라우저 |
| `src/cli.ts` | 위 순서를 묶는다 | CLI |

## 3. 기록 형식

프로세스마다 NDJSON 파일 하나. CLI가 읽어 아래 형태로 조립한다.

```ts
interface ProcessRecord {
  pid: number;
  threadId: number;           // 워커 스레드면 0이 아니다. 스레드마다 따로 기록한다
  ppid: number;
  argv: string[];
  nodeVersion: string;
  startedAt: number;          // epoch ms
  durationMs: number;
  exitedNormally: boolean;    // exit 이벤트 줄이 있으면 true
  exitCode: number | null;
  measureError: string | null; // 측정이 내부 오류로 꺼졌으면 그 메시지
  modules: ModuleRecord[];    // 로드 순서
  edges: ImportEdge[];        // 중복 포함
  memory: MemorySample[];
  heap?: HeapByScript[];      // --heap 일 때만
}

interface ModuleRecord {
  url: string;                // file:///... 또는 node:fs
  format: "module" | "commonjs" | "json" | "builtin" | "wasm" | "other";
  sourceBytes: number;        // load hook이 받은 소스 크기. 비어 있으면 파일 크기. builtin은 0
  loadStartMs: number;        // 프로세스 시작 기준
  loadEndMs: number;
  firstParent: string | null; // 처음 끌어온 모듈. 진입점은 null
}

interface ImportEdge {
  from: string;
  to: string;
  specifier: string;          // 코드에 쓴 그대로
  dynamic: boolean;           // import() 인지 (추정, 아래 참고)
}

interface MemorySample {
  atMs: number;
  heapUsed: number;
  rss: number;
  afterUrl: string | null;    // 이 모듈 로드 직후에 잰 값
}

interface HeapByScript {
  url: string;
  bytes: number;              // 추정치
}
```

- **캐시**: 모듈은 `modules`에 한 번만 들어간다(처음 로드). 같은 `to`로 가는 `edges` 수가 재사용 횟수다
- **메모리 샘플**: 모듈 로드 직후마다 잰다. 두 샘플 사이 증가분은 GC 때문에 흔들리는 참고치로 표시한다
- **heap 추정**: 스냅샷에서 각 스크립트에 연결된 코드·함수·소스 문자열 크기의 합. 스크립트 자체 + `source` 문자열 + 그 스크립트를 가리키는 SharedFunctionInfo와 그 직속 code 노드(바이트코드 등) + 그 함수의 클로저. 한 노드는 한 번만 센다. 모듈 스코프의 큰 객체는 빠질 수 있다. 리포트에 "추정치"로 밝힌다
- **동적 import 판별**: resolve context에는 `import()` 표시가 없다. load hook이 받은 소스에서 문자열 리터럴 `import("x")`의 specifier를 모아 두고, 그 모듈에서 같은 specifier로 resolve하면 동적으로 본다. 변수로 만든 specifier는 정적으로 잡힌다
- **builtin**: 등록 전에 이미 캐시된 builtin(`node:fs` 등)은 load hook이 불리지 않는다. 그런 `node:` resolve는 첫 resolve 시각에 크기 0인 builtin 모듈로 넣는다
- **TypeScript**: tsx 같은 로더를 거치면 load hook은 변환된 JS를 받는다. `.ts`의 `sourceBytes`는 변환 뒤 크기다
- **기록하지 않는 것**: 소스 내용(크기만), 패키지 이름·버전(조립 단계에서 경로의 `node_modules/<이름>`과 그 `package.json`으로 붙인다)

## 4. 리포트 화면

HTML 파일 하나. 외부 라이브러리 없이 SVG를 직접 그린다. 오프라인에서 열린다.

```text
┌ 요약: 모듈 수(ESM·CJS·JSON·builtin) │ 소스 합계 │ 최대 heap·rss │ 시간 │ 프로세스 ▾ ┐
├ 시간축: heapUsed·rss 선 + 모듈 로드 눈금                                        ┤
├ 트리맵 (패키지 → 모듈)                         │ 상세 패널                         ┤
│ [소스 크기 | heap 추정 | 모듈 수]              │ 모듈 수, 크기, heap, 재사용, 경로 │
└────────────────────────────────────────────────┴───────────────────────────────────┘
```

- **트리맵**: 패키지 → 모듈 2단계. 내 코드는 `(project)`로 묶는다. 클릭하면 들어가고, 바깥으로 나오는 경로 표시가 있다. squarified 배치
- **크기 기준 전환**: 소스 크기(기본) / heap 추정(`--heap`일 때만) / 모듈 수
- **연결**
  - 트리맵에서 선택 → 시간축에서 해당 모듈 눈금 강조, 처음~끝 구간 음영
  - 시간축 구간 드래그 → 트리맵을 그 구간에 로드된 모듈로 거른다
- **왜 로드됐나**: `firstParent`를 따라 진입점까지의 경로. 다른 import 위치는 "그 밖에 n곳"으로 접는다
- **여러 프로세스**: 선택 상자(명령줄 요약, 모듈 수). 기본은 모듈이 가장 많은 프로세스. 프로세스끼리 합치지 않는다
- **빌드 실패**: 상단에 exit code 배너. 정상 종료되지 않은 프로세스는 표시한다
- **다크모드**: `prefers-color-scheme`
- **데이터 넣기**: `<script type="application/json">`. `<`를 `<`로 이스케이프한다

## 5. 오류 처리

측정 도구 때문에 대상이 망가지면 안 된다.

- hook 로직은 전부 try/catch. 결과는 언제나 `nextResolve`·`nextLoad`의 것을 그대로 돌려준다. 첫 내부 오류를 한 줄 기록하고 그 프로세스의 측정을 끈다
- 소스는 바꾸지 않는다
- 기록은 이벤트마다 동기로 한 줄씩 쓴다. 프로세스가 강제 종료돼도 그때까지는 남는다
- 대상이 실패해도 리포트를 만든다. CLI는 대상과 같은 exit code로 끝난다
- esm-viz 자신의 모듈은 기록하지 않는다
- 힙 스냅샷 분석은 대상이 끝난 뒤 CLI에서 한다. 스냅샷이 수백 MB일 수 있음을 README에 적는다

## 6. 먼저 확인할 위험

첫 태스크에서 실제로 돌려 확인하고, 다르면 설계를 고친다.

1. `tsx`의 자체 hook(`module.register`)과 함께 돌 때 순서와 URL이 기대대로인가
2. `registerHooks`의 load hook에서 CJS 소스가 비어 오는가 → 비면 `fs.statSync` 크기로 대신
3. Next 워커처럼 `NODE_OPTIONS`를 지우거나 덮어쓰는 자식 프로세스가 있는가

### 확인 결과 (2026-11-26, Node 24.18.0 · tsx 4.23.15)

| 위험 | 결과 |
|---|---|
| 1. tsx와 함께 | 문제없다. tsx CLI(부모)와 실제 실행(자식) 두 프로세스 모두 기록된다. `.ts`는 `file:///.../a.ts`로 resolve되고 load는 변환된 JS(`format: "module"`)를 받는다 |
| 2. CJS 소스 | 비어 오지 않는다. `import`로 들어온 CJS는 Buffer, `require`로 들어온 CJS는 string이다. 비는 경우를 대비해 `statSync` 대체는 남긴다 |
| 3. Next 워커 | 문제없다. `next build`(Next 16.4.6)에서 프로세스 21개가 기록됐다. 빌드 워커 `jest-worker/processChild.js` 15개와 turbopack 노드 풀 1개가 모두 들어 있다. Next가 `NODE_OPTIONS`를 지우지 않고 파싱해 다시 직렬화해서 `--import`가 살아남는다(`node_modules/next/dist/lib/worker.js:77,84`, `server/lib/utils.js:196,275`). worker thread는 쓰지 않아 `threadId`는 전부 0이다. 워커 15개는 정상 종료 표시(`exitedNormally`)가 없어 리포트 위에 경고가 뜬다(원인은 확인하지 않았다) |

그 밖에 확인한 것

- resolve context는 `parentURL` `importAttributes` `conditions`뿐이다. 동적 import 표시가 없다 → 3장의 판별 방식
- builtin은 이미 캐시됐으면 load hook이 불리지 않고, `require`로 여러 번 쓰이면 load가 여러 번 불린다 → register에서 URL마다 첫 load만 기록한다
- `require.resolve`처럼 resolve만 하고 load하지 않는 URL(esbuild의 `.exe`)이 있다 → 조립할 때 load된 모듈로 가는 edge만 남긴다
- `--import`의 parent는 디렉터리 URL(`file:///.../`)이다 → 기록된 모듈이 아닌 parent는 `firstParent: null`
- Node 24는 `src/*.ts`를 그대로 실행한다(타입 제거). `node_modules` 밖이면 경고도 없다
- 힙 스냅샷: 스크립트는 `SharedFunctionInfo --script--> (type "code", name = URL)` 노드다. 스크립트 노드에는 `source` 문자열 edge가 있다. ESM은 `file:///` URL, CJS는 OS 경로(`C:\...`)로 이름이 붙는다
- CJS가 CJS를 require하면 load 결과에 format이 비어 온다 → 확장자로 추정한다 (.json·.wasm·.node 외에는 commonjs)

## 7. 테스트

- **단위**: `collect`(패키지 묶기, `@scope/name`, 재사용 횟수, 경로), 트리맵 배치(넓이 비율, 겹침 없음), 힙 집계(작은 스냅샷 fixture), `record`(NDJSON 조립, 중간에 끊긴 파일), JSON 이스케이프
- **통합**: `fixtures/`의 작은 프로젝트를 CLI로 실행해 기록을 검사한다
  - ESM → CJS·JSON·builtin import, 동적 `import()`
  - 자식 프로세스를 띄우는 fixture (여러 프로세스 수집)
  - `tsx`로 실행하는 fixture (위험 1)
  - 실패하는 fixture (exit code 전달, 배너)
- **실제 검증**: blog-vanilla 빌드에 돌려 리포트를 브라우저로 연다. 그다음 `next build`
