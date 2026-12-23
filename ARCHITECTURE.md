# duggle 아키텍처

이 문서는 duggle의 목표, UX·UI 설계 원칙, 모듈별 구조와 설계 결정, 데이터·환경 구성을 정리한 아키텍처 문서다.
에이전트 작업 규범·절차는 `AGENTS.md`, 남은 일은 `TODO.md`, 버전별 변경 기록은 `CHANGELOG.md`, 사용자 설명은 `README.md`, 세션 인수인계는 메인 저장소의 `local/handoff.md`(`session-handoff` 스킬)를 쓴다. 최종 원본은 코드다.

## 목표와 UX 원칙

- **정체성**: duggle은 **에이전트 관리 앱**이다. 여러 프로젝트에서 도는 코딩 AI(duggle 방, duggle 터미널·tmux·Orca·iTerm2/Terminal.app·일반 터미널에 열린 세션)를 한 화면에서 보고, 답을 읽고, 바로 다음 일을 시킨다. 토론은 그 안의 기능 하나다.
- **공통 엔진 + 2개 화면**: 화면은 웹 UI와 Discord 두 개다. 기능은 공통 엔진(`lib/`)에 한 번만 만들고, 웹(`ui/`)과 Discord(`discord/`)는 엔진을 부르기만 한다.
- **주 쓰임새**: 여러 프로젝트에 일을 걸어 두고, 끝나면 허들(대시보드) 한 곳에서 여러 프로젝트에 한 번에 다음 지시를 내린다. 밖에서는 폰(Discord, Tailscale 웹)으로 다룬다.
- **외부 도구 비의존 UX & 패키지 의존성**:
  - 사용자가 Orca·tmux 같은 외부 앱을 따로 설치해야만 돌아가게 만들지 않는다. `duggle`만 설치해도 기본 기능(세션 보기·답장, 토론, 1:1 작업, 한 번에 지시)을 전부 쓸 수 있어야 하며, Orca·tmux 연동은 쓰는 사람에게 얹어 주는 것이다.
  - 반대로 duggle 자체를 더 잘 돌아가게 해 주는 런타임·개발용 패키지 의존성(`node-pty`, 테스트 도구 등)은 적극 활용한다. 외부 도구가 필요한 기능은 우회하지 말고 무엇을 어떻게 설치하는지 알린다.

## UI 설계 원칙

- **색과 아이콘 구분**: 왼쪽 색 점은 상태와 태그에만 쓰고, 종류는 아이콘으로 가린다(세션은 말풍선, 서버는 플러그, 서버 줄 안에서는 백엔드가 서버·화면이 모니터). 대화 상태의 빨강은 안 본 답과 허락 대기에만 쓴다(`ui/app/list.js`의 `isNew`). 왼쪽 메뉴의 빨간 배지는 빨간 줄의 수와 같아야 하고, 이미 본 대화는 회색으로 둔다.
- **대화 레이아웃**: 웹에서 AI 하나와 하는 채팅(1:1 방, 열린 세션, 지난 대화)은 내 말이 오른쪽 말풍선, AI의 답이 왼쪽이다. AI의 답에는 말풍선을 씌우지 않는다(코드와 표가 많아서 폭이 좁아지면 읽기 어렵다). 토론은 여럿이 말하므로 모두 왼쪽에 얼굴과 이름으로 둔다.
- **AI 로고**: `discord/avatars/`는 각 회사가 배포한 진짜 로고다(출처는 `discord/avatars/SOURCES.md`). 색·비율·모양을 바꾸거나 필터를 씌우지 않고, AI 이름을 가리키는 자리에만 쓴다. duggle 로고나 홍보 그림에는 넣지 않는다.
- **목록 구분**: 채팅은 얼굴 하나(프로젝트 화면에서 같은 AI가 둘 이상이면 모두 테두리 색을 서로 다르게 두른다. 프로젝트가 섞인 목록에는 우클릭으로 고른 색만, `ui/app/core.js`의 `shareVars`), 토론은 겹친 얼굴과 이름표(`kindOf`). 이름표는 토론에만 붙인다.
- **대화 다시 그리기**: 대화는 말 단위로 나눠 바뀐 것만 갈아 끼운다(`ui/app/core.js`의 `patchParts`). `#log`·`#turns`에 `innerHTML`을 통째로 넣지 않는다. 대화가 길수록 화면이 멈춘다
- **목록 다시 그리기**: 목록·허들·왼쪽 메뉴·컨텍스트 링은 달라진 곳만 고친다(`ui/app/core.js`의 `syncHtml`). 통째로 바꾸면 한 줄만 달라져도 모든 줄의 로고와 도는 표시가 깜빡인다
- **대화 스크롤**: 맨 아래를 보고 있으면 맨 아래에, 위쪽을 읽고 있으면 그 줄에 그대로 있는다. 그림은 한 번 뜬 크기를 기억해 다시 그릴 때 자리를 먼저 잡는다(`ui/app/core.js`의 `IMG_SIZE`, `ui/app/input.js`의 `stickEnd`). WebKit에는 `overflow-anchor`가 없어서 끄고 직접 맞춘다
- **허들이 중심이다**: 목록·상태·이름을 바꾸면 허들에 먼저 넣고 진행 중과 프로젝트 화면을 같은 말, 같은 줄(`rowOf`), 같은 기준(`actGroupOf`)으로 맞춘다. 허들에서 대화를 열면 허들이 왼쪽 목록 칸으로 줄어든다(`ui/app/hq.js`의 `hqOpen`·`placeHq`). 번호·프로젝트 묶음, 단추와 검색, 여러 곳에 지시하는 입력칸은 하나뿐인 것을 옮겨서 쓰던 글이 그대로 남는다. 폰(720px 이하)은 허들과 대화를 오간다
- **정보를 되풀이하지 않는다**: 로고로 알 수 있는 AI 이름은 목록에 글로 또 적지 않고 로고의 `aria-label`로만 둔다. 토론의 이름, 내가 시킨 말의 **지시**, 허락받을 일은 적는다(`ui/app/list.js`의 `said`)
- **진행 중 화면**: AI가 일하는 대화와 내가 답할 대화를 한 목록에 두고(`ui/app/list.js`의 `activeOf`) **활동 중**(새 답 먼저, 그 아래 일하는 중)과 **대기 중**으로 나눈다(`actGroupOf`가 새 답·일하는 중·대기 중을 가리고, 칸은 `ACT_VIEWS`, 순서는 `ACT_ORDER`). 허들의 프로젝트 안에서도 같다. 새 답은 안 읽은 답과 허락 대기, 그리고 읽은 지 얼마 안 된(기본 5분) 답이다(읽자마자 줄이 옮겨 가지 않게). 읽은 시각(`readAt`)은 서버가 준다: 방은 `seen` 파일이 바뀐 때, 열린 세션은 `sessions-seen.json`의 값. 대기 중에서 오래(기본 6시간) 답장하지 않은 것은 맨 아래에 접어 둔다. 이 시간들의 기본값은 `lib/tags.mjs`의 `TIMES`이고, 바꾼 값은 `tags.json`에 있다(`POST /api/times`). 칸 안의 순서는 말이 마지막으로 오간 때(`timeOf`)이고, 일하는 중인 열린 세션은 일하는 것을 처음 본 때로 붙들어 순서가 뒤바뀌지 않게 한다(`trackBusy`). 위의 단추(`ACT_VIEWS`)로 한 칸만 볼 수 있다. 열어 둔 대화도 붙잡아 두지 않는다: 열어 보기만 하면 자리가 그대로고, 말을 걸면 활동 중으로, 읽고 5분이 지나면 보고 있어도 제 칸으로 간다. 빨간 배지는 안 읽은 답과 허락 대기만 센다.
- **프로젝트 화면**: 채팅·토론·서버 칸으로 나누고 칸마다 접기/펼치기할 수 있다. 채팅은 상단 고정(핀) → 최근 활동 순으로 정렬한다.
- **확인·알림 창**: 브라우저의 `alert`·`confirm`·`prompt`를 쓰지 않고 `ui/app/core.js`의 `popup`을 쓴다. 맥 데스크톱 앱에서는 뜨지 않고 `confirm`이 늘 취소로 끝난다.
- **읽음 판정**: 본 것으로 적는 건 탭이 보이고 창이 앞에 있을 때뿐이다(`ui/app/`의 `look`). 서버가 답을 읽어 주는 것만으로 본 것이 되게 하지 않는다(PC에 띄워만 둔 대화 때문에 폰 배지가 안 뜨기 때문).

