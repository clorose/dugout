# lycao 에이전트 작업 지침

이 저장소에서 작업하는 AI 에이전트(Codex, Claude Code, Antigravity 등)는 이 문서를 따른다.
프로젝트 아키텍처·UI 설계 원칙·모듈 설명은 `ARCHITECTURE.md`, 버전마다 한 것과 할 것은 `TODO.md`, 이용자가 읽는 업데이트 노트는 `notes/`, 사용자 설명은 `README.md`, 세션 인수인계는 메인 저장소 `local/handoff.md`(`session-handoff` 스킬)를 쓴다. 최종 원본은 코드다.

## 사용자에게 답하기

- 제품 이름은 한국어로 `리카온`이라고 부른다(`locales/GLOSSARY.md`). 채팅 제목은 `리카온 - 기능` 형식으로 짓는다. 예: `리카온 - 머지 버그`
- 사용자가 올린 글이나 앞 대화에 답이 있으면 그것으로 답한다. 확인하라고 시키지 않았으면 같은 것을 다시 조회하거나 세지 않는다. 조회할 때마다 앞 대화 전체를 다시 읽어 토큰이 들기 때문이다.
- 잘못을 지적받으면 첫 답에서 인정하고 끝낸다. 말을 바꿔 가며 우기거나 "목적은 아니었다"처럼 책임을 줄이는 말을 붙이지 않는다. 알면서 한 일은 고의로 한 일이다. 우기는 답이 이어질수록 토큰과 사용자의 시간이 더 들기 때문이다.
- 명령을 돌리기 전에 그 결과가 없으면 답할 수 없는지 먼저 본다. 없어도 답할 수 있으면 돌리지 않는다.
- "아니다"라고 답하기 전에 내가 틀렸는지부터 본다. 틀렸으면 바로 틀렸다고 말하고, 한 번 한 말을 지키려고 버티지 않는다. 인정한 잘못은 나중에 거두거나 줄이지 않는다.

## 참가자 범위

- Cursor(`adapters/cursor.mjs`)는 로그인·실호출 검증 전이다. 개선 작업, 테스트, 우선순위 판단에서 Cursor는 제외한다.

## 완료 기준 (DoD)

- 기능 하나가 끝났다는 것은 아래 작업 순서의 2~7을 모두 마친 상태다(머지·푸시는 요청·승인 후 완료).

## 작업 순서

1. 브랜치를 만든다(`feat/…`, `fix/…`, `docs/…`, `chore/…`). 작업 성격이 바뀌면 새 브랜치를 판다. Discord 봇이 main 체크아웃(`~/20_Dev/dugout`)의 파일을 `node --watch`로 실행하므로, **main에 머지하는 순간 실제 봇이 새 코드로 다시 시작한다.** main에서 바로 고치지 않는다.
2. 기능은 `ARCHITECTURE.md`의 `공통 엔진 + 2개 화면`대로 엔진에 먼저 넣는다. Discord 명령을 늘리면 `discord/commands.mjs`의 `/` 메뉴에도 함께 넣는다.
3. 테스트를 붙인다. 단위 테스트는 `test/*.test.mjs`(`node --test`), 화면 흐름은 E2E `e2e/*.spec.mjs`(Playwright, 지어낸 데이터로 임시 서버를 띄운다)에 둔다. 진짜 `~/.claude`·`~/.codex`·`~/.lycao`를 읽지 않게 임시 폴더를 환경 변수(`LYCAO_ROOT`, `DUGOUT_CLAUDE_DIR`, `DUGOUT_CODEX_DIR` 등)로 넘긴다. 화면·엔진 문구는 적지 않고 `test/_ko.mjs`의 `ko`·`koRe`(AI에게 보내는 글은 `promptRe`)로 번역 파일에서 불러오거나 `data-*`와 상태로 확인한다. 문구를 고칠 때마다 테스트가 깨지기 때문이다(`test/ui-words.test.mjs`가 막는다).
4. 테스트는 바꾼 것과 관련된 파일만 돌린다: `node --test test/<이름>.test.mjs`, `pnpm exec playwright test e2e/<이름>.spec.mjs`. 문서만 바꿨으면 돌리지 않는다.
   - 돌리기 전에 이번 변경으로 무엇이 깨질 수 있는지 먼저 생각하고, 깨질 수 있는데 아직 확인하지 않은 것만 돌린다. 로고·문구·스크린샷·버전 번호처럼 동작이 바뀌지 않는 변경이나 이미 통과한 테스트는 다시 돌리지 않는다.
   - 전체(`pnpm test` 100초쯤, `pnpm test:e2e` 30초쯤)는 여러 곳이 함께 쓰는 코드가 바뀌어 관련 테스트만으로 확인되지 않을 때만 돌린다. 버전을 올린다는 이유만으로 돌리지 않는다. lycao에 맡기라는 안내를 받은 채팅에서는 직접 돌리지 않고 lycao에 맡긴다(`lib/test-run.mjs`).
