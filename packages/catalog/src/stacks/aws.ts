// AWS の構成（prd/11 段 1・D-50）。Next.js は Amplify Hosting、Vite の SPA は S3 + CloudFront + Lambda（API Gateway の HTTP API）。
// 東京（ap-northeast-1）・常時無料だけ（AX-06）。料金は providers/aws.ts。
// index.ts とは型だけを共有し、値は読まない（index.ts がこのファイルを読み込んで登録するので、循環しても初期化の順に依らない）。
import { CROSS_DB, crossDbPlaceholder } from './cross-db.ts';
import type { ArchitectureInput, RequestClass } from 'estimator';
import type { Choices, ComponentOption, StackDef } from './index.ts';
import { bunnyCdnNode } from './bunny.ts';
import { DB_CPU_MS_PER_QUERY } from './db-load.ts';

type ArchNodeIn = ArchitectureInput['nodes'][number];

export const AWS_STACK_DEFS: readonly StackDef[] = [
  {
    id: 'aws-amplify',
    platform: 'aws',
    plan: 'pay-as-you-go',
    name: 'AWS（東京・従量課金）',
  },
];

/** 既定の選択（始める画面は未選択から始まるので、基準プレイと乗り換え先で使う）。画像は両方のフレームワークで選べる「投稿のときに縮める」。 */
export const AWS_DEFAULT_CHOICES: Choices = {
  isrCache: 'default',
  images: 'resize',
  db: 'dynamodb',
  frontCdn: 'none',
  cdnPlan: 'payg',
};

/** CloudFront・Amplify の CDN の画像のヒット率（仮定。Vercel の CDN と同じ値）。 */
export const IMAGE_CDN_HIT_RATE = 0.9;
/** Amplify の SSR・Lambda のメモリ（GB。ゲーム上の仮定。Amplify の SSR のメモリは公式の記載が見当たらない）。 */
export const COMPUTE_MEMORY_GB = 1;
/**
 * Lambda で 1 vCPU 相当になるメモリ（GB。公式: "At 1,769 MB, a function has the equivalent of one vCPU"。D-248）。
 * Lambda はメモリに比例して CPU を割り当てるので、メモリ memoryGB の関数の CPU の速さは memoryGB / 1.769 vCPU。
 */
export const LAMBDA_GB_PER_VCPU = 1.769;
/**
 * Lambda の関数の CPU の速さの倍率（Workload の CPU の値が仮定した 1 vCPU の実行環境に対する。estimator の cpuSpeed）。
 * 1 vCPU を超えるメモリは 1 で頭打ちにする（仮定: SSR・API・解析のエンジンはどれも 1 件 1 スレッドで、2 つ目の vCPU を使わない）。
 */
export const lambdaCpuSpeed = (memoryGB: number): number =>
  Math.min(memoryGB / LAMBDA_GB_PER_VCPU, 1);

/**
 * 構成の Lambda（料金のプランが lambda の関数）に、メモリに比例した CPU の速さを当てる（D-248）。composeStack が最後に呼ぶ。
 * 既にある倍率（D-247 の系列の速さ）とは掛ける。Amplify Hosting の SSR は Lambda の上で動くが、公式の文書にメモリと CPU の
 * 関係の記載が無いので当てない。
 */
export function withLambdaCpu(arch: ArchitectureInput): ArchitectureInput {
  let changed = false;
  const nodes = arch.nodes.map((n): ArchNodeIn => {
    const c = n.config;
    if (
      c.kind !== 'function' ||
      n.billing?.provider !== 'aws' ||
      n.billing.planId !== 'lambda' ||
      c.memoryGB === undefined
    )
      return n;
    const speed = (c.cpuSpeed ?? 1) * lambdaCpuSpeed(c.memoryGB);
    changed = true;
    return {
      ...n,
      config: { ...c, cpuSpeed: speed },
      facts: [...(n.facts ?? []), 'memory-cpu'],
    };
  });
  return changed ? { ...arch, nodes } : arch;
}

