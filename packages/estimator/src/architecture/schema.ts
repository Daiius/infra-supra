// Architecture（prd/01-domain-model.md §4）。ノードと、リクエストクラスごとの経路。
// MVP はグラフの辺の代わりに「クラスごとに通るノードの列」を持つ（エディタの辺は Phase 5 でここから作る）。
import { z } from 'zod';
import { RESOURCES } from '../pricing/resources.ts';
import { REQUEST_CLASSES } from '../workload/resolve.ts';

const Ratio = z.number().finite().min(0).max(1);
const Pos = z.number().finite().positive();
const NonNeg = z.number().finite().nonnegative();

/**
 * 実行ごとに出るログ（D-92・prd/04 §3.3.2）。1 回の実行（invocations に数える件数）あたりの量（KB）と件数（行）。
 * 事業者の起動・終了の行や要求ログと、アプリが書くアクセスログ 1 行を合わせた仮定の値（catalog の構成が持つ）。
 * 裏で走るクラス（backgroundClasses）は同じ実行の中なので数えない。
 */
const LogsSchema = z
  .object({
    kbPerInvocation: NonNeg.default(0),
    eventsPerInvocation: NonNeg.default(0),
    /**
     * 保存を課金する事業者の保持の日数（D-94）。0 なら保存（log-gb-month）を出さない。
     * 毎日同じ量を取り込み、保持の日数だけ残る定常の形で、保存の量 = 月の取り込み × 日数 / 30（GB 月）。
     */
    retentionDays: NonNeg.default(0),
  })
  .optional();

/**
 * リアルタイムの接続（WebSocket）を保つノード（D-240）。持つノードは realtime-connect の壁時計の時間（接続の長さ）を自分の時間に数え、
 * 経路の次（DB）へは接続を保たない短い 1 件として渡す（DB が接続の間ずっと使われているとは数えない）。
 * maxConnectionMinutes: 1 回の接続の上限（関数の最大の実行時間・Cloud Run の timeout・API Gateway の 2 時間）。接続の長さがこれを超えると、
 * この長さごとにつなぎ直す（件数が増え、1 件の時間はその分短くなる。履歴の読み直しも増える）。
 * kbPerConnection: 1 接続が常駐で使うメモリ（KB。ホストのメモリの判定に、同時接続のピーク × これを足す。仮定）。
 */
const WebsocketSchema = z
  .object({
    maxConnectionMinutes: Pos.optional(),
    kbPerConnection: NonNeg.default(0),
  })
  .optional();