5. UI를 바꿨으면 복사한 데이터로 임시 서버(포트 4790)를 띄워 실제 초기화·렌더링을 확인한다. 끝나면 내가 켠 서버와 토론 프로세스를 pid로 끈다.
   ```bash
   rsync -a --exclude .discord --exclude 'inbox/*' --exclude task.json --exclude queue.json --exclude peer.json --exclude peers.json --exclude hosts.json <데이터 폴더>/ <scratchpad>/root/
   LYCAO_ROOT=<scratchpad>/root DUGOUT_ORCA=/nonexistent DUGOUT_TMUX=/nonexistent DUGOUT_CLAUDE_DIR=/nonexistent node ui/server.mjs --port 4790
   ```
   - `<데이터 폴더>`는 `~/.lycao/`이고, 없으면 `~/.duggle/`, 그것도 없으면 `~/.dugout/`이다(`lib/root.mjs`의 `ROOT`).
   - `.discord`(봇 토큰), `queue.json`(실제 채팅 중복 전송), `inbox`/`task.json`(실제 프로젝트에서 AI 즉시 실행), `peer.json`·`peers.json`(짝 기기의 실제 세션이 뜨고 답장이 그 기기로 간다), `hosts.json`(실제 기기에 SSH로 접속한다)은 절대 복사하지 않는다.
   - `DUGOUT_ORCA`, `DUGOUT_TMUX`, `DUGOUT_CLAUDE_DIR`를 빼면 실제 세션이 뜨고 거기 답장하면 사용자 실제 채팅으로 들어간다. 보내기·머지 시험은 버려도 되는 저장소 방에서만 한다.
   - 열린 세션 전송 시험은 테스트용 채팅을 따로 띄워 한다: `orca agent launch --agent claude --model haiku --surface chat --json` → 첫 글은 `orca agent send orca_session_id:<sessionId> "…"`로 보낸다. 끝나면 탭을 닫아 달라고 사용자에게 알린다.
   - 화면은 Impeccable로 찍고 검사한다: `~/.claude/skills/impeccable/scripts/impeccable shot <url>`(1440px, 390px), `detect --json ui/index.html`. 여러 화면을 찍을 때는 `--out <폴더>`를 화면마다 다르게 준다.
