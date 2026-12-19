# duggle 남은 일

작업을 끝내면 그 줄을 지우고, 새로 생긴 일은 여기에 적는다.
작업 지침은 `AGENTS.md`, 구조 인수인계는 `GUIDE.md`.

## 남은 항목

- Tauri 데스크톱 앱 패키징 (Node 없는 일반 사용자용): Tauri 창·메뉴바 트레이 + 내장 Node 사이드카로 `ui/server.mjs` 실행(기존 웹 UI·Tailscale 폰 접속 유지), GitHub Releases(`.dmg`/`.exe`) 및 macOS Homebrew Cask(`brew install --cask`) 배포
- `0.2.0` npm 배포 및 README 보강: 가짜 데이터로 찍은 웹 UI 스크린샷 추가, `package.json` 버전 올려 `npm publish`
- Discord: `#대시보드`, 한 번에 지시, `!모델`, `!정리`·[이 문서로 작업] 버튼
- Discord 봇: 열린 세션 알림·답장이 아직 Orca만 본다 (`lib/live.mjs`로 바꾸기)
- 웹: 의장 토론을 회의처럼 보여 주기 (의장석·참가자 자리, 지금 말하는 사람 강조, 지목은 화살표, 경고는 ⚠️, 쟁점별 합의·갈린 점 칸). 재료는 기록의 `kind: 'chair'`(`next`, `warn`)와 결론
- 웹: 휴지통 화면 (`~/.duggle/.trash/` 확인·복구)
- 조건 붙은 지시("테스트 통과하면 커밋"), 하루 일지를 앨리스 mdx 초안으로
- 실제 CLI로 재시도·세션 재시작·압축 모드(`--lang compact`) 확인
