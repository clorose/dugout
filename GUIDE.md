# duggle 작업 지침

새 세션은 이 파일을 읽고 시작한다. 남은 일은 `TODO.md`, 기능 설명은 `README.md`, 코드가 원본이다.

## 목표

- duggle은 **에이전트 관리 앱**이다. 여러 프로젝트에서 도는 코딩 AI(duggle 방, duggle 터미널·tmux·Orca·터미널에 열린 세션)를 한 화면에서 보고, 답을 읽고, 바로 다음 일을 시킨다. 토론은 그 안의 기능 하나다.
- 화면은 웹 UI와 Discord 두 개다. 기능은 공통 엔진(`lib/`)에 한 번만 만들고, 웹과 Discord는 엔진을 부르기만 한다.
- 쓰임새: 여러 프로젝트에 일을 걸어 두고, 끝나면 대시보드 한 곳에서 여러 프로젝트에 한 번에 다음 지시를 내린다. 밖에서는 폰(Discord, 원격 조작)으로 한다.
- 기능 하나가 끝났다는 건: 엔진에 들어가고, 테스트가 있고, 화면에서 확인했고, main에 머지된 상태다.

## 구조

- `lib/engine.mjs`: 명령 파싱·처리(`parseCommand`, `projectCommand`, `roomCommand`, `openRoom`, `sendToRoom`)
- `debate.mjs`: 토론 한 판. 의장(`state.chair`)이 있으면 토론자 차례마다 `chairTurn`이 다음 발언자·경고·끝내기를 정하고, 끝내면 결론을 `state.proposal`(`chair: true`, `by` = 작업 담당)에 넣는다. 없으면 찬반 투표. 테스트는 `test/chair.test.mjs`(가짜 CLI)
- `lib/room.mjs`, `lib/runner.mjs`: 방 상태와 토론 실행. 방에 무언가 쓰면 `touchRoom`이 `~/.duggle/.index/`에 표시를 남긴다
- `lib/projects.mjs`: 왼쪽 프로젝트 순서(`project-order.json`). 화면은 전체 순서가 아니라 "이것을 저것 앞으로"만 보낸다. PC와 폰이 서로의 순서를 덮어쓰지 않게 하기 위해서다
- `lib/dashboard.mjs`: 손댈 것(답 기다림·머지 대기·일하는 중)과 검색. `.index`만 읽는다. 웹은 머지 대기를 따로 두지 않고 답 기다림에 넣는다. 웹의 답 기다림은 나한테 묻는 것(허들이 찾은 답 끝의 질문 `t.ask`, 허락 대기, 머지 대기)이고, 안 읽음은 그 밖의 안 본 답이다. 둘은 겹치지 않는다
- `lib/hq.mjs`: 허들(지통실, 웹 첫 화면). 프로젝트마다 번호 한 줄로 상황을 모은다(`situation`). 번호는 왼쪽 순서의 자리라서 조용한 프로젝트가 있어도 안 바뀐다. 화면은 지시를 쓰는 동안 번호를 붙들고(`SEATS`), 보낼 때는 번호가 아니라 프로젝트와 대화를 넘긴다. 상황은 AI 없이 만들고, 답 끝의 질문은 답이 바뀐 대화만 읽는다. 테스트는 `test/hq.test.mjs`
- `lib/commander.mjs`: 지휘자. 허들 입력칸에서 모델을 고르면 그 모델이 번호마다 대화와 작업 폴더를 읽기만 하고, 사용자의 말을 어떻게 보낼지 뜻을 보고 정한다(`how`: `write` 답을 지음, `polish` 사용자의 생각을 정리함, `asis` 그대로). 낱말로 나누지 않는다. 모델을 안 고르면 AI 없이 쓴 말 그대로 간다. `asis`는 AI가 쓴 글이 아니라 사용자가 쓴 글을 보낸다. 글은 duggle이 보내고 보고를 남긴다(`~/.duggle/commander.json`, 권한 0600, 3일). 지은 답에 커밋·머지·푸시·삭제·배포·결제·권한이 걸리면 보내지 않고 사용자에게 묻는다. AI의 `hold`만 믿지 않고 AI의 마지막 답과 답장 글에서도 찾는다(`risky`). 읽는 사이 대화가 바뀌어도 지은 답은 보내지 않는다. 이 막는 규칙을 느슨하게 하지 않는다. 테스트는 `test/commander.test.mjs`
- `lib/dispatch.mjs`: 한 번에 지시. 번호로 시작하면 AI 없이 나누고(`byNumber`), 아니면 Haiku가 나눈다(`plan`). 확인 후 보낸다(`dispatch`). 받는 곳은 열린 세션과 작업 방 중 나에게 묻고 있는 것, 그다음 최근 것. 세션에는 `say(…, { hold: true })`로 보내서 허락을 묻는 중이면 대기열에 넣는다(Enter가 승인이 되지 않게). "머지해"는 머지할 작업이 있으면 duggle이 직접 한다
- `lib/roles.mjs`: 토론 종류(`STYLES`)와 맡은 일. 시작 전에 Claude(sonnet, 읽기만)가 주제에 맞춰 각자 할 일을 쓰고(`planRoles`), 사용자가 확인한 것을 `member.role = { name, duty, blind }`에 저장한다. `debate.mjs`가 말할 차례마다 `roleBlock`을 붙이고, 말하는 순서와 끝낼 수 있는 때는 `turnRule`이 정한다(공격 → 방어 → 재확인). Claude에게 역할 예시를 주지 않는다(그것만 따라 쓴다). 의장에게는 `chairRoles`를 준다. `blind`는 첫 발언 전에 다른 blind 참가자의 말을 가린다. 도중에 바꾸는 것은 `control/`의 `role` 요청. 사용자가 쓴 할 일은 풀어 쓰지 않는다. 테스트는 `test/roles.test.mjs`
- `discord/commands.mjs`: Discord `/` 메뉴. 고른 것을 `!명령` 글로 바꿔 같은 길로 처리하므로 명령을 늘리면 여기에도 넣는다. 시작 전 토론은 봇이 `.discord/drafts.json`에 둔다
- `lib/briefing.mjs`: 브리핑. 안 본 답을 모아 Haiku가 한 줄 정리와 답장 초안을 쓰고(`briefing`), 답장은 그 방·세션으로 보낸다(`reply`). 웹은 허들의 [브리핑]을 누를 때만 AI를 부르고, 정리한 줄을 `brief.json`에 저장해 답이 바뀐 대화만 다시 정리한다(`save`). Discord `!브리핑`(DM, 매일 정해진 시각)이 같이 쓴다
- `lib/live.mjs`: 열린 세션 = Orca + tmux + 그 밖의 Claude Code 세션을 합친다. 같은 세션은 답장할 수 있는 쪽만 남긴다(프로세스 조상으로 Orca·tmux를 가린다). id는 Orca 그대로, `pty:<id>`, `tmux:%N`, `cc:<세션 ID>`(보기만). 안 본 답(`unseen`)은 `sessions-seen.json`의 본 시각과 일을 마친 시각으로 가린다
- `lib/macterm.mjs`: 맥 iTerm2·Terminal.app에서 그냥 켠 Claude에 AppleScript로 답장한다(tty로 창을 찾고, bracketed paste 뒤 Enter). Terminal.app은 Enter만 되고 ↑↓Esc는 안 된다. 앱이 켜져 있을 때만 묻는다
- `lib/watch.mjs`: 지켜보기. 세션 A가 바쁘다가 쉬면(또는 닫히면) 세션 B에 마지막 답을 보낸다(`~/.duggle/watches.json`, 서버가 3초마다 `checkWatches`). 메뉴에는 AI가 지은 세션 이름 대신 프로젝트·켠 곳·마지막 말을 보인다
- `lib/open-ui.mjs`: 인자 없는 `duggle`은 4747을 확인하고 없으면 서버를 뒤에서 켠 뒤 브라우저를 연다. `duggle claude|codex|agy|opencode`는 `duggle run`과 같다
- 답장은 duggle이 터미널을 쥔 세션만 된다: duggle 터미널(pty), tmux, Orca, 맥 iTerm2·Terminal.app. 리눅스·WSL·VS Code 터미널에서 그냥 켠 것은 보기만이다. Claude 메시지 소켓·RC·Channels로 붙이는 길은 확인 끝에 막혔다(인증·약관·플래그 문제)
- 같은 세션이 peer와 SSH(remote)로 두 번 들어오면 peer 쪽만 남긴다(`farClaudeId`). Orca는 백그라운드 셸만 돌아도 working이라 보고하므로 그 칸의 Claude 상태(`ORCA_AGENT_PANE`로 찾음)가 shell·idle이면 쉬는 것으로 본다(`settleOrca`). 대기열은 shell 상태도 보낼 틈으로 본다
- `lib/remote.mjs`: 다른 기기(WSL, 리눅스, 다른 맥)의 Claude Code 세션을 SSH로 읽어 와 열린 세션에 넣는다. 보기만 된다. `~/.duggle/hosts.json`(`[{ "ssh": "win", "name": "win" }]`)에 적은 기기에만 접속하고, 파일이 없으면 접속하지 않는다. 이름표는 `<name 또는 호스트명>-<os>`(wsl, linux, mac)이고 이 기기 것에는 붙이지 않는다. 비밀번호 없는 SSH 키 접속만 쓴다(BatchMode). 기기마다 15초에 한 번 접속하고, 살아 있는 대화형 세션의 정보와 기록 끝부분 400KB만 가져와 `~/.duggle/remote/<ssh>/`(0700, 파일 0600)에 둔다. ssh 이름은 `-`로 시작할 수 없다(옵션으로 읽히지 않게). 테스트는 `test/remote.test.mjs`
- `lib/pty.mjs`, `lib/ptyd.mjs`, `lib/pty-cli.mjs`: duggle이 직접 여는 터미널. 데몬(`ptyd`)이 node-pty로 AI를 띄우고 @xterm/headless로 화면을 들고 있다. 웹 서버와 따로 돌아서 서버가 다시 켜져도 세션이 남는다. 통로는 `<ROOT>/pty.sock`(0600), 한 줄에 JSON 하나. attach 연결은 그 뒤로 날것의 바이트를 잇는다. 사용자의 로그인 셸로 `exec`해서 띄우므로 터미널 pid = AI pid이고, Claude는 그 pid로 대화 기록과 잇는다. AI가 끝나면 터미널도 사라져서, 끝난 세션에 보낸 글이 셸 명령으로 실행되는 일이 없다. id는 `pty:<8자리>`. `duggle run|attach|ls`는 `debate.mjs` 맨 앞에서 갈라진다. 테스트는 `test/pty.test.mjs`(진짜 node-pty로 sh를 띄운다)
- Orca·tmux 없이 duggle만 설치한 사람이 기본 기능(세션 보기·답장, 토론, 1:1 작업, 한 번에 지시)을 다 쓸 수 있어야 한다. Orca·tmux 연동은 쓰는 사람에게 얹어 주는 것이다. 더 잘 돌아가게 하는 의존성은 넣고, 필요한 것이 없으면 우회하지 말고 무엇을 어떻게 설치하는지 알린다.
- `lib/peers.mjs`, `lib/peer-server.mjs`, `lib/peer-cli.mjs`: duggle끼리 통신. `duggle pair`가 `peer.json`(0600)에 듣는 주소·비밀 값을 쓰고, `ui/server.mjs`의 `watchPeer`가 5초마다 읽어 그 주소(기본 Tailscale 100.64.0.0/10, `0.0.0.0` 거부)로 듣는다. 받는 것은 `/peer/*`의 세션 목록·대화·답장·키·끝내기뿐이고 Bearer 비밀 값을 상수 시간으로 비교한다. 그쪽 목록에는 이 기기 세션만 싣는다(peer·remote 제외, 돌고 돌지 않게). 붙은 기기 세션 id는 `p:<이름>:<그쪽 id>`, source `peer`, via = 그쪽 source. 답장은 그쪽 `say`(대기열 포함)로 간다. 테스트는 `test/peers.test.mjs`
- `lib/tmux.mjs`: tmux 칸에서 AI CLI 찾기(GLM은 `opencode --standalone` + `OPENCODE_CONFIG_CONTENT`로 띄우고 세션 이름 `dugout-glm-…`으로 가린다), 화면(capture-pane), 보내기(paste-buffer + Enter), 선택 창 키, 띄우기(new-session -d). 테스트는 `DUGOUT_TMUX`로 가짜 tmux
- `lib/orca.mjs`: Orca 채팅·터미널 목록과 답장(채팅 `orca agent send`, 터미널 `orca terminal send --enter`) / `lib/sessions.mjs`: `~/.claude/sessions`로 Claude Code 세션 상태·마지막 답
- `lib/servers.mjs`: 레포의 개발 서버 찾기·켜기·끄기·로그. 떠 있는 것은 `lsof`로 포트를 연 프로세스의 작업 폴더를 보고 레포에 묶고(워크트리는 원래 레포로), 꺼진 것은 `package.json` 같은 파일로 켜는 명령을 짐작한다. 끌 때는 그 서버를 띄운 프로세스까지 올라가되 대화형 셸·AI·레포 밖·다른 서버도 띄운 프로세스에서 멈춘다. 누가 켰는지는 서버 프로세스에 남은 환경 변수(Claude 세션 ID, Orca·tmux 칸)로 알고 `sessionOfMark`(`lib/live.mjs`)가 열린 대화와 잇는다. 환경 변수에는 토큰도 있으니 필요한 값만 뽑고 화면으로 보내지 않는다. 로그는 출력이 파일로 가는 서버만 읽는다. 포트를 열지 않는 프로그램은 사용자가 [+]로 고른 `package.json` 스크립트만(`added.json`에 key로 저장) 실행 중인 명령과 폴더로 찾는다. 자동으로 찾은 것 중 사용자가 뺀 것은 `hidden.json`에 둔다. 화면·백엔드는 `lib/server-role.mjs`가 명령과 켜는 파일을 읽어 규칙으로 정한다(AI를 부르지 않는다). 모르면 null로 두고 원래 이름을 보여 준다. 같은 폴더에서 화면과 백엔드가 따로 돌 수 있어서, 떠 있는 것과 짝지을 때도 이걸 본다. 화면에서 명령을 받지 않는다. duggle이 켠 서버의 기록과 로그는 `~/.duggle/.servers/`. 테스트는 가짜 홈에서 진짜 서버를 켠다
- `lib/guard.mjs`: 웹 요청이 duggle 화면에서 온 것인지 확인한다(주소·보낸 화면). 모든 요청이 라우팅 전에 거친다
- `lib/workspace.mjs`: 고른 파일만 복사해 놓고 하는 토론(`state.workspace`). 쓸 파일은 `planRoles`가 역할과 같이 고르고, 가져갈 파일은 의장이 끝낼 때 JSON `take`로 고른다. 옮기는 것은 AI가 아니라 `takeFiles`가 사용자가 누른 뒤에 한다. 끝나면 `state.cwd`가 원래 폴더로 돌아간다. 테스트는 `test/workspace.test.mjs`
- `lib/worktree.mjs`: 작업 방의 워크트리(`task/<방 ID>`), 머지·버리기
- `lib/queue.mjs`: 열린 세션에 보낼 말의 대기열(`~/.duggle/queue.json`). 일하는 중에 보낸 말을 들고 있다가, 대화 기록에 도구 결과가 새로 남으면(`lastStep`) 그 틈에 도중에 넣는다. 말마다 번호(`g`)가 있어 같은 번호는 한꺼번에, 다음 번호는 앞 묶음이 끝난 뒤에 보낸다(`regroup`·`setGroup`·`move`). 1번 묶음의 때(틈나면·다 끝나면)는 사용자가 정한다. 권한을 묻는 중인 세션에는 스스로 보내지 않고(Enter가 승인이 된다), 보내다 실패한 말은 다시 보내지 않는다(이미 들어갔을 수 있다). 방의 대기열은 `inbox/`이고 `lib/room.mjs`의 `listInbox`·`takeInbox`·`moveInbox`로 다룬다
- `adapters/`: CLI별 어댑터 / `discord/bot.mjs`: Discord(`!알림 켜기`를 쓴 경우에만, Orca 채팅이 끝나고 10분 동안 이어서 시키거나 열어 보지 않으면 주인에게 DM, 그 DM에 답장하면 그 채팅으로) / `ui/server.mjs`, `ui/index.html`: 웹(라이브러리는 프로젝트 끌기용 `ui/vendor/sortable.min.js` 하나. 세 칸: 왼쪽 상태·프로젝트 메뉴, 가운데 목록, 오른쪽 채널 대화나 열린 세션의 답·화면. 라이트·다크 테마)
- 이름은 duggle(옛 이름 dugout). 지휘통제실은 허들이다. 이미 저장된 값과 다른 기기 연결이 끊기지 않게 내부 값은 그대로 둔다: `DUGOUT_*` 환경 변수, `dugout_*` DB 테이블, 짝 코드 `dugout1:`, localStorage `dugout:*`, tmux 이름 `dugout-*`, GitHub `clorose/dugout`. 옛 `~/.dugout`이 있으면 그 폴더를 그대로 쓴다(`lib/room.mjs` ROOT)
- 데이터: `~/.duggle/<방 ID>/`. 환경 변수로 바꾼다: `DUGOUT_ROOT`(방 폴더), `DUGOUT_PROJECTS`(프로젝트를 찾을 폴더), `DUGOUT_CLAUDE_DIR`(`~/.claude`), `DUGOUT_ORCA`(orca 실행 파일), `DUGOUT_TMUX`(tmux 실행 파일), `DUGOUT_NOTIFY_WAIT`(Discord 채팅 알림을 기다리는 시간, 밀리초), `DUGOUT_HOSTS`(웹 UI를 열 수 있게 더 허용할 주소)

