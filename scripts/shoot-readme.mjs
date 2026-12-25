// README 스크린샷을 4개 언어로 찍는다: node scripts/shoot-readme.mjs [언어…]   → docs/screenshots/<언어>/{briefing,project,debate}.png
// 지어낸 프로젝트·대화만 쓰고, 서버와 가짜 CLI는 E2E 것(e2e/_server.mjs)을 빌린다. 실제 홈·세션·AI에 닿지 않는다.
import { chromium } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { launch, gotoApp, openProject, openRoomRow } from '../e2e/_server.mjs';

const OUT = join(dirname(fileURLToPath(import.meta.url)), '..', 'docs', 'screenshots');
const CODE = '```js\nexport async function handleWebhook(event) {\n  if (await processedEvents.has(event.id)) return { skipped: true };\n  await withRetry(() => applyBillingUpdate(event), { maxAttempts: 3 });\n  await processedEvents.mark(event.id);\n}\n```';
const T = {
  ko: {
    scroll: ['대시보드 가상 스크롤 최적화', '행이 많으면 대시보드가 버벅여. 가상 스크롤로 바꿔 줘.', '가상 리스트 렌더링으로 전환해 DOM 노드를 40개 이내로 유지하도록 수정했습니다. 필터 변경 시 스크롤 위치를 맨 위로 초기화할까요?'],
    hook: ['결제 웹훅 재시도 및 중복 방지', 'Stripe 웹훅이 중복 도착할 때 멱등성 키로 걸러내고, 일시적 5xx 오류는 최대 3회 지수 백오프로 재시도하게 고쳐 줘.', `웹훅 핸들러에 \`event.id\` 기반 멱등성 테이블 검사와 3회 지수 백오프(\`1s -> 2s -> 4s\`)를 적용했습니다.\n\n${CODE}\n\n단위 테스트 14건 모두 통과했습니다. 바로 커밋하고 PR 올릴까요?`, '좋아, 다만 4xx 오류는 재시도하지 않도록 테스트 케이스 하나만 더 추가해 줘.', '4xx 응답 시 즉시 실패하고 재시도 횟수가 1회로 끝나는 회귀 테스트를 추가했습니다(`test/webhook.test.ts`). 전체 15건 통과 확인했습니다. 워크트리 변경 사항을 머지할까요?'],
    docs: ['설치 가이드 문서 검수', 'Quickstart를 처음 보는 사람도 따라 할 수 있게 다듬어 줘.', 'Quickstart 섹션의 설치 명령어와 환경 변수 설명을 간결하게 정리했습니다.'],
    push: ['푸시 알림 딥링크 라우팅 수정', '앱이 꺼진 상태에서 푸시를 누르면 홈으로만 가. 고쳐 줘.', '네비게이션 컨테이너 마운트 전에 initialURL을 소비하던 타이밍 이슈를 수정했습니다. iOS 시뮬레이터에서 재확인해 볼까요?'],
    debate: ['세션 저장소 아키텍처 (SQLite vs Redis)', '초기 월간 활성 사용자 5,000명 규모에서 세션 저장소를 SQLite WAL로 갈지, 처음부터 Redis를 붙일지 결정해 줘.', 'MAU 5,000명 수준이면 단일 노드의 SQLite WAL 모드로 초당 수천 건의 읽기와 수백 건의 쓰기를 충분히 처리합니다. `SessionStore` 인터페이스를 추상화해 두면 추후 전환도 쉽습니다.', '단일 노드 전제는 맞지만, 무중단 롤링 배포 시 두 프로세스가 동시에 같은 디스크를 못 보거나 컨테이너 재시작 시 볼륨 마운트가 꼬일 수 있습니다. 배포 방식을 먼저 확정해야 합니다.', '단일 VM + Litestream 백업 조합이면 배포·복구 비용이 거의 0에 가깝습니다. 비동기 `SessionStore` 계약을 분리해 두면 다중 인스턴스 전환 시 Redis 어댑터로 바로 교체할 수 있습니다.'],
    held: ['머지는 원본 브랜치를 변경하는 작업이라 승인 대기로 보류했습니다.', '전체 15건 통과 확인했으니 워크트리 변경 사항을 머지해 줘.'],
  },
  en: {
    scroll: ['Dashboard virtual scroll', 'The dashboard stutters with many rows. Switch it to virtual scrolling.', 'Switched to virtual list rendering to keep DOM nodes under 40. Should I reset scroll position to top when filters change?'],
    hook: ['Webhook retry & idempotency', 'Filter duplicate Stripe webhooks with an idempotency key, and retry temporary 5xx errors up to 3 times with exponential backoff.', `Added an \`event.id\` idempotency check and 3-step exponential backoff (\`1s -> 2s -> 4s\`) to the webhook handler.\n\n${CODE}\n\nAll 14 unit tests pass. Should I commit and open a PR?`, 'Good, but add one more test so 4xx errors are never retried.', 'Added the 4xx non-retry regression test (`test/webhook.test.ts`). All 15 tests pass. Should I merge the worktree changes?'],
    docs: ['Quickstart guide copy review', 'Polish the Quickstart so a first-time reader can follow it.', 'Updated the Quickstart installation commands and environment variable reference.'],
    push: ['Push deep-link routing fix', 'Tapping a push while the app is closed only opens Home. Fix it.', 'Fixed the initialURL consumption timing before navigation container mount. Ready to verify on iOS simulator?'],
    debate: ['Session store architecture (SQLite vs Redis)', 'With 5,000 monthly active users at launch, should sessions live in SQLite WAL, or should we start with Redis?', 'At 5,000 MAU, SQLite in WAL mode on a single node easily handles thousands of reads and hundreds of writes per second. Keep a `SessionStore` interface and switching later stays easy.', 'True for a single node, but during rolling deploys two processes may not see the same disk, and volume mounts can break when containers restart. Settle the deployment model first.', 'A single VM with Litestream backups keeps deploy and recovery cost near zero. With an async `SessionStore` contract, a Redis adapter can drop in when you go multi-instance.'],
    held: ['Merging modifies the main branch, so waiting for your approval.', 'All 15 tests pass. Go ahead and merge the worktree changes.'],
  },
  ja: {
    scroll: ['ダッシュボードの仮想スクロール最適化', '行が多いとダッシュボードが重い。仮想スクロールに変えて。', '仮想リスト描画に切り替え、DOM ノードを 40 個以内に抑えました。フィルター変更時にスクロール位置を先頭へ戻しますか？'],
    hook: ['決済 Webhook の再試行と重複防止', 'Stripe の Webhook が重複して届いたら冪等キーで除外し、一時的な 5xx エラーは指数バックオフで最大 3 回再試行するように直して。', `Webhook ハンドラーに \`event.id\` による冪等性チェックと 3 回の指数バックオフ（\`1s -> 2s -> 4s\`）を追加しました。\n\n${CODE}\n\nユニットテスト 14 件がすべて通りました。このままコミットして PR を出しますか？`, 'いいね。ただし 4xx エラーは再試行しないことを確かめるテストを 1 つ追加して。', '4xx 応答では即座に失敗し、再試行しないことを確かめる回帰テストを追加しました（`test/webhook.test.ts`）。全 15 件の成功を確認しました。ワークツリーの変更をマージしますか？'],
    docs: ['インストールガイドの確認', '初めて読む人でも進められるように Quickstart を整えて。', 'Quickstart のインストールコマンドと環境変数の説明を簡潔に整理しました。'],
    push: ['プッシュ通知のディープリンク修正', 'アプリ終了中にプッシュを押すとホームにしか行かない。直して。', 'ナビゲーションコンテナのマウント前に initialURL を消費していた問題を修正しました。iOS シミュレーターで再確認しますか？'],
    debate: ['セッションストアの設計 (SQLite vs Redis)', '初期の月間アクティブユーザー 5,000 人の規模で、セッションストアを SQLite WAL にするか、最初から Redis を使うか決めて。', 'MAU 5,000 人程度なら、単一ノードの SQLite WAL モードで毎秒数千件の読み取りと数百件の書き込みを十分に処理できます。`SessionStore` インターフェースを抽象化しておけば、後の移行も簡単です。', '単一ノードという前提は正しいですが、ローリングデプロイ中に 2 つのプロセスが同じディスクを見られなかったり、コンテナ再起動時にボリュームのマウントが崩れたりする恐れがあります。先にデプロイ方式を決めるべきです。', '単一 VM と Litestream のバックアップなら、デプロイと復旧のコストはほぼゼロです。非同期の `SessionStore` 契約を分けておけば、複数インスタンスへの移行時に Redis アダプターへすぐ差し替えられます。'],
    held: ['マージは元のブランチを変更する作業のため、承認待ちにしました。', '全 15 件の成功を確認したので、ワークツリーの変更をマージして。'],
  },
  'zh-CN': {
    scroll: ['仪表盘虚拟滚动优化', '行数一多仪表盘就卡顿，改成虚拟滚动吧。', '已改为虚拟列表渲染，将 DOM 节点保持在 40 个以内。更改筛选条件时，要把滚动位置重置到顶部吗？'],
    hook: ['支付 Webhook 重试与去重', '用幂等键过滤重复到达的 Stripe Webhook，临时的 5xx 错误用指数退避最多重试 3 次。', `已在 Webhook 处理函数中加入基于 \`event.id\` 的幂等检查和 3 次指数退避（\`1s -> 2s -> 4s\`）。\n\n${CODE}\n\n14 个单元测试全部通过。现在提交并创建 PR 吗？`, '可以，不过再加一个测试，确保 4xx 错误不会重试。', '已添加 4xx 响应立即失败且不重试的回归测试（`test/webhook.test.ts`）。15 个测试全部通过。要合并工作树的更改吗？'],
    docs: ['安装指南文档审阅', '把 Quickstart 改得让第一次看的人也能照着做。', '已精简 Quickstart 部分的安装命令和环境变量说明。'],
    push: ['推送通知深层链接修复', '应用关闭时点推送只会进首页，修一下。', '已修复在导航容器挂载前就消费 initialURL 的时序问题。要在 iOS 模拟器上再确认一下吗？'],
    debate: ['会话存储架构 (SQLite vs Redis)', '初期月活 5,000 人的规模下，会话存储用 SQLite WAL，还是一开始就上 Redis？请做个决定。', '月活 5,000 人时，单节点的 SQLite WAL 模式足以处理每秒数千次读取和数百次写入。把 `SessionStore` 接口抽象出来，以后切换也很容易。', '单节点的前提没错，但滚动部署时两个进程可能看不到同一块磁盘，容器重启时卷挂载也可能出错。应该先确定部署方式。', '单台 VM 加 Litestream 备份，部署和恢复成本几乎为零。把异步的 `SessionStore` 契约分离出来，切换到多实例时就能直接换成 Redis 适配器。'],
    held: ['合并会更改原分支，因此已暂停并等待批准。', '15 个测试已全部通过，请合并工作树的更改。'],
  },
};
const MIN = 60_000, ai = (id, label, model, text, ts, usage = {}) => ({ kind: 'ai', id, label, turn: 1, took: 40, ts, text, usage: { input: 18_000, output: 2400, model, ...usage } }), user = (text, ts) => ({ kind: 'user', text, ts });
const claude = { id: 'claude', cli: 'claude', label: 'Claude', model: 'sonnet' }, codex = { id: 'codex', cli: 'codex', label: 'Codex', model: 'gpt-6.2-sol' }, glm = { id: 'glm', cli: 'glm', label: 'GLM', model: 'zai-coding-plan/glm-5.4' };

