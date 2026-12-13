# dugout 작업 지침

새 세션은 이 파일을 읽고 시작한다. 남은 일은 `TODO.md`, 기능 설명은 `README.md`, 코드가 원본이다.

## 목표

- dugout은 **에이전트 관리 앱**이다. 여러 프로젝트에서 도는 코딩 AI(dugout 방, tmux·Orca·터미널에 열린 세션)를 한 화면에서 보고, 답을 읽고, 바로 다음 일을 시킨다. 토론은 그 안의 기능 하나다.
- 화면은 웹 UI와 Discord 두 개다. 기능은 공통 엔진(`lib/`)에 한 번만 만들고, 웹과 Discord는 엔진을 부르기만 한다.
- 쓰임새: 여러 프로젝트에 일을 걸어 두고, 끝나면 대시보드 한 곳에서 여러 프로젝트에 한 번에 다음 지시를 내린다. 밖에서는 폰(Discord, 원격 조작)으로 한다.
- 기능 하나가 끝났다는 건: 엔진에 들어가고, 테스트가 있고, 화면에서 확인했고, main에 머지된 상태다.

## 구조

- `lib/engine.mjs`: 명령 파싱·처리(`parseCommand`, `projectCommand`, `roomCommand`, `openRoom`, `sendToRoom`)
- `debate.mjs`: 토론 한 판. 의장(`state.chair`)이 있으면 토론자 차례마다 `chairTurn`이 다음 발언자·경고·끝내기를 정하고, 끝내면 결론을 `state.proposal`(`chair: true`, `by` = 작업 담당)에 넣는다. 없으면 찬반 투표. 테스트는 `test/chair.test.mjs`(가짜 CLI)
- `lib/room.mjs`, `lib/runner.mjs`: 방 상태와 토론 실행. 방에 무언가 쓰면 `touchRoom`이 `~/.dugout/.index/`에 표시를 남긴다
- `lib/projects.mjs`: 왼쪽 프로젝트 순서(`project-order.json`). 화면은 전체 순서가 아니라 "이것을 저것 앞으로"만 보낸다. PC와 폰이 서로의 순서를 덮어쓰지 않게 하기 위해서다
- `lib/dashboard.mjs`: 손댈 것(답 기다림·머지 대기·일하는 중)과 검색. `.index`만 읽는다
- `lib/dispatch.mjs`: 한 번에 지시. Haiku가 프로젝트별로 나누고(`plan`), 확인 후 보낸다(`dispatch`). "커밋/머지"는 AI에게 넘기지 않고 dugout이 직접 머지한다
- `lib/briefing.mjs`: 브리핑. 안 본 답을 모아 Haiku가 한 줄 정리와 답장 초안을 쓰고(`briefing`), 답장은 그 방·세션으로 보낸다(`reply`). 웹 [브리핑]과 Discord `!브리핑`(DM, 매일 정해진 시각)이 같이 쓴다
- `lib/live.mjs`: 열린 세션 = Orca + tmux + 그 밖의 Claude Code 세션을 합친다. 같은 세션은 답장할 수 있는 쪽만 남긴다(프로세스 조상으로 Orca·tmux를 가린다). id는 Orca 그대로, `tmux:%N`, `cc:<세션 ID>`(보기만). 안 본 답(`unseen`)은 `sessions-seen.json`의 본 시각과 일을 마친 시각으로 가린다
- `lib/tmux.mjs`: tmux 칸에서 AI CLI 찾기(GLM은 `opencode --standalone` + `OPENCODE_CONFIG_CONTENT`로 띄우고 세션 이름 `dugout-glm-…`으로 가린다), 화면(capture-pane), 보내기(paste-buffer + Enter), 선택 창 키, 띄우기(new-session -d). 테스트는 `DUGOUT_TMUX`로 가짜 tmux
- `lib/orca.mjs`: Orca 채팅·터미널 목록과 답장(채팅 `orca agent send`, 터미널 `orca terminal send --enter`) / `lib/sessions.mjs`: `~/.claude/sessions`로 Claude Code 세션 상태·마지막 답
- `lib/servers.mjs`: 레포의 개발 서버 찾기·켜기·끄기·로그. 떠 있는 것은 `lsof`로 포트를 연 프로세스의 작업 폴더를 보고 레포에 묶고(워크트리는 원래 레포로), 꺼진 것은 `package.json` 같은 파일로 켜는 명령을 짐작한다. 끌 때는 그 서버를 띄운 프로세스까지 올라가되 대화형 셸·AI·레포 밖·다른 서버도 띄운 프로세스에서 멈춘다. 누가 켰는지는 서버 프로세스에 남은 환경 변수(Claude 세션 ID, Orca·tmux 칸)로 알고 `sessionOfMark`(`lib/live.mjs`)가 열린 대화와 잇는다. 환경 변수에는 토큰도 있으니 필요한 값만 뽑고 화면으로 보내지 않는다. 로그는 출력이 파일로 가는 서버만 읽는다. dugout이 켠 서버의 기록과 로그는 `~/.dugout/.servers/`. 테스트는 가짜 홈에서 진짜 서버를 켠다
- `lib/guard.mjs`: 웹 요청이 dugout 화면에서 온 것인지 확인한다(주소·보낸 화면). 모든 요청이 라우팅 전에 거친다
- `lib/worktree.mjs`: 작업 방의 워크트리(`task/<방 ID>`), 머지·버리기
- `adapters/`: CLI별 어댑터 / `discord/bot.mjs`: Discord(`!알림 켜기`를 쓴 경우에만, Orca 채팅이 끝나고 10분 동안 이어서 시키거나 열어 보지 않으면 주인에게 DM, 그 DM에 답장하면 그 채팅으로) / `ui/server.mjs`, `ui/index.html`: 웹(세 칸: 왼쪽 상태·프로젝트 메뉴, 가운데 목록, 오른쪽 채널 대화나 열린 세션의 답·화면. 라이트·다크 테마)
- 데이터: `~/.dugout/<방 ID>/`. 환경 변수로 바꾼다: `DUGOUT_ROOT`(방 폴더), `DUGOUT_PROJECTS`(프로젝트를 찾을 폴더), `DUGOUT_CLAUDE_DIR`(`~/.claude`), `DUGOUT_ORCA`(orca 실행 파일), `DUGOUT_TMUX`(tmux 실행 파일), `DUGOUT_NOTIFY_WAIT`(Discord 채팅 알림을 기다리는 시간, 밀리초), `DUGOUT_HOSTS`(웹 UI를 열 수 있게 더 허용할 주소)

