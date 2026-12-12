import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { cp, mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { migrationStatus } from './migration-status.ts';

const migrationsFolder = fileURLToPath(new URL('../drizzle', import.meta.url));
const names = (await readdir(migrationsFolder)).sort();

const dirs: string[] = [];
afterAll(async () => {
  for (const d of dirs) await rm(d, { recursive: true, force: true });
});
async function folderWith(some: string[]) {
  const dir = await mkdtemp(join(tmpdir(), 'stats-status-'));
  dirs.push(dir);
  for (const n of some)
    await cp(join(migrationsFolder, n), join(dir, n), { recursive: true });
  return dir;
}

describe('流していない migration を調べる（D-263）', () => {
  it('空の DB では全部、途中まで流した DB では残り、全部流すと無し', async () => {
    const client = new PGlite();
    const db = drizzle({ client });
    expect(await migrationStatus(client, migrationsFolder)).toEqual({
      pending: names,
      unknown: [],
    });
    await migrate(db, { migrationsFolder: await folderWith([names[0]!]) });
    expect(await migrationStatus(client, migrationsFolder)).toEqual({
      pending: names.slice(1),
      unknown: [],
    });
    await migrate(db, { migrationsFolder });
    expect(await migrationStatus(client, migrationsFolder)).toEqual({
      pending: [],
      unknown: [],
    });
    await client.close();
  });

  it('古いイメージで調べると、新しい版が流したものは unknown に入り、流すものは無い', async () => {
    const client = new PGlite();
    const db = drizzle({ client });
    await migrate(db, { migrationsFolder });
    expect(
      await migrationStatus(client, await folderWith([names[0]!])),
    ).toEqual({
      pending: [],
      unknown: names.slice(1),
    });
    await client.close();
  });

  it('migration が 1 つも読めなければ、「無い」とせずに失敗する', async () => {
    const client = new PGlite();
    await expect(migrationStatus(client, await folderWith([]))).rejects.toThrow(
      '1 つもありません',
    );
    await client.close();
  });
});
