# duggle 남은 일

작업을 끝내면 그 줄을 지우고, 새로 생긴 일은 여기에 적는다.
작업 지침은 `AGENTS.md`, 구조 인수인계는 `GUIDE.md`.

## 세션·기록

- Codex 대화 기록(`~/.codex/sessions/**/rollout-*.jsonl`) 읽기: 지금은 화면만 보인다. 도중에 한 말은 `phase: commentary`, 마지막 답은 `final_answer`다.

## 그 밖

- Discord: `#대시보드`, 한 번에 지시, `!모델`, `!정리`·[이 문서로 작업] 버튼
- Discord 봇: 열린 세션 알림·답장이 아직 Orca만 본다 (`lib/live.mjs`로 바꾸기)
- 웹: 새 채널의 1:1 작업도 워크트리로, 토론↔작업 전환
- 웹: 의장 토론을 회의처럼 보여 주기 (의장석·참가자 자리, 지금 말하는 사람 강조, 지목은 화살표, 경고는 ⚠️, 쟁점별 합의·갈린 점 칸). 재료는 기록의 `kind: 'chair'`(`next`, `warn`)와 결론
- 웹: 휴지통 화면 (`~/.duggle/.trash/` 확인·복구)
- 조건 붙은 지시("테스트 통과하면 커밋"), 하루 일지를 앨리스 mdx 초안으로
- 실제 CLI로 재시도·세션 재시작·압축 모드(`--lang compact`) 확인
- npm 배포(`duggle`): 패키지 설정(`package.json`, `duggle-discord`, `README.md` 설치법)은 준비됐다. 남은 것: GitHub 저장소를 공개할지(지금 비공개) 아니면 `package.json`에서 저장소 링크를 뺄지 정한 뒤 `pnpm login` · `pnpm publish`