## 작업 순서

1. 브랜치를 만든다(`feat/…`, `fix/…`, `docs/…`). Discord 봇이 main 체크아웃(`~/20_Dev/dugout`)의 파일을 `node --watch`로 실행하므로, **main에 머지하는 순간 실제 봇이 새 코드로 다시 시작한다.** main에서 바로 고치지 않는다.
2. 기능은 `lib/`에 넣고 웹(`ui/server.mjs` 라우트 + `ui/index.html`)과 Discord가 그걸 부르게 한다.
3. 테스트를 붙인다(`test/*.test.mjs`). 진짜 `~/.claude`나 `~/.duggle`를 읽지 않게 임시 폴더를 환경 변수로 넘긴다.
4. `pnpm test`
5. 화면 확인은 복사한 데이터로 임시 서버를 띄워서 한다. 끝나면 서버와, 테스트로 시작된 토론 프로세스를 끈다.
   ```bash
   rsync -a --exclude .discord --exclude 'inbox/*' --exclude task.json --exclude queue.json ~/.duggle/ <scratchpad>/root/
   DUGOUT_ROOT=<scratchpad>/root DUGOUT_ORCA=/nonexistent DUGOUT_TMUX=/nonexistent DUGOUT_CLAUDE_DIR=/nonexistent node ui/server.mjs --port 4790
   ```
   `.discord`에는 봇 토큰이 있다. `queue.json`은 열린 세션에 보낼 말이라서 같이 복사하면 사용자의 실제 채팅에 두 번 들어간다. `inbox`와 `task.json`은 아직 처리 안 된 지시라서, 같이 복사하면 서버를 켜자마자 실제 프로젝트에서 AI가 돈다. 환경 변수 뒤의 셋을 빼면 열린 세션은 진짜가 뜨고, 거기서 답장하면 사용자의 실제 채팅에 들어간다. 복사한 방도 작업 폴더는 실제 프로젝트라서, 보내기·머지 시험은 버려도 되는 저장소로 만든 방에서만 한다.
   열린 세션에 보내는 시험은 테스트용 채팅을 띄워서 한다: `orca agent launch --agent claude --model haiku --surface chat --json`. 새 채팅은 말을 걸기 전에는 목록에 안 나오므로 첫 글은 `orca agent send orca_session_id:<sessionId> "…"`로 직접 보낸다. 끝나면 탭을 닫아 달라고 사용자에게 알린다.
   화면은 Impeccable로 찍고 검사한다(PATH에 없어서 전체 경로로): `~/.claude/skills/impeccable/scripts/impeccable shot <url>`(1440px, 390px), 같은 파일의 `detect --json ui/index.html`. `shot`은 같은 이름에 덮어쓰므로 여러 화면을 찍을 때는 `--out <폴더>`를 화면마다 다르게 준다.