/** Aurora Serverless v2 の最小の容量（ACU。0.5 が 0 以外の最小）。負荷で伸びる分は AURORA_AUTOSCALE。 */
export const AURORA_MIN_ACU = 0.5;
/**
 * 1 ACU の vCPU（仮定。公式は「約 2 GiB のメモリと、それに見合う CPU」とだけ書く）。公式が 16 ACU（32 GiB）と同じくらいとする
 * db.r6g.xlarge が 4 vCPU なので 4 / 16 とした（D-260・prd/11 §11）。
 */
export const AURORA_VCPU_PER_ACU = 0.25;
/** 負荷で伸びる容量の数え方（CPU だけ。メモリで伸びる分は、よく読むデータの割合が分からないので数えない）。 */
const AURORA_AUTOSCALE = {
  cpuMsPerQuery: DB_CPU_MS_PER_QUERY,
  vcpuPerUnit: AURORA_VCPU_PER_ACU,
  unitName: 'ACU',
};
/** 0 ACU まで縮めるときの、止まるまでの接続の無い時間（秒。公式の最短の値で既定の値。2026-11-02 に再確認）。 */
export const AURORA_PAUSE_SECONDS = 300;
/** Aurora DSQL の DB に届く 1 件あたりの DPU（仮定。料金ページの例 10 万 DPU ≈ 70 万トランザクションから）。 */
const DSQL_DPU_PER_REQUEST = 0.14;
/** DynamoDB の 1 行（item）の大きさ（KB。仮定。書き込みの単位 1 KB に収まるとみる）。 */
const ITEM_KB = 1;

