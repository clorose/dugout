// 컴퓨터 전체나 홈 폴더 전체를 뒤지는 검색을 막는다 (lib/wide-search.mjs). 명령은 돌리지 않고 글만 본다
import test from 'node:test';
import assert from 'node:assert/strict';
import { wideSearch } from '../lib/wide-search.mjs';
const H='/Users/u',C=H+'/dev/app';
const bad=['find / -name x','find / -name "*.png" 2>/dev/null | head','find ~ -name x','find $HOME -type f','cd ~ && find . -name x','cd / ; rg foo','rg foo ~','grep -rn foo /Users','fd x /','bash -c "find / -name x"','x=$(find / -name y)','echo "$(find ~ -name y)"','sudo find / -x','timeout 20 find / -name a','mdfind foo','du -sh ~/*','ls -R ~','find ~/Library -name a','find /Volumes -name a','nice -n 15 find / -name a','find -L / -name a','for i in a; do find / -name $i; done','rg --files ~','find "$HOME" -maxdepth 4','find /System/Volumes/Data -name a','cd ../../.. && rg x'];
const ok=['find . -name x','find src -name /','rg "/" src','rg foo','ls ~','ls -la /','find ~ -maxdepth 1','find ~/dev -name x','grep foo ~/a.txt','cat a | grep foo','git commit -m "find / 막기"','echo "find / x"',"cat <<'E'\nfind / -name x\nE",'ssh win "find / -name x"','mdfind -onlyin . foo','du -sh .','rg -A 3 / src','find /tmp -name x','find ~/.claude -name a','grep -n x / ','rg x 2>/dev/null','# find / x','grep -rn "a" lib 2>&1 | head','find ~/Library/Logs/app -name a','cd ~ && ls'];

test('컴퓨터·홈 전체를 뒤지는 명령은 돌려 써도 막는다', () => { for (const c of bad) assert.ok(wideSearch(c, C, H), c); });
test('작업 폴더나 정확한 폴더의 검색, 글로만 적힌 명령, 다른 기기의 검색은 막지 않는다', () => { for (const c of ok) assert.equal(wideSearch(c, C, H), null, c); });
test('작업 폴더가 홈이면 폴더를 안 적은 검색도 막는다', () => { assert.equal(wideSearch('rg foo', H, H), H); assert.equal(wideSearch('rg foo dev', H, H), null); });
