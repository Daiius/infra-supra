// Amplify Gen 3 の構成（D-256・prd/11 §27）。ホスティングと DB（PostgreSQL）・Data API・認証が 1 つの定額のプランに入る。
// Next.js・Astro は Amplify のアダプターで SSR・ISR を載せ、SPA・静的書き出しは CDN + Data API（ブラウザが DB を直接読む）。
// 料金は providers/amplify-gen3.ts。従量の Amplify Hosting（stacks/aws.ts）とは別の土台にする（料金の形も部品も違う）。
import type { ArchitectureInput, RequestClass } from 'estimator';
import {
  browserCallsApi,
  rebuildsStaticPages,
  type FrameworkId,
} from '../frameworks/index.ts';
import {
  AURORA_MIN_ACU,
  AURORA_PAUSE_SECONDS,
  AWS_COMPONENTS,
  bill,
  cloudfront,
  COMPUTE_MEMORY_GB,
  dbNode,
  IMAGE_CDN_HIT_RATE,
} from './aws.ts';
import type { Choices, ComponentOption, StackDef } from './index.ts';
import { IMAGE_TRANSFORM_MS } from './opennext.ts';

type ArchNodeIn = ArchitectureInput['nodes'][number];
type Gen3Plan = 'basic' | 'pro' | 'pro-plus';

const PLATFORM = 'aws-amplify-gen3' as const;

export const AMPLIFY_GEN3_STACK_DEFS: readonly StackDef[] = [
  {
    id: 'amplify-gen3-basic',
    platform: PLATFORM,
    plan: 'basic',
    name: 'Amplify Gen 3 Basic（東京）',
  },
  {
    id: 'amplify-gen3-pro',
    platform: PLATFORM,
    plan: 'pro',
    name: 'Amplify Gen 3 Pro（東京）',
  },
  {
    id: 'amplify-gen3-pro-plus',
    platform: PLATFORM,
    plan: 'pro-plus',
    name: 'Amplify Gen 3 Pro Plus（東京）',
  },
];

export const AMPLIFY_GEN3_DEFAULT_CHOICES: Choices = {
  isrCache: 'default',
  images: 'resize',
  db: 'amplify',
  // 公式の既定はオフ（込みを使い切ると止まる）
  overage: 'off',
};

/** 関数のメモリ（GB）。公式の 1 回の実行の上限（割り当ての決め方は記載なし。高めの側）。 */
const FUNCTION_MEMORY_GB = 2;
/** バックエンドが起きている間の BCU（仮定。土台の Aurora Serverless v2 の最小と同じ）。 */
export const AMPLIFY_GEN3_BCU = AURORA_MIN_ACU;
/** ビルドのマシンの vCPU（仮定。公式に記載なし）。 */
const BUILD_CPUS = 2;

/** Data API のノードの id（SPA のブラウザが呼ぶ口。解析の置き場が使う）。 */
export const AMPLIFY_GEN3_DATA_API = 'data-api';

const poolRefs = (what: readonly string[]) =>
  (['basic', 'pro', 'pro-plus'] as const).flatMap((p) =>
    what.map((w) => `pool:aws:amplify-gen3-${p}:gen3-${p}-${w}`),
  );

/** AWS の構成と共有する部品（S3 + CloudFront で配る画像・SPA の「なし」）。 */
const SHARED = AWS_COMPONENTS.filter(
  (c) =>
    (c.slot === 'images' && (c.id === 'none' || c.id === 'resize')) ||
    c.slot === 'ogp' ||
    (c.slot === 'apiCache' && c.id === 'none'),
).map((c): ComponentOption => ({ ...c, platform: PLATFORM }));