## 아키텍처 및 모듈 구조

### 1. 핵심 엔진·방·토론

- `debate.mjs`: CLI 진입점(`duggle`)이자 토론 한 판 실행기. 인자 없이 실행하면 `lib/open-ui.mjs`로 웹을 열고, `run|attach|ls`는 `lib/pty-cli.mjs`, `pair|join|peers|unpair`는 `lib/peer-cli.mjs`, `doctor`는 `lib/setup.mjs`, `claude|codex|agy|opencode`는 바로 duggle 터미널로 띄운다. 토론에 의장(`state.chair`)이 있으면 토론자 차례마다 `chairTurn`이 다음 발언자·경고·끝내기를 정하고, 끝내면 결론을 `state.proposal`(`chair: true`, `by` = 작업 담당)에 넣는다. 없으면 찬반 투표. 결론 정리는 한 명이 쓰고 바로 저장한다(다른 참가자 검토 단계 없음). 테스트는 `test/chair.test.mjs`(가짜 CLI)
- `lib/engine.mjs`: 명령 파싱·처리(`parseCommand`, `projectCommand`, `roomCommand`, `openRoom`, `sendToRoom`). 작업에서 `!토론`으로 바꿀 때만 리뷰하는 AI에게 diff를 프롬프트에 바로 넣는다(파일로 두지 않고, 4만 자쯤 넘으면 앞부분만)
- `lib/room.mjs`, `lib/runner.mjs`: 방 상태(`state.json`, `history.jsonl`, `inbox/` 등)와 토론 프로세스 실행(`room.lock`). 방에 무언가 쓰면 `touchRoom`이 `<ROOT>/.index/`에 표시를 남긴다. 방 대기열(`inbox/`)은 `listInbox`·`takeInbox`·`moveInbox`로 다룬다. 멈추기는 `stopRoom`: 기다리던 말이 있으면 `inbox/held`를 남겨 그 말로 다시 시작하지 않게 하고(`hasInbox`가 세지 않는다), 사용자가 새 말을 보내거나 지금 보내기를 누르면 지운다. 열린 세션은 `lib/queue.mjs`의 `stopHeld`가 같은 일을 한다
- `lib/roles.mjs`: 토론 종류(`STYLES`)와 맡은 일. 시작 전에 Claude(sonnet, 읽기만)가 주제에 맞춰 각자 할 일을 쓰고(`planRoles`), 사용자가 확인한 것을 `member.role = { name, duty, blind }`에 저장한다. `debate.mjs`가 말할 차례마다 `roleBlock`을 붙이고, 말하는 순서와 끝낼 수 있는 때는 `turnRule`이 정한다(공격 → 방어 → 재확인). Claude에게 역할 예시를 주지 않는다(그것만 따라 쓴다). 의장에게는 `chairRoles`를 준다. `blind`는 첫 발언 전에 다른 blind 참가자의 말을 가린다. 도중에 바꾸는 것은 `control/`의 `role` 요청. 사용자가 쓴 할 일은 풀어 쓰지 않는다. 테스트는 `test/roles.test.mjs`
- `lib/workspace.mjs`: 고른 파일만 복사해 놓고 하는 토론(`state.workspace`). 쓸 파일은 `planRoles`가 역할과 같이 고르고, 가져갈 파일은 의장이 끝낼 때 JSON `take`로 고른다. 옮기는 것은 AI가 아니라 `takeFiles`가 사용자가 누른 뒤에 한다. 끝나면 `state.cwd`가 원래 폴더로 돌아간다. 테스트는 `test/workspace.test.mjs`
- `lib/worktree.mjs`: 작업 방의 워크트리(`task/<방 ID>`), 커밋·머지·버리기. `!작업`(및 웹 1:1 작업) 워크트리는 원래 폴더의 커밋 안 된 변경까지 가져가서 시작하고(링크는 적힌 그대로 옮기고, 저장소 안에 든 다른 저장소는 두고 간다), `!머지`는 남의 stash를 건드리지 않는다. 하던 대화를 옮겨 오면서 만든 것(`move`, `state.worktree.from`)은 하던 폴더가 다른 앱의 워크트리여도 원래 저장소에 붙어서 그 폴더가 없어져도 되고, 대화가 계속되므로 머지하거나 버려도 워크트리를 남긴다(`next`). 합칠 것은 원래 폴더의 브랜치에 아직 없는 것만 센다
- `lib/sandbox.mjs`: 격리 참가자(🔒) 샌드박스. 홈 전체를 막고 CLI 실행에 필요한 폴더만 여는 화이트리스트 방식(macOS `sandbox-exec`, Linux·WSL `bwrap`). WSL에서는 `/mnt`도 가린다
- `lib/members.mjs`: Discord 등에서 쓰는 한국어·별칭 참가자 이름 파싱(`클로드`, `코덱스`, `GLM`, `제미나이` 등)
- `adapters/`: CLI별 어댑터(`claude`, `codex`, `glm`, `agy`, `opencode`, `cursor`)와 공통 실행기(`_spawn.mjs`), 등록부(`index.mjs`). `cursor`는 로그인·실호출 검증 전이라 미사용 상태

### 2. 대시보드·허들·지시·브리핑

