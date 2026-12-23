// ページごとの描き方のプリセット（D-106・段 2）が、フレームワークの書き換え（toSpa・toAstro・toNextExport）と同じ Workload を作ることの確認。
// スナップショットは main（20901a9。プリセットに置き換える前）で記録した。置き換えの後も 1 文字も変わらないこと（バランスを変えない）。
// 2 シナリオ × 選べるフレームワーク × 載せられる構成（隠した構成も。古い保存の再生に使う。D-100）× 部品の選択肢（1 つずつ替える）
// × 再検証・コメント欄の描き方 × 個人向けのページの割合・在庫の有無で、workloadFor の出力を正規化した JSON のハッシュにまとめる。
// 段 4（D-109）で記事のページの部品の API を記事のルートに付けた（テンプレートの apiCalls: 1。コメントを含めると書き込みの分だけ）ので、
// 記事コミュニティの Workload のハッシュは記録し直した（受託は不変）。費用・使用量・前提の当たりは段 4 の前の main（177965e の上）で
// 記録した 2 つ目のスナップショットと同じで、変わったのは Workload の形（API の件数をルートに分けた内訳）だけであることを確かめる。
// D-111 で Vercel × Next.js の既定を部品ごとにキャッシュにした。ここは今までの既定（legacyRouteDefaults。保存の版 3 までの再生と同じ）で
// 引き、記録を替えずに通ることで、古い保存が同じ結果で再生されることも確かめる（新しい既定の分は基準プレイの golden で見る）。
// D-121 で記事コミュニティのテンプレート（画像を本文とサムネイルに分けた・記事の閲覧の偏り）を替えたので、記事コミュニティの
// 2 つの記録を記録し直した（受託は不変）。プリセットと書き換えの同等は、同じテンプレートから作る限り変わらない。
// D-58 の補足（2026-11-04）で画像の形式を部品が選ぶ構成に固定した（Cloudflare の構成の Images は選んだ JPEG・cf-images は AVIF・
// Netlify Image CDN は WebP）ので、その部品を含む組の記録を記録し直した。
// D-269 で Workers Paid のログの meter を件数から取り込みの GB・保存の GB 月に替えたので、Workers Paid の部品を選べる組の 2 つ目の記録を
// 記録し直した（ログの行を除いた費用の合計・使用量・前提の当たりが、替える前の main と全部の組で同じことを確かめた）。
import {
  composeStack,
  loadPriceBooks,
  STACK_DEFS,
  type Choices,
  type SlotId,
} from 'catalog';
import { estimate, type WorkloadInput } from 'estimator';
import { describe, expect, it } from 'vitest';
import {
  COMMENTS_IN_BROWSER,
  COMMENTS_IN_PAGE,
  frameworksOf,
  partsOfComments,
  SCENARIOS,
  setupSlots,
  STACKS,
  stackSupports,
  workloadFor,
  type FrameworkId,
  type Scenario,
} from './index.ts';

