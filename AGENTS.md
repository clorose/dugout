# duggle 에이전트 작업 지침

이 저장소에서 작업하는 AI 에이전트(Codex, Claude Code, Antigravity 등)는 이 문서를 따른다.
프로젝트의 목표·아키텍처·모듈 설명은 인수인계서 `GUIDE.md`, 남은 일은 `TODO.md`, 사용자 기능 설명은 `README.md`, 최종 원본은 코드다.

## 참가자 현황

- Cursor(`adapters/cursor.mjs`)는 아직 쓰지 않는다. 어댑터와 등록은 남겨 두지만 로그인·실호출 검증 전이다.
  개선 작업, 테스트, 우선순위 판단에서 Cursor는 빼고 생각한다.

## 작업 순서

1. 브랜치를 만든다(`feat/…`, `fix/…`, `docs/…`). Discord 봇이 main 체크아웃(`~/20_Dev/dugout`)의 파일을 `node --watch`로 실행하므로, **main에 머지하는 순간 실제 봇이 새 코드로 다시 시작한다.** main에서 바로 고치지 않는다.
2. 기능은 공통 엔진(`lib/`)에 먼저 넣고, 웹(`ui/server.mjs` 라우트 + `ui/index.html`)과 Discord(`discord/`)가 그걸 부르게 한다.
3. 테스트를 붙인다(`test/*.test.mjs`). 진짜 `~/.claude`나 `~/.duggle`을 읽지 않게 임시 폴더를 환경 변수(`DUGGLE_ROOT` 등)로 넘긴다.
4. `pnpm test`를 실행해 전체 테스트를 통과시킨다.
5. 화면 확인은 복사한 데이터로 임시 서버(포트 4790)를 띄워서 한다. 끝나면 서버와, 테스트로 시작된 토론 프로세스를 끈다.
   ```bash
   rsync -a --exclude .discord --exclude 'inbox/*' --exclude task.json --exclude queue.json ~/.duggle/ <scratchpad>/root/
   DUGGLE_ROOT=<scratchpad>/root DUGOUT_ORCA=/nonexistent DUGOUT_TMUX=/nonexistent DUGOUT_CLAUDE_DIR=/nonexistent node ui/server.mjs --port 4790
   ```
   - `.discord`에는 봇 토큰이 있다. `queue.json`은 열린 세션에 보낼 말이라서 같이 복사하면 사용자의 실제 채팅에 두 번 들어간다. `inbox`와 `task.json`은 아직 처리 안 된 지시라서, 같이 복사하면 서버를 켜자마자 실제 프로젝트에서 AI가 돈다.
   - 환경 변수 뒤의 셋(`DUGOUT_ORCA`, `DUGOUT_TMUX`, `DUGOUT_CLAUDE_DIR`)을 빼면 열린 세션은 진짜가 뜨고, 거기서 답장하면 사용자의 실제 채팅에 들어간다. 복사한 방도 작업 폴더는 실제 프로젝트라서, 보내기·머지 시험은 버려도 되는 저장소로 만든 방에서만 한다.
   - 열린 세션에 보내는 시험은 테스트용 채팅을 띄워서 한다: `orca agent launch --agent claude --model haiku --surface chat --json`. 새 채팅은 말을 걸기 전에는 목록에 안 나오므로 첫 글은 `orca agent send orca_session_id:<sessionId> "…"`로 직접 보낸다. 끝나면 탭을 닫아 달라고 사용자에게 알린다.
   - 화면은 Impeccable로 찍고 검사한다(PATH에 없어서 전체 경로로): `~/.claude/skills/impeccable/scripts/impeccable shot <url>`(1440px, 390px), 같은 파일의 `detect --json ui/index.html`. `shot`은 같은 이름에 덮어쓰므로 여러 화면을 찍을 때는 `--out <폴더>`를 화면마다 다르게 준다.
6. `TODO.md`에서 끝낸 줄을 지우고, 사용자 눈에 보이는 변경이면 `CHANGELOG.md`의 `[Unreleased]`에 적는다. 구조나 모듈이 바뀌었으면 `GUIDE.md`와 `README.md`도 함께 갱신한다.
7. 작업 브랜치에 **사용자가 따로 말하지 않아도 바로 커밋**한다(이 저장소는 커밋 규칙을 별도로 승인받지 않고 작업 완료 시 바로 커밋). 커밋 메시지는 `~/dotfiles/zsh/.aliases/commit.zsh`의 이모지 형식(`✨ Feat:`, `🐛 Fix:`, `📝 Docs:`, `♻️ Refactor:`, `✅ Test:`, `🧹 Chore:` 등)과 `~/.config/git/commit-template.txt`(50자 이내, 마침표 금지)를 따른다.
8. main에 fast-forward 머지하고 브랜치를 지운다(원격 푸시와 브랜치 삭제는 요청·승인 시에만). main은 `~/20_Dev/dugout`에 체크아웃돼 있어서 워크트리에서는 이렇게 한다.
   ```bash
   git -C ~/20_Dev/dugout merge --ff-only <작업 브랜치>
   git checkout <워크트리 브랜치> && git merge --ff-only main && git branch -d <작업 브랜치>
   ```
