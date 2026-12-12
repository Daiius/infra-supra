// 利用の記録（events.ts）の drizzle の層。足すのは常駐のサーバーのロール、消すのは管理ロール（purge-events.ts）。
import { lt, sql } from 'drizzle-orm';
import type { PgAsyncDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import { EVENT_RETENTION_DAYS, type EventsRepo } from '../events.ts';
import { events } from './schema.ts';

/** node-postgres・PGlite のどちらの drizzle も受ける。 */
type AnyDb = PgAsyncDatabase<PgQueryResultHKT, any>;

export function drizzleEventsRepo(db: AnyDb): EventsRepo {
  return {
    async insert(record) {
      await db
        .insert(events)
        .values(record)
        .onConflictDoNothing({ target: [events.visitId, events.seq] });
    },
  };
}

/** 保存の期間を過ぎた行を消し、消した数を返す。 */
export async function purgeOldEvents(db: AnyDb): Promise<number> {
  const deleted = await db
    .delete(events)
    .where(
      lt(
        events.createdAt,
        sql`now() - make_interval(days => ${EVENT_RETENTION_DAYS}::int)`,
      ),
    )
    .returning({ id: events.id });
  return deleted.length;
}