export const AWS_COMPONENTS: readonly ComponentOption[] = [
  {
    id: 'default',
    slot: 'isrCache',
    frameworks: ['nextjs'],
    platform: 'aws',
    label: 'Amplify の ISR',
    note: 'ISR のページは Amplify の CDN が返し、期限が切れると SSR の計算で作り直します。On-demand revalidation（即時反映）には対応していません',
    premiseRefs: ['fact:aws:amplify-hosting:no-on-demand-isr'],
    onDemandIsr: { ok: false, fact: 'aws:amplify-hosting:no-on-demand-isr' },
  },
  {
    id: 'none',
    slot: 'isrCache',
    frameworks: ['nextjs'],
    platform: 'aws',
    label: 'キャッシュしない（毎回 SSR）',
    note: '記事の閲覧が毎回 SSR の計算まで届きます（リクエスト数と GB 時間で課金）。記事は常に最新です',
    premiseRefs: [],
    onDemandIsr: { ok: true, fact: 'aws:amplify-hosting:no-on-demand-isr' },
  },
  {
    id: 'default',
    slot: 'images',
    frameworks: ['nextjs'],
    platform: 'aws',
    label: 'Amplify の画像の最適化（料金未取得）',
    note: '⚠ 料金未取得（この部品を選ぶと費用は下限）。next/image の最適化を Amplify の画像の最適化（Compute とは別の仕組み。デプロイの仕様の ImageOptimization）が行い、Amplify の CDN から配ります（転送は $0.15/GB）。最適化そのものの料金は料金表に行が無く、Compute の料金に含まれるかも書かれていないので、変換の費用は 0 ではなく「未取得」として明細に残します',
    premiseRefs: ['fact:aws:amplify-hosting:transfer-not-cloudfront'],
  },
  {
    id: 'none',
    slot: 'images',
    platform: 'aws',
    label: '最適化しない',
    note: '投稿された原本（このゲームでは 1 枚 4 MB と仮定）を S3 から CloudFront で配ります。CloudFront の常時無料（月 1 TB）を超えると転送に課金され、とても遅くなります（速さが悪い月は PV の伸びも下がる。ゲーム上の仮定）',
    premiseRefs: [
      'pool:aws:cloudfront:cloudfront-free-transfer',
      'pool:aws:cloudfront:cloudfront-free-requests',
    ],
  },
  {
    id: 'resize',
    slot: 'images',
    platform: 'aws',
    label: '投稿のときに一律で縮めて置く',
    note: '投稿のとき（ブラウザかサーバーで）に 1 回だけ、長い辺 1,600〜2,000px 程度・数百 kB に一律で縮めて S3 に置き、CloudFront で配ります。原本は残しません。サイズ違いが無いので、スマホにも同じ大きさを配ります（最適化より遅い）',
    premiseRefs: [
      'pool:aws:cloudfront:cloudfront-free-transfer',
      'pool:aws:cloudfront:cloudfront-free-requests',
    ],
  },
  // Amplify の前に自前の CloudFront（D-31 の VPS の前段の CDN と同じ考え方。Next.js だけ。SPA は最初から CloudFront）
  {
    id: 'none',
    slot: 'frontCdn',
    frameworks: ['nextjs'],
    platform: 'aws',
    label: 'なし',
    note: 'すべてを Amplify の CDN が返します（配信は Amplify の料金 $0.15/GB）',
    premiseRefs: ['fact:aws:amplify-hosting:transfer-not-cloudfront'],
  },
  {
    id: 'static',
    slot: 'frontCdn',
    frameworks: ['nextjs'],
    platform: 'aws',
    label: '自前の CloudFront（静的と画像だけ）',
    note: '自前の CloudFront の後ろに Amplify を置き、静的なファイルと Amplify で最適化した画像を CloudFront が返します（CloudFront の単価・常時無料）。外れた分と HTML・API は Amplify の配信としても課金される（二重になる）とみなします。Amplify の利用者ガイドに手順はありません',
    premiseRefs: [
      'fact:aws:amplify-hosting:front-cloudfront',
      'pool:aws:cloudfront:cloudfront-free-transfer',
      'pool:aws:cloudfront:cloudfront-free-requests',
    ],
  },
  {
    id: 'html',
    slot: 'frontCdn',
    frameworks: ['nextjs'],
    platform: 'aws',
    label: '自前の CloudFront（ISR のページもキャッシュ）',
    note: 'ISR のページも s-maxage（ISR の間隔）で CloudFront が返します。On-demand revalidationは CloudFront に届きません（Amplify も On-demand revalidation に非対応）。外れた分と SSR・API は Amplify の配信としても課金されるとみなします',
    onDemandIsr: { ok: false, fact: 'aws:amplify-hosting:front-cloudfront' },
    premiseRefs: [
      'fact:aws:amplify-hosting:front-cloudfront',
      'fact:aws:amplify-hosting:cache-control',
      'pool:aws:cloudfront:cloudfront-free-transfer',
      'pool:aws:cloudfront:cloudfront-free-requests',
    ],
  },
  {
    id: 'dynamodb',
    slot: 'db',
    platform: 'aws',
    label: 'DynamoDB（リクエスト課金）',
    note: '読み書きの単位で課金し、時間課金のコンピュートがありません。保存は 25 GB 月まで無料です。1 行の大きさは 1 kB 以下と仮定します',
    premiseRefs: [
      'fact:aws:dynamodb-on-demand:request-units',
      'pool:aws:dynamodb-on-demand:dynamodb-free-storage',
    ],
  },
  {
    id: 'aurora',
    slot: 'db',
    platform: 'aws',
    label: 'Aurora Serverless v2（最小 0.5 ACU）',
    note: 'Aurora PostgreSQL の Serverless v2（I/O-Optimized。I/O に課金されない）です。ACU の時間で課金し、最小の 0.5 ACU の分は常にかかります。混む時間帯に DB の CPU が足りなくなると自動で伸び、伸びた分も ACU の時間でかかります',
    premiseRefs: ['fact:aws:aurora-serverless-v2-io:io-optimized'],
  },
  {
    id: 'aurora-pause',
    slot: 'db',
    platform: 'aws',
    label: 'Aurora Serverless v2（0 ACU まで縮める）',
    note: '接続が 300 秒ないと止まり、止まっている間は ACU の料金がかかりません。動いている割合は DB に届く件数から出します（ほぼ常に誰かが見ているサイトでは、ほとんど止まらない）。再開の待ち（約 15 秒）は速さに入れていません',
    premiseRefs: ['fact:aws:aurora-serverless-v2-io:auto-pause'],
  },
  {
    id: 'dsql',
    slot: 'db',
    platform: 'aws',
    label: 'Aurora DSQL',
    note: '処理の量（DPU）と保存で課金するサーバーレスの分散 SQL です。月 10 万 DPU と 1 GB は無料です。1 件あたりの DPU は公式に無く、料金ページの例から仮定しています。PostgreSQL の一部の機能がありません',
    premiseRefs: [
      'fact:aws:aurora-dsql:dpu',
      'fact:aws:aurora-dsql:compat',
      'pool:aws:aurora-dsql:dsql-free-dpu',
    ],
  },
  {
    id: 'rds',
    slot: 'db',
    platform: 'aws',
    label: 'RDS for PostgreSQL（db.t4g.micro）',
    note: '定番の Postgres の最小のインスタンス（Single-AZ）。時間課金で、使われていなくても毎月かかります。アプリとの間の転送の料金は未確認で数えません',
    premiseRefs: [],
  },
  // CloudFront の料金（D-61）。従量 / 定額のプラン。CloudFront を使う部品（SPA の配信・画像の S3 + CloudFront・前段）に効く
  {
    id: 'payg',
    slot: 'cdnPlan',
    platform: 'aws',
    label: '従量（常時無料つき）',
    note: 'リクエスト $0.012 / 1 万・転送 $0.114/GB（日本）。月 1,000 万リクエスト・1 TB までは常時無料です。超えた分だけ請求が増えます',
    premiseRefs: [
      'pool:aws:cloudfront:cloudfront-free-transfer',
      'pool:aws:cloudfront:cloudfront-free-requests',
    ],
  },
  {
    id: 'flat-free',
    slot: 'cdnPlan',
    platform: 'aws',
    label: '定額 Free（月 $0）',
    note: '込みはリクエスト月 100 万・転送 100 GB です。超えても請求は増えませんが、超えた状態が続くと配信の性能が調整されることがあります（ゲームでは速さを 1 段下げる。仮定）。従量の常時無料とは併用できません。Amplify の前段に使う構成は公式に未確認です',
    premiseRefs: [
      'pool:aws:cloudfront-flat-free:flat-free-requests',
      'pool:aws:cloudfront-flat-free:flat-free-transfer',
      'fact:aws:cloudfront-flat-free:flat-overage',
    ],
  },
  {
    id: 'flat-pro',
    slot: 'cdnPlan',
    platform: 'aws',
    label: '定額 Pro（月 $15）',
    note: '込みはリクエスト月 1,000 万・転送 50 TB です。超えても請求は増えませんが、超えた状態が続くと配信の性能が調整されることがあります（ゲームでは速さを 1 段下げる。仮定）。従量の常時無料とは併用できません。Amplify の前段に使う構成は公式に未確認です',
    premiseRefs: [
      'pool:aws:cloudfront-flat-pro:flat-pro-requests',
      'pool:aws:cloudfront-flat-pro:flat-pro-transfer',
      'fact:aws:cloudfront-flat-pro:flat-overage',
    ],
  },
  {
    id: 'flat-business',
    slot: 'cdnPlan',
    platform: 'aws',
    label: '定額 Business（月 $200）',
    note: '込みはリクエスト月 1 億 2,500 万・転送 50 TB です。超えても請求は増えませんが、超えた状態が続くと配信の性能が調整されることがあります（ゲームでは速さを 1 段下げる。仮定）。従量の常時無料とは併用できません。Amplify の前段に使う構成は公式に未確認です',
    premiseRefs: [
      'pool:aws:cloudfront-flat-business:flat-business-requests',
      'pool:aws:cloudfront-flat-business:flat-business-transfer',
      'fact:aws:cloudfront-flat-business:flat-overage',
    ],
  },
  // SPA の部品（OGP の前処理はこの段では入れない。1 択）
  {
    id: 'none',
    slot: 'ogp',
    platform: 'aws',
    frameworks: ['vite-spa'],
    label: '前処理しない（全ページ同じカード）',
    note: 'シェルのメタタグは全ページ同じです。記事ごとのカードは出ません（ゲーム上の仮定: SNS の話題が伸びにくい）。AWS で前処理する形（Lambda@Edge など）はまだ入れていません',
    premiseRefs: [],
  },
  {
    id: 'none',
    slot: 'apiCache',
    platform: 'aws',
    frameworks: ['vite-spa'],
    label: 'なし',
    note: '記事の中身の API を毎回処理して DB を読みます。記事は常に最新です',
    premiseRefs: [],
  },
  {
    id: 'cdn',
    slot: 'apiCache',
    platform: 'aws',
    frameworks: ['vite-spa'],
    label: 'CloudFront のキャッシュ（s-maxage）',
    note: '記事の中身の API の応答を CloudFront が返し、API Gateway・Lambda・DB に届く件数が減ります（CloudFront のリクエストと転送は残る）。各地のサーバーごとに分かれてヒット率が下がる分は計算に入れていません',
    premiseRefs: [
      'pool:aws:cloudfront:cloudfront-free-requests',
      'pool:aws:lambda:lambda-free-requests',
    ],
  },
];