6. 사용자가 시킨 일은 받는 즉시 `TODO.md`에 적는다. 바로 할 일, 나중으로 미룬 일, 하겠다고 말한 일을 모두 적는다. 대화가 압축되거나 세션이 바뀌면 적지 않은 일은 사라지기 때문이다. 남은 일을 물으면 기억이 아니라 `TODO.md`를 보고 답한다. 끝낸 줄은 `할 것`에서 지우고, 이용자에게 보이는 변경이면 그 버전의 `한 것`에 적는다(쓰는 법은 `TODO.md` 맨 위). 구조나 모듈이 바뀌었으면 `ARCHITECTURE.md`와 `README.md`도 갱신한다.
7. 작업 브랜치에 **사용자가 따로 말하지 않아도 바로 커밋**한다. 커밋 메시지는 `~/.config/git/commit-template.txt` 형식(`<이모지> <Type>: <제목>`, 50자 이내, 마침표 금지. 예: `✨ Feat:`, `🐛 Fix:`, `📝 Docs:`, `♻️ Refactor:`, `✅ Test:`, `📦 Build:`, `🧹 Chore:`)을 따른다.
8. main에 머지한다(원격 푸시와 브랜치 삭제는 요청·승인 시에만). lycao 채팅에서는 답 끝에 `[[merge: 커밋 제목]]`을 쓴다. git으로 직접 머지하거나 푸시하면 lycao가 자동으로 거절한다(`lib/own-git.mjs`). lycao 밖(터미널, Orca)에서는 fast-forward로 머지한다. main은 `~/20_Dev/dugout`에 체크아웃돼 있어서 워크트리에서는 이렇게 한다.
   ```bash
   git -C ~/20_Dev/dugout merge --ff-only <작업 브랜치>
   git checkout <워크트리 브랜치> && git merge --ff-only main && git branch -d <작업 브랜치>
   ```
9. 4747은 맥 앱이 켠다. main에 머지하면 몇 초 뒤 앱에 업데이트 버튼이 뜨고, 사용자가 누르면 그 코드로 바뀐다(`lib/code-pack.mjs`). `desktop/src-tauri/`, `desktop/host.mjs`, `lib/desktop.mjs`, `lib/code-pack.mjs`를 고쳤으면 앱을 새로 빌드해 설치해야 바뀐다.

## npm 배포

- 패키지 이름 `lycao`, 명령 `lycao`·`lycao-ui`·`lycao-discord`. 배포는 `npm` 명령을 쓴다(개발용 `pnpm` 규칙의 예외).
- `package.json`의 `files`에는 git에 있는 파일만 하나씩 적는다. 폴더째 적으면 git에 없는 시안 파일이 같이 묶인다. `bin` 경로 앞에 `./`를 붙이지 않는다(npm이 명령을 빼 버린다).
- README 번역본은 `README-ko.md`처럼 붙임표로 이름 짓는다. `README.ko.md`처럼 점으로 지으면 npm이 영어 대신 그것을 대표 README로 등록한다.
- 버전을 올리기 전에 지난 버전 뒤로 바뀐 것 중 테스트하지 않은 것이 있는지 보고, 있으면 그것만 돌린다(범위는 작업 순서 4).
- 올리기 전에 `npm publish --dry-run`으로 파일 목록을 보고, `npm pack` 한 것을 임시 prefix에 global 설치해서 명령 셋이 생기고 도는지 확인한다.
- 올리는 것은 사용자가 시켰을 때 버전 태그(`lycao-v<버전>`)를 푸시해서 한다. `.github/workflows/release.yml`이 GitHub 릴리스를 만든 뒤 npm에도 올린다(Trusted publishing이라 토큰이 없다). npm의 `lycao` 패키지 설정 → Trusted publishing에 사용자 `clorose`, 저장소 `lycao`, 파일 `release.yml`, `npm publish` 허용이 등록돼 있어야 한다. 등록한 뒤 2일 안에 첫 배포를 하지 않으면 등록이 사라진다. 실패하면 등록을 확인하고 GitHub에서 그 작업만 다시 돌린다. 급하면 사용자가 터미널에서 `cd ~/20_Dev/dugout && npm publish`로 올릴 수도 있다. 버전은 올릴 때마다 바꾸고, 배포가 끝나면 `TODO.md`에서 그 버전 칸을 지운다.
- 맥 앱은 `node desktop/build.mjs`로 만든 뒤 `릴리스에 올릴 것`으로 나온 폴더의 다섯 파일(`.dmg`, `.app.tar.gz`, `latest.json`, `lycao_code_<기기>.tar.gz`, `code.json`)을 모두 `gh release upload`로 붙인다. 하나라도 빠지면 깔린 앱이 새 버전을 못 찾는다. 서명 키는 `~/.tauri/lycao.key`이고 git·대화·로그에 내용을 적지 않는다. 키를 잃으면 이미 깔린 앱은 더 업데이트할 수 없다. 새로 만들어 덮어쓰지 않는다.
- 업데이트 노트(`notes/<언어>.md`)는 제미나이가 `TODO.md`의 `한 것`을 읽고 쓰고, README는 업데이트 노트를 보고 고친다. 노트에 옮긴 `한 것`은 대조한 뒤 바로 지운다. 다른 AI는 쓰거나 다듬지 않는다. 파일 맨 위에 `## [버전] - 날짜`를 넣고 그 아래에 `### 제목`과 `- 항목`으로 쓴다. 아직 배포하지 않을 내용은 넣지 않는다. 앱의 업데이트 노트와 GitHub 릴리스 글이 이 파일에서 나오고, 네 언어 가운데 하나라도 그 버전이 없으면 배포가 멈춘다(`scripts/release-notes.mjs`). 그래서 태그를 올리기 전에 `node scripts/release-notes.mjs lycao-v<버전>`을 돌려 본다.
- GitHub 태그는 `lycao-v<버전>`으로 단다. `v0.3.0`~`v0.7.0`은 이름이 duggle이던 때의 태그라 나중에 버전이 겹친다. 예전 릴리스와 태그는 지우지 않는다.