/** ComponentKind ごとの設定。振る舞いはコード（simulate/kinds.ts）、値はデータ。 */
export const NodeKindSchema = z.discriminatedUnion('kind', [
  /** CDN・静的配信。クラスごとのヒット率。列挙しないクラスはキャッシュしない（ヒット率 0）。 */
  z.object({
    kind: z.literal('cdn'),
    hitRate: z.partialRecord(z.enum(REQUEST_CLASSES), Ratio).default({}),
    /**
     * オリジン転送（origin-transfer-gb）に数えるクラス。省略時は miss したクラスすべて。
     * 例: Vercel の Fast Origin Transfer は Functions・Middleware・Blob・Data Cache（ISR）で発生し、画像最適化は挙がっていない。
     */
    originClasses: z.array(z.enum(REQUEST_CLASSES)).optional(),
    /**
     * 期間つきのキャッシュ（ISR の再検証・API の応答の s-maxage）として持つクラス。ヒット率は hitRate でなく
     * Workload の閲覧の密度と期間から出す（ResolvedWorkload.cacheHitRate。prd/04 §2）。
     */
    ttlClasses: z.array(z.enum(REQUEST_CLASSES)).optional(),
    /**
     * リクエストを大きさの単位で数える（API Gateway の HTTP API は 512 KB ごとに 1 リクエスト。OCL-70ABEDB7）。
     * 1 件は最低 1 リクエスト。次のノードへ渡す件数は変わらない。
     */
    requestUnitKB: Pos.optional(),
    /** 1 件を何リクエストと数えるか（SQS のメッセージの送信・受信・削除など。仮定。既定 1）。次へ渡す件数は変わらない。 */
    requestsPerItem: Pos.default(1),
    /**
     * オンデマンドの再検証のたびに、この CDN のキャッシュを無効化する（OpenNext の自動の CDN の無効化。D-66）。
     * 値は 1 ページあたりのパスの数（ページとそのデータのルート）。ttlClasses に document-isr を持つときだけ数える。
     */
    invalidationPathsPerPage: Pos.optional(),
    /**
     * 無効化をワイルドカードでまとめる（D-79）。値は 1 回の内容の更新あたりのパスの数（例: `/articles*` で記事と一覧を 1 パス）。
     * 与えると invalidationPathsPerPage の代わりにこれで数え、更新のたびにルートの全ページがこの CDN から消える
     * （ISR のページの miss は ResolvedWorkload.cdnFlushMissFlow。後ろの ISR のキャッシュは消えないので再生成は増えない）。
     */
    invalidationWildcardPathsPerUpdate: Pos.optional(),
    /**
     * 1 件あたりの転送（egress-gb）を応答の大きさでなく固定の KB で数える（サーバーから外の API への問い合わせの送信など。
     * 応答の受信は課金されない向き。仮定の値はデータの側が持つ）。次へ渡す流れは変わらない。
     */
    egressKBPerRequest: NonNeg.optional(),
    /**
     * 1 件あたりの転送（egress-gb）を、問い合わせの数 × DB の応答の大きさ（Workload の db.responseKBPerQuery）で数える
     * （DB から別の事業者の処理へ返す応答。managed-db の egress と同じ式。D-114 段 2）。egressKBPerRequest より優先する。
     * 次へ渡す流れは変わらない。
     */
    egressPerQuery: z.boolean().optional(),
  }),
  /** サーバーレス関数・Worker。メモリ × 生存時間（memory-gb-hours）は同時処理数で割る。 */
  z.object({
    kind: z.literal('function'),
    memoryGB: NonNeg.default(0),
    /** 1 インスタンスが同時にさばく件数（Vercel の Fluid など。導出できない仮定）。 */
    concurrency: Pos.default(1),
    /**
     * 同じ実行の中で裏で走るクラス（stale-while-revalidate の再生成など）。CPU・メモリは数えるが、
     * リクエスト・実行の件数には数えない。省略時はすべて別の実行として数える。
     */
    backgroundClasses: z.array(z.enum(REQUEST_CLASSES)).optional(),
    /**
     * コードの中のキャッシュ（Workers の Cache API など）。classes の応答をキャッシュから返すと、関数は起動して
     * リクエスト・実行の件数は変わらず、CPU は hitCpuMs だけになり、経路の次（DB）へは miss だけが流れる。
     * ヒット率は Workload の閲覧の密度と期間から出す（ResolvedWorkload.cacheHitRate）。
     */
    cache: z
      .object({
        classes: z.array(z.enum(REQUEST_CLASSES)),
        hitCpuMs: NonNeg,
      })
      .optional(),
    /**
     * クラスの 1 件の処理の時間（CPU と壁時計時間・ms）をこの関数で決める（画像の変換の関数など、Workload が処理を持たないクラス。仮定）。
     */
    /**
     * 1 vCPU（関数は実行環境）の処理の速さの倍率（既定 1 = Workload の CPU の値が仮定した基準の速さ。D-247）。このノードでは
     * クラスの 1 件の CPU を cpuSpeed で割り、壁時計時間はその CPU の減った分だけ短くする（待ちの時間は変えない）。
     */
    cpuSpeed: Pos.optional(),
    classCpuMs: z.partialRecord(z.enum(REQUEST_CLASSES), NonNeg).optional(),
    logs: LogsSchema,
    websocket: WebsocketSchema,
  }),
  /**
   * コンテナのサービス（Cloud Run のリクエストで課金する型。D-88・prd/04 §3.3.1）。1 インスタンスが同時に concurrency 件までさばき、
   * インスタンスが 1 件以上を処理している時間（アクティブ）に vcpu・memoryGB を課金する。件ごとの数え方（CPU・壁時計時間・
   * classCpuMs・backgroundClasses）は function と同じで、月のアクティブなインスタンスの秒数は
   * S × max(1 − e^(−W/S), W / (S × concurrency), CPU 秒 / (S × vcpu))（S は月の秒数、W は壁時計時間の合計の秒数。
   * 到着がポアソンのときに 1 件以上を処理している時間の割合 = M/G/∞ の空でない確率。同時実行の上限と CPU の上限で下から抑える）。
   * minInstances（最小インスタンス数）は、アクティブでない間も待機（idle）として課金し、冷えた起動の割合を 0 にする。
   * minInstances が 0 のときの冷えた起動の割合は、直前の idleKeepSeconds 秒に 1 件も届かない確率 e^(−λ T)（月の平均の到着率）。
   */
  z.object({
    kind: z.literal('container'),
    vcpu: Pos,
    memoryGB: Pos,
    concurrency: Pos.default(80),
    minInstances: z.number().int().nonnegative().default(0),
    /** 仕事の無いインスタンスを残す秒数（冷えた起動の割合に使う）。 */
    idleKeepSeconds: Pos.default(900),
    backgroundClasses: z.array(z.enum(REQUEST_CLASSES)).optional(),
    /**
     * 1 vCPU（関数は実行環境）の処理の速さの倍率（既定 1 = Workload の CPU の値が仮定した基準の速さ。D-247）。このノードでは
     * クラスの 1 件の CPU を cpuSpeed で割り、壁時計時間はその CPU の減った分だけ短くする（待ちの時間は変えない）。
     */
    cpuSpeed: Pos.optional(),
    /**
     * 台数をキューの長さに合わせて増やし減らす型（ECS の Fargate。D-247）の目標の CPU 使用率。指定すると、アクティブなインスタンスの
     * 時間を CPU で決まる分 ÷ この値にする（増やし減らしの遅れ・余裕の分。仮定）。省略は Cloud Run の型（上の式のまま）。
     */
    targetUtilization: z.number().finite().positive().max(1).optional(),
    /**
     * メモリを、処理中だけでなく環境が残っている間（最後の 1 件から idleKeepSeconds 後まで）ずっと課金する型（Lambda Web Functions。
     * D-259）。CPU は使った分（cpu-ms）で課金するので、cpu-hours はメーターにつながない。
     */
    memoryWhileIdle: z.boolean().optional(),
    classCpuMs: z.partialRecord(z.enum(REQUEST_CLASSES), NonNeg).optional(),
    logs: LogsSchema,
    websocket: WebsocketSchema,
  }),
  /**
   * KV。cache: ISR のキャッシュ（閲覧で読み、再生成で書く）。db: DB の代わり（問い合わせ 1 回を読み取り 1 回、
   * 書く行 1 行を書き込み 1 回と数える。仮定・D-24）。hotKeyShare は同じキーに集中する書き込みの割合（仮定）。
   */
  z.object({
    kind: z.literal('kv'),
    mode: z.enum(['cache', 'db']).default('cache'),
    hotKeyShare: Ratio.default(0),
  }),
  /** 行で課金される SQL（D1 型）。storesImages: 画像を BLOB で置く（1 枚 1 行と仮定。D-24 の不適切な選択）。 */
  z.object({
    kind: z.literal('sql-db'),
    storesImages: z.boolean().default(false),
    /** アプリの DB を置くか（false は画像だけを置く D1。DB は別の部品）。 */
    storesDb: z.boolean().default(true),
  }),
  /** DB への接続のプール（Hyperdrive 型）。問い合わせの件数を数え、経路の次の DB へ流す。 */
  z.object({ kind: z.literal('db-proxy') }),
  /**
   * Durable Objects 型（休止する WebSocket）。受信メッセージは messagesPerRequest 件で 1 リクエスト、
   * 実行時間は処理している間だけ memoryGB で数える（料金データの数え方。catalog の構成が値を持つ）。
   */
  z.object({
    kind: z.literal('durable-object'),
    messagesPerRequest: Pos,
    memoryGB: Pos,
  }),
  /**
   * 接続を保ち、メッセージと接続の分で課金する WebSocket の入口（API Gateway の WebSocket API 型。D-240）。経路の次（関数）は
   * メッセージ・接続ごとに短く呼ばれる。メッセージは受け取った分と配った分（受信 × Workload の realtime.fanout）を、
   * 1 件の大きさを messageUnitKB ごとに切り上げて数える（messages）。接続は接続の分（connection-minutes）。
   * つなぎ直しは websocket.maxConnectionMinutes（料金データの上限の値を catalog の構成が持つ）。
   */
  z.object({
    kind: z.literal('websocket-gateway'),
    messageUnitKB: Pos,
    websocket: WebsocketSchema,
  }),
  /**
   * コンピュートを時間で買うマネージド DB（Supabase 型）。capacityUnits は時間課金の単位の数（Aurora の ACU。既定 1）。
   * pauseAfterIdleSeconds: 接続がこの秒数ないと止まり、止まっている間は課金されない（Aurora Serverless v2 の 0 ACU・Neon）。
   * 動いている時間の割合は、時間帯の区間（timeBuckets）ごとに DB に届く件数の到着率 λ_b と待ち T から 1 − e^(−λ_b × (T + 処理の時間))、
   * 区間が無ければ月の平均から λT / (1 + λT)（prd/04 §3.5.1・D-90）。
   */
  z.object({
    kind: z.literal('managed-db'),
    capacityUnits: Pos.default(1),
    pauseAfterIdleSeconds: Pos.optional(),
    /**
     * 負荷で伸びる容量（Aurora Serverless v2。D-260・prd/04 §3.5.2）。時間帯の区間ごとに、DB の CPU に要る単位の数が capacityUnits を
     * 超えた分だけ時間課金に足す。省略は伸びない（固定の大きさのインスタンス）。
     */
    autoscale: z
      .object({
        /** 問い合わせ 1 件の DB の CPU（ms。仮定）。 */
        cpuMsPerQuery: Pos,
        /** 容量 1 単位の vCPU（仮定）。 */
        vcpuPerUnit: Pos,
        /** 単位の名前（前提の文に出す。「ACU」）。 */
        unitName: z.string().min(1),
      })
      .optional(),
  }),
  /**
   * 処理の量の単位で課金する DB（Aurora DSQL 型）。DB に届く 1 件を unitsPerRequest 単位と数える（仮定。catalog の構成が値を持つ）。
   */
  z.object({
    kind: z.literal('processing-db'),
    unitsPerRequest: Pos,
  }),
  /**
   * 要求の単位で課金する DB（DynamoDB のオンデマンド型・Firestore。prd/11 AX-05・D-237）。countsBy で数え方が分かれる。
   * - size（DynamoDB）: 読み取りは問い合わせ（Query）1 回の応答の合計の大きさを readUnitKB 単位で切り上げた数（結果整合なら半分。
   *   該当が無くても 1 単位）、書き込みは 1 行ごとに大きさ（Workload の api.rowKB。省略は itemKB）を writeUnitKB 単位で切り上げた数
   *   （まとめて書いても 1 行ごとに切り上げる）。
   * - document（Firestore）: 読み取りは返した文書の数（Workload の rowsReturnedPerQuery。省略は応答の大きさ ÷ itemKB の切り上げ。
   *   1 回 1 件が最低）、書き込みは書いた文書の数（大きさによらない）。
   * 単位の大きさは公式の文書、1 行の大きさ itemKB は仮定（catalog の構成が値を持つ）。
   */
  z.object({
    kind: z.literal('request-db'),
    countsBy: z.enum(['size', 'document']).default('size'),
    readUnitKB: Pos,
    writeUnitKB: Pos,
    eventuallyConsistent: z.boolean().default(true),
    itemKB: Pos,
  }),
  /**
   * オブジェクトストレージ（R2・S3 型）。storesImages: false なら画像の保存量を載せない（ISR のキャッシュだけに使う場合）。
   * cdnHitRate: 事業者の CDN が自分で配信する型（Vercel Blob の公開のストア）。読み取りは全件を CDN のリクエストと
   * 配信の転送（egress）に数え、miss だけを読み取りの操作と origin への転送に数える（経路に CDN のノードを置かない）。
   */
  z.object({
    kind: z.literal('object-storage'),
    storesImages: z.boolean().default(true),
    cdnHitRate: Ratio.optional(),
    /**
     * ISR のキャッシュを置く: ISR のページの大きさ（ResolvedWorkload.storage.isrPagesGB）の何倍を保存するか
     * （OpenNext は HTML と RSC をまとめた .cache を 1 ページ 1 つ置く。倍率は仮定。0 は置かない。D-66）。
     */
    isrCacheSizeFactor: NonNeg.default(0),
  }),
  /** 画像の最適化。cacheMissRate はキャッシュの読み取りが共有キャッシュまで届く割合。 */
  z.object({
    kind: z.literal('image-optimizer'),
    unitKB: Pos.optional(),
    cacheMissRate: Ratio.default(0),
  }),
  /** ISR の永続ストレージ（Vercel 型）。読み書きを unitKB 単位で数える。 */
  z.object({
    kind: z.literal('isr-store'),
    unitKB: Pos,
    /** 再生成で内容が変わる割合（変わらなければ書き込みは 0）。 */
    changedRate: Ratio,
  }),
  /**
   * 事業者のビルド（Workers Builds・Vercel のビルド）。経路を持たず、Workload の build から出る月のビルドの時間を数える
   * （build-minutes = 分 × cpusPerBuild。Vercel は CPU の数を掛けた CPU minute で課金する。D-68）。
   */
  z.object({
    kind: z.literal('ci-build'),
    cpusPerBuild: Pos.default(1),
  }),
  /**
   * DB のバックアップ・任意の時点への復元（PITR。D-93・prd/04 §3.9）。経路を持たず、DB の大きさ（storage.dbGB）と
   * 月に書く行の数から、保持の間に残す量を数える（backup-gb-month）。
   *   残す量 = fullCopies × DB の大きさ + 月に書く行 × changeKBPerRow × retentionDays / 30 − 無料の分
   * 無料の分は freeUpToDbSize のとき max(DB の大きさ, minFreeGB)（RDS・Aurora は DB の割り当ての大きさまで無料）。
   * addonHours: 付けている時間で課金するアドオン（Supabase の PITR）。月の時間をそのまま数える（backup-hours）。
   * 値は catalog の構成が持つ（保持の日数・課金の形は事業者の文書、1 行の変更の量は仮定）。
   */
  z.object({
    kind: z.literal('db-backup'),
    retentionDays: NonNeg,
    fullCopies: NonNeg.default(0),
    changeKBPerRow: NonNeg.default(0),
    freeUpToDbSize: z.boolean().default(false),
    minFreeGB: NonNeg.default(0),
    addonHours: z.boolean().default(false),
  }),
  /**
   * メールの送信（D-95・prd/04 §3.10）。経路を持たず、Workload の月のメールの通数（resolve の emails）をそのまま数える（emails）。
   * 送る先のサービス（Resend・Amazon SES・Cloudflare の Email Service）は課金先のプランで決まる。
   */
  z.object({ kind: z.literal('email-sender') }),
  /**
   * DNS のゾーン（D-96・prd/04 §3.11）。経路を持たず、月の閲覧（PV）に比例する問い合わせを数える（dns-queries）。
   *   問い合わせ = PV × queriesPerPageView × (1 − freeQueryShare)
   * queriesPerPageView は TTL とリゾルバのキャッシュで 1 よりずっと小さい（ゲーム上の仮定）。freeQueryShare は課金されない問い合わせの割合
   * （Route 53 のエイリアスのレコード → CloudFront は無料）。ゾーンの月額は課金先のプランの基本料（ノードごと）。
   */
  z.object({
    kind: z.literal('dns-zone'),
    queriesPerPageView: NonNeg,
    freeQueryShare: Ratio.default(0),
  }),
  /** ドメインの登録（D-96）。経路も使用量も持たず、課金先のプランの基本料（年額の月割り）だけ。 */
  z.object({ kind: z.literal('domain-registration') }),
  /** VPS などのホスト。課金は固定費で、使用量は容量の判定（P1-8）に使う。 */
  z.object({
    kind: z.literal('host'),
    vcpu: Pos,
    memoryGB: Pos,
    diskGB: Pos,
    lineMbps: Pos,
    /** 常駐メモリ（OS・DB・アプリ。仮定）。 */
    residentMemoryGB: NonNeg,
    dbCpuMsPerQuery: NonNeg,
    imageTransformCpuMs: NonNeg,
    otherDiskGB: NonNeg.default(0),
    /** 共有回線のうち実際に使える割合（仮定）。 */
    lineUsable: Ratio.default(0.5),
    /** 劣化させずに使える CPU 使用率の上限（仮定）。 */
    cpuUtilMax: Ratio.default(0.7),
    /** 前段の Web サーバー（nginx・TLS）の 1 リクエストあたりの CPU（ms・仮定。D-31）。 */
    proxyCpuMsPerRequest: NonNeg.default(0),
    /** 画像（原本・サイズ違い）もこのディスクに置くか（既定 true。API だけを置く VPS は画像を別の置き場に置く。D-67）。 */
    storesImages: z.boolean().default(true),
    /** DB もこのディスクに置くか（既定 true。DB を他の事業者の API に出した VPS は置かない。D-69）。 */
    storesDb: z.boolean().default(true),
    /**
     * 他の事業者のサーバーから API として呼ばれるクラス（D-69・OCL-4D1F5201）。このホストではページを描かず、
     * 1 件を API の 1 回（Workload の api の 1 件の CPU と応答の大きさ）として数える。DB の問い合わせはそのクラスのまま。
     */
    serverApiClasses: z.array(z.enum(REQUEST_CLASSES)).optional(),
    /**
     * クラスの 1 件の CPU（ms）をこのホストで決める（D-235）。別のホストの worker が解析の結果をこのホストの API に送って書くとき、
     * このホストでは受けて書くだけの CPU にする。DB の問い合わせはそのクラスのまま数える。
     */
    classCpuMs: z.partialRecord(z.enum(REQUEST_CLASSES), NonNeg).optional(),
    /**
     * 1 vCPU（関数は実行環境）の処理の速さの倍率（既定 1 = Workload の CPU の値が仮定した基準の速さ。D-247）。このノードでは
     * クラスの 1 件の CPU を cpuSpeed で割り、壁時計時間はその CPU の減った分だけ短くする（待ちの時間は変えない）。
     */
    cpuSpeed: Pos.optional(),
    /** 時間で課金するマシン（EC2・Compute Engine。D-247）。月の時間（instance-hours）を 1 台ぶん数える。省略は月額の VPS。 */
    billedHourly: z.boolean().optional(),
    /**
     * 同じマシンを何台並べるか（D-251。省略は 1）。vcpu・memoryGB などはまとめた台数ぶんの値を書き、時間の課金（instance-hours）と
     * ノード単位の基本料を台数倍にする（仕事は台に均等に分かれるとみる）。
     */
    machines: z.int().positive().optional(),
    /** リアルタイムの接続をこのホストの常駐のプロセスで保つ（D-240）。メモリに同時接続のピーク × kbPerConnection を足す。 */
    websocket: WebsocketSchema,
  }),
]);
export type NodeKind = z.output<typeof NodeKindSchema>;

