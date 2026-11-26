# 프로세스 표 설계

**날짜** 2026-11-26

next build 리포트에는 프로세스가 21개 있다. 선택 상자는 `pid · processChild.js · 모듈 340`만 보여 준다. 그래서 각 프로세스가 무슨 일을 하는지 알 수 없다. 이 선택 상자를 프로세스 표로 바꾼다.

## 데이터에서 얻는 단서

| 보이는 이름 | 하는 일 | 단서 |
|---|---|---|
| next build ×2 | 바깥은 Next CLI다. 자기 자신을 다시 띄우고, 안쪽이 실제 빌드를 한다 | 자식의 entry가 자신과 같다 |
| processChild.js ×15 | 페이지 하나씩 생성 | 처음 불러온 프로젝트 JS = `.next/server/app/(ko)/[slug]/page.js` |
| pool_entry-[turbopack-node]… | Turbopack PostCSS 변환 | entry 파일 이름 |
| tsc ×2 | 타입 검사 | entry `typescript/bin/tsc` |
| pnpm.mjs / pnpm.cjs | pnpm 실행기 | entry `pnpm/bin/pnpm.*` |

## 1. 역할 이름 — `processRole(argv, relaunches)`

entry(`argv[1]`, `\`→`/`)를 아래 표에 차례로 맞춘다. 처음 맞는 것을 쓴다.

| entry 패턴 | 이름 |
|---|---|
| `/next/dist/bin/next` | 자식 중에 같은 entry가 있으면 `Next CLI`, 없으면 `Next 빌드` |
| `/jest-worker/processChild.js` | `Next 빌드 워커` |
| `pool_entry-[turbopack-node]_transforms_postcss` | `Turbopack PostCSS 변환` |
| `pool_entry-[turbopack-node]` | `Turbopack 변환` |
| `/typescript/bin/tsc` | `타입 검사 (tsc)` |
| `/pnpm/bin/pnpm.cjs·mjs·js` | `pnpm 실행기` |
| `/tsx/dist/cli.js·mjs` | `tsx 실행기` |
| `/tailwindcss/` + `cli` | `Tailwind CSS` |
| 그 밖에 `node_modules` 안 | `<패키지> › <파일 이름>` |
| 그 밖에 | 파일 이름 (`build.ts`). entry가 없으면 `node` |

- **대표 파일:** 그 프로세스가 처음 불러온 프로젝트 모듈 중 ESM이나 CJS인 것이다(json은 건너뛴다). 없으면 `argv.slice(2)`를 공백으로 이어 쓴다.

## 2. 트리와 묶음 — `buildProcessTree(procs)`

- **부모:** 워커 스레드(threadId ≠ 0)는 같은 pid의 메인 스레드 아래에 둔다. 나머지는 `ppid`와 같은 pid를 가진 메인 스레드 아래에 둔다. 부모가 데이터에 없으면 뿌리다.
- **정렬:** 형제는 `startedAt` 오름차순으로 늘어놓는다. 순환이 있어도 멈추고, 모든 프로세스가 한 번씩 나온다.
- **묶음:** 같은 부모 아래 같은 역할 이름을 가진 형제가 3개 이상이면 한 행(group)으로 묶는다. 묶음은 그중 처음 나온 형제 자리에 둔다.

## 3. 표

- **위치:** 요약 아래, 시간축 위. 요약의 프로세스 선택 상자는 없앤다.
- **열:** 하는 일, 대표 파일 · 인자, 시간, 최대 rss, 모듈, 상태(종료 기록 없음 · 끊김)
- **묶음 행:** "Next 빌드 워커 15개"처럼 보인다. 시간·rss·모듈 수는 최소–최대 범위로, 상태는 종류별 개수로 보인다.
- **펼치기:** ▸/▾ 버튼으로 접고 펼친다. 처음에는 선택된 프로세스까지 가는 경로와 선택된 프로세스 자신을 펼친다.
- **선택:** 프로세스 행을 누르면 그 프로세스를 고른다. 선택된 행은 강조한다.
- **기본 선택:** 지금처럼 모듈이 가장 많은 프로세스다.
- **스크롤:** 표 높이는 최대 320px이고, 넘치면 스크롤한다.
- **숨기기:** 프로세스가 하나뿐이면 표를 숨긴다.

## 4. 코드

- `src/report/processes.ts`: `processRole`, `buildProcessTree`. 순수 함수이고, `squarify`처럼 `toString()`으로 리포트에 넣는다.
- 데이터 형식(`ReportData`)은 바꾸지 않는다. 그래서 기존 리포트도 다시 렌더링하면 표가 나온다.

## 5. 테스트

- **단위:** next build 모양의 fixture로 확인한다.
  - pnpm과 Next CLI가 뿌리, 그 아래 Next 빌드
  - tsc, Turbopack 변환, 워커 15개 묶음
  - 사전에 없는 도구의 이름, 프로젝트 스크립트의 이름
  - 워커 스레드, 순환하는 ppid, 둘뿐인 형제는 묶지 않음
- **화면:** `reports/blog-next.html` 데이터를 다시 렌더링하고 headless 스크린샷으로 확인한다.