## 품질·안전 체크리스트

- 바꾼 것과 관련된 테스트가 통과한다(범위는 작업 순서 4). `test/scale.test.mjs`(방 1만 개, 대시보드 50ms 안)가 실패하면 어딘가 전체 방을 훑고 있다.
- 새 문구는 처음부터 `locales/` 네 언어에 넣는다. 한국어 문구·문서 용어는 [`locales/GLOSSARY.md`](locales/GLOSSARY.md)를 따른다. 화면이나 엔진의 문구를 바꿨으면 `node --test test/i18n*.test.mjs`를 돌린다(몇 초). 클로드식 한국어 문구·용어를 용어집에 맞춰 다듬는 커밋은 제목에 `클로드어 수정`을 넣는다(예: `💄 Style: 클로드어 수정 (…)`).
- 화면 문구를 새로 쓰거나 고칠 때는 용어집을 보고 직접 써서 커밋한다. 넣기 전에 제미나이에게 묻지 않는다. 사용자가 제미나이에게 커밋을 보고 고치게 한다.
- UI를 수정할 때는 `ARCHITECTURE.md`의 **UI 설계 원칙**을 따른다. 5초마다 다시 그려도 쓰던 글, 누르는 중인 버튼, 줄 위치가 바뀌지 않아야 한다.
- 데스크톱(1440px)과 폰(390px) 둘 다 확인한다. 확인 못 한 건 못 했다고 보고한다.
- 답장하는 곳에는 그 AI의 마지막 답 전문이 같이 보여야 한다. 지난 대화 저장(`lib/archive.mjs`)은 기본이 꺼짐이고, 꺼져 있으면 기록을 읽지 않는다. 지우기를 고치면 DB 파일에 글자가 남지 않는지 테스트로 확인한다.
- 웹 UI에는 로그인이 없다. 새 API도 `lib/guard.mjs` 확인을 건너뛰지 않게 하고, AI 답을 화면에 넣을 때는 `esc`나 `md`를 거친다.
- 대화·코드를 외부(Discord 등)로 보내는 기능은 기본을 꺼짐으로 두고, 꺼져 있으면 보낼 내용을 읽지도 않는다(`test/discord.test.mjs`가 확인한다). 문제가 생기면 먼저 끄고 나서 설명한다.
- `lib/commander.mjs`의 위험 행위 차단 규칙(`risky`, 대화 변경 감지 등)을 느슨하게 하지 않는다.
- `lib/briefing.mjs`의 프롬프트를 고치면 실제 답 몇 개로 다시 확인한다(근거 없이 머지를 권하는 초안이 나오지 않는지). 초안은 사용자가 확인한 뒤에만 보낸다.

