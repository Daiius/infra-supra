// Amplify Gen 3（2026-11-30 発表の新しい AWS Amplify。公式の呼び名は「AWS Amplify (Amplify Gen 3)」。D-256・prd/11 §27）。
// ホスティング・PostgreSQL・認証・Data API を 1 つの定額のプラン（Basic $0・Pro $20・Pro Plus $45）にまとめたもの。
// それまでの Amplify Hosting（従量。providers/aws.ts の amplify-hosting）とは料金も制限も別で、どちらも続く。
// 2026-12-02 に公式から取得（USD・税抜・東京を含む 9 リージョン。超過の単価はリージョンによらない）。
import type { PriceBookInput } from 'estimator';

const R = '2026-12-02';
const src = (url: string) => ({ url, retrievedAt: R });
const DOCS = 'https://docs.aws.amazon.com/amplify/latest/userguide';

type PlanInput = PriceBookInput['plans'][number];
type PoolInput = NonNullable<PriceBookInput['allowancePools']>[number];
type MeterInput = PlanInput['meters'][number];

export const AMPLIFY_GEN3_SOURCES = {
  // Price List API（AWSAmplifyGen3。版 2026-12-01T03:29:17Z。FlatRate の plans に込みの量と超過の単価がある）
  gen3Prices: src(
    'https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AWSAmplifyGen3/current/index.json',
  ),
  gen3Pricing: src('https://aws.amazon.com/amplify/pricing/'),
  // 起きている間の最小が 0.5 BCU と書かれていることの出典（D-267・prd/11 §29）
  gen3PricingBcu: {
    url: 'https://aws.amazon.com/amplify/pricing/',
    retrievedAt: '2026-12-19',
  },
  gen3Plans: src(`${DOCS}/pricing.html`),
  gen3Quotas: src(`${DOCS}/quotas-chapter.html`),
  gen3Announce: src(
    'https://aws.amazon.com/about-aws/whats-new/2026/11/reintroducing-aws-amplify-for-web-apps/',
  ),
  gen3Faq: src('https://aws.amazon.com/amplify/faqs/'),
  gen3Ssr: src(`${DOCS}/ssr-supported-features.html`),
  gen3Next: src(`${DOCS}/ssr-amplify-support.html`),
  gen3Astro: src(`${DOCS}/astro-support.html`),
  gen3Caching: src(`${DOCS}/caching.html`),
  gen3Capacity: src(`${DOCS}/backend-capacity.html`),
  gen3Backups: src(`${DOCS}/backend-backups.html`),
  gen3DataApi: src(`${DOCS}/backend-data-api.html`),
  gen3Lambda: src(`${DOCS}/backend-lambda.html`),
  gen3Resilience: src(`${DOCS}/disaster-recovery-resiliency.html`),
  gen3RuntimeLogs: src(`${DOCS}/monitoring-runtime-logs.html`),
  gen3S3: src(`${DOCS}/integrations-amazon-s3.html`),
  gen3Compare: src(`${DOCS}/amplify-gen3-vs-amplify-hosting.html`),
} as const;

type Tier = {
  id: 'basic' | 'pro' | 'pro-plus';
  name: string;
  fee: number;
  cpuHours: number;
  memoryGbHours: number;
  requests: number;
  transferGb: number;
  bcuHours: number;
  storageGb: number;
  /** DB が自動で大きくなる上限（BCU）と、そのときの接続の上限。 */
  maxBcu: number;
  maxConnections: number;
  /** 1 つの DB の大きさの上限（GiB）。 */
  dbGiB: number;
};

