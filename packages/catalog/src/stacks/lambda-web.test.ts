// Lambda Web Functions の構成（D-259・prd/11 §28）。公式の料金の例と同じ数え方になること・構成の形を確かめる。
import { ArchitectureSchema, estimate } from 'estimator';
import { describe, expect, it } from 'vitest';
import type { FrameworkId } from '../frameworks/index.ts';
import { loadPriceBooks } from '../index.ts';
import { articleCommunity } from '../templates/index.ts';
import {
  applyComponentsToWorkload,
  composeStack,
  type Choices,
} from './index.ts';

const books = loadPriceBooks();
const FRAMEWORKS: FrameworkId[] = [
  'nextjs',
  'astro',
  'vite-spa',
  'nextjs-export',
];
const arch = (framework: FrameworkId = 'nextjs', choices: Choices = {}) =>
  composeStack('aws-lambda-web', choices, { framework });
const web = (a: ReturnType<typeof arch>) =>
  a.nodes.find((n) => n.id === 'web')!;
const run = (pv: number, framework?: FrameworkId, choices?: Choices) =>
  estimate({
    // 部品が変える Workload（ISR を外すと SSR になる・画像の大きさ）もゲームと同じに当てる
    workload: applyComponentsToWorkload(
      articleCommunity(pv),
      'aws-lambda-web',
      choices,
    ),
    architecture: arch(framework, choices),
    books,
  });
const webLines = (r: ReturnType<typeof run>) =>
  Object.fromEntries(
    r.bill.lines
      .filter((l) => l.priceRef.planId === 'lambda-web')
      .map((l) => [l.priceRef.meterId, l]),
  );

describe('Lambda Web Functions（D-259）', () => {
  it.each(FRAMEWORKS)('%s: 検証を通り、使った量はどれもメーターに載る', (f) => {
    expect(() => ArchitectureSchema.parse(arch(f))).not.toThrow();
    const r = run(1_000_000, f);
    // 動いている vCPU の時間（cpu-hours）と待機の量は課金の対象でない（使った CPU・残っている間のメモリで払う）
    expect(
      r.unmetered.filter((u) => u.nodeId === 'web').map((u) => u.resource),
    ).not.toContain('cpu-ms');
    expect(Object.keys(webLines(r))).toEqual(
      expect.arrayContaining(['requests', 'cpu', 'memory']),
    );
  });

  it('CPU は使った分、メモリは環境が残っている間ずっと。件数が多ければ 1 つの環境が月じゅう残る', () => {
    const a = arch();
    const r = run(3_000_000);
    const u = r.simulation.nodes.web!.resources;
    const c = web(a).config;
    if (c.kind !== 'container') throw new Error('container のはず');
    const lines = webLines(r);
    expect(lines.cpu!.amount).toBeCloseTo(
      (u['cpu-ms']! / 1000) * 0.0000322421,
      6,
    );
    // 730 時間 × 使っているメモリ（環境 1 つ）にほぼ等しい
    expect(u['memory-gb-hours']! / (730 * c.memoryGB)).toBeCloseTo(1, 2);
    expect(lines.memory!.amount).toBeCloseTo(
      u['memory-gb-hours']! * 3600 * 0.0000042688,
      6,
    );
  });

  it('閲覧がまばらなら環境は 0 になり、メモリの費用も減る', () => {
    const u = (pv: number) =>
      run(pv).simulation.nodes.web!.resources['memory-gb-hours']!;
    expect(u(300)).toBeLessThan(u(300_000) * 0.5);
    expect(u(300)).toBeGreaterThan(0);
  });

  it('SPA は API Gateway を通さず、CloudFront が同じドメインの /api を Web Functions に渡す', () => {
    const a = arch('vite-spa');
    expect(a.routes.api).toEqual(['cf', 'web', 'dynamodb']);
    expect(a.nodes.some((n) => n.id === 'apigw')).toBe(false);
    expect(a.routes['document-ssr']).toBeUndefined();
  });

  it('DB は AWS の部品から選べ、VPC の中の DB（Aurora・RDS）にだけ接続の前提を出す', () => {
    for (const [db, id] of [
      ['dynamodb', 'dynamodb'],
      ['dsql', 'dsql'],
      ['aurora', 'aurora'],
      ['aurora-pause', 'aurora-pause'],
      ['rds', 'rds'],
    ] as const) {
      const a = arch('nextjs', { db });
      expect(a.routes.api).toEqual(['cf', 'web', id]);
      expect(web(a).facts!.includes('vpc-connector'), db).toBe(
        db !== 'dynamodb' && db !== 'dsql',
      );
    }
  });

  it('ISR を外すと CloudFront は記事をキャッシュせず、毎回 Web Functions まで届く', () => {
    const cpu = (isrCache: string) =>
      webLines(run(1_000_000, 'nextjs', { isrCache })).cpu!.amount!;
    expect(cpu('none')).toBeGreaterThan(cpu('default'));
  });
});