- `lib/dashboard.mjs`: 손댈 것(답 기다림·머지 대기·일하는 중)과 검색. `.index`만 읽는다. 웹은 머지 대기를 따로 두지 않고 답 기다림에 넣는다. 웹의 답 기다림은 나한테 묻는 것(허들이 찾은 답 끝의 질문 `t.ask`, 허락 대기, 머지 대기)이고, 안 읽음은 그 밖의 안 본 답이다. 둘은 겹치지 않는다. 테스트는 `test/dashboard.test.mjs`, `test/scale.test.mjs`
- `lib/hq.mjs`: 허들(웹 첫 화면). 프로젝트마다 번호 한 줄로 상황을 모은다(`situation`). 번호는 왼쪽 순서의 자리라서 조용한 프로젝트가 있어도 안 바뀐다. 화면은 지시를 쓰는 동안 번호를 붙들고(`SEATS`), 보낼 때는 번호가 아니라 프로젝트와 대화를 넘긴다. 상황은 AI 없이 만들고, 답 끝의 질문은 답이 바뀐 대화만 읽는다. 테스트는 `test/hq.test.mjs`
- `lib/commander.mjs`: 감독(Manager). 허들 입력칸에서 모델을 고르면 그 모델이 번호마다 대화와 작업 폴더를 읽기만 하고, 사용자의 말을 어떻게 보낼지 뜻을 보고 정한다(`how`: `write` 답을 지음, `polish` 사용자의 생각을 정리함, `asis` 그대로). 낱말로 나누지 않는다. 모델을 안 고르면 AI 없이 쓴 말 그대로 간다. `asis`는 AI가 쓴 글이 아니라 사용자가 쓴 글을 보낸다. 글은 duggle이 보내고 보고를 남긴다(`<ROOT>/commander.json`, 권한 0600, 3일). 지은 답에 커밋·머지·푸시·삭제·배포·결제·권한이 걸리면 보내지 않고 사용자에게 묻는다. AI의 `hold`만 믿지 않고 AI의 마지막 답과 답장 글에서도 찾는다(`risky`). 읽는 사이 대화가 바뀌어도 지은 답은 보내지 않는다. 테스트는 `test/commander.test.mjs`
- `lib/effort.mjs`: 노력 수준. 모델 이름 뒤에 `@high`처럼 붙여 나른다(기본 모델이면 `@high`만). 방 참가자, 내 모델, 기능별 모델, `--with`, Discord가 모두 이 글자를 그대로 넘기고, 어댑터의 `turn`이 떼어 CLI 인자로 바꾼다(Claude `--effort`, Codex `-c model_reasoning_effort`). 고를 수 있는 수준은 어댑터의 `models()`가 모델마다 `efforts`로 준다. 안티그래비티는 모델 이름에 수준이 들어 있고(`-low`·`-high`), OpenCode·GLM은 목록에 수준이 나오지 않아 따로 고르지 않는다
- `lib/perm.mjs`: 1:1 작업의 권한(`read`·`plan`·`ask`·`edit`·`auto`·`full`). 참가자의 `perm`에 두고 어댑터의 `live`(켜 둔 AI)나 `turn`이 CLI의 값으로 바꾼다. 고를 수 있는 값은 어댑터의 `perms`이고, 고르지 않았으면 `edit`, 그것이 없는 CLI(OpenCode·GLM)는 `full`이다. 토론에는 넘기지 않는다(`write`가 없으면 어댑터는 `perm`을 무시하고 읽기 전용으로 부른다). 다른 AI로 바꾸면 기본값으로 돌아간다. `plan`(계획 먼저, Claude만)으로 바꿀 때 앞의 권한을 `permWas`에 두고, 계획을 승인하면 그것으로 돌아간다. 열린 세션은 기록(`permissionMode`, `turn_context`)에서 읽어 `usage.perm`으로 보여 주기만 한다
- `lib/claude-live.mjs`, `lib/codex-live.mjs`, `lib/agy-live.mjs`, `lib/live-core.mjs`: 1:1 작업의 AI를 켜 둔 채 쓴다. 각각 `claude -p --input-format stream-json`, `codex app-server`, `agy acp`와 줄마다 JSON을 주고받고, 어댑터의 `live()`가 같은 것(`turn`·`set`·`answer`·`close`·`kill`)을 돌려준다. `live`가 없는 CLI(OpenCode·GLM)와 토론은 전처럼 차례마다 `turn`으로 부른다.
  - Claude가 사용자의 생각을 묻는 것(`AskUserQuestion`·`ExitPlanMode`)은 어떤 권한이든 사용자에게 넘긴다. 기록의 `ask`에 `form`(`choice`·`plan`)과 `qs`가 붙고, 화면은 `ui/app/room.js`의 `choiceHtml`·`planHtml`이다. 고른 것은 `answer`의 `picks`로 남고, 묻는 동안 온 말은 그 답이 된다(`byWords`). 도구를 써도 되는지 묻는 것(`form` 없음)은 말로 답하지 않는다
  - `debate.mjs`가 방마다 하나를 켜 두고(`liveFor`), 답하는 동안 0.5초마다 `control/`의 `model`·`perm`·`answer`를 읽어 신호로 보낸다(`syncLive`). AI가 거절하면 원래 값으로 돌리고 알린다. 다음 말을 기다리는 시간은 `DUGGLE_LIVE_IDLE`(웹·Discord가 띄우면 `lib/runner.mjs`가 10분, 터미널에서 직접 부르면 0)이다
  - 기다리는 동안에도 `room.lock`을 쥐고 있어서, 일하는 중인지는 `isBusy(dir)`로 본다(`lockHolder`만 보지 않는다). 방의 `state.json`을 밖에서 고치기 전에는 `releaseIdle(dir)`로 쉬는 프로세스를 끝낸다. 그러지 않으면 그 프로세스가 옛 상태로 덮어쓴다
  - 허락 요청은 기록(`event: 'ask'`)과 `state.asking`에 남는다. 답은 `answerAsk`(웹 `POST /api/rooms/<id>/answer`, Discord `!허락`·`!거절`)가 `control/`에 쓴다. 기다리는 동안은 시간 제한을 세지 않는다
  - Claude의 읽기만은 도구를 쓰기 직전 훅에서 허용 목록으로 거른다. 사용자의 Claude 설정에 허용 규칙이 있어도 막기 위해서다. Claude가 스스로 한 말(뒤에서 돌리던 명령이 끝났을 때)은 보낸 말의 되돌림(`isReplay`) 앞에 온 결과로 가려 따로 남긴다
  - 답하기 전에 끊기면(중단·시간 초과·실패) 켜 둔 AI가 알려 준 `sessionId`를 참가자에 적어, 다음 말을 그 대화에 이어서 한다. AI가 말을 읽기 시작하기 전이면 적지 않는다
  - 진행 상황(`lib/steps.mjs`): AI가 한 말과 한 일을 `onStep`으로 받아, 답하는 동안 방 폴더의 `progress.json`에 0.2초마다 적는다. 서버는 방의 SSE에 `progress` 이벤트로 따로 보내고, `ui/app/steps.js`가 바뀐 줄만 고친다. 끝나면(실패·중단도) 파일을 지우고 기록의 `steps`로 옮긴다. 화면은 한 말을 그대로 보이고 한 일과 생각만 접는다(`stepsFold`). 웹에서만 보여 주고 Discord와 다른 AI에게는 넘기지 않는다
  - 시험의 가짜 CLI는 `test/_live-cli.cjs`로 이 통로들을 흉내 낸다