9. 4747은 사용자가 `node --watch`로 켜 두어서 main에 머지하면 다시 시작한다. 머지 뒤 `curl localhost:4747`로 반영을 확인한다.

## npm 배포

- 패키지 이름 `duggle`, 명령 `duggle`·`duggle-ui`·`duggle-discord`. 배포는 `npm` 명령을 쓴다(개발용 `pnpm` 규칙의 예외).
- `package.json`의 `files`에는 git에 있는 파일만 하나씩 적는다. 폴더째 적으면 git에 없는 시안 파일이 같이 묶인다. `bin` 경로 앞에 `./`를 붙이지 않는다(npm이 명령을 빼 버린다).
- 올리기 전에 `npm publish --dry-run`으로 파일 목록을 보고, `npm pack` 한 것을 임시 prefix에 global 설치해서 명령 셋이 생기고 도는지 확인한다.
- 올리는 것은 사용자가 자기 터미널 앱에서 `cd ~/20_Dev/dugout && npm publish`로 한다. 브라우저 인증이 필요해서 Claude 세션 안에서는 안 된다. 성공하면 `+ duggle@<버전>`이 뜨고, `npm view`에 보이기까지 몇 분 걸린다. 버전은 올릴 때마다 바꾸고, `CHANGELOG.md`의 `[Unreleased]`를 새 버전과 날짜로 묶는다.

## 품질 확인

- `pnpm test`가 통과한다. `test/scale.test.mjs`(방 1만 개, 대시보드 50ms 안)가 실패하면 어딘가 전체 방을 훑고 있다.
- 목록·화면·서버 처리는 항목 수에 상한이 없다고 보고 만든다. 화면에는 손댈 것만 두고 나머지는 검색으로 찾는다. 서버는 바뀐 것만 처리한다.
- 같은 기능이 웹과 Discord에 따로 구현되지 않고 `lib/` 엔진을 거친다.
- 답장하는 곳에는 그 AI의 마지막 답 전문이 같이 보여야 한다. 열린 세션은 사용자가 시킨 말과 답을 처음까지 다 볼 수 있어야 한다(`lib/transcript.mjs`). 볼 때는 원본을 한 쪽씩 읽는다. 지난 대화 저장(`lib/archive.mjs`)은 기본이 꺼짐이고, 꺼져 있으면 기록을 읽지 않는다. 지우기를 고치면 DB 파일에 글자가 남지 않는지 테스트로 확인한다.
- 본 것으로 적는 건 탭이 보이고 창이 앞에 있을 때뿐이다(`ui/index.html`의 `look`). 서버가 답을 읽어 주는 것만으로 본 것이 되게 하지 않는다. PC에 띄워만 둔 대화 때문에 폰 배지가 안 뜨기 때문이다.
- 5초마다 다시 그려도 쓰던 글, 누르는 중인 버튼, 줄 위치가 바뀌지 않는다.
- 데스크톱(1440px)과 폰(390px) 둘 다 확인한다. 확인 못 한 건 못 했다고 보고한다.
- **UI 규칙**:
  - 왼쪽 색 점은 상태와 태그에만 쓰고, 종류는 아이콘으로 가린다(세션은 말풍선, 서버는 플러그, 서버 줄 안에서는 백엔드가 서버·화면이 모니터). 빨간 배지는 어느 프로젝트에 안 본 답이 있는지 알릴 때만 쓴다.
  - 웹에서 AI 하나와 하는 채팅(1:1 방, 열린 세션, 지난 대화)은 내 말이 오른쪽 말풍선, AI의 답이 왼쪽이다. AI의 답에는 말풍선을 씌우지 않는다(코드와 표가 많아서 폭이 좁아지면 읽기 어렵다). 토론은 여럿이 말하므로 모두 왼쪽에 얼굴과 이름으로 둔다.
  - 웹 목록에서 채팅(하나와 하는 대화)과 토론은 얼굴 수로 구분한다: 채팅은 얼굴 하나, 토론은 겹친 얼굴과 이름표(`kindOf`). 이름표는 토론에만 붙인다. 프로젝트 화면은 채팅·토론·서버 칸으로 나눈다.

## 주의할 점