export const bill = (planId: string, meters: Record<string, string>) => ({
  accountId: 'aws',
  provider: 'aws',
  planId,
  meters,
});

export function dbNode(opt: string | undefined): ArchNodeIn {
  if (opt === CROSS_DB) return crossDbPlaceholder();
  if (opt === 'aurora' || opt === 'aurora-pause') {
    const pause = opt === 'aurora-pause';
    return {
      id: pause ? 'aurora-pause' : 'aurora',
      role: 'sql-db',
      label: pause
        ? 'Aurora Serverless v2（0 ACU まで縮める）'
        : 'Aurora Serverless v2（最小 0.5 ACU）',
      config: {
        kind: 'managed-db',
        capacityUnits: AURORA_MIN_ACU,
        autoscale: AURORA_AUTOSCALE,
        ...(pause ? { pauseAfterIdleSeconds: AURORA_PAUSE_SECONDS } : {}),
      },
      facts: ['io-optimized', ...(pause ? ['auto-pause'] : [])],
      billing: bill('aurora-serverless-v2-io', {
        'instance-hours': 'acu',
        'storage-gb-month': 'storage',
      }),
    };
  }
  if (opt === 'dsql')
    return {
      id: 'dsql',
      role: 'sql-db',
      label: 'Aurora DSQL',
      config: { kind: 'processing-db', unitsPerRequest: DSQL_DPU_PER_REQUEST },
      facts: ['dpu', 'compat'],
      billing: bill('aurora-dsql', {
        'processing-units': 'dpu',
        'storage-gb-month': 'storage',
      }),
    };
  return opt === 'rds'
    ? {
        id: 'rds',
        role: 'sql-db',
        label: 'RDS for PostgreSQL（db.t4g.micro）',
        config: { kind: 'managed-db' },
        billing: bill('rds-postgres-t4g-micro', {
          'instance-hours': 'instance',
          'storage-gb-month': 'storage',
        }),
      }
    : {
        id: 'dynamodb',
        role: 'sql-db',
        label: 'DynamoDB（リクエスト課金）',
        config: {
          kind: 'request-db',
          readUnitKB: 4,
          writeUnitKB: 1,
          eventuallyConsistent: true,
          itemKB: ITEM_KB,
        },
        facts: ['request-units'],
        billing: bill('dynamodb-on-demand', {
          'read-request-units': 'read-request-units',
          'write-request-units': 'write-request-units',
          'storage-gb-month': 'storage',
        }),
      };
}