- `lib/models.mjs`: 내 모델. 사용자가 등록한 모델(`CLI:모델`, 노력 수준을 정했으면 `CLI:모델@수준`)과 기본 모델, 기능별 모델(`briefing` 브리핑 · `split` 지시 나누기 · `roles` 토론 역할 정하기 · `manager` 감독)을 `<ROOT>/models.json`(권한 0600) 한 곳에 둔다. 네 기능은 모델 이름을 직접 적지 않고 `modelFor(기능)`과 `askModel`로 부른다. 기능에 정한 것이 없으면 기본 모델을 쓴다. 파일이 없으면 설정이 생기기 전의 모델(Haiku·Sonnet, `manager.json`에 고른 감독)을 그대로 쓰고, 처음 고칠 때 그 모델들을 등록한 상태에서 시작한다. duggle을 처음 켠 사람은 빈 목록에서 시작한다. 등록한 모델을 모두 빼면 다른 모델을 대신 부르지 않고 오류로 알린다. 웹 `GET·POST /api/models`(`add`·`remove`·`effort`·`base`·`fn`, 첫 실행 안내를 마쳤다는 `start`)가 고친다. 웹에서 이 값을 읽고 고치는 곳은 `ui/app/settings.js`(설정 창과 첫 실행 안내, 전역 `MINE`)이고, 지시 바·새 채널·감독 설정도 `MINE`을 읽는다. 대화 중에 모델·노력 수준을 바꾸는 창은 `ui/app/picker.js`다. 방은 `POST /api/rooms/<방>/model`(`cli`가 다르면 1:1 작업을 그 AI에게 넘긴다. control의 `swap`), 열린 세션은 `/model`·`/effort`를 보낸다. 대화 중에 이 명령을 받는 것은 Claude Code뿐이라(Orca 채팅의 Codex·안티그래비티는 글로 읽는다) 다른 AI의 세션은 지금 쓰는 것만 보인다. 테스트는 `test/models.test.mjs`
- `lib/manager.mjs`: 자율 감독(Autonomous Manager). 기본 꺼짐(`<ROOT>/manager.json`, 권한 0600). `mode`(`off` 꺼짐 · `approve` 전부 승인 · `semi` 반자동 · `full` 자동)·운영 지침·감시 프로젝트·허용 권한(`commit`, `merge`)·연속 자율 한도(`maxTurns`, 1~20)를 설정하면, 서버가 15초마다 허들의 입력 대기·머지 대기 대화를 점검해 감독 AI가 판단(`reply`/`merge`/`done`/`escalate`)·실행한다. `lib/commander.mjs`의 `risky` 차단·대화 변경 감지 규칙을 그대로 유지하며 보고 목록(`commander.json`)에 통합된다. 프롬프트는 사용자가 고칠 수 있는 `manager-guide.md`와 안전 규칙·출력 형식이 든 고정 글 `manager.md`로 나뉜다. 고친 글은 `manager.json`의 `guides`에 언어별로, 고칠 때 기본 글의 지문과 함께 저장해 기본 글이 바뀌었는지 알린다. 테스트는 `test/manager.test.mjs`, `test/prompts.test.mjs`
- `lib/dispatch.mjs`: 한 번에 지시. 번호로 시작하면 AI 없이 나누고(`byNumber`), 아니면 설정에서 정한 모델이 나눈다(`plan`). 확인 후 보낸다(`dispatch`). 받는 곳은 열린 세션과 작업 방 중 나에게 묻고 있는 것, 그다음 최근 것. 세션에는 `say(…, { hold: true })`로 보내서 허락을 묻는 중이면 대기열에 넣는다(Enter가 승인이 되지 않게). "머지해"는 머지할 작업이 있으면 duggle이 직접 한다. 테스트는 `test/dispatch.test.mjs`
- `lib/briefing.mjs`: 브리핑. 안 본 답을 모아 설정에서 정한 모델이 한 줄 정리와 답장 초안을 쓰고(`briefing`), 답장은 그 방·세션으로 보낸다(`reply`). 웹은 허들의 [브리핑]을 누를 때만 AI를 부르고, 정리한 줄을 `brief.json`에 저장해 답이 바뀐 대화만 다시 정리한다(`save`). Discord `!브리핑`(DM, 매일 정해진 시각)이 같이 쓴다. 테스트는 `test/briefing.test.mjs`
- `lib/aliases.mjs`: 프로젝트 별칭(`<ROOT>/aliases.json`). AI 메모리가 아니라 duggle이 저장해 나누는 AI가 바뀌어도 같은 별칭을 쓴다
- `lib/projects.mjs`: 왼쪽 프로젝트 순서·추가·경로·삭제(`project-order.json`). `addProject`로 사용자가 고른 폴더만 직접 추가하고 경로(`paths`)를 기억한다. 화면은 전체 순서가 아니라 "이것을 저것 앞으로"만 보낸다(PC와 폰이 서로의 순서를 덮어쓰지 않게). 테스트는 `test/projects.test.mjs`
- `lib/folders.mjs`: 사용자가 등록한 프로젝트 폴더(`<ROOT>/.env`의 `DUGGLE_PROJECTS`, `addRoot`·`removeRoot`)와 그 안의 프로젝트 찾기(바로 아래 + 3단계까지의 git 저장소). 등록하지 않은 곳은 훑지 않는다. 등록 줄이 없는 채로 켜지면 `initRoots`가 한 번 만든다(전부터 쓰던 사람은 홈의 `NN_` 번호 폴더를 옮겨 적는다), 이름 정렬(숫자→영어→한글), 즐겨찾기·숨김
- `lib/queue-order.mjs`: 대기 중인 말의 순서와 번호(순수 함수). 열린 세션의 대기열(`lib/queue.mjs`, `queue.json`)과 채널의 대기열(`lib/room.mjs`의 `inbox/`, 순서는 `inbox/order.json`)이 같은 규칙을 쓴다. 채널에서 일하는 중에 온 말은 `debate.mjs`의 `feed`가 켜 둔 AI에 넣는다(`push`가 있는 어댑터: Claude·Codex). 나머지 AI는 일이 끝나면 보낸다. 넣은 말은 AI가 읽을 때까지 `state.json`의 `sent`에 있다가, 어댑터가 읽었다고 알리면(`onRead`) 기록에 오른다(`wasRead`). 그 앞에 한 일은 `event: 'did'`로 먼저 적는다. 읽기 전에 차례가 끝나거나 꺼지면 대기열로 되돌린다. 고치려고 꺼낸 말은 `slotOf`로 자리를 적어 두었다가 `placed`로 되돌린다(화면이 `slot`을 들고 있다가 `message`에 같이 보낸다)
- `lib/titles.mjs`: 사용자가 바꾼 대화 제목(`<ROOT>/titles.json`). 방과 열린 세션에 같은 방식으로 입히고(`named`), 원래 제목은 `ownTitle`로 준다. 방의 `state.json`과 Orca·터미널의 제목은 건드리지 않는다. 화면은 `ui/app/title.js`(폴더 / 제목 ✎)를 모든 대화가 같이 쓴다. 테스트는 `test/titles.test.mjs`
- `lib/context.mjs`: 컨텍스트 링(대화 기록의 마지막 호출이 읽은 양)과 그 안에 든 것. 든 것은 Claude를 저장하지 않는 갈래로 잠깐 띄워 `get_context_usage`로 묻는다(말은 보내지 않는다). 화면은 `ui/app/context.js`. 테스트는 `test/context.test.mjs`
- `lib/tags.mjs`: 대화(방·열린 세션)의 색 점 태그와 보관(`<ROOT>/tags.json`). 회색이 보관이며, 답을 읽고 정한 날(기본 2일) 넘게 답장하지 않으면 자동 보관(안 읽은 답은 하지 않는다). 테스트는 `test/tags.test.mjs`

### 3. 열린 세션·터미널·대기열·지켜보기