6. `TODO.md`에서 끝낸 줄을 지운다.
7. main에 fast-forward 머지하고 브랜치를 지운다. 원격 푸시는 요청이 있을 때만. main은 `~/20_Dev/dugout`에 체크아웃돼 있어서 워크트리에서는 이렇게 한다.
   ```bash
   git -C ~/20_Dev/dugout merge --ff-only <작업 브랜치>
   git checkout <워크트리 브랜치> && git merge --ff-only main && git branch -d <작업 브랜치>
   ```
8. 4747은 사용자가 `node --watch`로 켜 두어서 main에 머지하면 다시 시작한다. 머지 뒤 `curl localhost:4747`로 반영을 확인한다.

## npm 배포

- 패키지 이름 `duggle`, 명령 `duggle`·`duggle-ui`·`duggle-discord`. 배포는 npm 명령을 쓴다(pnpm 규칙의 예외).
- `package.json`의 `files`에는 git에 있는 파일만 하나씩 적는다. 폴더째 적으면 git에 없는 시안 파일이 같이 묶인다. `bin` 경로 앞에 `./`를 붙이지 않는다(npm이 명령을 빼 버린다).
- 올리기 전에 `npm publish --dry-run`으로 파일 목록을 보고, `npm pack` 한 것을 임시 prefix에 global 설치해서 명령 셋이 생기고 도는지 확인한다.
- 올리는 것은 사용자가 자기 터미널 앱에서 `cd ~/20_Dev/dugout && npm publish`로 한다. 브라우저 인증이 필요해서 Claude 세션 안에서는 안 된다. 성공하면 `+ duggle@<버전>`이 뜨고, `npm view`에 보이기까지 몇 분 걸린다. 버전은 올릴 때마다 바꾼다.