## 실행 금지 · 주의사항

- **4747 서버를 켜지 않는다.** 확인용은 4790 임시 서버만 쓴다.
- 저장소 개발용 패키지 매니저는 `pnpm`이다. 개발 명령이나 개발 문서에 `npm` 명령을 쓰지 않는다(단, `README.md`의 일반 사용자 전역 설치 안내 `npm i -g lycao`와 `npm 배포` 절차는 예외).
- 워크트리에 다른 폴더의 `node_modules`를 링크하지 않는다. 링크한 채 `pnpm install`이나 `pnpm exec`를 돌리면 원래 폴더의 패키지 연결이 그 워크트리로 바뀌어, 워크트리를 지운 뒤 터미널 기능이 깨진다. 워크트리에서 `pnpm install`을 하면 된다(1초 안쪽. `pnpm exec`는 없으면 알아서 설치한다).
- 셸의 `ls`는 eza 별칭이라 멈추거나 옵션이 다르다. `/bin/ls`를 쓴다.
- `claude -p --resume`으로 열린 세션에 보내지 않는다. 열린 창에 안 보이고 두 프로세스가 같은 기록에 쓴다. lycao 터미널, Orca, tmux, 또는 macOS 터미널 자동화로 보낸다.
- 사용자 화면에 터미널 창(iTerm·Terminal.app)을 띄우는 시험은 하지 않는다. 꼭 필요하면 먼저 묻는다. 새 폴더의 Claude는 폴더 신뢰 창에서 멈춰 세션 파일이 안 생기니, 이미 신뢰한 저장소 폴더에서 시험한다.
- 시험으로 켠 데몬·서버는 pid로 내가 켠 것만 끈다(`pkill -f ptyd`는 사용자 데몬까지 죽인다).
- tmux 시험은 버려도 되는 폴더·세션에서만 하고 사용자 세션에는 보내지 않는다(새 폴더의 Claude는 폴더 신뢰, Codex는 훅 확인 선택 창이 먼저 뜬다).
- Discord 결론은 메시지 여러 개로 나뉘어 올라온다. 테스트에서는 마지막 메시지까지 기다린 뒤 봇을 끈다.

## 디자인 시안

- 시안은 `shared/design/<a|b…>/`에 두고 git에 올린다. 명령은 `design-brief` 스킬 순서로 쓰고, 예시 데이터는 지어낸 것을 쓴다(실제 대화를 외부 AI로 보내지 않는다).
- 시안은 직접 만든다. 하위 에이전트나 다른 AI에는 사용자가 맡기라고 할 때만 넘긴다.
- GLM에 맡길 때: `opencode run --agent build -m zai-coding-plan/glm-5.4`를 백그라운드에서 돌린다. 2시간 넘게 걸릴 수 있으니 `caffeinate -i -w <pid>`로 맥이 잠들지 않게 한다.
- 디자인 평가 결과는 `.impeccable/critique/`에 남는다.

## 사용자에게 먼저 물을 것

- 대화·코드·파일을 외부로 보내는 기능을 만들거나 켜기: 무엇이, 어디로, 어느 범위까지 나가고 어떻게 끄는지를 따로 묻는다. 완료 보고에 섞어 알리지 않는다.
- 사용자의 실제 채팅·터미널·Discord에 테스트 메시지 보내기(테스트용 채팅을 따로 열어서 쓴다).
- Discord 채널 만들기·바꾸기, 저장소·원격 브랜치 삭제, 원격 푸시, 외부 공개.
- 실제 프로젝트로 지시를 보내 보기.
