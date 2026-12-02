// Amplify Gen 3（D-256・prd/11 §27）。
import { estimate } from 'estimator';
import { describe, expect, it } from 'vitest';
import {
  articleCommunity,
  backupStatus,
  composeStack,
  loadPriceBooks,
  strategySupport,
  type Choices,
  type FrameworkId,
} from '../index.ts';

const books = loadPriceBooks();
const aws = books.find((b) => b.provider === 'aws')!;
const run = (
  plan: 'basic' | 'pro' | 'pro-plus',
  pv: number,
  choices: Choices = {},
  framework: FrameworkId = 'nextjs',
) =>
  estimate({
    workload: articleCommunity(pv),
    architecture: composeStack(`amplify-gen3-${plan}`, choices, { framework }),
    books,
  });
const amount = (r: ReturnType<typeof run>, meterId: string) =>
  r.bill.lines
    .filter((l) => l.priceRef.meterId === meterId)
    .reduce((a, l) => a + (l.amount ?? 0), 0);
const premise = (r: ReturnType<typeof run>, id: string) =>
  r.premises.find((p) => p.id === id);

describe('Amplify Gen 3 の料金データ', () => {
  it('月額・込みの量は公式の表どおり（Price List API の AWSAmplifyGen3・料金ページ）', () => {
    const fee = (p: string) =>
      aws.plans.find((x) => x.id === `amplify-gen3-${p}`)!.baseFee!.amount;
    expect(['basic', 'pro', 'pro-plus'].map(fee)).toEqual([0, 20, 45]);
    const pool = (id: string) =>
      aws.allowancePools.find((x) => x.id === id)!.quantity;
    const row = (p: string) =>
      ['cpu', 'memory', 'requests', 'transfer', 'bcu', 'storage'].map((w) =>
        pool(`gen3-${p}-${w}`),
      );
    expect(row('basic')).toEqual([5, 400, 1_000_000, 100, 100, 1]);
    expect(row('pro')).toEqual([100, 1_000, 1_000_000, 1_000, 300, 10]);
    expect(row('pro-plus')).toEqual([150, 1_500, 10_000_000, 50_000, 600, 20]);
  });

  it('超過の単価は Price List API の値（料金ページの丸めた値と合う）', () => {
    const price = (meter: string) => {
      const p = aws.plans
        .find((x) => x.id === 'amplify-gen3-pro')!
        .meters.find((m) => m.id === meter)!.pricing;
      return p.model === 'flat' ? p.unitPrice / p.per : NaN;
    };
    expect(price('active-cpu')).toBeCloseTo(0.12, 3);
    expect(price('compute-memory')).toBeCloseTo(0.016, 3);
    expect(price('bcu')).toBe(0.1);
    expect(price('storage')).toBe(0.125);
  });
});