## 품질 확인

- `pnpm test`가 통과한다. `test/scale.test.mjs`(방 1만 개, 대시보드 50ms 안)가 실패하면 어딘가 전체 방을 훑고 있다.
- 목록·화면·서버 처리는 항목 수에 상한이 없다고 보고 만든다. 화면에는 손댈 것만 두고 나머지는 검색으로 찾는다. 서버는 바뀐 것만 처리한다.
- 같은 기능이 웹과 Discord에 따로 구현되지 않고 엔진을 거친다.
- 답장하는 곳에는 그 AI의 마지막 답 전문이 같이 보여야 한다. 열린 세션은 사용자가 시킨 말과 답을 처음까지 다 볼 수 있어야 한다(`lib/transcript.mjs`). 볼 때는 원본을 한 쪽씩 읽는다. 지난 대화 저장(`lib/archive.mjs`)은 기본이 꺼짐이고, 꺼져 있으면 기록을 읽지 않는다. 지우기를 고치면 DB 파일에 글자가 남지 않는지 테스트로 확인한다.
- 본 것으로 적는 건 탭이 보이고 창이 앞에 있을 때뿐이다(`ui/index.html`의 `look`). 서버가 답을 읽어 주는 것만으로 본 것이 되게 하지 않는다. PC에 띄워만 둔 대화 때문에 폰 배지가 안 뜨기 때문이다.
- 왼쪽 색 점은 상태에만 쓰고, 종류는 아이콘으로 가린다(세션은 말풍선, 서버는 플러그, 서버 줄 안에서는 백엔드가 서버·화면이 모니터). 빨간 배지는 어느 프로젝트에 안 본 답이 있는지 알릴 때만 쓴다.
- 5초마다 다시 그려도 쓰던 글, 누르는 중인 버튼, 줄 위치가 바뀌지 않는다.
- 데스크톱(1440px)과 폰(390px) 둘 다 확인한다. 확인 못 한 건 못 했다고 보고한다.