- `lib/live.mjs`: 열린 세션 통합 = duggle 터미널(`pty:<id>`) + Orca(원래 id) + tmux(`tmux:%N`) + 일반 Claude Code(`cc:<세션 ID>`, macOS iTerm2·Terminal.app 안이면 답장 가능) + 원격 SSH(`remote`) + 붙은 기기(`p:<이름>:<그쪽 id>`). 같은 세션은 답장할 수 있는 쪽만 남긴다(프로세스 조상으로 Orca·tmux를 가리고, peer와 SSH가 겹치면 `farClaudeId`로 peer만 남긴다). Orca는 백그라운드 셸만 돌아도 working이라 보고하므로 그 칸의 Claude 상태(`ORCA_AGENT_PANE`로 찾음)가 `shell`·`idle`이면 쉬는 것으로 본다(`settleOrca`). 닫을 수 없는 외부 세션은 `hideSession`(`<ROOT>/hidden-sessions.json`)으로 목록에서 숨긴다. 답장은 duggle이 터미널을 쥔 세션(pty, tmux, Orca, 맥 iTerm2·Terminal.app)만 되며, 리눅스·WSL·VS Code 터미널에서 그냥 켠 것은 보기만 된다(Claude 메시지 소켓·RC·Channels 연동은 인증·약관·플래그 문제로 보류). 안 본 답(`unseen`)은 `sessions-seen.json`의 본 시각과 일을 마친 시각으로 가린다. 테스트는 `test/live.test.mjs`
- `lib/pty.mjs`, `lib/ptyd.mjs`, `lib/pty-cli.mjs`: duggle이 직접 여는 터미널. 데몬(`ptyd`)이 `node-pty`로 AI를 띄우고 `@xterm/headless`로 화면을 들고 있다. 웹 서버와 따로 돌아서 서버가 다시 켜져도 세션이 남는다. 통로는 `<ROOT>/pty.sock`(0600), 한 줄에 JSON 하나. `attach` 연결은 그 뒤로 날것의 바이트를 잇는다. 사용자의 로그인 셸로 `exec`해서 띄우므로 터미널 pid = AI pid이고, Claude는 그 pid로 대화 기록과 잇는다. AI가 끝나면 터미널도 사라져서 끝난 세션에 보낸 글이 셸 명령으로 실행되지 않는다. id는 `pty:<8자리>`. 테스트는 `test/pty.test.mjs`(진짜 `node-pty`로 `sh` 실행)
- `lib/tmux.mjs`: tmux 칸에서 AI CLI 찾기(GLM은 `opencode --standalone` + `OPENCODE_CONFIG_CONTENT`로 띄우고 세션 이름 `dugout-glm-…`으로 가린다), 화면(`capture-pane`), 보내기(`paste-buffer` + Enter), 선택 창 키, 띄우기(`new-session -d`). 테스트는 `DUGOUT_TMUX`로 가짜 tmux 사용
- `lib/orca.mjs`: Orca 채팅·터미널 목록과 답장(채팅 `orca agent send`, 터미널 `orca terminal send --enter`), 마지막 답 전문 읽기(`fullAnswer`). `antigravity`/`gemini`는 `agy`로 정규화한다. Orca 제약: `agent list`는 채팅 마지막 답을 200자로 줄이므로 전문은 `fullAnswer`(`agent read`)를 쓴다. 한 번도 말을 안 건 새 채팅은 목록에 안 나오며, 터미널만 `orca terminal close --terminal`로 닫을 수 있다(채팅은 닫기 명령이 없고 `/exit`도 거절). 일 시작 시각을 주지 않아 "몇 분째"를 붙이지 않는다. 테스트는 `test/orca.test.mjs`
- `lib/rot.mjs`: Rot 지수. 컨텍스트 창(`ui/app/context.js`)을 열 때만 기록 파일을 흘려 읽어 점수와 까닭을 낸다(`GET /api/{rooms,sessions}/:id/context`의 `rot`). 공식과 단계는 파일 머리말에 있다. 종료 코드 1은 실패로 세지 않고, 압축이나 고침 뒤에 다시 읽은 것은 세지 않는다. **새 대화로 넘기기**는 `lib/adopt.mjs`의 `fresh`(열린 세션)와 `room`(1:1 채널)이다: 최근 말 400개를 새 방에 옮기고 새 세션에는 그중 최근 6만 자와 원래 기록의 위치만 준다(`debate.mjs`의 `recent`). 워크트리는 새 채널이 이어받고 원래 채널은 끝난 것으로 표시한다. 테스트는 `test/rot.test.mjs`, `test/adopt.test.mjs`
- `lib/adopt.mjs`: 하던 대화 가져오기. Orca·터미널·tmux에서 하던 대화를 1:1 채널로 옮긴다(웹 `POST /api/adopt` `{ id: 열린 세션 }` 또는 `{ key: 지난 대화 }`, 화면은 `ui/app/adopt.js`). 앞 대화(최근 말 400개)는 방 기록에 옮겨 적고 AI가 도중에 한 말은 답의 `steps`로 접는다. 그 앞은 옮겨 적지 않고 화면을 맨 위까지 올릴 때마다 원래 기록 파일에서 100개씩 읽는다(`earlier`, `GET /api/rooms/:id/before?at=`, 자리는 `state.json`의 `from`). 세션을 가를 수 있는 AI(`canFork`: Claude `--fork-session`, Codex `thread/fork`)는 원래 세션을 갈라서 이어 가고, 못 가르거나 기록 파일을 못 찾으면 새 세션이 옮겨 적은 대화를 읽는다. 원래 기록 파일과 채팅은 고치지 않는다. **git 저장소면 duggle 워크트리를 만들어 하던 커밋과 커밋 안 한 변경까지 옮기고 거기서 일한다**(`lib/worktree.mjs`의 `move`). 저장소가 아니면 하던 폴더에서 일한다. Claude 세션은 시작한 폴더나 같은 저장소의 워크트리에서만 이을 수 있다. 옮겼다는 것과 하던 폴더의 경로는 `locales/prompts/*/solo.md`의 `moved`로 AI에게 알린다. 답하는 중이거나 다른 기기의 대화는 거절한다. 가져온 열린 세션은 회색 태그(보관)를 달고, 색 태그와 답 받기는 새 채널로 옮긴다(고정·테두리 색은 브라우저에 있어서 `ui/app/adopt.js`의 `moveMarks`). 지난 대화 목록(`GET /api/chats`, 20개씩)은 창을 열 때만 `~/.claude/projects`와 `~/.codex/sessions`를 읽고, 프로그램이 부른 것(`claude -p`, `codex exec`)과 duggle 채널의 세션(`<ROOT>/.own/<세션 ID>` 표시)은 뺀다. 테스트는 `test/adopt.test.mjs`
- `lib/branch.mjs`: 폴더의 현재 브랜치(`branchOf`). 목록을 그릴 때마다 여러 대화에 대해 부르므로 git을 띄우지 않고 `.git`의 `HEAD`만 읽고 3초 동안 기억한다. 1:1 채널·토론(`roomInfo`의 `branch`·`at`)과 Orca가 아닌 열린 세션이 쓴다. 기본 브랜치인지(`branchMain`)는 `refs/remotes/origin/HEAD`로 알고, 원격이 없으면 main·master로 본다. 숨기는 곳은 `ui/app/list.js`의 `brOf`. 테스트는 `test/branch.test.mjs`
- `lib/orca-chat.mjs`: 열린 Orca 채팅의 모델·노력 수준·권한 읽기와 바꾸기(`chatOptions`, `setChatOptions`), 하던 답 멈추기(`stopChat`). **기본은 꺼짐**이다. 화면에서 모델·권한·중단 버튼을 처음 누를 때 무엇을 읽는지 보여 주고 허락받아 `<ROOT>/orca-chat.json`에 켠 것만 적는다(`orcaLinkOn`, `setOrcaLink`, 웹 `GET·POST /api/orca-link`, 끄는 곳은 설정 → Orca). 꺼져 있거나 설정을 못 읽으면 접속 정보 파일을 열지 않는다. 짝 기기의 채팅은 그 기기에서 켜야 한다. `orca` 명령에 없는 기능이라, Orca 화면이 쓰는 요청(`agentSession.options`·`setOption`·`cancel`·`modelCatalog`)을 앱의 로컬 소켓에 직접 보낸다. 접속 토큰은 `orca-runtime.json`에서 요청할 때마다 읽어 그 소켓에만 보내고, 저장·출력하지 않는다. 소켓 폴더가 내 것이 아니거나 남이 쓸 수 있으면 보내지 않는다. 공개된 기능이 아니라 Orca 업데이트로 막힐 수 있고, 그때 화면은 보여 주기만 한다. 웹은 `POST /api/sessions/<id>/options`. 멈추기는 `POST /api/sessions/<id>/stop`(`lib/live.mjs`의 `stopSession`)이고, 채팅이 아닌 터미널 세션에는 일하는 중일 때만 Esc를 보낸다(쉬는 Claude에서 Esc는 되감기라서). 짝 기기에서는 모델과 노력 수준만 바꾸고 권한은 받지 않는다. 테스트는 `test/orca-chat.test.mjs`(가짜 소켓)
- `lib/macterm.mjs`: macOS iTerm2·Terminal.app에서 직접 켠 Claude Code 세션에 AppleScript로 답장(프로세스 tty 매칭, bracketed paste + Enter). Terminal.app은 Enter만 되고 ↑↓Esc는 안 된다. 앱이 켜져 있을 때만 묻는다
- `lib/sessions.mjs`: `~/.claude/sessions`로 Claude Code 세션 상태·마지막 답 읽기(끝부분 512KB). 테스트는 `test/sessions.test.mjs`
- `lib/setup.mjs`: AI CLI 설치·로그인 상태 점검(`checkSetup`, `formatDoctor`, `doctorCli`). `adapters/*.mjs`의 `bin`과 `setup` 메타데이터(Cursor 제외)를 읽어 각 CLI의 상태 명령을 병렬·5초 제한으로 실행하고 `{ id, label, installed, login, install, installs, loginCmd }`를 반환한다(이메일 등 계정 정보는 판정에만 쓰고 반환·로그·오류에 넣지 않음). 웹 `GET /api/setup`과 `duggle doctor`가 함께 쓴다. 테스트는 `test/setup.test.mjs`
- `lib/transcript.mjs`: Claude Code 대화 기록(`~/.claude/projects/<폴더>/<세션 ID>.jsonl`)을 끝에서부터 한 쪽씩(512KB 청크) 읽고, 대화별 토큰·컨텍스트 사용량(`usageOf`)을 증분 집계한다. 테스트는 `test/transcript.test.mjs`
- `lib/codex-sessions.mjs`: Codex 대화 기록(`~/.codex/sessions/**/rollout-*.jsonl`)을 읽어 도중 발언(`phase: commentary`, 생각으로 표시)·최종 답(`final_answer`)·토큰/컨텍스트(`token_count`)·작업 상태(`task_started`/`task_complete`)를 제공한다. 테스트는 `test/codex-sessions.test.mjs`
- `lib/queue.mjs`: 열린 세션에 보낼 말의 대기열(`<ROOT>/queue.json`). 일하는 중에 보낸 말을 들고 있다가 대화 기록에 도구 결과가 새로 남거나(`lastStep`) `shell` 상태가 되면 그 틈에 도중에 넣는다. 말마다 번호(`g`)가 있어 같은 번호는 한꺼번에, 다음 번호는 앞 묶음이 끝난 뒤에 보낸다(`regroup`·`setGroup`·`move`). 1번 묶음의 때(틈나면·다 끝나면)는 사용자가 정한다. 권한을 묻는 중인 세션에는 스스로 보내지 않고(Enter가 승인이 된다), 보내다 실패한 말은 다시 보내지 않는다. 테스트는 `test/queue.test.mjs`
- `lib/watch.mjs`: 지켜보기, 화면 이름은 "다른 대화가 끝나면 답 받기"(대화 위쪽 ⋯ 메뉴, 열린 세션은 `ui/app/session.js`의 `agentMenu`, 채널은 `ui/app/search.js`의 `roomMenu`)(`<ROOT>/watches.json`, 서버가 3초마다 `checkWatches`). 대화 B가 대화 A를 지켜보다가(둘 다 열린 세션이거나 채널, 채널은 `watchedRooms`가 세션 모양으로 바꾼다. 받는 쪽은 1:1 채널만) A가 백그라운드 작업까지 다 마치고 쉬게 되거나 닫히면 A의 마지막 답을 B에 넣는다(B가 일하는 중이면 대기열로, 채널이면 받은 함으로 `tellRoom`). 메뉴에는 AI가 지은 세션 이름 대신 프로젝트·켠 곳·마지막 말을 보인다. 붙은 기기 세션도 지원. 테스트는 `test/watch.test.mjs`
- `lib/archive.mjs`: 지난 대화 저장(기본 꺼짐, `<ROOT>/archive.json`). 켜면 Claude Code 대화(사용자 말과 AI 답만, 도구 결과·SDK 호출 제외)를 SQLite(`<ROOT>/archive.db`) 또는 PostgreSQL에 저장한다. 지우면 내용은 없애고 ID만 `dugout_deleted`에 남겨 재저장하지 않는다. 테스트는 `test/archive.test.mjs`
- `lib/uploads.mjs`: 웹 입력칸에 붙여넣거나 끌어다 놓은 이미지를 `<ROOT>/uploads/`(0700)에 저장(10MB 이하, png/jpg/gif/webp)하고 AI에게는 경로를 `[이미지: 경로]`로 넘긴다. 테스트는 `test/uploads.test.mjs`

