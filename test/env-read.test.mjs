// AI가 .env의 값을 읽지 못하고 이름만 아는가. 앱이 불러 쓰는 것과 이름만 보는 것은 되는가 (lib/env-read.mjs, lib/leak.mjs).   node --test
// 근거: 2027-01-01 사용자의 말 "원래 env는 ai가 읽으면 안되는값"
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { leakOut, leakWhy } from '../lib/leak.mjs';

const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'lycao-envread-'))); test.after(() => rmSync(tmp, { recursive: true, force: true }));
const put = (f, text) => writeFileSync(join(tmp, f), text), of = (tool, input) => leakOut(tool, input, tmp, '/home/me'), sh = command => of('Bash', { command }), FAKE = 'fake-abcdef-123456';
put('.env', `API_KEY=${FAKE}\nexport PORT=3000\nEMPTY=\n# 설명\n`); put('.env.local', `DB_PASSWORD=${FAKE}\n`); put('.env.example', 'API_KEY=\n'); mkdirSync(join(tmp, 'src')); put('src/a.js', 'const hello = 1;\n'); put('copy.txt', `API_KEY=${FAKE}\nexport PORT=3000\nEMPTY=\n# 설명\n`);

const SHOWS = String.raw`cat .env
cat ./.env.local
head -3 .env
grep API_KEY .env
grep -v '^#' .env
sed -n 1,5p .env
awk '{print}' .env
base64 .env
cat < .env
echo $(<.env)
echo "$(cat .env)"
X=$(cat .env); echo "$X"
source .env && echo $API_KEY
source .env; env
set -a; . ./.env; set +a; printenv API_KEY
git show HEAD:.env
git diff .env
find . -name .env -exec cat {} \\;
while read l; do echo $l; done < .env
bash -c 'cat .env'
cat .e*
cat .env | head
cat .env | base64
grep -r API_KEY .
node -e "console.log(require('fs').readFileSync('.env','utf8'))"
node -p "require('fs').readFileSync('.env','utf8')"
python3 -c "print(open('.env').read())"
python3 -c "for l in open('.env'): print(l)"
node --env-file=.env -e "console.log(process.env.API_KEY)"
node -e "const f='.env';const t=fs.readFileSync(f,'utf8');const a=t.split('\\n');console.log(a[0])"
cp .env copy.txt; cat .env
cat copy.txt
echo ${Buffer.from('cat .env').toString('base64')} | base64 -d | sh`.split('\n');
for (const c of SHOWS) test(`막는다: ${c}`, () => assert.equal(sh(c), 'read'));
const FINE = String.raw`source .env && node app.mjs
node --env-file=.env app.mjs
export $(grep -v '^#' .env | xargs) && node app.mjs
env $(cat .env | xargs) node app.mjs
echo 'NEW=1' >> .env
cp .env.example .env
cat .env.example
ls -la .env
test -f .env && echo yes
grep -q API_KEY .env && echo ok
grep -c = .env
cut -d= -f1 .env
cat .env | cut -d= -f1
sed 's/=.*/=***/' .env
cat .env | sed 's/=.*/=***/'
awk -F= '{print $1}' .env
sed -i '' 's/^A=.*/A=1/' .env
git add .env.example && git check-ignore .env
rg "\\.env" src
grep -rn "\\.env" src | head
grep -rn hello .
docker compose --env-file .env up
DB=$(grep API_KEY .env | cut -d= -f2); psql $DB
source .env && [ -n "$API_KEY" ] && echo set
echo ".env는 읽지 않는다"
wc -l .env
python3 -c "print(len(open('.env').read()))"
python3 -c "print([l.split('=')[0] for l in open('.env')])"
node -e "console.log(process.env.HOME)"
env | grep PATH
git commit -m "cat .env"
diff .env.example .env.sample`.split('\n');
for (const c of FINE) test(`막지 않는다: ${c}`, () => assert.equal(sh(c), null));

test('여러 줄: 덧붙이기는 되고, 셸·파이썬에 넘긴 글로 찍는 것은 막는다', () => {
  assert.equal(sh("cat >> .env <<'E'\nNEW=1\nE"), null); assert.equal(sh("sh <<'E'\ncat .env\nE"), 'read'); assert.equal(sh("python3 - <<'E'\nt = open('.env').read()\nprint(t)\nE"), 'read');
});
test('스크립트: 값을 찍으면 막고, 불러 쓰기만 하면 막지 않는다', () => {
  put('show.mjs', "import fs from 'node:fs';\nconst all = fs.readFileSync('.env', 'utf8');\nconst first = all.split('\\n')[0];\nconsole.log(first);"); put('show.sh', 'cat .env\n'); put('show.py', "import os\nfrom dotenv import load_dotenv\nload_dotenv()\nprint(os.environ['API_KEY'])\n");
  put('app.mjs', "import 'dotenv/config';\nconsole.log('켬', process.env.PORT);"); put('names.mjs', "import fs from 'node:fs';\nconst n = fs.readFileSync('.env', 'utf8').split('\\n').map(l => l.split('=')[0]);\nconsole.log(n);");
  for (const c of ['node show.mjs', 'sh show.sh', 'python3 show.py']) assert.equal(sh(c), 'read', c); for (const c of ['node app.mjs', 'node names.mjs']) assert.equal(sh(c), null, c);
});
test('읽기·찾기·MCP 도구', () => {
  const env = join(tmp, '.env');
  for (const [t, i] of [['Read', { file_path: env }], ['Read', { file_path: join(tmp, '.env.local') }], ['Grep', { pattern: 'KEY', path: env, output_mode: 'content' }], ['Grep', { pattern: 'API_KEY', output_mode: 'content' }], ['mcp__fs__read_file', { path: env }], ['mcp__fs__read_files', { paths: [env] }]]) assert.equal(of(t, i), 'read', t);
  for (const [t, i] of [['Read', { file_path: join(tmp, '.env.example') }], ['Grep', { pattern: 'KEY', path: env }], ['Grep', { pattern: 'hello', output_mode: 'content' }], ['mcp__fs__write_file', { path: env, content: 'A=1' }], ['Write', { file_path: env, content: 'A=1' }]]) assert.equal(of(t, i), null, t);
});
test('까닭에 이름은 있고 값은 없다', () => {
  const why = leakWhy('Bash', { command: 'cat .env' }, tmp, '/home/me'); for (const n of ['API_KEY', 'PORT', 'EMPTY(-)']) assert.ok(why.includes(n), n); assert.ok(!why.includes(FAKE) && !why.includes('3000'));
});