export const s3: ArchNodeIn = {
  id: 's3',
  role: 'object-store',
  label: 'S3（画像の原本）',
  config: { kind: 'object-storage' },
  billing: bill('s3-standard', {
    'storage-gb-month': 'storage',
    'object-writes': 'put-requests',
    'object-reads': 'get-requests',
    'egress-gb': 'transfer-to-cloudfront',
  }),
};

/** CloudFront の料金のプラン（従量・定額。D-61）。構成の CloudFront は 1 つの distribution にまとめる。 */
const CDN_PLANS: Record<string, string> = {
  payg: 'cloudfront',
  'flat-free': 'cloudfront-flat-free',
  'flat-pro': 'cloudfront-flat-pro',
  'flat-business': 'cloudfront-flat-business',
};

/** CloudFront のノードの課金先と、そのプランで出す事実。amplifyOrigin: Amplify をオリジンにする前段。 */
function cdnBilling(
  choices: Choices,
  amplifyOrigin = false,
): Pick<ArchNodeIn, 'billing' | 'facts'> {
  const planId = CDN_PLANS[choices.cdnPlan ?? 'payg'] ?? 'cloudfront';
  const flat = planId !== 'cloudfront';
  return {
    facts: flat
      ? [
          'flat-overage',
          'flat-no-discount',
          ...(amplifyOrigin ? ['flat-amplify-origin'] : []),
        ]
      : ['origin-fetch-free'],
    billing: bill(planId, {
      requests: 'https-requests',
      'egress-gb': 'cloudfront-transfer-out',
      'origin-transfer-gb': 'origin-fetch',
      // 無効化はオンデマンドの再検証で無効化する CDN（OpenNext。D-66）だけが数える
      'invalidation-paths': 'invalidation-paths',
    }),
  };
}