### 4. 기기 간 연동 (피어·원격)

- `lib/peers.mjs`, `lib/peer-server.mjs`, `lib/peer-cli.mjs`: duggle끼리 통신. `duggle pair`가 `peer.json`(0600)에 듣는 주소·비밀 값을 쓰고, `ui/server.mjs`의 `watchPeer`가 5초마다 읽어 그 주소(기본 Tailscale `100.64.0.0/10`, `0.0.0.0` 거부)로 듣는다. 받는 것은 `/peer/*`의 세션 목록·대화·답장·키·끝내기뿐이고 Bearer 비밀 값을 상수 시간으로 비교한다. 그쪽 목록에는 이 기기 세션만 싣는다(`peer`·`remote` 제외, 순환 방지). 붙은 기기 세션 id는 `p:<이름>:<그쪽 id>`, `source: 'peer'`, `via` = 그쪽 source. 답장은 그쪽 `say`(대기열 포함)로 간다. 테스트는 `test/peers.test.mjs`
- `lib/remote.mjs`: 다른 기기(WSL, 리눅스, 다른 맥)의 Claude Code 세션을 SSH로 읽어 와 열린 세션에 넣는다(보기만). `<ROOT>/hosts.json`(`[{ "ssh": "win", "name": "win" }]`)에 적은 기기에만 접속하고, 파일이 없으면 접속하지 않는다. 이름표는 `<name 또는 호스트명>-<os>`(wsl, linux, mac)이고 이 기기 것에는 붙이지 않는다. 비밀번호 없는 SSH 키 접속(`BatchMode`)만 쓴다. 기기마다 15초에 한 번 접속해 살아 있는 대화형 세션 정보와 기록 끝부분 400KB만 `<ROOT>/remote/<ssh>/`(0700, 파일 0600)에 둔다. ssh 이름은 `-`로 시작할 수 없다. 테스트는 `test/remote.test.mjs`

