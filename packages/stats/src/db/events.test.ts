// 利用の記録の drizzle の層と、集計用の SQL（sql/events-funnel.sql）。PGlite に本番と同じ migration を当てる。
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { eventRecordOf, type EventSubmission } from '../events.ts';
import { drizzleEventsRepo, purgeOldEvents } from './events.ts';

const path = (p: string) => fileURLToPath(new URL(p, import.meta.url));
const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const setup = {
  scenario: 'article-community',
  stack: 'amplify-gen3-pro',
  framework: 'nextjs',
};

let client: PGlite;
let db: ReturnType<typeof drizzle>;
beforeAll(async () => {
  client = new PGlite();
  db = drizzle({ client });
  await migrate(db, { migrationsFolder: path('../../drizzle') });
});
beforeEach(async () => {
  await client.query('truncate events');
});
afterAll(async () => {
  await client.close();
});

const add = (visit: number, seq: number, event: EventSubmission['event']) =>
  drizzleEventsRepo(db).insert(
    eventRecordOf({ visitId: id(visit), seq, app: 'ecc213c', event }),
  );
const count = async () =>
  (await client.query<{ n: number }>('select count(*)::int n from events'))
    .rows[0]!.n;

describe('利用の記録の DB の層（PGlite）', () => {
  it('1 行足し、同じ訪問の同じ番号は足さない', async () => {
    const e = { type: 'play_started', playId: id(9), ...setup } as const;
    await add(1, 0, e);
    await add(1, 0, e);
    const { rows } = await client.query(
      'select visit_id, seq, play_id, type, month, app, props from events',
    );
    expect(rows).toEqual([
      {
        visit_id: id(1),
        seq: 0,
        play_id: id(9),
        type: 'play_started',
        month: null,
        app: 'ecc213c',
        props: setup,
      },
    ]);
  });

  it('保存の期間を過ぎた行だけを消す', async () => {
    await add(1, 0, { type: 'setup_viewed' });
    await add(1, 1, { type: 'setup_viewed' });
    await client.query(
      `update events set created_at = now() - interval '91 days' where seq = 0`,
    );
    expect(await purgeOldEvents(db)).toBe(1);
    expect(await count()).toBe(1);
    expect(await purgeOldEvents(db)).toBe(0);
  });

  it('sql/events-funnel.sql が段階ごとの数を出す', async () => {
    // 訪問 3: 開いただけ 1・選び終えて始めた 2（2 か月目まで・3 か月目まで）。後の 1 つは終わった
    for (const v of [1, 2, 3]) await add(v, 0, { type: 'setup_viewed' });
    for (const v of [2, 3]) {
      await add(v, 1, { type: 'setup_completed', ...setup });
      await add(v, 2, { type: 'play_started', playId: id(90 + v), ...setup });
      for (let m = 2; m <= v; m++)
        await add(v, m + 1, {
          type: 'month_advanced',
          playId: id(90 + v),
          month: m,
        });
    }
    await client.query(
      `insert into results (play_id, play_hash, scenario_id, seed, start_date, stack_id, framework, rewound,
         end_reason, end_month, outages, cash, satisfaction, feature_points, save)
       values ('${id(93)}.0000aaaa', 'h', 'article-community', 42, '2026-11-01', 'x', 'nextjs', false,
         'cash', 3, 0, 0, 0.8, 50, '{}'::jsonb)`,
    );
    const sql = await readFile(path('../../sql/events-funnel.sql'), 'utf8');
    const { rows } = await client.query<{ step: number; n: number }>(sql);
    expect(rows.map((r) => r.n)).toEqual([
      3, 2, 2, 2, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1,
    ]);
    expect(rows.map((r) => r.step)).toEqual(rows.map((_, i) => i + 1));
  });
});
