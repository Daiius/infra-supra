// イメージに入っている migration のうち、DB にまだ流していないものを調べる（D-263・prd/15 §7.3）。
// migrator（drizzle-orm）と同じく、drizzle/<名前>/ の名前と drizzle.__drizzle_migrations の name を突き合わせる。DB は変えない。
import { readMigrationFiles } from 'drizzle-orm/migrator';

/** 行を返すだけの口（本番は pg の Pool、テストは PGlite）。 */
export type Queryable = {
  query(text: string): Promise<{ rows: unknown[] }>;
};

export type MigrationStatus = {
  /** イメージにあって、DB に記録の無いもの（これから流すもの）。 */
  pending: string[];
  /** DB に記録があって、イメージに無いもの（新しい版が流した後に、古いイメージで調べた）。 */
  unknown: string[];
};

export async function migrationStatus(
  db: Queryable,
  migrationsFolder: string,
): Promise<MigrationStatus> {
  const local = readMigrationFiles({ migrationsFolder }).map((m) => m.name);
  // 1 つも読めないのは、イメージの作り損ね。「流すものが無い」と取り違えない
  if (local.length === 0)
    throw new Error(`migration が 1 つもありません: ${migrationsFolder}`);
  const table = await db.query(
    `select to_regclass('drizzle.__drizzle_migrations') is not null as found`,
  );
  if (!(table.rows[0] as { found: boolean }).found)
    return { pending: local, unknown: [] };
  const { rows } = await db.query(
    `select name from drizzle.__drizzle_migrations order by id`,
  );
  const applied = (rows as { name: string | null }[]).map((r) => r.name);
  // 名前の無い行は古い形の記録。migrator が埋めるまで突き合わせられない
  if (applied.includes(null))
    throw new Error('名前の無い migration の記録があります（古い形の記録）');
  return {
    pending: local.filter((n) => !applied.includes(n)),
    unknown: (applied as string[]).filter((n) => !local.includes(n)),
  };
}