const TIERS: readonly Tier[] = [
  {
    id: 'basic',
    name: 'Basic',
    fee: 0,
    cpuHours: 5,
    memoryGbHours: 400,
    requests: 1_000_000,
    transferGb: 100,
    // 1 つのバックエンドにつき 100（アカウントでは 2 つで 200）
    bcuHours: 100,
    storageGb: 1,
    maxBcu: 1,
    maxConnections: 150,
    dbGiB: 1,
  },
  {
    id: 'pro',
    name: 'Pro',
    fee: 20,
    cpuHours: 100,
    memoryGbHours: 1_000,
    requests: 1_000_000,
    transferGb: 1_000,
    bcuHours: 300,
    storageGb: 10,
    maxBcu: 4,
    maxConnections: 800,
    dbGiB: 10,
  },
  {
    id: 'pro-plus',
    name: 'Pro Plus',
    fee: 45,
    cpuHours: 150,
    memoryGbHours: 1_500,
    requests: 10_000_000,
    transferGb: 50_000,
    bcuHours: 600,
    storageGb: 20,
    maxBcu: 16,
    maxConnections: 1_956,
    dbGiB: 10,
  },
];

/** 超過の単価（Price List API。料金ページは丸めて $0.016 / GB 時間・$0.12 / vCPU 時間と書く）。 */
const OVERAGE = {
  memoryGbHour: 0.0000044 * 3600,
  cpuHour: 0.0000332333 * 3600,
  bcuHour: 0.1,
  storageGbMonth: 0.125,
} as const;

/** 1 GiB を SI の GB に直す（制限は GiB で書かれている）。 */
const GIB = 1.073741824;

const n = (v: number) => v.toLocaleString('en-US');
/** 大きな数を「万」で書く（前提の文）。 */
const man = (v: number) => `${n(v / 10_000)} 万`;

const poolId = (t: Tier, what: string) => `gen3-${t.id}-${what}`;

/** 配信（転送・リクエスト）の込みを超えたときの、文書の食い違いの扱い（D-10）。 */
const DELIVERY_INTERPRETATION = {
  adopted:
    '文書の「Pricing and spend limits」の読み（その月に 3 倍を超えるか、超えた月が 3 回続くとサイトの配信が止まる）を採りました。止まるまでは請求も速さも変わらないとみなします',
  rejected: [
    {
      reading:
        '料金ページの読み（込みは Pro・Pro Plus では硬い上限でなく、超えた状態が数か月続くと読み込みが少し遅くなることがあるだけ）',
      reason:
        '同じ日に取得した料金ページと文書で食い違っています。止まる条件と回数を具体的に書いている文書の側（厳しいほう）で見ます',
    },
  ],
};

const deliveryPool = (t: Tier, what: 'requests' | 'transfer'): PoolInput => {
  const quantity = what === 'requests' ? t.requests : t.transferGb;
  const label =
    what === 'requests'
      ? `CDN のリクエストは月 ${man(t.requests)}`
      : `転送は月 ${n(t.transferGb)} GB`;
  return {
    id: poolId(t, what),
    quantity,
    unit: what === 'requests' ? 'request' : 'gb',
    period: 'month',
    scope: 'account',
    premise:
      t.id === 'basic'
        ? `Amplify Gen 3 Basic の ${label} までです。超えると次の月までサイトの配信が止まります（請求は出ません）`
        : `Amplify Gen 3 ${t.name} の ${label} まで込みです。超えても請求は増えませんが、超えた月が 3 回続くと配信が止まります（${t.id === 'pro' ? 'Pro Plus に替えると続きます' : '今選べる最上位のプランです。Enterprise は準備中で、これより多く要るときは止まる前に AWS Support へ相談します'}）`,
    ...(t.id === 'basic'
      ? {}
      : {
          stopBeyond: {
            multiple: 3,
            sustainedMonths: 3,
            label: what === 'requests' ? 'CDN のリクエスト' : '転送',
            premise: `Amplify Gen 3 ${t.name} は、${what === 'requests' ? 'CDN のリクエスト' : '転送'}がその月にプランの枠の 3 倍（${what === 'requests' ? man(quantity * 3) : `${n(quantity * 3)} GB`}）を超えると、その月の配信が止まります`,
          },
        }),
    sourceIds: ['gen3Plans', 'gen3Pricing', 'gen3Prices'],
  };
};

