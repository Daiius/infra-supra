// AWS の Lambda Web Functions の構成（D-259・prd/11 §28）。CloudFront の後ろに Web Functions（普通の HTTP サーバー）を置く。
// Next.js（standalone）・Astro（@astrojs/node）はサーバーごと、SPA・静的書き出しは S3 から静的に配って API だけを載せる。
// 料金は providers/aws.ts の lambda-web。DB・CloudFront の料金のプラン・画像の部品は AWS の構成（stacks/aws.ts）と共有する。
// ノードの id は cf・web・s3 と DB。SPA と Astro の形もここで直接組む（index.ts の asSpa・asAstro は通さない。Google Cloud と同じ）。
import type { ArchitectureInput, RequestClass } from 'estimator';
import { browserCallsApi, type FrameworkId } from '../frameworks/index.ts';
import {
  AWS_COMPONENTS,
  bill,
  cloudfront,
  dbNode,
  IMAGE_CDN_HIT_RATE,
  s3,
} from './aws.ts';
import type { Choices, ComponentOption, StackDef } from './index.ts';

type ArchNodeIn = ArchitectureInput['nodes'][number];

const PLATFORM = 'aws-lambda-web' as const;

export const LAMBDA_WEB_STACK_DEFS: readonly StackDef[] = [
  {
    id: 'aws-lambda-web',
    platform: PLATFORM,
    plan: 'pay-as-you-go',
    name: 'AWS（Lambda Web Functions）',
    // コンテナではないが、CloudFront・S3 とつなぐ分の小さな維持がかかる（Cloud Run と同じ扱い。ゲーム上の仮定）
    containerized: true,
  },
];

export const LAMBDA_WEB_DEFAULT_CHOICES: Choices = {
  isrCache: 'default',
  images: 'resize',
  db: 'dynamodb',
  cdnPlan: 'payg',
};

/** 1 つの環境の vCPU（公式。変えられない）。 */
export const LAMBDA_WEB_VCPU = 2;
/** 1 つの環境が同時に処理する件数の上限（公式の既定。1〜128）。 */
export const LAMBDA_WEB_CONCURRENCY = 64;
/**
 * 1 つの環境が使うメモリ（GB。課金は割り当て（2 GB）でなく使った量）。公式の料金の例の値に合わせた仮定:
 * SSR のアプリ 500 MB・DB を待つ API 300 MB。
 */
export const LAMBDA_WEB_SSR_MEMORY_GB = 0.5;
export const LAMBDA_WEB_API_MEMORY_GB = 0.3;
/** 仕事の無い環境が残る秒数（仮定。公式に記載なし。Cloud Run の 15 分と同じ）。 */
export const LAMBDA_WEB_IDLE_KEEP_SECONDS = 900;
/** next/image・sharp の 1 回の変換の時間（ms。仮定。Cloud Run・OpenNext と同じ値）。 */
const IMAGE_TRANSFORM_MS = 150;

const WEB_REFS = [
  'fact:aws:lambda-web:active-cpu',
  'fact:aws:lambda-web:resident-memory',
];

/** AWS の構成と同じ部品（DB・CDN の料金のプラン・縮める / しない画像・SPA の部品）。 */
const SHARED = AWS_COMPONENTS.filter(
  (c) =>
    c.slot === 'db' ||
    c.slot === 'cdnPlan' ||
    c.slot === 'ogp' ||
    (c.slot === 'apiCache' && c.id === 'none') ||
    (c.slot === 'images' && c.id !== 'default'),
).map((c): ComponentOption => ({
  ...c,
  platform: PLATFORM,
  // Amplify の前段に使うときの注記は、この構成には当たらない
  note: c.note.replace('。Amplify の前段に使う構成は公式に未確認です', ''),
  ...(c.slot === 'db' && (c.id === 'rds' || c.id.startsWith('aurora'))
    ? {
        premiseRefs: [...c.premiseRefs, 'fact:aws:lambda-web:vpc-connector'],
      }
    : {}),
}));

