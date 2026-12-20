# duggle 남은 일 (1.0.0 로드맵)

작업을 끝내면 그 줄을 지우고, 새로 생긴 일은 여기에 적는다.
작업 지침은 `AGENTS.md`, 아키텍처·설계는 `ARCHITECTURE.md`.

## 0.3 — 사용자 경험 · 배포 완성도

- README 보강: 가짜 데이터로 찍은 웹 UI 스크린샷 추가 (허들·프로젝트·토론 화면)
- 앱 안 업데이트 노트 창: `CHANGELOG.md`를 원본(SSoT)으로 버전별 변경 내역 표시 (`package.json` `files`에 `CHANGELOG.md` 포함)
- GitHub Releases 태그·릴리즈 발행 자동화 (`v0.2.0`부터 버전별 노트 게시)
- 웹 UI 스모크/E2E 테스트 (Playwright): 초기화·프로젝트 추가·채팅 인용·드래그·모바일(390px) 회귀 방지
- 웹: 휴지통 화면 (`~/.duggle/.trash/` 확인·복구)

## 0.x — 기능 확장

- 웹: 의장 토론을 회의처럼 보여 주기 (의장석·참가자 자리, 지금 말하는 사람 강조, 지목은 화살표, 경고는 ⚠️, 쟁점별 합의·갈린 점 칸). 재료는 기록의 `kind: 'chair'`(`next`, `warn`)와 결론
- Discord: `#대시보드`, 한 번에 지시, `!모델`, `!정리`·[이 문서로 작업] 버튼
- 조건 붙은 지시("테스트 통과하면 커밋"), 하루 일지를 앨리스 mdx 초안으로
- 실제 CLI로 재시도·세션 재시작·압축 모드(`--lang compact`) 확인

## 1.0 — 데스크톱 앱 · 정식 출시

- 데스크톱 앱 패키징 (Tauri 등 — Node 없는 일반 사용자용): 창·메뉴바 트레이 + 내장 Node 사이드카로 `ui/server.mjs` 실행(기존 웹 UI·Tailscale 폰 접속 유지), GitHub Releases(`.dmg`/`.exe`) 및 macOS Homebrew Cask(`brew install --cask`) 배포
- 외부 사용자 피드백 반영 후 CLI·데이터 포맷 안정화 및 `1.0.0` 정식 배포