export const cloudfront = (
  choices: Choices,
  hitRate: Partial<Record<RequestClass, number>>,
  ttlClasses: RequestClass[] = [],
): ArchNodeIn => ({
  id: 'cf',
  role: 'edge-cdn',
  label: 'CloudFront',
  config: {
    kind: 'cdn',
    hitRate,
    ...(ttlClasses.length ? { ttlClasses } : {}),
  },
  ...cdnBilling(choices),
});

/**
 * AWS の構成を部品の選択から組み立てる。spa は Vite の SPA（S3 + CloudFront + Lambda）、apiCache はその API の応答のキャッシュ。
 * standby は差し替えの途中の新しい部品（経路に載せず、常時かかる分だけ課金される）。
 */
export function composeAws(
  choices: Choices,
  standby: Choices,
  options: { spa: boolean; apiCache: string },
): ArchitectureInput {
  const db = dbNode(choices.db);
  const standbyDb =
    standby.db !== undefined && standby.db !== choices.db
      ? [dbNode(standby.db)]
      : [];
  return options.spa
    ? composeSpa(db, standbyDb, choices, options.apiCache)
    : composeAmplify(db, standbyDb, choices);
}

function composeAmplify(
  db: ArchNodeIn,
  standbyDb: ArchNodeIn[],
  choices: Choices,
): ArchitectureInput {
  const isr = choices.isrCache !== 'none';
  const optimize = choices.images === 'default';
  // 自前の CloudFront を Amplify の前に置く（static: 静的と画像だけ・html: ISR のページも）。
  // キャッシュは前段の 1 層で数え、Amplify の CDN は前段が持つクラスを素通しにする（二重に当てない）
  // Bunny CDN（D-98）も同じ形の前段（静的と画像だけ）で、課金先だけが Bunny
  const bunnyFront = choices.frontCdn === 'bunny';
  const front =
    bunnyFront || choices.frontCdn === 'static' || choices.frontCdn === 'html';
  const frontIsr = isr && choices.frontCdn === 'html';
  const amplify = (meters: Record<string, string>) =>
    bill('amplify-hosting', meters);
  const frontNodes: ArchNodeIn[] = bunnyFront
    ? [
        bunnyCdnNode('front', 'Bunny CDN（Amplify の前段）', {
          asset: 1,
          'document-static': 1,
          ...(optimize ? { 'image-read': IMAGE_CDN_HIT_RATE } : {}),
        }),
      ]
    : front
      ? [
          {
            id: 'front',
            role: 'edge-cdn',
            label: '自前の CloudFront（Amplify の前段）',
            config: {
              kind: 'cdn',
              hitRate: {
                asset: 1,
                'document-static': 1,
                ...(optimize ? { 'image-read': IMAGE_CDN_HIT_RATE } : {}),
              },
              ...(frontIsr
                ? { ttlClasses: ['document-isr'] as RequestClass[] }
                : {}),
            },
            ...cdnBilling(choices, true),
          },
        ]
      : [];
  const nodes: ArchNodeIn[] = [
    ...frontNodes,
    {
      id: 'cdn',
      role: 'edge-cdn',
      label: 'Amplify の CDN',
      config: {
        kind: 'cdn',
        hitRate: front
          ? {}
          : {
              asset: 1,
              'document-static': 1,
              ...(optimize ? { 'image-read': IMAGE_CDN_HIT_RATE } : {}),
            },
        // ISR のページのヒット率は閲覧の密度 × 再検証の間隔から出す（D-37 と同じ式）
        ...(isr && !frontIsr
          ? { ttlClasses: ['document-isr'] as RequestClass[] }
          : {}),
      },
      facts: [
        'transfer-not-cloudfront',
        'cache-control',
        ...(front ? ['front-cloudfront'] : []),
      ],
      billing: amplify({ 'egress-gb': 'amplify-transfer-out' }),
    },
    {
      id: 'ssr',
      role: 'compute',
      label: 'Amplify の SSR（Next.js）',
      config: { kind: 'function', memoryGB: COMPUTE_MEMORY_GB, concurrency: 1 },
      facts: ['next-versions', ...(isr ? ['no-on-demand-isr'] : [])],
      billing: amplify({
        invocations: 'ssr-requests',
        'memory-gb-hours': 'ssr-duration',
      }),
    },
    ...(optimize
      ? [
          {
            id: 'image',
            role: 'image-transform',
            label: 'Amplify の画像の最適化（料金未取得）',
            config: { kind: 'image-optimizer' },
            billing: amplify({ 'image-transformations': 'image-optimization' }),
          } as ArchNodeIn,
        ]
      : [cloudfront(choices, { 'image-read': IMAGE_CDN_HIT_RATE })]),
    s3,
    db,
    ...standbyDb,
  ];
  // 前段があれば、Amplify の CDN を通る経路の先頭に前段を足す
  const edge = front ? ['front', 'cdn'] : ['cdn'];
  const routes: Partial<Record<RequestClass, string[]>> = {
    'document-static': edge,
    asset: edge,
    'document-ssr': [...edge, 'ssr', db.id],
    ...(isr
      ? {
          // CDN の miss は SSR の計算が返す（再生成は裏で別の実行として数える）
          'document-isr': [...edge, 'ssr'],
          'isr-revalidate': ['ssr', db.id],
        }
      : {}),
    api: [...edge, 'ssr', db.id],
    'image-read': optimize ? [...edge, 'image'] : ['cf', 's3'],
    'image-write': ['ssr', 's3'],
    ...(optimize ? { 'image-transform': ['image'] } : {}),
  };
  return {
    id: 'aws-amplify',
    name: 'AWS（Amplify Hosting）',
    nodes,
    routes,
  };
}

