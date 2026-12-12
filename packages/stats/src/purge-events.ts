// 保存の期間（EVENT_RETENTION_DAYS）を過ぎた利用の記録を消す（D-262・prd/15 §5.7）。1 日 1 回、使い捨てのコンテナで流す。
// 🔒 管理ロールで流す。常駐のサーバーのロールには消す権限を持たせない。
import pg from 'pg';
import { connectionConfig, createDb } from './db/connection.ts';
import { purgeOldEvents } from './db/events.ts';

const client = new pg.Pool({ ...connectionConfig('admin'), max: 1 });

try {
  const n = await purgeOldEvents(createDb(client));
  console.log(`purged ${n} old event(s)`);
  await client.end();
  process.exit(0);
} catch (err) {
  console.error(err);
  process.exit(1);
}
