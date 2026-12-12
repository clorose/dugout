# dugout 작업 지침

새 세션은 이 파일만 읽고 시작한다. 기능 설명은 `README.md`, 코드가 원본이다.

## 목표

- dugout은 **에이전트 관리 앱**이다. 여러 프로젝트에서 도는 코딩 AI(dugout 방, tmux·Orca·터미널에 열린 세션)를 한 화면에서 보고, 답을 읽고, 바로 다음 일을 시킨다. 토론은 그 안의 기능 하나다.
- 화면은 웹 UI와 Discord 두 개다. 기능은 공통 엔진(`lib/`)에 한 번만 만들고, 웹과 Discord는 엔진을 부르기만 한다.
- 사용자가 쓰는 방식: 여러 프로젝트(wizord, augment_mahjong "마작", d100_fantasy "판타지", aliceinhelloworld "앨리스")에 일을 걸어 두고, 끝나면 대시보드 한 곳에서 "1/ wizord 커밋 2/ 마작 테스트 돌려…"처럼 한 번에 다음 지시를 내린다. 밖에서는 노트북을 덮어 두고 폰(Discord, 원격 조작)으로 굴린다.
- 기능 하나가 끝났다는 건: 엔진에 들어가고, 테스트가 있고, 화면에서 확인했고, main에 머지된 상태다.

## 구조

- `lib/engine.mjs`: 명령 파싱·처리(`parseCommand`, `projectCommand`, `roomCommand`, `openRoom`, `sendToRoom`)
- `debate.mjs`: 토론 한 판. 의장(`state.chair`)이 있으면 토론자 차례마다 `chairTurn`이 다음 발언자·경고·끝내기를 정하고, 끝내면 결론을 `state.proposal`(`chair: true`, `by` = 작업 담당)에 넣는다. 없으면 찬반 투표. 테스트는 `test/chair.test.mjs`(가짜 CLI)
- `lib/room.mjs`, `lib/runner.mjs`: 방 상태와 토론 실행. 방에 무언가 쓰면 `touchRoom`이 `~/.dugout/.index/`에 표시를 남긴다
- `lib/dashboard.mjs`: 손댈 것(답 기다림·머지 대기·일하는 중)과 검색. `.index`만 읽는다
- `lib/dispatch.mjs`: 한 번에 지시. Haiku가 프로젝트별로 나누고(`plan`), 확인 후 보낸다(`dispatch`). "커밋/머지"는 AI에게 넘기지 않고 dugout이 직접 머지한다
- `lib/live.mjs`: 열린 세션 = Orca + tmux + 그 밖의 Claude Code 세션을 합친다. 같은 세션은 답장할 수 있는 쪽만 남긴다(프로세스 조상으로 Orca·tmux를 가린다). id는 Orca 그대로, `tmux:%N`, `cc:<세션 ID>`(보기만). 안 본 답(`unseen`)은 `sessions-seen.json`의 본 시각과 일을 마친 시각으로 가린다
- `lib/tmux.mjs`: tmux 칸에서 AI CLI 찾기, 화면(capture-pane), 보내기(paste-buffer + Enter), 선택 창 키, 띄우기(new-session -d). 테스트는 `DUGOUT_TMUX`로 가짜 tmux
- `lib/orca.mjs`: Orca 채팅·터미널 목록과 답장(채팅 `orca agent send`, 터미널 `orca terminal send --enter`) / `lib/sessions.mjs`: `~/.claude/sessions`로 Claude Code 세션 상태·마지막 답
- `lib/worktree.mjs`: 작업 방의 워크트리(`task/<방 ID>`), 머지·버리기
- `adapters/`: CLI별 어댑터 / `discord/bot.mjs`: Discord(Orca 채팅이 끝나면 주인에게 DM, 그 DM에 답장하면 그 채팅으로) / `ui/server.mjs`, `ui/index.html`: 웹(세 칸: 왼쪽 상태·프로젝트 메뉴, 가운데 목록, 오른쪽 채널 대화나 열린 세션의 답·화면. 라이트·다크 테마)
- 데이터: `~/.dugout/<방 ID>/`. 환경 변수로 바꾼다: `DUGOUT_ROOT`(방 폴더), `DUGOUT_CLAUDE_DIR`(`~/.claude`), `DUGOUT_ORCA`(orca 실행 파일)

## 작업 순서

1. 브랜치를 만든다(`feat/…`, `fix/…`, `docs/…`). 봇이 이 폴더 파일을 그대로 실행하므로 main에서 바로 고치지 않는다.
2. 기능은 `lib/`에 넣고 웹(`ui/server.mjs` 라우트 + `ui/index.html`)과 Discord가 그걸 부르게 한다.
3. 테스트를 붙인다(`test/*.test.mjs`). 진짜 `~/.claude`나 `~/.dugout`를 읽지 않게 임시 폴더를 환경 변수로 넘긴다.
4. `pnpm test`
5. 화면 확인은 복사한 데이터로 임시 서버를 띄워서 한다. 끝나면 서버와, 테스트로 시작된 토론 프로세스를 끈다.
   ```bash
   cp -R ~/.dugout <scratchpad>/root
   DUGOUT_ROOT=<scratchpad>/root node ui/server.mjs --port 4790
   ```
   화면은 Impeccable로 찍고 검사한다: `impeccable shot <url>`(1440px, 390px), `impeccable detect --json --changed`.
6. main에 fast-forward 머지하고 브랜치를 지운다. 원격 푸시는 요청이 있을 때만.

## 품질 확인