export const AMPLIFY_GEN3_COMPONENTS: readonly ComponentOption[] = [
  {
    id: 'default',
    slot: 'isrCache',
    frameworks: ['nextjs'],
    platform: PLATFORM,
    label: 'ISR（Amplify の CDN のキャッシュ）',
    note: 'ISR のページは各地の CDN が返し、期限が来たページは裏で作り直します。On-demand revalidation（パス・タグ）にも対応します（従量の Amplify Hosting は非対応）',
    premiseRefs: ['fact:aws:amplify-gen3-pro:isr'],
    onDemandIsr: { ok: true, fact: 'aws:amplify-gen3-pro:isr' },
  },
  {
    id: 'none',
    slot: 'isrCache',
    frameworks: ['nextjs'],
    platform: PLATFORM,
    label: 'キャッシュしない（毎回 SSR）',
    note: '記事の閲覧が毎回関数と DB まで届き、CPU・メモリ・BCU の枠を使います。記事は常に最新です',
    premiseRefs: poolRefs(['cpu', 'memory', 'bcu']),
    onDemandIsr: { ok: true, fact: 'aws:amplify-gen3-pro:isr' },
  },
  {
    id: 'default',
    slot: 'images',
    // SPA・静的書き出しには Amplify の画像の最適化が無い（アダプターの機能）
    frameworks: ['nextjs', 'astro'],
    platform: PLATFORM,
    label: 'Amplify の画像の最適化',
    note: 'next/image・astro:assets の変換を Amplify が行います。変換の回数の料金は無く、CPU・メモリの枠を使います（1 回 150 ms と仮定）。原本は S3 に置き、S3 の料金は別にかかります',
    premiseRefs: [
      'fact:aws:amplify-gen3-pro:image-compute',
      ...poolRefs(['cpu', 'memory']),
    ],
  },
  {
    id: 'amplify',
    slot: 'db',
    platform: PLATFORM,
    label: 'Amplify のバックエンド（PostgreSQL）',
    note: 'プランに込みのサーバーレスの PostgreSQL です。5 分使われないと眠ります。DB は 1 つ 10 GiB（Basic は 1 GiB）までで、届くと止まります',
    premiseRefs: [
      ...poolRefs(['bcu']),
      'limit:aws:amplify-gen3-basic:db-size',
      'limit:aws:amplify-gen3-pro:db-size',
      'limit:aws:amplify-gen3-pro-plus:db-size',
    ],
  },
  {
    id: 'dsql',
    slot: 'db',
    // サーバーの処理から使う（ブラウザから呼ぶ Data API の先は Amplify のバックエンドだけ）
    frameworks: ['nextjs', 'astro'],
    platform: PLATFORM,
    label: 'Aurora DSQL（Amplify の連携）',
    note: 'Amplify の公式の連携でつなぐ分散 SQL です。プランの BCU と 10 GiB の上限を使わない代わりに、処理の量（DPU）と保存を別に払います。月 10 万 DPU と 1 GB は無料です。1 件あたりの DPU は仮定です。PostgreSQL の一部の機能がありません',
    premiseRefs: [
      'fact:aws:aurora-dsql:dpu',
      'fact:aws:aurora-dsql:compat',
      'pool:aws:aurora-dsql:dsql-free-dpu',
    ],
  },
  {
    id: 'off',
    slot: 'overage',
    platform: PLATFORM,
    label: '止める（公式の既定）',
    note: 'CPU・メモリ・BCU の枠を使い切ると、その月はサーバーの処理や DB が止まります。月額より多く払うことはありません。バックエンドは枠が戻っても自分では動き出さず、手で再開します',
    premiseRefs: poolRefs(['cpu', 'memory', 'bcu']),
  },
  {
    id: 'on',
    slot: 'overage',
    platform: PLATFORM,
    label: '超えた分を払う（超過の課金をオン）',
    note: 'プランの枠を超えた分を払って動かし続けます（CPU $0.12 / vCPU 時間・メモリ $0.0158 / GB 時間・BCU $0.10 / 時間・DB の保存 $0.125 / GB 月）。配信（リクエスト・転送）には超過の課金が無く、枠を大きく超えるか超え続けると止まります',
    premiseRefs: poolRefs(['cpu', 'memory', 'bcu', 'storage']),
  },
  ...(
    [
      [
        'nextjs',
        'Next.js のサーバー（Amplify の関数）が同じ構成の DB を直接読みます。API を別に立てません',
      ],
      [
        'astro',
        'Astro のサーバー（Amplify のアダプター）が同じ構成の DB を直接読みます。API を別に立てません',
      ],
      [
        'vite-spa',
        'ブラウザが Data API（PostgREST 互換）で DB を読み書きします。API のサーバーは立てず、行ごとの権限（RLS）で守ります。Data API の計算は BCU に入ります',
      ],
      [
        'nextjs-export',
        'ブラウザ（Client Component）が Data API（PostgREST 互換）で DB を読み書きします。API のサーバーは立てず、行ごとの権限（RLS）で守ります',
      ],
    ] as const
  ).map(([framework, note]): ComponentOption => ({
    id: 'same',
    slot: 'api',
    platform: PLATFORM,
    frameworks: [framework],
    label: browserCallsApi(framework)
      ? 'Data API（同居）'
      : '同じ事業者（同居）',
    note,
    premiseRefs: browserCallsApi(framework)
      ? ['fact:aws:amplify-gen3-pro:spa-backend']
      : [],
  })),
  ...SHARED,
];

