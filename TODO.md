# duggle 남은 일 (1.0.0 로드맵)

작업을 끝내면 그 줄을 지우고, 새로 생긴 일은 여기에 적는다.
작업 지침은 `AGENTS.md`, 아키텍처·설계는 `ARCHITECTURE.md`.

## 0.x — 기능 확장

- 문서 정책 결정 1건: `README.md` 한 번에 지시 번호 규칙 정리 (`1/ 커밋해 3/ 테스트 돌려` 한 줄 다중 번호 vs `줄 맨 앞만 번호`, `test/dispatch-parse.test.mjs:76`)

- 웹: 의장 토론을 회의처럼 보여 주기 (의장석·참가자 자리, 지금 말하는 사람 강조, 지목은 화살표, 경고는 ⚠️, 쟁점별 합의·갈린 점 칸). 재료는 기록의 `kind: 'chair'`(`next`, `warn`)와 결론
- Discord: `#대시보드`, 한 번에 지시, `!모델`, `!정리`·[이 문서로 작업] 버튼
- 조건 붙은 지시("테스트 통과하면 커밋"), 하루 일지를 앨리스 mdx 초안으로
- 실제 CLI로 재시도·세션 재시작·압축 모드(`--lang compact`) 확인
- 다국어: AI가 쓰는 글도 고른 언어로 나오게 하기. 허들 한 줄 요약(`lib/briefing.mjs:58`), 답장 초안 보고(`lib/commander.mjs:67`), 감독 지시·보고(`lib/manager.mjs:137-138`)는 프롬프트가 한국어로 쓰라고 정해 두어서 다른 언어에서도 한국어로 나온다. 프롬프트를 고치면 실제 답 몇 개로 다시 확인한다(`AGENTS.md`)
- `test/remote-ssh.test.mjs`가 전체 테스트(`pnpm test`)에서 가끔 5건 실패한다(따로 돌리면 8건 통과). 살아 있는 세션이 0개로 읽히는 원인 찾기
- 다국어: Discord `/` 메뉴의 영어·일본어·중국어 표시를 실제 Discord 클라이언트에서 확인 (지금은 이름·길이 규칙만 `test/i18n-runtime.test.mjs`로 검사)

## 1.0 — 데스크톱 앱 · 정식 출시

- 데스크톱 앱 패키징 (Tauri 등 — Node 없는 일반 사용자용): 창·메뉴바 트레이 + 내장 Node 사이드카로 `ui/server.mjs` 실행(기존 웹 UI·Tailscale 폰 접속 유지), GitHub Releases(`.dmg`/`.exe`) 및 macOS Homebrew Cask(`brew install --cask`) 배포
- 외부 사용자 피드백 반영 후 CLI·데이터 포맷 안정화 및 `1.0.0` 정식 배포
