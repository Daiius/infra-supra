// 利用の記録の口（POST /api/events。D-262）。認証が無いので、細工された本文を受けないことを主に確かめる。
import { DrizzleQueryError } from 'drizzle-orm/errors';
import { hc } from 'hono/client';
import type { Redis } from 'ioredis';
import { describe, expect, it } from 'vitest';
import {
  MAX_EVENT_BODY_BYTES,
  MAX_EVENTS_PER_VISIT,
  memoryEventBudget,
  memoryEventsRepo,
  redisEventBudget,
  type EventSubmission,
} from './events.ts';
import { memoryTokenStore } from './play-tokens.ts';
import { memoryRepo } from './repo.ts';
import { createApp, type AppType } from './route.ts';

const VISIT = '00000000-0000-4000-8000-000000000001';
const PLAY = '00000000-0000-4000-8000-0000000000aa';
const setup = {
  scenario: 'article-community',
  stack: 'amplify-gen3-pro',
  framework: 'nextjs',
};
const sub = (
  event: EventSubmission['event'],
  over: Partial<EventSubmission> = {},
): EventSubmission => ({
  visitId: VISIT,
  seq: 0,
  app: 'ecc213c',
  event,
  ...over,
});

function setupApp(max?: number) {
  const clock = { t: Date.UTC(2026, 11, 12) };
  const repo = memoryEventsRepo();
  const lines: string[] = [];
  const app = createApp({
    repo: memoryRepo(),
    tokens: memoryTokenStore(),
    events: { repo, budget: memoryEventBudget(max) },
    now: () => clock.t,
    log: (l) => lines.push(l),
  });
  const post = (body: string, headers: Record<string, string> = {}) =>
    app.request('/api/events', {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body,
    });
  return { app, repo, lines, clock, post };
}

describe('POST /api/events', () => {
  it('5 種類を受けて 204（本文なし）を返し、欄を列と props に分ける。web と同じ client で呼べる', async () => {
    const { app, repo } = setupApp();
    const client = hc<AppType>('http://stats.test', {
      fetch: (input: string | URL | Request, init?: RequestInit) =>
        app.request(input, init),
    });
    const list: EventSubmission['event'][] = [
      { type: 'setup_viewed' },
      { type: 'setup_completed', ...setup },
      { type: 'play_started', playId: PLAY, ...setup },
      { type: 'month_advanced', playId: PLAY, month: 2 },
      { type: 'app_error', name: 'TypeError', at: 'index-Ab_1.js:1:2345' },
    ];
    for (const [seq, event] of list.entries()) {
      const r = await client.api.events.$post({ json: sub(event, { seq }) });
      expect(r.status).toBe(204);
      expect(await r.text()).toBe('');
    }
    expect(
      repo.rows.map(({ type, playId, month, props }) => [
        type,
        playId,
        month,
        props,
      ]),
    ).toEqual([
      ['setup_viewed', null, null, {}],
      ['setup_completed', null, null, setup],
      ['play_started', PLAY, null, setup],
      ['month_advanced', PLAY, 2, {}],
      [
        'app_error',
        null,
        null,
        { name: 'TypeError', at: 'index-Ab_1.js:1:2345' },
      ],
    ]);
  });

  it('同じ訪問の同じ番号は 1 行だけ。応答は同じ 204', async () => {
    const { repo, post } = setupApp();
    const body = JSON.stringify(sub({ type: 'setup_viewed' }));
    expect((await post(body)).status).toBe(204);
    expect((await post(body)).status).toBe(204);
    expect(repo.rows).toHaveLength(1);
  });

  const viewed = sub({ type: 'setup_viewed' });
  const completed = { type: 'setup_completed', ...setup };
  const month = { type: 'month_advanced', playId: PLAY, month: 2 };
  const error = { type: 'app_error', name: 'TypeError' };
  it.each<[string, unknown]>([
    ['知らない種類', { ...viewed, event: { type: 'other' } }],
    ['知らない欄（外側）', { ...viewed, email: 'a@example.com' }],
    [
      '知らない欄（出来事の中）',
      { ...viewed, event: { type: 'setup_viewed', note: 'x' } },
    ],
    ['UUID でない visitId', { ...viewed, visitId: "1'; drop table events;--" }],
    ['末尾に改行のある visitId', { ...viewed, visitId: `${VISIT}\n` }],
    ['負の番号', { ...viewed, seq: -1 }],
    ['上限の番号', { ...viewed, seq: MAX_EVENTS_PER_VISIT }],
    ['小数の番号', { ...viewed, seq: 0.5 }],
    ['版が SHA でない', { ...viewed, app: '<script>' }],
    ['知らないシナリオ', { ...viewed, event: { ...completed, scenario: 'x' } }],
    [
      'プロトタイプの名前のシナリオ',
      { ...viewed, event: { ...completed, scenario: 'toString' } },
    ],
    [
      'プロトタイプの名前のフレームワーク',
      { ...viewed, event: { ...completed, framework: '__proto__' } },
    ],
    ['知らない構成', { ...viewed, event: { ...completed, stack: 'x' } }],
    ['範囲の外の月', { ...viewed, event: { ...month, month: 13 } }],
    ['文字列の月', { ...viewed, event: { ...month, month: '2' } }],
    [
      '記号を含むエラーの種類',
      { ...viewed, event: { ...error, name: '\u001b[31mX' } },
    ],
    [
      '文を紛れ込ませたエラーの種類',
      { ...viewed, event: { ...error, name: 'CallMe' } },
    ],
    [
      'JS でないエラーの場所',
      { ...viewed, event: { ...error, at: 'note.txt:1:1' } },
    ],
    [
      'URL を含むエラーの場所',
      { ...viewed, event: { ...error, at: 'https://x/a.js?token=1:1:1' } },
    ],
    ['配列', [viewed]],
    ['null', null],
  ])('%s は 400 で、保存しない', async (_, body) => {
    const { repo, post } = setupApp();
    const r = await post(JSON.stringify(body));
    expect(r.status).toBe(400);
    // 受けた値を応答に写さない
    expect(await r.json()).toEqual({ error: 'invalid' });
    expect(repo.rows).toEqual([]);
  });

  it('壊れた JSON と、JSON でない content-type（別のサイトから事前確認なしで送れる形）は 400', async () => {
    const { repo, post } = setupApp();
    expect((await post('{')).status).toBe(400);
    const r = await post(JSON.stringify(viewed), {
      'content-type': 'text/plain',
    });
    expect(r.status).toBe(400);
    expect(repo.rows).toEqual([]);
  });

  it('大きい本文は 413', async () => {
    const { repo, post } = setupApp();
    const r = await post(
      JSON.stringify({ ...viewed, pad: 'x'.repeat(MAX_EVENT_BODY_BYTES) }),
    );
    expect(r.status).toBe(413);
    expect(repo.rows).toEqual([]);
  });

  it('1 日の上限を超えた分は、同じ 204 を返して捨てる。visitId を替えても増えず、次の日に戻る', async () => {
    const { repo, post, clock, lines } = setupApp(2);
    const send = (i: number) =>
      post(
        JSON.stringify({
          ...viewed,
          visitId: VISIT.replace(/1$/, String(i)),
        }),
      );
    for (let i = 1; i <= 5; i++) expect((await send(i)).status).toBe(204);
    expect(repo.rows).toHaveLength(2);
    // 達したことは、その日に 1 回だけログに残す
    expect(lines.filter((l) => l.includes('上限'))).toHaveLength(1);
    clock.t += 24 * 60 * 60 * 1000;
    await send(6);
    expect(repo.rows).toHaveLength(3);
  });

  it('受け付けない本文は、1 日の件数を使わない', async () => {
    const { repo, post } = setupApp(1);
    for (let i = 0; i < 3; i++) await post('{}');
    await post(JSON.stringify(viewed));
    expect(repo.rows).toHaveLength(1);
  });

  it('IP・端末の情報は、ログにも行にも残さない', async () => {
    const { repo, lines, post } = setupApp();
    await post(JSON.stringify(viewed), {
      'x-forwarded-for': '203.0.113.9',
      'user-agent': 'secret-agent',
    });
    expect(repo.rows).toHaveLength(1);
    expect(JSON.stringify([repo.rows, lines])).not.toMatch(
      /203\.0|secret-agent/,
    );
  });
});