## 작업 순서

1. 브랜치를 만든다(`feat/…`, `fix/…`, `docs/…`). Discord 봇이 main 체크아웃(`~/20_Dev/dugout`)의 파일을 `node --watch`로 실행하므로, **main에 머지하는 순간 실제 봇이 새 코드로 다시 시작한다.** main에서 바로 고치지 않는다.
2. 기능은 `lib/`에 넣고 웹(`ui/server.mjs` 라우트 + `ui/index.html`)과 Discord가 그걸 부르게 한다.
3. 테스트를 붙인다(`test/*.test.mjs`). 진짜 `~/.claude`나 `~/.dugout`를 읽지 않게 임시 폴더를 환경 변수로 넘긴다.
4. `pnpm test`
5. 화면 확인은 복사한 데이터로 임시 서버를 띄워서 한다. 끝나면 서버와, 테스트로 시작된 토론 프로세스를 끈다.
   ```bash
   rsync -a --exclude .discord --exclude 'inbox/*' --exclude task.json ~/.dugout/ <scratchpad>/root/
   DUGOUT_ROOT=<scratchpad>/root DUGOUT_ORCA=/nonexistent DUGOUT_TMUX=/nonexistent DUGOUT_CLAUDE_DIR=/nonexistent node ui/server.mjs --port 4790
   ```
   `.discord`에는 봇 토큰이 있다. `inbox`와 `task.json`은 아직 처리 안 된 지시라서, 같이 복사하면 서버를 켜자마자 실제 프로젝트에서 AI가 돈다. 환경 변수 뒤의 셋을 빼면 열린 세션은 진짜가 뜨고, 거기서 답장하면 사용자의 실제 채팅에 들어간다. 복사한 방도 작업 폴더는 실제 프로젝트라서, 보내기·머지 시험은 버려도 되는 저장소로 만든 방에서만 한다.
   열린 세션에 보내는 시험은 테스트용 채팅을 띄워서 한다: `orca agent launch --agent claude --model haiku --surface chat --json`. 새 채팅은 말을 걸기 전에는 목록에 안 나오므로 첫 글은 `orca agent send orca_session_id:<sessionId> "…"`로 직접 보낸다. 끝나면 탭을 닫아 달라고 사용자에게 알린다.
   화면은 Impeccable로 찍고 검사한다(PATH에 없어서 전체 경로로): `~/.claude/skills/impeccable/scripts/impeccable shot <url>`(1440px, 390px), 같은 파일의 `detect --json ui/index.html`. `shot`은 같은 이름에 덮어쓰므로 여러 화면을 찍을 때는 `--out <폴더>`를 화면마다 다르게 준다.
6. `TODO.md`에서 끝낸 줄을 지운다.
7. main에 fast-forward 머지하고 브랜치를 지운다. 원격 푸시는 요청이 있을 때만. main은 `~/20_Dev/dugout`에 체크아웃돼 있어서 워크트리에서는 이렇게 한다.
   ```bash
   git -C ~/20_Dev/dugout merge --ff-only <작업 브랜치>
   git checkout <워크트리 브랜치> && git merge --ff-only main && git branch -d <작업 브랜치>
   ```
8. 웹 쪽이 바뀌었으면 `dugout-ui`를 다시 켜야 보인다고 알린다.

## 품질 확인

