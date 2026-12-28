// 구독 한도 읽기 (lib/usage.mjs): 세 CLI의 답을 같은 모양으로. 근거: 2026-12-28에 실제 CLI가 준 답
import test from 'node:test';
import assert from 'node:assert/strict';
import { agyWindows, claudeWindows, codexWindows } from '../lib/usage.mjs';

test('사용량: 세 CLI의 답에서 쓴 비율과 초기화 시각만 꺼낸다. Antigravity는 남은 비율로 와서 뒤집는다', () => {
  const at = Date.parse('2026-12-28T07:40:00Z');
  assert.deepEqual(claudeWindows({ subscription_type: 'max', rate_limits: { five_hour: { utilization: 35, resets_at: '2026-12-28T07:40:00+00:00' }, seven_day: { utilization: 29, resets_at: null }, seven_day_opus: { utilization: 80, resets_at: null }, seven_day_sonnet: null } }),
    [{ name: null, windows: [{ kind: '5h', used: 35, at }, { kind: 'week', used: 29, at: null }] }, { name: 'Opus', windows: [{ kind: 'week', used: 80, at: null }] }]);
  assert.deepEqual(codexWindows({ accountId: 'x', rateLimits: { primary: { usedPercent: 3, windowDurationMins: 300, resetsAt: at / 1000 }, secondary: { usedPercent: 1, windowDurationMins: 10080, resetsAt: at / 1000 } } }), [{ name: null, windows: [{ kind: '5h', used: 3, at }, { kind: 'week', used: 1, at }] }]);
  assert.deepEqual(agyWindows({ command: { data: { groups: [{ name: 'Claude and GPT models', buckets: [{ window: 'weekly', remaining_fraction: 0.71, reset_time: '2026-12-28T07:40:00Z' }, { window: '5h', remaining_fraction: 1 }] }] } } }), [{ name: 'Claude · GPT', windows: [{ kind: '5h', used: 0, at: null }, { kind: 'week', used: 29, at }] }]);
});

test('사용량: 한도가 없거나 모양이 다르면 0%로 꾸미지 않고 못 읽은 것으로 한다', () => {
  for (const f of [claudeWindows, codexWindows, agyWindows]) for (const v of [undefined, {}, { rate_limits: { five_hour: null } }, { rateLimits: { primary: null, secondary: null } }, { command: { data: { groups: [{ name: 'x', buckets: [{ window: '5h' }] }] } } }]) assert.equal(f(v), null);
});