/**
 * 部品の役割（D-114・prd/14 CP-02）。catalog が他の事業者の部品を役割で差し替えるための印で、estimator の計算は読まない。
 * sql-db はアプリの DB の役割（問い合わせの形を問わない。DynamoDB・Firestore・KV を DB に使う形も含む）。
 */
export const ROLES = [
  'edge-cdn',
  'static-host',
  'compute',
  'image-transform',
  'object-store',
  'sql-db',
  'kv',
  'db-proxy',
  'email',
  'dns',
] as const;
export type Role = (typeof ROLES)[number];

export const ArchNodeSchema = z.object({
  id: z.string(),
  label: z.string(),
  config: NodeKindSchema,
  /** 部品の役割（ROLES）。計算には使わない。事業者の間の転送を数えるだけのノードは持たない。 */
  role: z.enum(ROLES).optional(),
  /** このノードで効く料金データの事実（Plan の facts の id）。挙げたものだけ前提に出す（D-24）。 */
  facts: z.array(z.string()).default([]),
  /** このノードが使う無料枠・込み分の前提の文の変種（AllowancePool の premiseVariants の名前）。 */
  premiseVariant: z.string().optional(),
  /** 課金先。無いノード（VPS 上のプロセスなど）は課金されない。 */
  billing: z
    .object({
      accountId: z.string(),
      provider: z.string(),
      planId: z.string(),
      /** 汎用リソース → このプランのメーター ID。対応のないリソースは課金されない（明細に「対応なし」として残す）。 */
      meters: z.partialRecord(z.enum(RESOURCES), z.string()).default({}),
    })
    .optional(),
});
export type ArchNode = z.output<typeof ArchNodeSchema>;