- `pnpm test`가 통과한다. `test/scale.test.mjs`(방 1만 개, 대시보드 50ms 안)가 실패하면 어딘가 전체 방을 훑고 있다.
- 목록·화면·서버 처리는 항목 수에 상한이 없다고 보고 만든다. 화면에는 손댈 것만 두고 나머지는 검색으로 찾는다. 서버는 바뀐 것만 처리한다.
- 같은 기능이 웹과 Discord에 따로 구현되지 않고 엔진을 거친다.
- 답장하는 곳에는 그 AI의 마지막 답 전문이 같이 보여야 한다.
- 5초마다 다시 그려도 쓰던 글, 누르는 중인 버튼, 줄 위치가 바뀌지 않는다.
- 데스크톱(1440px)과 폰(390px) 둘 다 확인한다. 확인 못 한 건 못 했다고 보고한다.

## 주의할 점

- **4747 서버를 켜지 않는다.** 사용자가 `dugout-ui`로 직접 켠다. 확인용은 4790 임시 서버만.
- 패키지 매니저는 pnpm이다. npm 명령을 쓰거나 문서에 적지 않는다.
- 셸의 `ls`는 eza 별칭이라 멈추거나 옵션이 다르다. `/bin/ls`를 쓴다.
- 웹 UI에는 로그인이 없다. 새 API도 `lib/guard.mjs` 확인을 건너뛰지 않게 하고, AI 답을 화면에 넣을 때는 `esc`나 `md`를 거친다.
- 대화·코드를 외부(Discord 등)로 보내는 기능은 기본을 꺼짐으로 두고, 꺼져 있으면 보낼 내용을 읽지도 않는다(`test/discord.test.mjs`가 확인한다). 문제가 생기면 먼저 끄고 나서 설명한다.
- `lib/briefing.mjs`의 프롬프트를 고치면 실제 답 몇 개로 다시 확인한다(근거 없이 머지를 권하는 초안이 나오지 않는지). 초안은 사용자가 확인한 뒤에만 보낸다.
- Discord 결론은 메시지 여러 개로 나뉘어 올라온다. 테스트에서는 마지막 메시지까지 기다린 뒤 봇을 끈다.
- Orca `agent list`는 채팅의 마지막 답을 200자로 줄인다. 전문이 필요하면 `lib/orca.mjs`의 `fullAnswer`(`agent read`)를 쓴다.
- 같은 시각(밀리초)에 쓴 기록이 있어서, 순서는 시각이 아니라 기록 순번으로 비교한다.
- 경로는 realpath로 비교한다(`/var`와 `/private/var`).
- 세션 기록은 수백 MB일 수 있다. 끝부분만 읽는다(`lib/sessions.mjs`는 256KB).
- `!작업` 워크트리는 원래 폴더의 커밋 안 된 변경까지 가져가서 시작한다. `!머지`는 남의 stash를 건드리지 않는다. 이 동작을 깨지 않는다.
- 작업에서 `!토론`으로 바꿀 때만 리뷰하는 AI에게 diff를 넘긴다. 파일로 두지 않고 프롬프트에 바로 넣고, 4만 자쯤 넘으면 앞부분만 넣는다.
- 결론 정리는 한 명이 쓰고 바로 저장한다. 다른 참가자 검토 단계는 넣지 않는다.
- Orca: 한 번도 말을 안 건 새 채팅은 `orca agent list`에 안 나온다. 채팅 탭은 CLI로 닫히지 않는다. 일을 시작한 시각은 안 줘서 "몇 분째"를 붙이지 않는다.
- `claude -p --resume`으로 열린 세션에 보내지 않는다. 열린 창에 안 보이고 두 프로세스가 같은 기록에 쓴다. Orca나 tmux로 보낸다.
- tmux: 새 폴더의 Claude는 폴더 신뢰, Codex는 훅 확인 선택 창이 먼저 뜬다. 화면을 보고 키 버튼으로 답한다. 시험은 버려도 되는 폴더·세션에서만 하고 사용자 세션에는 보내지 않는다.

## 디자인 시안

- 시안은 `shared/design/<a|b…>/`에 둔다(gitignore). 명령은 design-brief 스킬 순서로 쓰고, 예시 데이터는 지어낸 것을 쓴다(실제 대화를 외부 AI로 보내지 않는다).
- 시안은 직접 만든다. 하위 에이전트나 다른 AI에는 사용자가 맡기라고 할 때만 넘긴다.
- GLM에 맡길 때: `opencode run --agent build -m zai-coding-plan/glm-5.4`를 백그라운드에서 돌린다. 2시간 넘게 걸릴 수 있으니 `caffeinate -i -w <pid>`로 맥이 잠들지 않게 한다.
- 디자인 평가 결과는 `.impeccable/critique/`에 남는다.

## 사용자에게 먼저 물을 것

- 대화·코드·파일을 외부로 보내는 기능을 만들거나 켜기: 무엇이, 어디로, 어느 범위까지 나가고 어떻게 끄는지를 따로 묻는다. 완료 보고에 섞어 알리지 않는다
- 사용자의 실제 채팅·터미널·Discord에 테스트 메시지 보내기 (테스트용 채팅을 따로 열어서 쓴다)
- Discord 채널 만들기·바꾸기, 저장소·원격 브랜치 삭제, 원격 푸시, 외부 공개
- 실제 프로젝트로 지시를 보내 보기
