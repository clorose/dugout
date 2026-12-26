# lycao 남은 일 (1.0.0 로드맵)

작업을 끝내면 그 줄을 지우고, 새로 생긴 일은 여기에 적는다.
작업 지침은 `AGENTS.md`, 아키텍처·설계는 `ARCHITECTURE.md`.

1.0까지 빠르게 간다: 0.6 데스크톱 앱 → 0.7 채팅에 이미지·HTML → 1.0. 나머지 기능은 1.0 뒤에 천천히 넣는다.

## 0.5 — 1:1 채널을 매일 쓸 수 있게

- 쓰다가 불편한 것은 0.5.x로 바로 고쳐서 낸다
- 1:1 작업을 따로 만든 작업 폴더가 아니라 원래 폴더에서 바로 하는 선택지 (써 보고 필요하면)
- 실제 CLI로 재시도·세션 재시작·압축 모드(`--lang compact`) 확인

## 0.6 — 데스크톱 앱

- 데스크톱 앱(Tauri, `desktop/`): Node 없는 사람도 쓰게 창·메뉴바 아이콘 + 내장 Node로 `ui/server.mjs` 실행(웹 UI·Tailscale 폰 접속 유지). GitHub Releases에 `.dmg`, macOS Homebrew Cask(`brew install --cask`). 애플 서명은 하지 않고, 여는 방법과 이유(연 99달러)를 설치 안내에 적는다
- 맥 앱은 Apple Silicon만 낸다 (Intel 맥은 `npm i -g lycao`로 브라우저에서 쓴다)
- 자동 업데이트, 창을 닫았다가 메뉴바·Dock에서 다시 여는 동작 확인

## 0.7 — 채팅에 이미지·HTML 띄우기

0.7.0은 GitHub와 npm에 모두 올렸다 (2026-12-26). 0.7.1로 묶어 낼 것은 `CHANGELOG.md`의 `[Unreleased]`에 있다.

0.7.1에 넣을 것:

- (하는 중, `feat/open-files`) 답 속 파일 링크(`[이름](file:///…)`)를 이름만 보이게 하고, 누르면 lycao 안에서 열기. 프로젝트 폴더 안의 것만
- 채팅 탭: 만들었다(`feat/chat-tabs`). 사용자가 실제로 써 보고 모양을 정한다
- 지시 바의 `AI가 나누기` 모델 목록(`ui/app/dispatch.js`의 `howMenu`·`howSelect`)은 아직 등록한 모델만 나온다. 다른 곳은 모두 로그인한 AI의 모델이 나온다
- 아이콘과 화면의 보라색 바꾸기: 아이콘은 2-D(차콜 + 사바나 앰버)로 정했고 제미나이 채팅(`Readme Verification And Review`, 브랜치 `indigo-yak`)이 만든다. 끝나면 받아서 빠진 파일과 이름(그 브랜치는 이름을 바꾸기 전 것)을 확인하고, 화면 색은 내가 바꾼다. 바꾼 화면을 그림으로 먼저 보여 준다. 바꿀 곳: `ui/mark.svg`, `ui/logo.svg`, `ui/app.css`의 `--accent`, `desktop/loading/index.html`, `desktop/src-tauri/icons/`
- npm에 `lycao`를 올린 뒤 예전 패키지에 `npm deprecate duggle "lycao로 이름을 바꿨습니다"`로 알린다 (사용자가 직접)
- `/clear`를 치면 누적 토큰도 0으로. 설정에 전체·주간·일간 누적 토큰 (사용자가 하자고 하면 화면 그림부터)

0.7과 상관없이 나중에 할 것:

- 서브에이전트 표시가 Orca와 닮았다. 알약 단추 대신 답 속 `한 일` 줄 아래에 이어서 보이기

## 1.0 — 정식 출시

- CLI·데이터 포맷 안정화
- 리눅스 앱: 서버는 이미 돈다. `desktop/build.mjs`에 리눅스 묶기, 알림(`notify.rs`는 맥만), 트레이 아이콘
- 윈도우 앱(`.exe`), 리눅스 앱 다음에. 먼저 WSL 없이 윈도우에서 도는 것이 되어야 한다: `/bin/sh`로 켜는 곳(`ui/server.mjs`의 `onPath`, `lib/servers.mjs`), `ps`·`lsof`로 찾는 곳(`lib/live.mjs`, `lib/servers.mjs`), 터미널(`lib/ptyd.mjs`의 유닉스 소켓과 셸), 멈추기 신호, 격리(`lib/sandbox.mjs`). 그 전까지 윈도우는 WSL로 쓴다

## 1.0 뒤 — 기능 확장

- 웹: 의장 토론을 회의처럼 보여 주기 (의장석·참가자 자리, 지금 말하는 사람 강조, 지목은 화살표, 경고는 ⚠️, 쟁점별 합의·갈린 점 칸). 재료는 기록의 `kind: 'chair'`(`next`, `warn`)와 결론
- Discord: `#대시보드`, 한 번에 지시, `!모델`, `!정리`·[이 문서로 작업] 버튼
- 조건 붙은 지시("테스트 통과하면 커밋"), 하루 일지를 앨리스 mdx 초안으로
- 다국어: Discord `/` 메뉴의 영어·일본어·중국어 표시를 실제 Discord 클라이언트에서 확인 (지금은 이름·길이 규칙만 `test/i18n-runtime.test.mjs`로 검사)