export const LAMBDA_WEB_COMPONENTS: readonly ComponentOption[] = [
  {
    id: 'default',
    slot: 'isrCache',
    frameworks: ['nextjs'],
    platform: PLATFORM,
    label: 'CloudFront（s-maxage）+ 環境ごとのキャッシュ',
    note: 'ISR のページは CloudFront が s-maxage の間だけ返し、外れると Web Functions の Next.js が自分の環境のキャッシュから返して、期限が来たら作り直します。キャッシュは環境ごとで共有されません。On-demand revalidation は受けた環境にしか効かず、CloudFront には届きません',
    premiseRefs: ['fact:aws:lambda-web:local-cache'],
    onDemandIsr: { ok: false, fact: 'aws:lambda-web:local-cache' },
  },
  {
    id: 'none',
    slot: 'isrCache',
    frameworks: ['nextjs'],
    platform: PLATFORM,
    label: 'キャッシュしない（毎回 SSR）',
    note: '記事の閲覧が毎回 Web Functions まで届き、使った CPU とリクエストの分だけ増えます（DB を待つ間の CPU はかからない）。記事は常に最新です',
    premiseRefs: WEB_REFS,
    onDemandIsr: { ok: true, fact: 'aws:lambda-web:local-cache' },
  },
  {
    id: 'default',
    slot: 'images',
    frameworks: ['nextjs', 'astro'],
    platform: PLATFORM,
    label: 'Web Functions で変換（next/image・sharp）',
    note: '画像の最適化がアプリのサーバーの中で動き、S3 の原本から変換して CloudFront にキャッシュさせます（外れた分だけ CPU を 1 回 150 ms 使うと仮定）',
    premiseRefs: WEB_REFS,
  },
  {
    id: 'cdn',
    slot: 'apiCache',
    platform: PLATFORM,
    frameworks: ['vite-spa'],
    label: 'CloudFront のキャッシュ（s-maxage）',
    note: '記事の中身の API の応答を CloudFront が返し、Web Functions と DB に届く件数が減ります（CloudFront のリクエストと転送は残る）',
    premiseRefs: ['pool:aws:cloudfront:cloudfront-free-requests'],
  },
  ...(
    [
      [
        'nextjs',
        'Next.js のサーバー（Web Functions）が同じ AWS の DB を直接読みます。API を別に立てません',
      ],
      [
        'astro',
        'Astro のサーバー（Web Functions）が同じ AWS の DB を直接読みます。API を別に立てません',
      ],
      [
        'vite-spa',
        'CloudFront が同じドメインの /api を Web Functions に渡し、DB を読みます。API Gateway は要りません',
      ],
      [
        'nextjs-export',
        'CloudFront が同じドメインの /api を Web Functions に渡し、DB を読みます。ブラウザ（Client Component）から呼びます。API Gateway は要りません',
      ],
    ] as const
  ).map(([framework, note]): ComponentOption => ({
    id: 'same',
    slot: 'api',
    platform: PLATFORM,
    frameworks: [framework],
    label: '同じ事業者（同居）',
    note,
    premiseRefs: ['fact:aws:lambda-web:front-cloudfront'],
  })),
  ...SHARED,
];

/** Lambda Web Functions の構成を部品の選択から組み立てる。 */
export function composeLambdaWeb(
  choices: Choices,
  standby: Choices,
  opts: { framework: FrameworkId; apiCache: string },
): ArchitectureInput {
  const spa = browserCallsApi(opts.framework);
  const nextExport = opts.framework === 'nextjs-export';
  const astro = opts.framework === 'astro';
  const isr = !spa && (astro || choices.isrCache !== 'none');
  const optimize = !spa && choices.images === 'default';
  const db = dbNode(choices.db);
  const standbyDb =
    standby.db !== undefined && standby.db !== choices.db
      ? [dbNode(standby.db)]
      : [];
  // VPC の中の DB（RDS・Aurora）は egress network connector でつなぐ
  const inVpc = db.config.kind === 'managed-db';
  const nodes: ArchNodeIn[] = [
    // 1 つの CloudFront がすべてを受ける（静的・画像は S3、動的は Web Functions へ）
    cloudfront(
      choices,
      { asset: 1, 'document-static': 1, 'image-read': IMAGE_CDN_HIT_RATE },
      [
        ...(isr ? (['document-isr'] as const) : []),
        ...(spa && opts.apiCache === 'cdn' ? (['api-content'] as const) : []),
      ],
    ),
    {
      id: 'web',
      role: 'compute',
      label: `Lambda Web Functions（${spa ? 'API' : astro ? 'Astro' : 'Next.js'}）`,
      config: {
        kind: 'container',
        vcpu: LAMBDA_WEB_VCPU,
        memoryGB: spa ? LAMBDA_WEB_API_MEMORY_GB : LAMBDA_WEB_SSR_MEMORY_GB,
        concurrency: LAMBDA_WEB_CONCURRENCY,
        idleKeepSeconds: LAMBDA_WEB_IDLE_KEEP_SECONDS,
        memoryWhileIdle: true,
        // ISR の作り直しと画像の変換は、閲覧のリクエストの中（裏）で走る。リクエストの件数には数えない
        backgroundClasses: ['isr-revalidate', 'image-transform'],
        ...(optimize
          ? {
              classCpuMs: {
                'image-read': IMAGE_TRANSFORM_MS,
                'image-transform': 0,
              },
            }
          : {}),
      },
      facts: [
        'active-cpu',
        'resident-memory',
        'node-only',
        'front-cloudfront',
        ...(isr && !astro ? ['local-cache'] : []),
        ...(inVpc ? ['vpc-connector'] : []),
      ],
      billing: bill('lambda-web', {
        invocations: 'requests',
        'cpu-ms': 'cpu',
        'memory-gb-hours': 'memory',
      }),
    },
    s3,
    db,
    ...standbyDb,
  ];
  const api = ['cf', 'web', db.id];
  const images: Partial<Record<RequestClass, string[]>> = {
    'image-read': optimize ? ['cf', 'web', 's3'] : ['cf', 's3'],
    'image-write': ['web', 's3'],
    ...(optimize ? { 'image-transform': ['web'] } : {}),
  };
  const routes: Partial<Record<RequestClass, string[]>> = {
    'document-static': ['cf'],
    asset: ['cf'],
    api,
    ...(spa
      ? { 'api-content': api }
      : {
          'document-ssr': api,
          ...(isr
            ? {
                'document-isr': ['cf', 'web'],
                'isr-revalidate': ['web', db.id],
              }
            : {}),
        }),
    ...images,
  };
  const base = LAMBDA_WEB_STACK_DEFS[0]!;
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
