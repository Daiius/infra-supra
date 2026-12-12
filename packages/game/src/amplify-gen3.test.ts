// Amplify Gen 3 をゲームで遊ぶ（D-256）: 込みを超えた配信が 3 か月続くと止まる・部品「プランの枠を超えたとき」。
import { describe, expect, it } from 'vitest';
import {
  applyAction,
  ARTICLE_COMMUNITY,
  newGame,
  playMonth,
  setupSlots,
  STACKS,
  type GameState,
} from './index.ts';
import { hitStreak } from './sustained-stop.ts';
import { premiseTrends } from './trends.ts';

const idx = (id: string) => STACKS.findIndex((s) => s.id === id);
const PRO = idx('amplify-gen3-pro');
const start = (stackIndex: number, overage: 'on' | 'off') =>
  newGame(stackIndex, 1, ARTICLE_COMMUNITY, undefined, 'nextjs', { overage });
const months = (s: GameState, n: number): GameState => {
  for (let i = 0; i < n && s.phase === 'playing'; i++) s = playMonth(s);
  return s;
};

describe('Amplify Gen 3', () => {
  it('添字は末尾に足す（保存の stackIndex を変えない）', () => {
    // 後ろに Lambda Web Functions（D-259）が続く
    expect(STACKS.slice(12, 15).map((s) => s.id)).toEqual([
      'amplify-gen3-basic',
      'amplify-gen3-pro',
      'amplify-gen3-pro-plus',
    ]);
  });

  it('配信の込みを超えた月が 3 か月続くと止まり、それまでは知らせだけ（請求も速さも変わらない）', () => {
    const s = months(start(PRO, 'on'), 3);
    expect(s.history.map((m) => m.status)).toEqual(['ok', 'ok', 'down']);
    expect(s.history[0]!.notes.join()).toContain(
      'CDN のリクエストがプランの枠を超えました（1 / 3 か月目）',
    );
    expect(s.history[1]!.notes.join()).toContain(
      'CDN のリクエストがプランの枠を超えました（2 / 3 か月目）',
    );
    // 上限の推移のグラフにも、続けて超えた月の数を出す
    const t = premiseTrends(
      s.history.slice(0, 2).map((m) => m.snapshots),
      12,
    ).find((x) => x.streak);
    expect(t?.streak).toEqual({ months: 2, stopsAfter: 3 });
    // 止まった月（3 か月目）には「あと N か月」を出さない
    expect(
      premiseTrends(
        s.history.map((m) => m.snapshots),
        12,
      ).some((x) => x.streak),
    ).toBe(false);
    const id = 'pool:aws:amplify-gen3-pro:gen3-pro-requests';
    expect(
      s.history.map((m) => m.premises.find((p) => p.id === id)!.effect),
    ).toEqual(['adjust', 'adjust', 'block']);
  });

  it('上のプランに替えると数え直す', () => {
    let s = months(start(PRO, 'on'), 2);
    s = applyAction(s, {
      type: 'plan',
      stackIndex: idx('amplify-gen3-pro-plus'),
    });
    s = months(s, 3);
    expect(s.history.map((m) => m.status)).not.toContain('down');
  });

  it('超過の課金がオフ（既定）なら、込みを使い切った月に止まる', () => {
    const s = months(start(PRO, 'off'), 1);
    expect(s.history[0]!.status).toBe('down');
  });

  it('部品「プランの枠を超えたとき」は有料のプランだけで選ぶ', () => {
    const has = (i: number) =>
      setupSlots(ARTICLE_COMMUNITY, i, 'nextjs').some(
        (x) => x.slot === 'overage',
      );
    expect(has(idx('amplify-gen3-basic'))).toBe(false);
    expect(has(PRO)).toBe(true);
    expect(has(idx('vercel-supabase-pro'))).toBe(false);
  });

  it('連続の数え方: 途切れたら 1 から', () => {
    const m = (hit: boolean) => ({ premises: [{ id: 'x', hit }] });
    expect(hitStreak([m(true), m(true)], 'x')).toBe(3);
    expect(hitStreak([m(true), m(false), m(true)], 'x')).toBe(2);
    expect(hitStreak([], 'x')).toBe(1);
  });
});