export const AMPLIFY_GEN3_POOLS: readonly PoolInput[] = TIERS.flatMap(
  (t): PoolInput[] => {
    const plan = `Amplify Gen 3 ${t.name}`;
    const over =
      t.id === 'basic'
        ? '使い切ると次の月まで止まります'
        : '使い切ると、超過の課金がオフ（既定）なら止まり、オンなら超えた分を払います';
    return [
      {
        id: poolId(t, 'cpu'),
        quantity: t.cpuHours,
        unit: 'cpu-hour',
        period: 'month',
        scope: 'account',
        premise: `${plan} の CPU は月 ${t.cpuHours} vCPU 時間までです（サーバーでの描画・画像の最適化・ビルドで共有）。${over}`,
        sourceIds: ['gen3Plans', 'gen3Pricing', 'gen3Prices'],
      },
      {
        id: poolId(t, 'memory'),
        quantity: t.memoryGbHours,
        unit: 'gb-hour',
        period: 'month',
        scope: 'account',
        premise: `${plan} のメモリは月 ${n(t.memoryGbHours)} GB 時間までです（コードが動いている間。ビルドと共有）。${over}`,
        sourceIds: ['gen3Plans', 'gen3Pricing', 'gen3Prices'],
      },
      deliveryPool(t, 'requests'),
      deliveryPool(t, 'transfer'),
      {
        id: poolId(t, 'bcu'),
        quantity: t.bcuHours,
        unit: 'hour',
        period: 'month',
        scope: 'account',
        premise: `${plan} のバックエンド（DB・Data API・認証）は月 ${t.bcuHours} BCU 時間までです。${
          t.id === 'basic'
            ? '使い切ると次の月までバックエンドが止まります'
            : '使い切ると、超過の課金がオフ（既定）ならバックエンドが止まり（再開は手で行う）、オンなら 1 BCU 時間 $0.10 です'
        }`,
        sourceIds: ['gen3Plans', 'gen3Pricing', 'gen3Prices', 'gen3Capacity'],
      },
      {
        id: poolId(t, 'storage'),
        quantity: t.storageGb,
        unit: 'gb-month',
        period: 'month',
        scope: 'account',
        ...(t.id === 'basic'
          ? {}
          : {
              premise: `${plan} の DB の保存は ${t.storageGb} GB 月まで込みです（超えた分は、超過の課金をオンにしていれば 1 GB 月 $0.125）`,
            }),
        sourceIds: ['gen3Plans', 'gen3Pricing', 'gen3Prices'],
      },
    ];
  },
);

/**
 * 込みのある従量のメーター。Basic は超えると止まる。Pro・Pro Plus は、超過の課金がオン（id そのまま）と
 * オフ（-capped。公式の既定）の 2 つを持ち、部品「プランの枠を超えたとき」で選ぶ。
 */
function metered(
  t: Tier,
  m: Pick<MeterInput, 'id' | 'label' | 'resource' | 'unit'> & {
    pool: string;
    price: number;
    sourceIds: string[];
  },
): MeterInput[] {
  const { pool, price, ...rest } = m;
  const block: MeterInput = {
    ...rest,
    allowancePool: poolId(t, pool),
    onExceed: 'block',
    pricing: { model: 'flat', per: 1, unitPrice: 0 },
  };
  if (t.id === 'basic') return [{ ...block, id: `${m.id}-capped` }];
  return [
    {
      ...rest,
      allowancePool: poolId(t, pool),
      pricing: { model: 'flat', per: 1, unitPrice: price },
    },
    { ...block, id: `${m.id}-capped` },
  ];
}