/** キーを並べ替えた JSON（オブジェクトのキーの順に依らない。undefined のキーは落ちる＝toEqual と同じ見方）。 */
function canonical(x: unknown): string {
  if (Array.isArray(x)) return `[${x.map(canonical).join(',')}]`;
  if (x && typeof x === 'object')
    return `{${Object.entries(x)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`)
      .join(',')}}`;
  return JSON.stringify(x);
}

/** FNV-1a 64 bit（スナップショットを短くするため。衝突は気にしない大きさ）。 */
function hash(s: string): string {
  let h = 0xcbf29ce484222325n;
  for (let i = 0; i < s.length; i++) {
    h ^= BigInt(s.charCodeAt(i));
    h = (h * 0x100000001b3n) & 0xffffffffffffffffn;
  }
  return h.toString(16).padStart(16, '0');
}

/**
 * 記録の後で足した部品（Vercel の DB の AWS。D-114 段 2・Cloudflare の DB の Neon・AWS。段 2b・画像の原本だけ R2 と S3 + CloudFront。段 2c・
 * 公開の口の DB（さくらの VPS の DB のスロット（既定の MySQL を含む）と、Google Cloud・AWS・OpenNext・Netlify の他の事業者の DB）。段 2d）。
 * 記録は既存の部品の組が変わらないことを見るので、足した部品は除く（新しい組の費用は catalog の cross.test.ts と game の aws-db.test.ts・
 * cross-images.test.ts で見る）。
 */
const addedAfterRecord = (
  stackIndex: number,
  slot: SlotId,
  platform: string,
  id: string,
): boolean =>
  (slot === 'images' && (id === 'cf-r2-origin' || id === 'aws-s3-resize')) ||
  (slot === 'db' &&
    ((STACKS[stackIndex]!.provider === 'vercel' && platform === 'aws') ||
      (STACKS[stackIndex]!.provider === 'cloudflare' &&
        (platform === 'aws' || platform === 'neon')) ||
      STACKS[stackIndex]!.provider === 'sakura' ||
      (['gcp', 'aws', 'aws-opennext', 'netlify'].includes(
        STACKS[stackIndex]!.provider,
      ) &&
        ['neon', 'supabase', 'aws'].includes(platform) &&
        platform !== STACKS[stackIndex]!.provider &&
        !(STACKS[stackIndex]!.provider === 'netlify' && platform === 'neon'))));

/** 部品の選択肢を 1 つずつ替えた組（既定 = {} を含む）。 */
function componentVariants(
  sc: Scenario,
  stackIndex: number,
  fw: FrameworkId,
): Choices[] {
  const out: Choices[] = [{}];
  for (const x of setupSlots(sc, stackIndex, fw)) {
    if (x.fixed || x.slot === 'files') continue;
    for (const o of x.options)
      if (!addedAfterRecord(stackIndex, x.slot as SlotId, o.platform, o.id))
        out.push({ [x.slot as SlotId]: o.id });
  }
  return out;
}

const REVALIDATE = [0, 60, 300, 3600, 21600];
const COMMENTS = [COMMENTS_IN_BROWSER, COMMENTS_IN_PAGE];
const MODS = [{}, { ssrShare: 0.55 }];
const STOCKS = [
  null,
  { dbGB: 3, imagesGB: 40, images: 12_000, articlePages: 3_500 },
];

/** 格子の 1 つの Workload と、構成に渡す部品。 */
function* grid(
  sc: Scenario,
  fw: FrameworkId,
  stackIndex: number,
): Generator<{ w: WorkloadInput; components: Choices }> {
  for (const components of componentVariants(sc, stackIndex, fw))
    for (const revalidateSec of REVALIDATE)
      for (const comments of COMMENTS)
        for (const mods of MODS)
          for (const stock of STOCKS)
            yield {
              components,
              w: workloadFor(sc, {
                pv: 300_000,
                settings: {
                  imageKB: 150,
                  variants: 3,
                  revalidateSec,
                  ssrOptimizations: 0,
                  analysisUnit: 0,
                  candidates: 3,
                },
                routeParts: partsOfComments(sc, comments),
                ssrCpuMs: 15,
                mods,
                stock,
                platform: STACKS[stackIndex]!.provider,
                components,
                framework: fw,
                legacyRouteDefaults: true,
              }),
            };
}

function digest(sc: Scenario, fw: FrameworkId, stackIndex: number): string {
  const parts: string[] = [];
  for (const { w } of grid(sc, fw, stackIndex)) parts.push(canonical(w));
  return `${parts.length}:${hash(parts.join('\n'))}`;
}

const books = loadPriceBooks();
/** 有効数字 10 桁（足し算の順の違いによる浮動小数の誤差を見ないため）。 */
const sig = (v: number) => Number(v.toPrecision(10));

/**
 * 費用と制限の判定のハッシュ（D-109）。Workload の形（ルートの API の数え方）を替えても、費用・使用量・前提の当たりが
 * 変わらないことを確かめる。前提の文（D-99 の原因のルートの内訳）は表示なので含めない。
 */
function costDigest(sc: Scenario, fw: FrameworkId, stackIndex: number): string {
  const parts: string[] = [];
  for (const { w, components } of grid(sc, fw, stackIndex)) {
    // 個人向けのページの割合を替える出来事（ssrShare）はルートが 1 つの受託では起きない（合計が 1 にならない）ので除く
    if (Math.abs(w.routes.reduce((a, r) => a + r.share, 0) - 1) > 1e-9)
      continue;
    const r = estimate({
      workload: w,
      architecture: composeStack(STACK_DEFS[stackIndex]!, components, {
        framework: fw,
      }),
      books,
    });
    parts.push(
      canonical({
        totals: Object.fromEntries(
          Object.entries(r.bill.totals).map(([k, v]) => [k, sig(v ?? 0)]),
        ),
        usage: r.usage.map((u) => [u.nodeId, u.meterId, sig(u.quantity)]),
        premises: r.premises.map((p) => [
          p.id,
          p.hit,
          p.ratio === undefined ? null : sig(p.ratio),
        ]),
      }),
    );
  }
  return `${parts.length}:${hash(parts.join('\n'))}`;
}

/**
 * 記録したシナリオ（記事・受託）。開発中のシナリオ（棋譜解析。D-232）は値が決まるまで変わり続けるので記録に入れない
 * （記録は今までの書き換えとの同値を見るためのもの。D-241）。
 */
const RECORDED = Object.values(SCENARIOS).filter((sc) => !sc.preview);

describe('描き方のプリセットは今までの書き換えと同じ Workload を作る（D-106）', () => {
  it('すべてのシナリオ × フレームワーク × 構成 × 部品 × 設定で、workloadFor の出力が記録と同じ', () => {
    const out: Record<string, string> = {};
    for (const sc of RECORDED)
      for (const fw of frameworksOf(sc).allowed)
        for (const s of STACKS)
          if (stackSupports(s.index, fw))
            out[`${sc.id} × ${fw} × ${s.id}`] = digest(sc, fw, s.index);
    expect(Object.keys(out).length).toBeGreaterThan(40);
    expect(out).toMatchSnapshot();
  });

  it('費用・使用量・前提の当たりも記録と同じ（D-109。段 4 の前の main で記録）', () => {
    const out: Record<string, string> = {};
    for (const sc of RECORDED)
      for (const fw of frameworksOf(sc).allowed)
        for (const s of STACKS)
          if (stackSupports(s.index, fw))
            out[`${sc.id} × ${fw} × ${s.id}`] = costDigest(sc, fw, s.index);
    expect(out).toMatchSnapshot();
  }, 300_000);
});