function seed(app, t) {
  const now = Date.now(), solo = (id, project, m, model, [title, ask, answer], min) => app.seedRoom(id, { title, cwd: app.proj(project), members: [m], history: [user(ask, now - (min + 6) * MIN), ai(m.id, m.label, model, answer, now - min * MIN)] });
  solo('demo-scroll', 'acme-web', codex, 'gpt-6.2-sol', t.scroll, 8);
  solo('demo-docs', 'docs-site', claude, 'claude-sonnet-5-5', t.docs, 41);
  solo('demo-push', 'mobile-app', claude, 'claude-sonnet-5-5', t.push, 23);
  const [title, a1, r1, a2, r2] = t.hook;
  app.seedRoom('demo-hook', { title, cwd: app.proj('billing-api'), members: [claude], history: [user(a1, now - 15 * MIN), ai('claude', 'Claude', 'claude-sonnet-5-5', r1, now - 13 * MIN), user(a2, now - 7 * MIN), ai('claude', 'Claude', 'claude-sonnet-5-5', r2, now - MIN)] });
  const [dt, q, c, x, g] = t.debate;
  app.seedRoom('demo-debate', { title: dt, mode: 'debate', cwd: app.proj('billing-api'), seen: now, members: [{ ...claude, model: 'opus' }, codex, glm], history: [user(q, now - 12 * MIN), ai('claude', 'Claude', 'claude-opus-5-5', c, now - 11 * MIN), ai('codex', 'Codex', 'gpt-6.2-sol', x, now - 10 * MIN), ai('glm', 'GLM', 'glm-5.4', g, now - 9 * MIN)] });
  writeFileSync(join(app.root, 'manager.json'), JSON.stringify({ mode: 'semi', enabled: true, by: 'sonnet', maxTurns: 3, lastTick: now }));
  writeFileSync(join(app.root, 'commander.json'), JSON.stringify([{ id: 'demo-job', project: 'billing-api', target: { kind: 'room', id: 'demo-hook', title }, ask: '', by: 'sonnet', auto: true, status: 'held', report: t.held[0], reply: t.held[1], at: now - 20_000, took: 4, risk: ['merge'] }]));
  app.fakeState('lsof.json', { listen: [{ pid: app.dummy('vite'), port: 5173, cwd: app.proj('acme-web') }] });
}

const langs = process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(T), browser = await chromium.launch();
for (const lang of langs) {
  const app = await launch({ projects: ['acme-web', 'billing-api', 'docs-site', 'mobile-app'], seed: a => seed(a, T[lang]) }), dir = join(OUT, lang); mkdirSync(dir, { recursive: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2, locale: lang, colorScheme: 'light' });
    await page.addInitScript(l => localStorage.setItem('dugout:lang', l), lang);
    await page.request.post(`${app.url}/api/i18n`, { data: { locale: lang } });
    await gotoApp(page, app); await page.locator('#dashList .hqh').nth(3).waitFor();
    const shot = async name => { await page.mouse.move(720, 899); await page.waitForTimeout(400); await page.screenshot({ path: join(dir, `${name}.png`) }); console.log(lang, name); };
    await shot('briefing');
    await openProject(page, 'billing-api');
    await openRoomRow(page, T[lang].hook[0]); await shot('project');
    await openRoomRow(page, T[lang].debate[0]); await shot('debate');
    await page.close();
  } finally { await app.stop(); }
}
await browser.close();