const delivery = (
  t: Tier,
  what: 'requests' | 'transfer',
  label: string,
): MeterInput => ({
  id: what === 'requests' ? 'cdn-requests' : 'data-transfer',
  label,
  resource: what === 'requests' ? 'requests' : 'egress-gb',
  unit: what === 'requests' ? 'request' : 'gb',
  allowancePool: poolId(t, what),
  onExceed: t.id === 'basic' ? 'block' : 'adjust',
  ...(t.id === 'basic' ? {} : { interpretation: DELIVERY_INTERPRETATION }),
  pricing: { model: 'flat', per: 1, unitPrice: 0 },
  sourceIds: ['gen3Plans', 'gen3Pricing', 'gen3Prices'],
});

const COMMON = {
  members: {
    pricing: 'included' as const,
    premise:
      'Amplify Gen 3 はどのプランもメンバーごとの料金がありません（1 つのプランをチーム全員で使う）',
    sourceIds: ['gen3Pricing'],
  },
  uptimeSla: {
    status: 'not-stated' as const,
    premise:
      'Amplify Gen 3 の料金ページ・文書に稼働率の SLA の記載はありません（このゲームでは SLA の要件を満たせない扱い）',
    sourceIds: ['gen3Pricing', 'gen3Plans'],
  },
};