- `pnpm test`가 통과한다. `test/scale.test.mjs`(방 1만 개, 대시보드 50ms 안)가 실패하면 어딘가 전체 방을 훑고 있다.
- 목록·화면·서버 처리는 항목 수에 상한이 없다고 보고 만든다. 화면에는 손댈 것만 두고 나머지는 검색으로 찾는다. 서버는 바뀐 것만 처리한다.
- 같은 기능이 웹과 Discord에 따로 구현되지 않고 엔진을 거친다.
- 답장하는 곳에는 그 AI의 마지막 답 전문이 같이 보여야 한다. 사용자는 채팅 화면을 안 보고 대시보드에서 답한다.
- 5초마다 다시 그려도 쓰던 글, 누르는 중인 버튼, 줄 위치가 바뀌지 않는다.
- 데스크톱(1440px)과 폰(390px) 둘 다 확인한다. 확인 못 한 건 못 했다고 보고한다.

## 주의할 점

- **4747 서버를 켜지 않는다.** 사용자가 `dugout-ui`로 직접 켠다. 확인용은 4790 임시 서버만.
- 패키지 매니저는 pnpm이다. npm 명령을 쓰거나 문서에 적지 않는다. `pnpm-lock.yaml`은 커밋하지 않는다(의존성이 없다).
- 셸의 `ls`는 eza 별칭이라 멈추거나 옵션이 다르다. `/bin/ls`를 쓴다.
- `ui/lab-summary.html`은 옛 시안 파일이다. 커밋하지 않는다.
- 같은 시각(밀리초)에 쓴 기록이 있어서, 순서는 시각이 아니라 기록 순번으로 비교한다.
- 경로는 realpath로 비교한다(`/var`와 `/private/var`). 이름 바꾸기 전 방은 작업 폴더가 `~/.ai-debate/<방 ID>`로 남아 있다.
- 세션 기록은 수백 MB일 수 있다. 끝부분만 읽는다(`lib/sessions.mjs`는 256KB).
- `!작업` 워크트리는 원래 폴더의 커밋 안 된 변경까지 가져가서 시작한다. `!머지`는 남의 stash를 건드리지 않는다. 이 동작을 깨지 않는다.
- 작업에서 `!토론`으로 바꿀 때만 리뷰하는 AI에게 diff를 넘긴다. 파일로 두지 않고 프롬프트에 바로 넣고, 4만 자쯤 넘으면 앞부분만 넣는다.
- 결론 정리는 한 명이 쓰고 바로 저장한다. 다른 참가자 검토 단계는 넣지 않는다.
- Orca: 한 번도 말을 안 건 새 채팅은 `orca agent list`에 안 나온다. 채팅 탭은 CLI로 닫히지 않는다. 일을 시작한 시각은 안 줘서 "몇 분째"를 붙이지 않는다.
- `claude -p --resume`으로 열린 세션에 보내지 않는다. 열린 창에 안 보이고 두 프로세스가 같은 기록에 쓴다. Orca나 tmux로 보낸다.
- tmux: 새 폴더의 Claude는 폴더 신뢰, Codex는 훅 확인 선택 창이 먼저 뜬다. 화면을 보고 키 버튼으로 답한다. 시험은 버려도 되는 폴더·세션에서만 하고 사용자 세션에는 보내지 않는다.
- 규칙을 CLAUDE.md나 메모리에 더하기 전에 테스트나 코드로 막을 수 있는지 먼저 본다.

## 디자인 시안

- 시안은 `shared/design/<a|b…>/`에 둔다(gitignore). 명령은 design-brief 스킬 순서로 쓰고, 예시 데이터는 지어낸 것을 쓴다(실제 대화를 외부 AI로 보내지 않는다).
- 사용자가 "너가 만들어"라고 하면 직접 만들거나 GLM에 맡긴다. GLM은 `opencode run --agent build -m zai-coding-plan/glm-5.4`로 백그라운드에서 돌리고, 한 시안에 2시간 넘게 걸릴 수 있다. 돌리는 동안 `caffeinate -i -w <pid>`로 맥이 잠들지 않게 한다.
- 디자인 평가 결과는 `.impeccable/critique/`에 남는다.

## 남은 일

- Discord: `#대시보드`, 한 번에 지시, `!모델`, `!정리`·[이 문서로 작업] 버튼
- 웹: 새 채널의 1:1 작업도 워크트리로, 토론↔작업 전환
- Discord 봇: 열린 세션 알림·답장이 아직 Orca만 본다 (`lib/live.mjs`로 바꾸기). 새 토론에 의장이 아직 없다(`!의장`)
- 조건 붙은 지시("테스트 통과하면 커밋"), 하루 일지를 앨리스 mdx 초안으로, 돌아왔을 때 프로젝트별 한 줄 요약
- 휴지통 화면, 실제 CLI로 재시도·세션 재시작·압축 모드 확인
- 웹: 의장 토론을 회의처럼 보여 주기 (의장석·참가자 자리, 지금 말하는 사람 강조, 지목은 화살표, 경고는 ⚠️, 쟁점별 합의·갈린 점 칸). 재료는 기록의 `kind: 'chair'`(`next`, `warn`)와 결론
- npm 배포(`@clorose/dugout`): 준비는 `feat/npm-publish` 브랜치에 있다(올릴 파일, `dugout-discord` 명령, README 설치법). 남은 것: `pnpm login`, GitHub 저장소를 공개할지(지금 비공개) 아니면 패키지에서 저장소 링크를 뺄지 사용자가 정하기, 그다음 `pnpm publish` 후 브랜치 머지

## 사용자에게 먼저 물을 것

- 사용자의 실제 채팅·터미널·Discord에 테스트 메시지 보내기 (테스트용 채팅을 따로 열어서 쓴다)
- Discord 채널 만들기·바꾸기, 저장소·원격 브랜치 삭제, 원격 푸시, 외부 공개
- 실제 프로젝트(wizord 등)로 지시를 보내 보기