## 주의할 점

- **4747 서버를 켜지 않는다.** 사용자가 `duggle-ui`로 직접 켠다. 확인용은 4790 임시 서버만.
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
- Orca: 한 번도 말을 안 건 새 채팅은 `orca agent list`에 안 나온다. 터미널은 `orca terminal close --terminal`로 그 칸만 닫는다. 채팅은 닫는 명령이 없고 `/exit`을 보내도 거절하니 사용자가 Orca에서 지운다. 일을 시작한 시각은 안 줘서 "몇 분째"를 붙이지 않는다.
- `claude -p --resume`으로 열린 세션에 보내지 않는다. 열린 창에 안 보이고 두 프로세스가 같은 기록에 쓴다. Orca나 tmux로 보낸다.
- 사용자 화면에 터미널 창(iTerm·Terminal.app)을 띄우는 시험은 하지 않는다. 꼭 필요하면 먼저 묻는다. 새 폴더의 Claude는 폴더 신뢰 창에서 멈춰 세션 파일이 안 생기니, 이미 신뢰한 저장소 폴더에서 시험한다.
- 시험으로 켠 데몬·서버는 pid로 내가 켠 것만 끈다(`pkill -f ptyd`는 사용자 데몬까지 죽인다).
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
- 웹에서 AI 하나와 하는 채팅(1:1 방, 열린 세션, 지난 대화)은 내 말이 오른쪽 말풍선, AI의 답이 왼쪽이다. AI의 답에는 말풍선을 씌우지 않는다. 코드와 표가 많아서 폭이 좁아지면 읽기 어렵다. 토론은 여럿이 말하므로 모두 왼쪽에 얼굴과 이름으로 둔다.
- 웹 목록에서 채팅(하나와 하는 대화)과 토론은 얼굴 수로 구분한다: 채팅은 얼굴 하나, 토론은 겹친 얼굴과 이름표(`kindOf`). 이름표는 토론에만 붙인다. 다 붙이면 다시 똑같아 보인다. 프로젝트 화면은 채팅·토론·서버 칸으로 나눈다.