describe('Amplify Gen 3 の構成', () => {
  it('超過の課金: オフ（既定）は止まって請求が増えず、オンは止まらず払う', () => {
    const off = run('pro', 300_000);
    const on = run('pro', 300_000, { overage: 'on' });
    const id = 'pool:aws:amplify-gen3-pro:gen3-pro-bcu';
    // 閲覧が途切れないので起きたまま: 730 時間 × 0.5 BCU = 365 > 300
    expect(premise(off, id)).toMatchObject({ hit: true, effect: 'block' });
    expect(premise(on, id)).toMatchObject({ hit: true, effect: 'cost' });
    expect(amount(off, 'bcu-capped')).toBe(0);
    expect(amount(on, 'bcu')).toBeCloseTo(
      (premise(on, id)!.used! - 300) * 0.1,
      6,
    );
  });

  it('DB の保存も、超過の課金がオフ（既定）なら込みを超えても払わない（10 GB〜10 GiB の間）', () => {
    const base = articleCommunity(300_000);
    const w = { ...base, db: { ...base.db, sizeGB: 10.5 } };
    const at = (choices: Choices) =>
      estimate({
        workload: w,
        architecture: composeStack('amplify-gen3-pro', choices),
        books,
      });
    // S3（画像の原本）の storage と分けるため、Amplify のプランの行だけ数える
    const db = (r: ReturnType<typeof at>, meterId: string) =>
      r.bill.lines
        .filter(
          (l) =>
            l.priceRef.planId === 'amplify-gen3-pro' &&
            l.priceRef.meterId === meterId,
        )
        .reduce((a, l) => a + (l.amount ?? 0), 0);
    const off = at({});
    expect(db(off, 'storage')).toBe(0);
    expect(db(off, 'storage-capped')).toBe(0);
    expect(
      off.premises.find(
        (p) => p.id === 'pool:aws:amplify-gen3-pro:gen3-pro-storage',
      ),
    ).toMatchObject({ hit: true, effect: 'block' });
    expect(db(at({ overage: 'on' }), 'storage')).toBeGreaterThan(0);
  });

  it('Basic は「払う」を選んでも止まる', () => {
    const r = run('basic', 300_000, { overage: 'on' });
    expect(
      premise(r, 'pool:aws:amplify-gen3-basic:gen3-basic-bcu'),
    ).toMatchObject({ hit: true, effect: 'block' });
    expect(
      premise(r, 'pool:aws:amplify-gen3-basic:gen3-basic-requests')!.effect,
    ).toBe('block');
  });

  it('配信は請求されず、込みを超えると続くと止まる前提、3 倍を超えるとその月に止まる前提が出る', () => {
    const id = 'pool:aws:amplify-gen3-pro:gen3-pro-requests';
    const small = run('pro', 300_000, { overage: 'on' });
    expect(premise(small, id)).toMatchObject({
      hit: true,
      effect: 'adjust',
      stopsAfterMonths: 3,
    });
    expect(premise(small, `${id}:stop`)).toMatchObject({
      hit: false,
      effect: 'block',
      limit: 3_000_000,
    });
    const big = run('pro', 3_000_000, { overage: 'on' });
    expect(premise(big, `${id}:stop`)!.hit).toBe(true);
    for (const r of [small, big])
      for (const m of ['cdn-requests', 'data-transfer'])
        expect(amount(r, m)).toBe(0);
  });

  it('DB は 1 つ 10 GiB までで、DSQL に出すとその上限と BCU を使わない', () => {
    const w = {
      ...articleCommunity(300_000),
      stock: { dbGB: 12, imagesGB: 10, images: 1_000, articlePages: 1_000 },
    } as ReturnType<typeof articleCommunity>;
    const at = (choices: Choices) =>
      estimate({
        workload: w,
        architecture: composeStack('amplify-gen3-pro-plus', choices),
        books,
      });
    const id = 'limit:aws:amplify-gen3-pro-plus:db-size:backend';
    expect(at({}).premises.find((p) => p.id === id)).toBeDefined();
    const dsql = at({ db: 'dsql' });
    expect(dsql.premises.find((p) => p.id === id)).toBeUndefined();
    expect(
      dsql.usage.some((u) => u.meterId === 'bcu' || u.meterId === 'bcu-capped'),
    ).toBe(false);
  });

  it('SPA は関数を持たず、ブラウザが Data API を呼ぶ（計算の込みを使わず、応答は転送の込みに数える）', () => {
    const a = composeStack('amplify-gen3-pro', {}, { framework: 'vite-spa' });
    expect(a.routes.api).toEqual(['data-api', 'backend']);
    expect(a.nodes.some((n) => n.id === 'fn')).toBe(false);
    const r = run('pro', 300_000, {}, 'vite-spa');
    expect(
      r.usage.some(
        (u) => u.nodeId === 'data-api' && u.meterId === 'data-transfer',
      ),
    ).toBe(true);
    expect(
      r.usage.some(
        (u) => u.nodeId === 'backend' && u.meterId === 'data-transfer',
      ),
    ).toBe(false);
    // SPA の解析も、別の Lambda が DB に書く
    expect(
      composeStack(
        'amplify-gen3-pro',
        { analysis: 'same' },
        { framework: 'vite-spa' },
      ).routes['api-async'],
    ).toEqual(['analysis-fn', 'backend']);
  });

  it('更新で消す再検証は Next.js・Astro とも使える（従量の Amplify Hosting は Next.js で使えない）', () => {
    const s = (f: FrameworkId, p: 'aws' | 'aws-amplify-gen3') =>
      strategySupport(f, p, 'public', 'cached-purge').support;
    expect(s('nextjs', 'aws-amplify-gen3')).toBe('yes');
    expect(s('astro', 'aws-amplify-gen3')).toBe('yes');
    expect(s('nextjs', 'aws')).toBe('no');
  });

  it('任意の時点への復元: Basic は無し、Pro は 1 日 → 7 日、Pro Plus は 14 日', () => {
    const days = (p: string, c: string) =>
      backupStatus(composeStack(`amplify-gen3-${p}`), c)[0]!.pitrDays;
    expect([days('basic', 'default'), days('basic', 'pitr')]).toEqual([0, 0]);
    expect([days('pro', 'default'), days('pro', 'pitr')]).toEqual([1, 7]);
    expect([days('pro-plus', 'default'), days('pro-plus', 'pitr')]).toEqual([
      1, 14,
    ]);
  });
});
