# esm-viz

Node 프로세스가 도는 동안 어떤 모듈이 로드·캐시되는지, 메모리가 어떻게 늘어나는지 기록하고 HTML 리포트 하나로 보여 준다. 런타임 의존성은 없다.

## 요구 사항

- Node 24.2 이상 (`module.registerHooks`)

## 사용법

```text
esm-viz [--heap] [--out esm-report.html] -- <명령> [인자...]
esm-viz report <기록 폴더> [--out esm-report.html]
```

```bash
pnpm build
node /path/to/esm-viz/dist/cli.js -- pnpm exec tsx scripts/build.ts
# → 빌드는 평소대로 돌고, 끝나면 esm-report.html
```

CLI 없이 직접 붙일 수도 있다. 기록은 `ESM_VIZ_DIR`(없으면 `./.esm-viz`)에 남는다. `ESM_VIZ_DIR`는 절대 경로로 준다(자식 프로세스의 작업 폴더가 다를 수 있다). 직접 붙인 실행은 기록이 쌓이므로 실행 사이에 기록 폴더를 비운다.

```bash
node --import /path/to/esm-viz/dist/register.js app.js
node /path/to/esm-viz/dist/cli.js report .esm-viz
```

## 리포트

- 요약: 모듈 수(ESM·CJS·JSON·builtin), 소스 합계, 최대 heapUsed·rss, 시간, 프로세스 선택
- 시간축: heapUsed·rss 선과 모듈 로드 눈금. 드래그하면 그 구간에 로드된 모듈만 트리맵에 남는다
- 트리맵: 패키지 → 모듈. 크기 기준은 소스 크기, heap 추정(`--heap`), 모듈 수
- 상세: 재사용(import) 횟수, 누가 끌어왔나, 진입점부터의 로드 경로

## 알아 둘 것

- **자식 프로세스**: `NODE_OPTIONS`를 물려받는 자식은 따로 기록된다. 기본으로 모듈이 가장 많은 프로세스를 보여 준다
- **`--heap`**: 프로세스마다 종료 직전 힙 스냅샷을 뜬다. 스냅샷은 수백 MB일 수 있고 시간이 걸린다. 분석은 명령이 끝난 뒤 CLI에서 한다. 너무 크면(문자열 한계) 건너뛰고 경고한다
- **heap 추정**: 스크립트에 연결된 코드·함수·소스 문자열 크기의 합이다. 모듈 스코프에서 만든 큰 객체는 빠질 수 있다
- **메모리 증가분**: 모듈 로드 직후마다 잰다. GC 때문에 흔들리는 참고치다
- **로드 시간**: 소스를 가져와 변환하는 데 걸린 시간이다. 모듈을 평가(실행)하는 시간은 들어 있지 않다. ESM의 메모리 표본도 방금 로드한 모듈이 아니라 그때까지 평가된 결과를 반영한다
- **import 횟수**: resolve를 모두 센다. 뜨거운 코드 안의 지연 `require()`는 횟수를 부풀린다
- **`--heap` 한계**: 아주 큰 빌드에서는 스냅샷을 파싱하다 CLI의 메모리가 바닥날 수 있다. 강제 종료된 워커는 스냅샷을 남기지 못한다
- **Windows cmd.exe**: 인자 안의 `%VAR%`는 셸이 그대로 확장한다
- **동적 import 판별**: 소스의 문자열 리터럴 `import("x")`만 동적으로 본다
- **TypeScript**: tsx 같은 로더를 거치면 변환된 JS 크기가 소스 크기로 잡힌다
- **측정이 대상을 망가뜨리지 않는다**: hook은 결과를 바꾸지 않고, 내부 오류가 나면 그 프로세스의 측정만 끈다. 대상이 실패해도 리포트는 만들고, CLI는 대상과 같은 exit code로 끝난다

## 개발

```bash
pnpm install
pnpm test
pnpm typecheck
pnpm build
```