it('DB のエラーのログに、送られた値を出さない', async () => {
  const lines: string[] = [];
  const app = createApp({
    repo: memoryRepo(),
    tokens: memoryTokenStore(),
    events: {
      budget: memoryEventBudget(),
      repo: {
        insert: async (r) => {
          throw new DrizzleQueryError(
            'insert into "events" values ($1)',
            [r.visitId],
            Object.assign(new Error(`Failing row: ${r.visitId}`), {
              code: '42P01',
            }),
          );
        },
      },
    },
    log: (l) => lines.push(l),
  });
  const r = await app.request('/api/events', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(sub({ type: 'setup_viewed' })),
  });
  expect(r.status).toBe(500);
  expect(await r.json()).toEqual({ error: 'internal' });
  expect(lines.join()).toContain('42P01');
  expect(lines.join()).not.toContain(VISIT);
});

describe('redisEventBudget', () => {
  const fake = (reply: unknown) => {
    const calls: unknown[][] = [];
    const m = {
      incr: (...a: unknown[]) => (calls.push(['incr', ...a]), m),
      expire: (...a: unknown[]) => (calls.push(['expire', ...a]), m),
      exec: async () => reply,
    };
    return { redis: { multi: () => m } as unknown as Redis, calls };
  };
  const now = Date.UTC(2026, 11, 12, 23, 59);

  it('日ごとの鍵を数え上げ、鍵に期限を付ける。何件目かを返す', async () => {
    const { redis, calls } = fake([
      [null, 2],
      [null, 1],
    ]);
    expect(await redisEventBudget(redis, 2).take(now)).toBe(2);
    expect(calls).toEqual([
      ['incr', 'infra-supra:events:2026-12-12'],
      ['expire', 'infra-supra:events:2026-12-12', 172800],
    ]);
  });

  it('数えられないときは例外にする（上限なしで保存しない）', async () => {
    await expect(
      redisEventBudget(fake(null).redis).take(now),
    ).rejects.toThrow();
    await expect(
      redisEventBudget(fake([[new Error('x'), null]]).redis).take(now),
    ).rejects.toThrow('x');
  });
});