### 5. 개발 서버·웹·Discord

- `lib/servers.mjs`, `lib/server-role.mjs`: 레포의 개발 서버 찾기·켜기·끄기·로그·별명. 떠 있는 것은 `lsof`로 포트를 연 프로세스의 작업 폴더를 보고 레포에 묶고(워크트리는 원래 레포로), 꺼진 것은 `package.json` 등으로 켜는 명령을 짐작한다. 끌 때는 서버를 띄운 부모 프로세스까지 올라가되 대화형 셸·AI·레포 밖·다른 서버도 띄운 프로세스에서 멈춘다. 누가 켰는지는 서버 프로세스 환경 변수(Claude 세션 ID, Orca·tmux 칸)로 알고 `sessionOfMark`(`lib/live.mjs`)가 열린 대화와 잇는다(토큰 등 민감 값은 추출·전송하지 않음). 포트를 열지 않는 프로그램은 사용자가 `[+]`로 고른 `package.json` 스크립트(`added.json`)만 명령·폴더로 찾고, 뺀 것은 `hidden.json`에 둔다. 별명은 웹 `renameServer`(`names.json`) > `package.json`의 `duggle.servers` > 하위 폴더·스크립트명 > 역할(`lib/server-role.mjs`) 순으로 표시한다. duggle이 켠 서버의 기록과 로그는 `<ROOT>/.servers/`. 테스트는 `test/servers.test.mjs`
- `lib/guard.mjs`: 웹 요청이 duggle 화면에서 온 것인지 확인한다(Host·Origin). 모든 요청이 라우팅 전에 거친다. 테스트는 `test/guard.test.mjs`
- `lib/changelog.mjs`: `CHANGELOG.md`(SSoT)와 `package.json` 버전을 파싱해 앱 내 업데이트 노트 창(`/api/changelog`)과 GitHub Release 노트 추출(`scripts/release-notes.mjs`, `.github/workflows/release.yml`)에 제공한다. 테스트는 `test/changelog.test.mjs`
- `lib/i18n.mjs`: 공통 다국어(i18n) 엔진. `locales/{ko,en,ja,zh-CN}.json`을 단일 원본으로 불러오고, `Accept-Language` 자동 감지·`<ROOT>/locale.json`(권한 0600) 저장·`/api/i18n` 라우트를 제공한다. 테스트는 `test/i18n.test.mjs`, `test/i18n-runtime.test.mjs`, `e2e/i18n.spec.mjs`
  - 서버·엔진·Discord·CLI의 문구는 `tt(키, 값)`으로 만든다. 언어는 `currentLocale()`이 정한다: 웹 요청 범위(`withLocale`, 요청마다 `AsyncLocalStorage`) → 환경 변수 `DUGGLE_LANG` → 저장한 언어(자동이 아닐 때) → 마지막으로 본 웹 화면의 언어(`locale.json`의 `seen`에 남겨 서버를 다시 켠 뒤와 Discord 봇도 따른다) → `ko`. 터미널의 `LANG`은 보지 않는다. 토론 프로세스에는 `lib/runner.mjs`가 `DUGGLE_LANG`으로 넘긴다
  - 기록·상태 파일에 저장되고 코드가 비교하는 값은 한국어 기준 값 그대로 둔다: 명령 이름(`!토론` 등), 토론 종류(토론·레드팀·코드리뷰·아이디어), 역할 이름(설계자 등), 표결(찬성·반대·형식 오류·등록), 제안 이름(제안·수정안 N), 의장. 보여 줄 때만 바꾼다(`lib/roles.mjs`의 `styleText`·`dutyName`, `lib/room.mjs`의 `proposalLabel`·`voteLabel`, `lib/engine.mjs`의 `cmd`, 웹 화면의 `kindName`·`dutyName`·`propName`·`voteText`·`srvWord`). 한국어가 아닌 언어의 도움말은 영어 명령 이름(`!debate` 등)을 보여 주고, 다른 언어로 쓴 역할 이름은 받아서 기준 값으로 바꿔 저장한다
  - 감독·지시·브리핑·지시 나누기·1:1 채널의 프롬프트는 `locales/prompts/<언어>/<이름>.md`에 두고 `lib/prompts.mjs`가 화면 언어의 것을 읽어 `{값}`과 `<<조건>>…<</조건>>`을 채운다. 사용자가 읽을 글(정리·보고·까닭)은 고른 언어로, AI에게 보낼 답장은 그 대화의 언어로 쓰라고 적혀 있다. 토론 프롬프트는 한국어로 둔다. 언어를 더하면 `lib/commander.mjs`의 `RISKS`·`NOT`과 `lib/dispatch.mjs`의 `MERGE`에도 그 언어를 넣는다. 테스트는 `test/prompts.test.mjs`(언어끼리 자리·안전 규칙이 같은지), `test/ai-language.test.mjs`. 이미 기록에 저장된 시스템 글은 쓰일 때의 언어로 남는다
  - Discord `/` 메뉴는 `discord/commands.mjs`가 언어 팩에서 `name_localizations`·`description_localizations`를 만든다. 한국어가 아닌 Discord 언어 전부에 넣고, 언어 팩이 없는 언어(프랑스어 등)는 영어로 보인다. 기본 이름과 선택지 값은 한국어 그대로라 처리 코드는 같다