- **4747 서버를 켜지 않는다.** 사용자가 `duggle-ui`로 직접 켠다. 확인용은 4790 임시 서버만 쓴다.
- 저장소 개발용 패키지 매니저는 `pnpm`이다. 개발 명령이나 개발 문서에 `npm` 명령을 쓰지 않는다(단, `README.md`의 일반 사용자 전역 설치 안내 `npm i -g duggle`은 예외).
- 셸의 `ls`는 eza 별칭이라 멈추거나 옵션이 다르다. `/bin/ls`를 쓴다.
- 웹 UI에는 로그인이 없다. 새 API도 `lib/guard.mjs` 확인을 건너뛰지 않게 하고, AI 답을 화면에 넣을 때는 `esc`나 `md`를 거친다.
- 대화·코드를 외부(Discord 등)로 보내는 기능은 기본을 꺼짐으로 두고, 꺼져 있으면 보낼 내용을 읽지도 않는다(`test/discord.test.mjs`가 확인한다). 문제가 생기면 먼저 끄고 나서 설명한다.
- `lib/commander.mjs`의 위험 행위 차단 규칙(`risky`, 대화 변경 감지 등)을 느슨하게 하지 않는다.
- `lib/briefing.mjs`의 프롬프트를 고치면 실제 답 몇 개로 다시 확인한다(근거 없이 머지를 권하는 초안이 나오지 않는지). 초안은 사용자가 확인한 뒤에만 보낸다.
- Discord 결론은 메시지 여러 개로 나뉘어 올라온다. 테스트에서는 마지막 메시지까지 기다린 뒤 봇을 끈다.
- Orca `agent list`는 채팅의 마지막 답을 200자로 줄인다. 전문이 필요하면 `lib/orca.mjs`의 `fullAnswer`(`agent read`)를 쓴다.
- 같은 시각(밀리초)에 쓴 기록이 있어서, 순서는 시각이 아니라 기록 순번으로 비교한다.
- 경로는 `realpath`로 비교한다(`/var`와 `/private/var`).
- 세션 기록은 수백 MB일 수 있다. 끝부분만 읽는다(`lib/sessions.mjs`는 256KB).
- `!작업` 워크트리는 원래 폴더의 커밋 안 된 변경까지 가져가서 시작한다. `!머지`는 남의 stash를 건드리지 않는다. 이 동작을 깨지 않는다.
- 작업에서 `!토론`으로 바꿀 때만 리뷰하는 AI에게 diff를 넘긴다. 파일로 두지 않고 프롬프트에 바로 넣고, 4만 자쯤 넘으면 앞부분만 넣는다.
- 결론 정리는 한 명이 쓰고 바로 저장한다. 다른 참가자 검토 단계는 넣지 않는다.
- Orca: 한 번도 말을 안 건 새 채팅은 `orca agent list`에 안 나온다. 터미널은 `orca terminal close --terminal`로 그 칸만 닫는다. 채팅은 닫는 명령이 없고 `/exit`을 보내도 거절하니 사용자가 Orca에서 지운다. 일을 시작한 시각은 안 줘서 "몇 분째"를 붙이지 않는다.
- `claude -p --resume`으로 열린 세션에 보내지 않는다. 열린 창에 안 보이고 두 프로세스가 같은 기록에 쓴다. duggle 터미널, Orca, tmux, 또는 macOS 터미널 자동화로 보낸다.
- 사용자 화면에 터미널 창(iTerm·Terminal.app)을 띄우는 시험은 하지 않는다. 꼭 필요하면 먼저 묻는다. 새 폴더의 Claude는 폴더 신뢰 창에서 멈춰 세션 파일이 안 생기니, 이미 신뢰한 저장소 폴더에서 시험한다.
- 시험으로 켠 데몬·서버는 pid로 내가 켠 것만 끈다(`pkill -f ptyd`는 사용자 데몬까지 죽인다).
- tmux: 새 폴더의 Claude는 폴더 신뢰, Codex는 훅 확인 선택 창이 먼저 뜬다. 화면을 보고 키 버튼으로 답한다. 시험은 버려도 되는 폴더·세션에서만 하고 사용자 세션에는 보내지 않는다.

## 디자인 시안

- 시안은 `shared/design/<a|b…>/`에 둔다(gitignore). 명령은 `design-brief` 스킬 순서로 쓰고, 예시 데이터는 지어낸 것을 쓴다(실제 대화를 외부 AI로 보내지 않는다).
- 시안은 직접 만든다. 하위 에이전트나 다른 AI에는 사용자가 맡기라고 할 때만 넘긴다.
- GLM에 맡길 때: `opencode run --agent build -m zai-coding-plan/glm-5.4`를 백그라운드에서 돌린다. 2시간 넘게 걸릴 수 있으니 `caffeinate -i -w <pid>`로 맥이 잠들지 않게 한다.
- 디자인 평가 결과는 `.impeccable/critique/`에 남는다.

## 사용자에게 먼저 물을 것

- 대화·코드·파일을 외부로 보내는 기능을 만들거나 켜기: 무엇이, 어디로, 어느 범위까지 나가고 어떻게 끄는지를 따로 묻는다. 완료 보고에 섞어 알리지 않는다.
- 사용자의 실제 채팅·터미널·Discord에 테스트 메시지 보내기(테스트용 채팅을 따로 열어서 쓴다).
- Discord 채널 만들기·바꾸기, 저장소·원격 브랜치 삭제, 원격 푸시, 외부 공개.
- 실제 프로젝트로 지시를 보내 보기.
