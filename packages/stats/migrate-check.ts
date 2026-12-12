// 流していない migration があるかを調べるだけ（DB は変えない。D-263・prd/15 §7.3）。デプロイの仕組みが、サーバーを止める前に呼ぶ。
// 終了コード: 0 = 無い・10 = ある（1 行に 1 つ「pending: <名前>」を出す）・ほか = 調べられない。
// 🔒 migrate.js の引数にはしない。引数を知らない古いイメージでは、調べるつもりで流してしまう（別のファイルなら「無い」で失敗する）。
// ⚠ パッケージの直下に置く（./drizzle をこのファイルからの相対で解く。migrate.ts と同じ）。
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { connectionConfig } from './src/db/connection.ts';
import { migrationStatus } from './src/migration-status.ts';

const PENDING_EXIT_CODE = 10;

const client = new pg.Pool({
  ...connectionConfig('admin'),
  max: 1,
  // 調べるだけなので、書けない接続にする
  options: '-c default_transaction_read_only=on',
});

try {
  const { pending, unknown } = await migrationStatus(
    client,
    fileURLToPath(new URL('./drizzle', import.meta.url)),
  );
  for (const n of unknown) console.log(`unknown: ${n}`);
  for (const n of pending) console.log(`pending: ${n}`);
  if (pending.length === 0) console.log('no pending migrations');
  await client.end();
  process.exit(pending.length > 0 ? PENDING_EXIT_CODE : 0);
} catch (err) {
  console.error(err);
  process.exit(1);
}