- `lib/trash.mjs`: 삭제한 방 휴지통(`<ROOT>/.trash/`, 30일 자동 정리)의 목록 조회·복구·영구 삭제·비우기를 담당한다(`/api/trash`). 테스트는 `test/trash.test.mjs`
- `lib/open-ui.mjs`: 인자 없이 `duggle` 실행 시 4747을 확인하고 웹 서버가 꺼져 있으면 백그라운드로 띄운 뒤(`<ROOT>/ui.log`, 0600) 기본 브라우저로 연다. `duggle claude|codex|agy|opencode`는 `duggle run`과 같다
- `desktop/`: 맥 데스크톱 앱(Tauri 2). `src-tauri/src/main.rs`는 창·메뉴바 아이콘·링크, `notify.rs`는 맥 알림만 맡고, 내장 Node로 `desktop/host.mjs`를 돌려 한 줄에 JSON 하나씩 말을 듣는다. 창에는 duggle 서버 주소만 열리고 다른 웹 주소는 기본 브라우저로 보내며, 페이지에서 앱 기능을 부르는 권한은 주지 않는다(`capabilities: []`). 알림만 예외로, 화면(`ui/app/notify.js`)이 `duggle:notify?key=…` 주소로 옮기려 하면 앱이 그 이동을 막고 알림을 띄운다. `key`는 앱이 켤 때마다 만들어 화면에 넣는 값(`window.DUGGLE_APP`)이라 답에 든 링크로는 부를 수 없다. 창을 닫아 둔 동안에도 새 답을 확인하도록 웹뷰가 쉬지 않게 한다(macOS 14부터). `desktop/build.mjs`(`pnpm app:build`)가 `package.json`의 `files`와 nodejs.org의 Node(SHA-256 확인)를 모아 `.app`·`.dmg`로 묶는다. 시험할 때는 `DUGGLE_PORT`·`DUGGLE_ROOT`를 주고 켠다(`DUGGLE_DEBUG=1`이면 연 주소를 stderr에 적는다)
- `lib/desktop.mjs`: 데스크톱 앱의 서버 지킴이. 이미 켜진 duggle이 있으면 붙고, 없거나 꺼지면 켜고, 다른 프로그램이 포트를 쥐고 있으면 다음 번호를 쓴다. 앱이 꺼지면(강제 종료 포함) 표준 입력이 닫혀 여기서 켠 서버만 끈다. `lib/shell-env.mjs`는 로그인 셸에서 PATH 등 환경을 읽어 온다(앱 아이콘으로 켜면 PATH가 거의 비어 AI CLI를 못 찾는다). 테스트는 `test/desktop.test.mjs`
- `ui/server.mjs`, `ui/index.html`, `ui/app.css`, `ui/app/*.js`: 웹 서버(`duggle-ui`, 기본 포트 4747)와 웹 화면. `index.html`은 뼈대만 두고, 스크립트는 빌드 없이 `index.html`에 적힌 순서대로 불러온다. 모듈이 아니라 전역을 함께 쓰므로, 불러오는 즉시 실행되는 코드는 앞 파일에 있는 것만 부를 수 있다. 파일을 더하면 `index.html`과 `package.json`의 `files`에도 적는다. 서버 호출(`fetch`·`EventSource`)과 서버에서 받는 그림 주소는 맨 먼저 불러오는 `ui/app/api.js`(`api`·`apiUrl`·`apiEvents`, 서버 주소 상수 `API_BASE`)를 거친다. 프로젝트 끌기용 `ui/vendor/sortable.min.js` 포함. 세 칸(왼쪽 상태·프로젝트 메뉴, 가운데 목록, 오른쪽 채널 대화·열린 세션·서버 로그)과 라이트·다크 테마. 웹 UI 회귀 테스트는 `e2e/*.spec.mjs`(`pnpm test:e2e`)이고, 서버 준비는 `e2e/_server.mjs`가 임시 폴더·가짜 AI CLI·닫힌 `PATH`로 한다
- `discord/bot.mjs`, `discord/commands.mjs`, `discord/api.mjs`, `discord/format.mjs`: Discord 봇(`duggle-discord`). `/` 메뉴는 `discord/commands.mjs`가 `!명령` 글로 바꿔 공통 길로 처리한다. 시작 전 토론 초안은 `.discord/drafts.json`에 둔다. `!알림 켜기`를 쓴 경우에만 Orca 채팅이 끝나고 10분 동안 이어서 시키거나 열어 보지 않으면 주인에게 DM, 그 DM에 답장하면 그 채팅으로 보낸다. 테스트는 `test/discord.test.mjs`

## 공통 설계 규칙 및 데이터·환경 변수

- **성능·정확성 규칙**:
  - 목록·화면·서버 처리는 항목 수에 상한이 없다고 보고 만든다(화면은 손댈 것만, 나머지는 검색, 서버는 바뀐 것만 처리).
  - 세션 기록은 수백 MB일 수 있으므로 끝부분만 읽는다(`sessions.mjs`·`transcript.mjs` 512KB 청크, `usageOf` 증분 캐시).
  - 같은 밀리초에 쓴 기록이 있으므로 순서는 시각이 아니라 기록 순번으로 비교한다.
  - 경로는 `realpath`로 비교한다(`/var`와 `/private/var`).
- **이름·하위 호환 정책**: 이름은 `duggle`(덕아웃 세계관 기반: 허들·감독·구단주). 이미 저장된 값과 다른 기기 연결이 끊기지 않게 내부 식별자는 그대로 둔다(`DUGOUT_*` 환경 변수, `dugout_*` DB 테이블, 짝 코드 `dugout1:`, localStorage `dugout:*`, tmux 이름 `dugout-*`, `commander.json`, GitHub `clorose/dugout`).
- **데이터 폴더(`<ROOT>`)**: 기본 `~/.duggle/`. 이름을 바꾸기 전부터 쓰던 `~/.dugout/`이 있고 `~/.duggle/`이 없으면 `~/.dugout/`을 그대로 쓴다(`lib/room.mjs`).
  - 방: `<ROOT>/<방 ID>/`, 최근 변경 인덱스: `<ROOT>/.index/`, 휴지통: `<ROOT>/.trash/`(30일 뒤 자동 삭제), 워크트리: `<ROOT>/.worktrees/`
  - 주요 설정·상태 파일: `project-order.json`, `folders.json`, `tags.json`, `aliases.json`, `sessions-seen.json`, `hidden-sessions.json`, `queue.json`, `watches.json`, `brief.json`, `commander.json`, `manager.json`, `models.json`, `locale.json`, `archive.json`/`archive.db`, `hosts.json`, `peer.json`, `peers.json`, `pty.sock`, `ui.log`, `.servers/`, `.discord/`, `uploads/`
- **환경 변수**:
  - `DUGGLE_ROOT` (하위 호환: `DUGOUT_ROOT`, `AI_DEBATE_ROOT`): 데이터 폴더 경로
  - `DUGGLE_PROJECTS` (하위 호환: `DUGOUT_PROJECTS`, `AI_DEBATE_PROJECTS`): 프로젝트를 찾을 폴더 목록(쉼표 구분). 주면 `<ROOT>/.env`보다 먼저고 화면에서 바꿀 수 없다
  - `DUGOUT_CLAUDE_DIR`: Claude 데이터 폴더(기본 `~/.claude`)
  - `DUGOUT_CODEX_DIR`: Codex 데이터 폴더(기본 `~/.codex`)
  - `DUGOUT_ORCA`: `orca` 실행 파일 경로. 이것만 바꾸면 채팅의 모델·권한 바꾸기는 꺼진다(시험이 진짜 Orca에 붙지 않게)
  - `DUGOUT_ORCA_RUNTIME`: Orca 접속 정보 파일(`orca-runtime.json`) 경로
  - `DUGOUT_TMUX`: `tmux` 실행 파일 경로
  - `DUGOUT_LSOF`: `lsof` 실행 파일 경로
  - `DUGOUT_NOTIFY_WAIT`: Discord 채팅 알림 대기 시간(밀리초, 기본 10분)
  - `DUGOUT_HOSTS`: 웹 UI 접근을 추가 허용할 호스트 목록
  - `DISCORD_API`: Discord API 엔드포인트(테스트용)
