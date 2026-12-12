// 利用の記録（events.ts）の drizzle の層。足すだけ（常駐のサーバーのロールは、変更と削除ができない）。
import type { PgAsyncDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import type { EventsRepo } from '../events.ts';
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
