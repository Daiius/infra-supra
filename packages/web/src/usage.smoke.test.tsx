// @vitest-environment jsdom
// 利用状況の送信（D-266・prd/15 §5.7）の描画テスト。サーバーの受け口の形（packages/stats の eventSchema）は型でそろえ、
// ここでは「いつ・何を送るか」と「送らない条件」を見る。
import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PLAY_NONCE_KEY } from './play-nonce.ts';
import {
  advance,
  renderApp,
  startGame,
  useSmokeEnv,
} from './smoke.test-helpers.tsx';
import {
  appErrorOf,
  changeUsageAllowed,
  MAX_ERRORS_PER_VISIT,
  trackAppErrors,
} from './usage-client.ts';

useSmokeEnv();

const SHA = 'a'.repeat(40);
const setup = {
  scenario: '記事コミュニティ',
  framework: 'Next.js（App Router）',
  stack: 'Cloudflare Paid + vinext',
};

beforeEach(() => {
  vi.stubEnv('VITE_STATS_ENABLED', 'true');
  const meta = document.createElement('meta');
  meta.name = 'app-commit';
  meta.content = SHA;
  document.head.append(meta);
  // 前のテストの訪問を終える
  changeUsageAllowed(false);
  changeUsageAllowed(true);
});
afterEach(() => {
  document.querySelector('meta[name="app-commit"]')?.remove();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const stubFetch = (fail = false) => {
  const f = vi.fn(async (_input: unknown, _init?: RequestInit) => {
    if (fail) throw new TypeError('network');
    return new Response(null, { status: 204 });
  });
  vi.stubGlobal('fetch', f);
  return f;
};
type Sent = {
  visitId: string;
  seq: number;
  app: string;
  event: { type: string; [k: string]: unknown };
};
const sent = (f: ReturnType<typeof stubFetch>): Sent[] =>
  f.mock.calls
    .filter((c) => String(c[0]) === '/api/events')
    .map((c) => JSON.parse(String(c[1]!.body)) as Sent);

describe('利用状況の送信', () => {
  it('W-120 始める画面 → 選び終えた → 始めた → 月を進めた、の順に 1 件ずつ送る', async () => {
    const f = stubFetch();
    await renderApp();
    await startGame(setup);
    advance(1);
    const list = sent(f);
    expect(list.map((x) => x.event.type)).toEqual([
      'setup_viewed',
      'setup_completed',
      'play_started',
      'month_advanced',
    ]);
    expect(list.map((x) => x.seq)).toEqual([0, 1, 2, 3]);
    expect(new Set(list.map((x) => x.visitId)).size).toBe(1);
    expect(list.every((x) => x.app === SHA)).toBe(true);
    const ids = { scenario: 'article-community', framework: 'nextjs' };
    const playId = localStorage.getItem(PLAY_NONCE_KEY);
    expect(list[1]!.event).toMatchObject(ids);
    expect(list[2]!.event).toMatchObject({ ...ids, playId });
    expect(list[3]!.event).toEqual({
      type: 'month_advanced',
      playId,
      month: 2,
    });
    // cookie を送らず、訪問の id は端末に残さない
    const init = f.mock.calls.find((c) => String(c[0]) === '/api/events')![1]!;
    expect(init).toMatchObject({ credentials: 'omit', keepalive: true });
    expect(
      JSON.stringify({ ...localStorage, ...sessionStorage }),
    ).not.toContain(list[0]!.visitId);
  });

  it('W-121 設定でオフにすると、その場から送らない。オンに戻すと別の訪問になる', async () => {
    const f = stubFetch();
    await renderApp();
    const first = sent(f)[0]!.visitId;
    const toggle = () => {
      fireEvent.click(screen.getByRole('button', { name: '設定' }));
      const d = screen.getByRole('dialog', { name: '設定' });
      fireEvent.click(
        within(d).getByRole('checkbox', { name: '利用状況を送る' }),
      );
      fireEvent.click(within(d).getByRole('button', { name: '設定を閉じる' }));
    };
    toggle();
    await startGame(setup);
    advance(1);
    expect(sent(f)).toHaveLength(1);
    toggle();
    advance(1);
    expect(sent(f)).toHaveLength(2);
    expect(sent(f)[1]).toMatchObject({
      seq: 0,
      event: { type: 'month_advanced', month: 3 },
    });
    expect(sent(f)[1]!.visitId).not.toBe(first);
  });

  it('W-122 集計が無効・画面の版が無い（開発サーバー）ときは送らない', async () => {
    const f = stubFetch();
    vi.stubEnv('VITE_STATS_ENABLED', '');
    await renderApp();
    cleanup();
    vi.stubEnv('VITE_STATS_ENABLED', 'true');
    document.querySelector('meta[name="app-commit"]')!.remove();
    await renderApp();
    expect(sent(f)).toEqual([]);
  });

  it('W-123 送信に失敗しても遊べる', async () => {
    stubFetch(true);
    await renderApp();
    await startGame(setup);
    advance(1);
    expect(screen.getByRole('button', { name: '次の月へ' })).toBeDefined();
  });

  it('W-124 画面のエラーは種類と場所だけを、同じものは 1 回、全部で 5 件まで送る', () => {
    const f = stubFetch();
    trackAppErrors();
    const fire = (line: number) => {
      const error = new TypeError('secret');
      error.stack = `TypeError: secret\n    at x (${window.location.origin}/assets/index-Ab_1.js:${line}:2)`;
      window.dispatchEvent(new ErrorEvent('error', { error }));
    };
    fire(1);
    fire(1);
    expect(sent(f).map((x) => x.event)).toEqual([
      { type: 'app_error', name: 'TypeError', at: 'index-Ab_1.js:1:2' },
    ]);
    for (let i = 2; i < 20; i++) fire(i);
    expect(sent(f)).toHaveLength(MAX_ERRORS_PER_VISIT);
    expect(JSON.stringify(sent(f))).not.toContain('secret');
  });
});

describe('appErrorOf', () => {
  const O = 'https://example.test';
  const err = (stack: string, name = 'Error') =>
    Object.assign(new Error('m'), { name, stack });

  it('Chrome と Firefox・Safari の形から場所を読む', () => {
    const at = 'game-x.js:12:345';
    expect(
      appErrorOf(err(`Error: m\n    at f (${O}/assets/${at})\n    at g`), O),
    ).toEqual({ type: 'app_error', name: 'Error', at });
    expect(appErrorOf(err(`f@${O}/assets/${at}\ng@x`), O)?.at).toBe(at);
    expect(
      appErrorOf(err(`    at ${O}/assets/${at}`, 'MyError'), O)?.name,
    ).toBe('Other');
  });

  it('ほかの場所で起きたもの・場所の分からないものは送らない', () => {
    for (const e of [
      err(
        `Error: m\n    at f (chrome-extension://abc/assets/a.js:1:2)\n    at g (${O}/assets/a.js:1:2)`,
      ),
      err(`Error: m\n    at f (${O}/assets/a.js?token=1:1:2)`),
      err('Error: m'),
      'text',
      null,
      undefined,
    ])
      expect(appErrorOf(e, O)).toBeNull();
  });
});