export const ArchitectureSchema = z
  .object({
    id: z.string(),
    name: z.string(),
    accounts: z
      .array(
        z.object({
          id: z.string(),
          seats: z.number().int().positive().optional(),
          /** 契約の地域（関数の地域。メーターの regionBy: account の単価を引く）。 */
          region: z.string().optional(),
          /** 読者（閲覧者）の地域（メーターの regionBy: viewer の単価を引く。D-120）。 */
          viewerRegion: z.string().optional(),
          /**
           * 容量の段の選び方（D-120。料金データの capacityTiers の id → 段の id・'fit'・'off'）。無い段の集まりは
           * capacityTierDefault（既定は fit: 今月の量が収まる最小の段）。
           */
          capacityTiers: z.record(z.string(), z.string()).optional(),
          capacityTierDefault: z.enum(['fit', 'lowest']).optional(),
        }),
      )
      .default([]),
    nodes: z.array(ArchNodeSchema).min(1),
    /** リクエストクラスごとに通るノードの列（入口から順に）。 */
    routes: z.partialRecord(
      z.enum(REQUEST_CLASSES),
      z.array(z.string()).min(1),
    ),
    /** 課金されるが経路に載らない固定のノード（DB のコンピュートなど）は nodes に置けば静的な使用量が出る。 */
  })
  .superRefine((a, ctx) => {
    const ids = new Set<string>();
    a.nodes.forEach((n, i) => {
      if (ids.has(n.id)) {
        ctx.addIssue({
          code: 'custom',
          path: ['nodes', i, 'id'],
          message: `ノードの ID が重複: ${n.id}`,
        });
      }
      ids.add(n.id);
    });
    for (const [cls, path] of Object.entries(a.routes)) {
      for (const id of path ?? []) {
        if (!ids.has(id)) {
          ctx.addIssue({
            code: 'custom',
            path: ['routes', cls],
            message: `経路に存在しないノード: ${id}`,
          });
        }
      }
    }
  });
export type ArchitectureInput = z.input<typeof ArchitectureSchema>;
export type Architecture = z.output<typeof ArchitectureSchema>;