export function composeSpa(
  db: ArchNodeIn,
  standbyDb: ArchNodeIn[],
  choices: Choices,
  apiCache: string,
): ArchitectureInput {
  const cached = apiCache === 'cdn';
  const nodes: ArchNodeIn[] = [
    // シェル・JS・CSS は S3 に置き、CloudFront がすべて返す（オリジンの取得は無料・件数は無視できる）
    cloudfront(
      choices,
      { asset: 1, 'document-static': 1, 'image-read': IMAGE_CDN_HIT_RATE },
      cached ? ['api-content'] : [],
    ),
    {
      // 振る舞いは「リクエストを数えて次へ渡す」ので cdn の種類で表す（ヒットは無い）。課金はリクエストだけ
      id: 'apigw',
      role: 'compute',
      label: 'API Gateway（HTTP API）',
      // HTTP API は 512 KB ごとに 1 リクエストとして数える（料金ページの例 2: 4.5 MB / 512 KB）
      config: { kind: 'cdn', hitRate: {}, requestUnitKB: 512 },
      billing: bill('api-gateway-http', { requests: 'requests' }),
    },
    {
      id: 'lambda',
      role: 'compute',
      label: 'Lambda（API）',
      config: { kind: 'function', memoryGB: COMPUTE_MEMORY_GB, concurrency: 1 },
      billing: bill('lambda', {
        invocations: 'requests',
        'memory-gb-hours': 'compute',
      }),
    },
    s3,
    db,
    ...standbyDb,
  ];
  const api = ['cf', 'apigw', 'lambda', db.id];
  return {
    id: 'aws-s3-cloudfront',
    name: 'AWS（S3 + CloudFront + Lambda）（Vite の SPA）',
    nodes,
    routes: {
      'document-static': ['cf'],
      asset: ['cf'],
      api,
      'api-content': api,
      'image-read': ['cf', 's3'],
      // 投稿のアップロードは API に直接送る（CloudFront の転送に数えない）
      'image-write': ['apigw', 'lambda', 's3'],
    },
  };
}