/** Amplify Gen 3 の構成を部品の選択から組み立てる。 */
export function composeAmplifyGen3(
  plan: Gen3Plan,
  choices: Choices,
  standby: Choices,
  opts: { framework: FrameworkId; staticBuild?: boolean },
): ArchitectureInput {
  const spa = browserCallsApi(opts.framework);
  const astro = opts.framework === 'astro';
  const nextExport = opts.framework === 'nextjs-export';
  const isr = !spa && (astro || choices.isrCache !== 'none');
  const optimize = !spa && choices.images === 'default';
  // Basic は超えると必ず止まる。有料は部品「プランの枠を超えたとき」で選ぶ
  const capped = plan === 'basic' || choices.overage !== 'on';
  const meter = (id: string) => (capped ? `${id}-capped` : id);
  const amplify = (meters: Record<string, string>) =>
    bill(`amplify-gen3-${plan}`, meters);
  const compute = amplify({
    'cpu-ms': meter('active-cpu'),
    'memory-gb-hours': meter('compute-memory'),
  });
  const db = (choice: string | undefined): ArchNodeIn =>
    choice === 'dsql' && !spa
      ? dbNode('dsql')
      : {
          id: 'backend',
          role: 'sql-db',
          label: 'Amplify のバックエンド（PostgreSQL）',
          config: {
            kind: 'managed-db',
            capacityUnits: AMPLIFY_GEN3_BCU,
            pauseAfterIdleSeconds: AURORA_PAUSE_SECONDS,
          },
          facts: ['bcu', 'no-realtime'],
          billing: amplify({
            'instance-hours': meter('bcu'),
            'storage-gb-month': meter('storage'),
            // SPA は Data API のノードが応答の転送を数える
            ...(spa ? {} : { 'egress-gb': 'data-transfer' }),
          }),
        };
  const main = db(choices.db);
  const moving =
    standby.db !== undefined && standby.db !== choices.db
      ? [db(standby.db)].filter((x) => x.id !== main.id)
      : [];
  const nodes: ArchNodeIn[] = [
    {
      id: 'cdn',
      role: 'edge-cdn',
      label: 'Amplify の CDN',
      config: {
        kind: 'cdn',
        hitRate: {
          asset: 1,
          'document-static': 1,
          ...(optimize ? { 'image-read': IMAGE_CDN_HIT_RATE } : {}),
        },
        // ISR のページのヒット率は閲覧の密度 × 再検証の間隔から出す（D-37）
        ...(isr ? { ttlClasses: ['document-isr'] as RequestClass[] } : {}),
      },
      facts: ['data-transfer-scope'],
      billing: amplify({
        requests: 'cdn-requests',
        'egress-gb': 'data-transfer',
      }),
    },
    ...(spa
      ? ([
          {
            // 受けて DB へ渡すだけの口（計算は BCU に入る）。応答の転送だけを数える
            id: AMPLIFY_GEN3_DATA_API,
            role: 'compute',
            label: 'Amplify の Data API',
            config: { kind: 'cdn', hitRate: {} },
            billing: amplify({ 'egress-gb': 'data-transfer' }),
          },
          {
            id: 'upload-fn',
            role: 'compute',
            label: 'Lambda（画像の投稿の署名）',
            config: {
              kind: 'function',
              memoryGB: COMPUTE_MEMORY_GB,
              concurrency: 1,
            },
            billing: bill('lambda', {
              invocations: 'requests',
              'memory-gb-hours': 'compute',
            }),
          },
        ] as ArchNodeIn[])
      : ([
          {
            id: 'fn',
            role: 'compute',
            label: `Amplify の関数（${astro ? 'Astro' : 'Next.js'}）`,
            config: {
              kind: 'function',
              memoryGB: FUNCTION_MEMORY_GB,
              concurrency: 1,
            },
            facts: [
              'compute-memory',
              ...(astro
                ? ['astro-cache']
                : ['next-versions', ...(isr ? ['isr'] : [])]),
            ],
            billing: compute,
          },
        ] as ArchNodeIn[])),
    ...(optimize
      ? [
          {
            id: 'image-fn',
            role: 'image-transform',
            label: 'Amplify の画像の最適化',
            config: {
              kind: 'function',
              memoryGB: FUNCTION_MEMORY_GB,
              concurrency: 1,
              // CDN の外れた分ごとに変換する。一意な変換の数（image-transform）は別に数えない
              classCpuMs: {
                'image-read': IMAGE_TRANSFORM_MS,
                'image-transform': 0,
              },
              backgroundClasses: ['image-transform'],
            },
            facts: ['image-compute'],
            billing: compute,
          } as ArchNodeIn,
        ]
      : [cloudfront({}, { 'image-read': IMAGE_CDN_HIT_RATE })]),
    {
      id: 's3',
      role: 'object-store',
      label: 'S3（画像の原本）',
      config: { kind: 'object-storage' },
      billing: bill('s3-standard', {
        'storage-gb-month': 'storage',
        'object-writes': 'put-requests',
        'object-reads': 'get-requests',
        ...(optimize ? {} : { 'egress-gb': 'transfer-to-cloudfront' }),
      }),
    },
    main,
    ...moving,
    ...((opts.staticBuild ?? rebuildsStaticPages(opts.framework)) || nextExport
      ? [
          {
            id: 'build',
            label: 'Amplify のビルド（静的なページ）',
            config: { kind: 'ci-build', cpusPerBuild: BUILD_CPUS },
            billing: amplify({ 'build-minutes': meter('build-cpu') }),
          } as ArchNodeIn,
        ]
      : []),
  ];
  const images: Partial<Record<RequestClass, string[]>> = {
    'image-read': optimize ? ['cdn', 'image-fn', 's3'] : ['cf', 's3'],
    'image-write': [spa ? 'upload-fn' : 'fn', 's3'],
    ...(optimize ? { 'image-transform': ['image-fn'] } : {}),
  };
  const routes: Partial<Record<RequestClass, string[]>> = spa
    ? {
        'document-static': ['cdn'],
        asset: ['cdn'],
        api: [AMPLIFY_GEN3_DATA_API, main.id],
        'api-content': [AMPLIFY_GEN3_DATA_API, main.id],
        ...images,
      }
    : {
        'document-static': ['cdn'],
        asset: ['cdn'],
        'document-ssr': ['cdn', 'fn', main.id],
        ...(isr
          ? {
              'document-isr': ['cdn', 'fn'],
              'isr-revalidate': ['fn', main.id],
            }
          : {}),
        api: ['cdn', 'fn', main.id],
        ...images,
      };
  const base = AMPLIFY_GEN3_STACK_DEFS.find((d) => d.plan === plan)!;
  return {
    id: base.id,
    name: nextExport
      ? `${base.name}（Next.js の静的書き出し）`
      : spa
        ? `${base.name}（Vite の SPA）`
        : astro
          ? `${base.name}（Astro）`
          : base.name,
    nodes,
    routes,
  };
}