function gen3Plan(t: Tier, cloudwatchLogs: MeterInput): PlanInput {
  return {
    ...COMMON,
    id: `amplify-gen3-${t.id}`,
    service: 'amplify-gen3',
    name: `Amplify Gen 3 ${t.name}`,
    baseFee: {
      label: `定額料金（Amplify Gen 3: ${t.name}）`,
      amount: t.fee,
      per: 'month',
      scope: 'account',
    },
    sourceIds: ['gen3Pricing', 'gen3Plans', 'gen3Prices', 'gen3Announce'],
    notes: [
      'ホスティング・DB・Data API・認証・WAF（既定の規則）が 1 つの月額に入ります。つないだ S3・Aurora DSQL・CloudWatch Logs・Route 53 は別に払います',
      'プランの枠は全リージョンの合計で、毎月 1 日に戻ります（繰り越しなし）。有料のプランの最初の月の日割りは数えていません（満額で数える）',
      '環境（preview など）とブランチの DB が使う分は数えていません（本番の 1 つだけ）',
      'ビルドのマシンの大きさは公式に記載が無く、CPU は 2 vCPU と仮定して数え、メモリは数えていません（仮定）',
      ...(t.id === 'basic'
        ? [
            '1 つの AWS Organization で Basic は 10 まで・アプリは 25 まで・同時のデプロイは 1 つまで',
          ]
        : [
            '超過の課金をオンにしたときの上限の額は自分で決められます（月 $300 まで）。上限の額に当たって止まる分は計算していません',
          ]),
      'PostgreSQL 17（Aurora の上）。スーパーユーザーは使えず、リアルタイムの購読はありません',
      `DB の大きさは自動で ${t.maxBcu} BCU まで増やせます（新しいバックエンドの既定の上限は 1 BCU）`,
      ...(t.id === 'basic'
        ? ['Basic のバックエンドは 7 日使われないと止まり、手で再開します']
        : []),
    ],
    limits: [
      {
        id: 'compute-timeout',
        measure: 'wall-ms-per-request',
        value: 60_000,
        unit: 'ms',
        scope: 'request',
        onExceed: 'block',
        premise:
          'Amplify Gen 3 のサーバーの処理は 1 回 60 秒までです（メモリは 2,048 MB まで。どちらも上げられない）',
        sourceIds: ['gen3Quotas'],
      },
      {
        id: 'db-size',
        measure: 'storage-gb',
        value: t.dbGiB * GIB,
        unit: 'gb',
        scope: 'node',
        onExceed: 'block',
        premise: `Amplify Gen 3 ${t.name} の DB は 1 つ ${t.dbGiB} GiB までです。届くとバックエンドが止まります${t.id === 'basic' ? '（有料のプランは 10 GiB まで）' : '（どのプランでもこれより大きくできない）'}`,
        sourceIds: ['gen3Plans', 'gen3Quotas'],
      },
      {
        id: 'db-connections',
        measure: 'peak-concurrency',
        value: t.maxConnections,
        unit: 'count',
        scope: 'node',
        onExceed: 'block',
        premise: `Amplify Gen 3 ${t.name} の DB への接続は ${n(t.maxConnections)} までです（DB の上限を ${t.maxBcu} BCU にしたとき。既定の 1 BCU では 150）`,
        sourceIds: ['gen3Quotas'],
      },
    ],
    facts: [
      {
        id: 'bcu',
        premise:
          'Amplify Gen 3 のバックエンドは BCU 時間（1 BCU は約 2 GiB のメモリと CPU）で数えます。DB・Data API・認証を合わせた量で、負荷に合わせて増減し、5 分使われないと眠って数えなくなります（次の要求で数秒で起きる）',
        interpretation: {
          adopted:
            '起きている間は公式の最小の 0.5 BCU とみなし、負荷で大きくなる分は計算しません。起きている割合は DB に届く件数の到着率から出します（Aurora の 0 ACU・Neon と同じ式）',
          rejected: [
            {
              reading: '起きている間は上限（既定の 1 BCU）ぶんを数える',
              reason:
                '料金ページは、起きている間の最小は 0.5 BCU で、負荷に合わせて上限まで増えると書いています（1 BCU なら BCU 時間は 2 倍）',
            },
          ],
        },
        sourceIds: [
          'gen3PricingBcu',
          'gen3Plans',
          'gen3Capacity',
          'gen3Resilience',
        ],
      },
      {
        id: 'no-realtime',
        premise:
          'Amplify Gen 3 の Data API にリアルタイムの購読と GraphQL はありません（変化を見せるにはポーリングします）',
        sourceIds: ['gen3DataApi'],
      },
      {
        id: 'next-versions',
        premise:
          'Amplify Gen 3 が扱う Next.js は 15.5.15 以降です（16.2 以降を推奨）。SSR・ISR・On-demand revalidation・ストリーミング・画像の最適化に対応します（Edge ランタイムのルートは非対応）',
        sourceIds: ['gen3Next', 'gen3Ssr', 'gen3Compare'],
      },
      {
        id: 'isr',
        premise:
          'Amplify Gen 3 の ISR は各地の CDN のキャッシュから返し、期限が来たページを裏で作り直します。revalidateTag・revalidatePath で取り直せます（届くまで数秒かかることがある）。SSR の応答は Cache-Control の s-maxage に従ってキャッシュします',
        sourceIds: ['gen3Next', 'gen3Caching', 'gen3Ssr'],
      },
      {
        id: 'astro-cache',
        premise:
          'Amplify Gen 3 の Astro のキャッシュ（ISR と取り直し）は Astro 7 以降です。cache.invalidate でタグ・パスごと消せます（消した後の閲覧は描き終わるのを待つ）',
        sourceIds: ['gen3Astro', 'gen3Ssr'],
      },
      {
        id: 'compute-memory',
        premise:
          'Amplify Gen 3 のメモリの量は「コードが動いている間に使うメモリ（GB 時間）」です。割り当ての大きさの決め方と 1 インスタンスの同時の処理数は公式に記載がありません',
        interpretation: {
          adopted:
            '1 回の実行に上限の 2 GB を割り当て、1 インスタンスが同時に 1 件だけ処理するとみなします（高めの側）',
          rejected: [
            {
              reading: '実際に使ったメモリだけを数える・複数の処理で分け合う',
              reason:
                '文書の言い方からはそうも読めますが、量の決め方が書かれていないので高めに見ます',
            },
          ],
        },
        sourceIds: ['gen3Plans', 'gen3Quotas'],
      },
      {
        id: 'image-compute',
        premise:
          'Amplify Gen 3 の画像の最適化は、変換の回数の料金ではなく、サーバーの処理と同じ CPU・メモリの枠を使います',
        sourceIds: ['gen3Plans'],
      },
      {
        id: 'data-transfer-scope',
        premise:
          'Amplify Gen 3 の転送の枠は、インターネットへ出る分に加え、バックエンドの DB が送り出す分・AWS の中で送る分も数えます（受け取る分は無料）',
        sourceIds: ['gen3Plans'],
      },
      {
        id: 'spa-backend',
        premise:
          'Amplify Gen 3 の SPA は、ブラウザが Data API（PostgREST 互換）で DB を直接読み書きし、行ごとの権限（RLS）で守ります。サーバーの処理が要るもの（署名つきの URL など）は自分の Lambda をつなぎます',
        sourceIds: ['gen3DataApi', 'gen3Lambda', 'gen3S3'],
      },
    ],
    meters: [
      delivery(
        t,
        'requests',
        'CDN のリクエスト（Amplify Gen 3: CDN requests）',
      ),
      delivery(t, 'transfer', '転送（Amplify Gen 3: data transfer）'),
      ...metered(t, {
        id: 'active-cpu',
        label: '計算の CPU（Amplify Gen 3: active CPU）',
        resource: 'cpu-ms',
        unit: 'cpu-hour',
        pool: 'cpu',
        price: OVERAGE.cpuHour,
        sourceIds: ['gen3Prices', 'gen3Plans'],
      }),
      ...metered(t, {
        id: 'build-cpu',
        label: 'ビルドの CPU（Amplify Gen 3: active CPU）',
        resource: 'build-minutes',
        unit: 'cpu-hour',
        pool: 'cpu',
        price: OVERAGE.cpuHour,
        sourceIds: ['gen3Prices', 'gen3Plans'],
      }),
      ...metered(t, {
        id: 'compute-memory',
        label: '計算のメモリ（Amplify Gen 3: compute memory）',
        resource: 'memory-gb-hours',
        unit: 'gb-hour',
        pool: 'memory',
        price: OVERAGE.memoryGbHour,
        sourceIds: ['gen3Prices', 'gen3Plans'],
      }),
      ...metered(t, {
        id: 'bcu',
        label: 'バックエンドの計算（Amplify Gen 3: BCU-hours）',
        resource: 'instance-hours',
        unit: 'hour',
        pool: 'bcu',
        price: OVERAGE.bcuHour,
        sourceIds: ['gen3Prices', 'gen3Plans'],
      }),
      // 保存も超過の課金がオフ（既定）なら払わない（Basic は 1 GiB で止まるので、込みを超える量は出ない）
      ...metered(t, {
        id: 'storage',
        label: 'DB の保存（Amplify Gen 3: database storage）',
        resource: 'storage-gb-month',
        unit: 'gb-month',
        pool: 'storage',
        price: OVERAGE.storageGbMonth,
        sourceIds: ['gen3Prices', 'gen3Plans'],
      }),
      {
        ...cloudwatchLogs,
        label: 'ログの取り込み（CloudWatch Logs: Amplify の runtime logs）',
        premise:
          'Amplify Gen 3 はサーバーの処理のログを全件、自分のアカウントの CloudWatch Logs に送ります（止められない）。プランの月額の外で、取り込みは $0.76 / GB です（東京・Standard）。保持は既定で無期限です',
        sourceIds: ['cloudwatchPrices', 'gen3RuntimeLogs', 'gen3Plans'],
      },
    ],
  };
}

/** AWS の料金データに足す Amplify Gen 3 のプラン。logs は CloudWatch Logs の取り込みのメーター（AWS の他のプランと同じ）。 */
export const amplifyGen3Plans = (logs: MeterInput): PlanInput[] =>
  TIERS.map((t) => gen3Plan(t, logs));
