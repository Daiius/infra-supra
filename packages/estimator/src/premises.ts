// プラットフォームの前提の判定（prd/01-domain-model.md §8.1・D-12）。純粋関数。
// 「この構成で当たっている前提」と「あと少しで当たる前提」を、見積の説明とゲームのイベントで同じ文のまま使えるように出す。
import type { Currency } from './num/money.ts';
import { HOURS_PER_MONTH, type Unit } from './num/unit.ts';
import type { Bill, MeterUsage, OverageBehavior } from './pricing/price.ts';
import type { PriceBook } from './pricing/schema.ts';
import type { ArchNode } from './architecture/schema.ts';
import type { CpuSource, Simulation } from './simulate/simulate.ts';

const SECONDS_PER_MONTH = HOURS_PER_MONTH * 3600;

/** 超過時の挙動の重い順（前提の挙動を 1 つに選ぶとき）。 */
const OVERAGE_SEVERITY: readonly OverageBehavior[] = [
  'block',
  'upgrade-required',
  'throttle',
  'adjust',
  'bill',
];

export type PremiseEffect =
  | 'block'
  | 'throttle'
  | 'upgrade-required'
  | 'adjust'
  | 'cost'
  | 'policy'
  | 'info';

export type PlatformPremise = {
  id: string;
  text: string;
  /** threshold: 量の境目がある / fact: 常に効く事実（spike 所見 14） */
  kind: 'threshold' | 'fact';
  effect: PremiseEffect;
  nodeIds: string[];
  provider?: string;
  planId?: string;
  used?: number;
  limit?: number;
  unit?: Unit;
  /** used・limit が金額のとき（クレジット）の通貨。このとき unit は持たない。 */
  currency?: Currency;
  /** used / limit。threshold のときだけ。 */
  ratio?: number;
  /** 当たっている（境目を超えた・資格を満たさない）。 */
  hit: boolean;
  /**
   * ためていく量（保存量・容量）か。true なら月ごとの増分で、false（流量）なら伸び率で先を見込む（prd/07 §5）。
   */
  accumulates?: boolean;
  /** 当たった月がこの数だけ続くと止まる（その月に止まる。料金データの stopBeyond.sustainedMonths。D-256）。 */
  stopsAfterMonths?: number;
  /** 続くと止まる込みの短い名前（料金データの stopBeyond.label。stopsAfterMonths と一緒に付く）。 */
  stopLabel?: string;
  /** 仮定に基づく判定か（ホストの容量など）。 */
  assumption?: string;
  /**
   * 1 リクエストあたりの制限で、どのルートが値を決めているか（D-99）。当たっていれば制限を超えるものすべて、
   * 当たっていなければ最も重いもの 1 つ（重い順）。
   */
  causes?: CpuSource[];
  /** 無料枠・込み分の前提が数えるメーター（料金の明細の行と結ぶ。画面で超えた分の費用を出すのに使う。D-222 の補足）。 */
  meterIds?: string[];
  /** causes を文にしたもの（「個人向けのページ（SSR・CPU 15 ms）が …を超える」）。text に続けて表示する。 */
  detail?: string;
};

/** ルートの描き方の表示名（D-99）。クラスで描き方が決まるもの（ISR の閲覧と再生成）はクラスを優先する。 */
const SOURCE_MODE: Partial<Record<CpuSource['requestClass'], string>> = {
  'document-static': '静的',
  'document-ssr': 'SSR',
  'document-isr': 'ISR のキャッシュから返す',
  'isr-revalidate': 'ISR の閲覧と作り直し',
  'api-content': 'ブラウザが API で中身を取る・キャッシュの取り直し',
};

/** ルートを持たないクラスの表示名。 */
const CLASS_LABEL: Partial<Record<CpuSource['requestClass'], string>> = {
  api: 'ページから呼ぶ API',
  'api-async': '積んで別の所で動かす処理',
  'image-read': '画像の配信',
  'image-write': '画像の投稿',
  'image-transform': '画像の変換',
  'realtime-connect': 'リアルタイムの接続',
  'realtime-message': 'リアルタイムのメッセージ',
};

/** 画像（メディア）の配信のクラス（容量の段の対象外の判定。D-120）。 */
const MEDIA_CLASSES: ReadonlySet<string> = new Set(['image-read']);

/** 前提の文に入れる金額（表示のための丸め）。 */
const moneyText = (v: number, cur: Currency) =>
  cur === 'USD'
    ? `$${(Math.round(v * 100) / 100).toFixed(2)}`
    : `${Math.round(v)} 円`;

/** 表示のための丸め（小数 1 桁）。 */
const ms = (v: number) => `${Math.round(v * 10) / 10}`;
const sec = (v: number) => `${Math.round(v / 100) / 10}`;
/** 1 件の時間の上限の表し方（1 秒未満は ms、それ以上は秒。後ろに助詞が続く形。D-234）。 */
const durationText = (v: number) =>
  v < 1000 ? `${ms(v)} ms ` : `${sec(v)} 秒`;

/** 内訳 1 つの表示（「個人向けのページ（SSR・CPU 15 ms）」）。 */
export function cpuSourceText(s: CpuSource): string {
  const name =
    s.label ?? s.routeId ?? CLASS_LABEL[s.requestClass] ?? s.requestClass;
  const mode =
    s.routeId === undefined
      ? undefined
      : s.island
        ? (s.islandLabel ?? '人ごとの部分')
        : s.islandShell
          ? s.requestClass === 'document-isr'
            ? '枠をキャッシュから返す'
            : '枠の閲覧と描き直し'
          : s.part
            ? 'ページの部品が呼ぶ API'
            : s.requestClass === 'api' && s.rendering === 'spa'
              ? 'ブラウザが API で中身を取る'
              : s.requestClass === 'isr-revalidate' && !s.background
                ? 'ISR の作り直し'
                : SOURCE_MODE[s.requestClass];
  return `${name}（${mode ? `${mode}・` : ''}CPU ${ms(s.cpuMs)} ms）`;
}

/** ノードの名前の短い形（「Worker（vinext）」→「Worker」）。 */
const shortLabel = (n: ArchNode) => n.label.replace(/（.*$/, '');

/**
 * 1 リクエストあたりの CPU の制限の内訳と文（D-99）。静的なルートがこのノードを通らないなら、それも添える
 * （「静的な配置なのに？」と迷わないように）。
 */
function cpuCauses(
  sim: Simulation,
  node: ArchNode,
  planName: string,
  limit: number,
): Pick<PlatformPremise, 'causes' | 'detail'> {
  const all = sim.nodes[node.id]!.cpuSources;
  if (all.length === 0) return {};
  // 同じルートが閲覧と再生成の両方で出るときは重いほうだけ（並びは重い順）。サーバーの島（S6）は枠と別に出す（D-108）
  const seen = new Set<string>();
  const uniq = all.filter((s) => {
    const key =
      (s.routeId ?? `class:${s.requestClass}`) +
      (s.island ? ':island' : '') +
      (s.part ? ':part' : '');
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  const over = uniq.filter((s) => s.cpuMs > limit);
  const causes = over.length ? over : uniq.slice(0, 1);
  const what = causes.map(cpuSourceText).join('・');
  const head = over.length
    ? `${what}が ${planName} の 1 リクエスト ${durationText(limit)}を超えます`
    : `最も重いのは${what}で、${planName} の 1 リクエスト ${durationText(limit)}の ${Math.round((causes[0]!.cpuMs / limit) * 100)}%`;
  const viaNode = new Set(sim.architecture.routes['document-static'] ?? []);
  const bypass = viaNode.has(node.id)
    ? []
    : sim.workload.input.routes
        .filter((r) => r.rendering === 'static' && r.share > 0)
        .map((r) => r.label ?? r.id);
  const tail = bypass.length
    ? `。${bypass.join('・')}は静的なので ${shortLabel(node)} を起動しません`
    : '';
  return { causes, detail: head + tail };
}

/** 1 件の実行の上限の受け方の呼び名（D-234）。 */
const INVOCATION_TEXT = {
  http: 'リクエストの中で処理する分',
  async:
    '非同期に受けて処理する分（キューの受け手・Cron・バックグラウンド関数）',
} as const;

/**
 * 1 件の CPU・壁時計の上限の内訳の文（D-99・D-234）。CPU は重いルートを挙げる。壁時計は 1 回の実行の最大と受け方。
 * 既定の値（defaultValue）を超えて最大以下なら、設定を上げる前提を足す。
 */
function perRequestDetail(
  sim: Simulation,
  node: ArchNode,
  planName: string,
  limit: PriceBook['plans'][number]['limits'][number],
  used: number,
): Pick<PlatformPremise, 'causes' | 'detail'> {
  if (
    limit.measure !== 'cpu-ms-per-request' &&
    limit.measure !== 'wall-ms-per-request'
  )
    return {};
  const base: Pick<PlatformPremise, 'causes' | 'detail'> =
    limit.measure === 'cpu-ms-per-request'
      ? limit.invocation === undefined
        ? cpuCauses(sim, node, planName, limit.value)
        : {
            detail: `${INVOCATION_TEXT[limit.invocation]}の 1 件の CPU は最大 ${durationText(used)}で、${planName} の上限 ${durationText(limit.value)}の ${Math.round((used / limit.value) * 100)}%`,
          }
      : {
          detail: `${limit.invocation ? `${INVOCATION_TEXT[limit.invocation]}の ` : ''}1 回の実行（壁時計）は最大 ${durationText(used)}で、${planName} の上限 ${durationText(limit.value)}の ${Math.round((used / limit.value) * 100)}%`,
        };
  const d = limit.defaultValue;
  if (d === undefined || used <= d || used > limit.value) return base;
  const note = `既定の ${durationText(d)}を超えるので、設定で ${durationText(limit.value)}まで上げる前提です`;
  return { ...base, detail: base.detail ? `${base.detail}。${note}` : note };
}

function threshold(
  p: Omit<PlatformPremise, 'kind' | 'ratio' | 'hit'> & {
    used: number;
    limit: number;
  },
): PlatformPremise {
  const ratio = p.limit > 0 ? p.used / p.limit : p.used > 0 ? Infinity : 0;
  return { ...p, kind: 'threshold', ratio, hit: ratio > 1 };
}

export function assessPremises(input: {
  simulation: Simulation;
  usage: readonly MeterUsage[];
  bill: Bill;
  books: readonly PriceBook[];
}): PlatformPremise[] {
  const { simulation: sim, usage, bill } = input;
  const books = new Map(input.books.map((b) => [b.provider, b]));
  const out: PlatformPremise[] = [];
  const peak = sim.workload.peakHourFactor / SECONDS_PER_MONTH;

  // 1. 無料枠・込み分のプール（料金データの premise の文を使う）。
  //    集計の単位は料金計算と同じ（prd/03 §4・§11）: node 単位はノードごと、account 単位はプランをまたいで合算する。
  //    日次のプールは平日・休日の 1 日分のうち多いほうで判定する（料金計算も両方で超過を数える）。
  type PoolAgg = {
    accountId: string;
    provider: string;
    poolId: string;
    nodeId?: string;
    quantity: number;
    weekday: number;
    weekend: number;
    /** 最も多い日（話題・Bot の集中。D-60）。peakDay を持つ使用量が 1 つも無ければ使わない。 */
    peakDay: number;
    hasPeakDay: boolean;
    /** プールを使ったプランごとのメーターとノード（出てきた順）。前提の文と挙動はプランごとに出す。 */
    plans: Map<string, { meterIds: Set<string>; nodeIds: Set<string> }>;
  };
  const pools = new Map<string, PoolAgg>();
  const nodeById = new Map(sim.architecture.nodes.map((n) => [n.id, n]));
  const factMeters = new Map<
    string,
    { provider: string; planId: string; meterId: string; nodeIds: Set<string> }
  >();
  for (const u of usage) {
    const book = books.get(u.provider);
    const meter = book?.plans
      .find((p) => p.id === u.planId)
      ?.meters.find((m) => m.id === u.meterId);
    if (!book || !meter) continue;
    if (!meter.allowancePool) {
      if (meter.premise) {
        const key = `${u.provider}|${u.planId}|${meter.id}`;
        const f = factMeters.get(key) ?? {
          provider: u.provider,
          planId: u.planId,
          meterId: meter.id,
          nodeIds: new Set(),
        };
        f.nodeIds.add(u.nodeId);
        factMeters.set(key, f);
      }
      continue;
    }
    const pool = book.allowancePools.find((p) => p.id === meter.allowancePool)!;
    const nodeId = pool.scope === 'node' ? u.nodeId : undefined;
    const key = `${u.accountId}|${nodeId ?? ''}|${u.provider}|${pool.id}`;
    const agg = pools.get(key) ?? {
      accountId: u.accountId,
      provider: u.provider,
      poolId: pool.id,
      ...(nodeId !== undefined ? { nodeId } : {}),
      quantity: 0,
      weekday: 0,
      weekend: 0,
      peakDay: 0,
      hasPeakDay: false,
      plans: new Map(),
    };
    const uniform = u.quantity / (HOURS_PER_MONTH / 24);
    agg.quantity += u.quantity;
    agg.weekday += u.daily?.weekday ?? uniform;
    agg.weekend += u.daily?.weekend ?? uniform;
    // 集中の日の値: 指定のある使用量はその値、無い使用量は平均の日（月の均等割り）。曜日ごとの最大を混ぜて足さない
    // （平日・休日の多寡が使用量で違うと、存在しない 1 日を作ってしまう。OCL-EE85F3D0）
    agg.peakDay += u.daily?.peakDay ?? uniform;
    if (u.daily?.peakDay !== undefined) agg.hasPeakDay = true;
    const pu = agg.plans.get(u.planId) ?? {
      meterIds: new Set<string>(),
      nodeIds: new Set<string>(),
    };
    pu.meterIds.add(meter.id);
    pu.nodeIds.add(u.nodeId);
    agg.plans.set(u.planId, pu);
    pools.set(key, agg);
  }
  for (const agg of pools.values()) {
    const book = books.get(agg.provider)!;
    const pool = book.allowancePools.find((p) => p.id === agg.poolId)!;
    // 日次のプールは平日・休日の 1 日と、話題・Bot が集中する日（あれば）のうち最も多い日で判定する（D-60）
    const usual = Math.max(agg.weekday, agg.weekend);
    const spikeDay =
      pool.period === 'day' && agg.hasPeakDay && agg.peakDay > usual;
    const used =
      pool.period === 'day' ? (spikeDay ? agg.peakDay : usual) : agg.quantity;
    // 量はプールの単位で合算し、文と超過時の挙動はプランごとに出す（課金と停止のプランが同じ枠を使うことがある）。
    // プランの中で挙動が分かれるときは重いほう（止まる → 有料プランが要る → 遅くなる → 費用）を出す
    for (const [planId, pu] of agg.plans) {
      const meters = book.plans
        .find((p) => p.id === planId)!
        .meters.filter((m) => pu.meterIds.has(m.id));
      const meter = meters.reduce((a, m) =>
        OVERAGE_SEVERITY.indexOf(m.onExceed) <
        OVERAGE_SEVERITY.indexOf(a.onExceed)
          ? m
          : a,
      );
      // 枠を使うノードが文の変種を挙げていれば、枠の文の代わりにそれを使う（投稿のときに作るサイズ違いなど）
      const variant = [...pu.nodeIds]
        .map((id) => nodeById.get(id)?.premiseVariant)
        .find((v) => v !== undefined && pool.premiseVariants?.[v]);
      const text =
        meter.premise ??
        (variant !== undefined ? pool.premiseVariants![variant] : undefined) ??
        pool.premise;
      if (!text) continue;
      // ノード単位ならノードを足す（前方一致の参照は保つ）
      const id = `pool:${agg.provider}:${planId}:${pool.id}${agg.nodeId !== undefined ? `:${agg.nodeId}` : ''}`;
      // 超えても請求も停止もしない量が、込みの何倍かを超えるとその月に止まる（D-256）
      const stop = meter.onExceed === 'adjust' ? pool.stopBeyond : undefined;
      if (stop)
        out.push(
          threshold({
            id: `${id}:stop`,
            text: stop.premise,
            effect: 'block',
            nodeIds: [...pu.nodeIds],
            provider: agg.provider,
            planId,
            used,
            limit: pool.quantity * stop.multiple,
            unit: pool.unit,
            accumulates: pool.unit === 'gb-month',
          }),
        );
      out.push(
        threshold({
          id,
          text,
          effect: meter.onExceed === 'bill' ? 'cost' : meter.onExceed,
          nodeIds: [...pu.nodeIds],
          meterIds: [...pu.meterIds],
          provider: agg.provider,
          planId,
          used,
          limit: pool.quantity,
          unit: pool.unit,
          accumulates: pool.unit === 'gb-month',
          ...(stop
            ? { stopsAfterMonths: stop.sustainedMonths, stopLabel: stop.label }
            : {}),
          ...(spikeDay
            ? {
                assumption:
                  '話題・Bot の日は、上乗せの量が短い期間に集中すると仮定（月のうち最も多い日で判定）',
              }
            : {}),
        }),
      );
    }
  }
  for (const f of factMeters.values()) {
    const meter = books
      .get(f.provider)!
      .plans.find((p) => p.id === f.planId)!
      .meters.find((m) => m.id === f.meterId)!;
    out.push({
      id: `fact:${f.provider}:${f.planId}:${f.meterId}`,
      text: meter.premise!,
      kind: 'fact',
      effect: 'info',
      nodeIds: [...f.nodeIds],
      provider: f.provider,
      planId: f.planId,
      hit: false,
    });
  }

  // 1b. 金額のクレジット（料金データの premise の文を使う。D-48）。
  //     使用率は「当てられる従量の金額 / クレジットの額」。超えても止まらず、超えた分が請求される（cost）。
  //     onExhausted が block のクレジットは、超えると止まる（block。D-71）。
  //     流量と同じく伸び率で先を見込む（accumulates: false）
  for (const l of bill.lines) {
    if (l.kind !== 'credit' || !l.credit) continue;
    const credit = books
      .get(l.priceRef.provider)
      ?.plans.find((p) => p.id === l.priceRef.planId)
      ?.credits.find((c) => c.id === l.credit!.id);
    if (!credit?.premise) continue;
    out.push(
      threshold({
        id: `credit:${l.priceRef.provider}:${l.priceRef.planId}:${credit.id}`,
        text: credit.premise,
        // 使い切ると止まるクレジット（D-71）は block
        effect: credit.onExhausted === 'block' ? 'block' : 'cost',
        nodeIds: l.nodeIds,
        provider: l.priceRef.provider,
        planId: l.priceRef.planId,
        used: l.credit.eligible,
        limit: l.credit.limit,
        currency: l.currency,
        accumulates: false,
      }),
    );
  }

  // 1c. 容量の段（D-120。Vercel の Flat Rate CDN）。使用率は今月払う段の容量に対する量（次元のうち最も高いもの）。
  //     段を超えても今月の請求は増えず、翌月から上の段になる（cost）。流量なので伸び率で見込む。
  //     従量（'off'）の契約では、量が最上段を超えたときだけ出す（最上段の容量と比べる）
  for (const c of bill.capacityTiers) {
    const set = books
      .get(c.provider)
      ?.plans.find((p) => p.id === c.planId)
      ?.capacityTiers.find((s) => s.id === c.set);
    if (!set) continue;
    const tier =
      set.tiers.find((t) => t.id === c.applied) ??
      (c.fitting === null ? set.tiers[set.tiers.length - 1] : undefined);
    if (!tier) continue;
    const dim = set.dimensions.reduce((a, d) =>
      c.usage[d.id]! / tier.capacity[d.id]! >
      c.usage[a.id]! / tier.capacity[a.id]!
        ? d
        : a,
    );
    const cur = books.get(c.provider)!.currency;
    const base = {
      nodeIds: c.nodeIds,
      provider: c.provider,
      planId: c.planId,
    };
    out.push(
      threshold({
        ...base,
        id: `capacity:${c.provider}:${c.planId}:${set.id}`,
        text: set.premise,
        effect: 'cost',
        used: c.usage[dim.id]!,
        limit: tier.capacity[dim.id]!,
        unit: dim.unit,
        accumulates: false,
        detail: `今月の段: ${tier.label}。${dim.label}は段の容量の ${Math.round((c.usage[dim.id]! / tier.capacity[dim.id]!) * 100)}%`,
      }),
    );
    // 対象外になりうる使い方: 転送のうち画像（メディア）の配信の割合（事業者の判断。費用の計算は段のまま）
    const oos = set.outOfScope;
    if (!oos || c.applied === null) continue;
    const meters = new Set(
      set.dimensions.find((d) => d.id === oos.dimension)!.meterIds,
    );
    const nodes = new Set(
      usage
        .filter(
          (u) =>
            u.accountId === c.accountId &&
            u.provider === c.provider &&
            u.planId === c.planId &&
            meters.has(u.meterId),
        )
        .map((u) => u.nodeId),
    );
    let total = 0;
    let media = 0;
    for (const id of nodes) {
      const by = sim.nodes[id]?.egressGbByClass ?? {};
      for (const [cls, gb] of Object.entries(by) as [string, number][]) {
        total += gb;
        if (MEDIA_CLASSES.has(cls)) media += gb;
      }
    }
    const share = total > 0 ? media / total : 0;
    if (share <= oos.above) continue;
    out.push({
      ...base,
      id: `capacity:${c.provider}:${c.planId}:${set.id}:media`,
      text: oos.premise,
      kind: 'fact',
      effect: 'info',
      hit: false,
      detail: `画像の配信が転送の ${Math.round(share * 100)}%。対象外とされて従量で払うと、段に込みの項目は月 ${moneyText(c.onDemand, cur)}（今は段の月額 ${moneyText(tier.fee, cur)}・クレジットの前）`,
    });
  }

  // 2. 制限（Limit）: 資源シミュレーションの値と比べる
  for (const node of sim.architecture.nodes) {
    const b = node.billing;
    if (!b) continue;
    const plan = books.get(b.provider)?.plans.find((p) => p.id === b.planId);
    const nu = sim.nodes[node.id]!;
    for (const limit of plan?.limits ?? []) {
      let used: number | undefined;
      // 受け方を持つ 1 件の上限（D-234）: その受け方の流れが届くノードだけで、その受け方の最大と比べる
      const inv = limit.invocation;
      if (
        limit.measure === 'cpu-ms-per-request' &&
        node.config.kind === 'function'
      ) {
        used = inv === undefined ? nu.maxCpuMsPerRequest : nu.maxBy[inv]?.cpuMs;
      } else if (
        limit.measure === 'wall-ms-per-request' &&
        (node.config.kind === 'function' || node.config.kind === 'container')
      ) {
        used =
          inv === undefined ? nu.maxWallMsPerRequest : nu.maxBy[inv]?.wallMs;
      } else if (
        limit.measure === 'storage-gb' &&
        (node.config.kind === 'sql-db' ||
          node.config.kind === 'managed-db' ||
          node.config.kind === 'request-db' ||
          node.config.kind === 'processing-db')
      ) {
        used = nu.resources['storage-gb-month'] ?? 0;
      } else if (
        limit.measure === 'peak-concurrency' &&
        node.config.kind === 'managed-db'
      ) {
        used = (nu.peakBusyMs / 1000) * peak;
      } else if (
        limit.measure === 'writes-per-second-per-key' &&
        node.config.kind === 'kv' &&
        node.config.hotKeyShare > 0
      ) {
        used =
          (nu.resources['kv-writes'] ?? 0) * node.config.hotKeyShare * peak;
      } else if (
        limit.measure === 'emails-per-month' &&
        node.config.kind === 'email-sender'
      ) {
        // 送信のサービスの月の上限（D-95）。超えた分はその月は送れない
        used = nu.resources.emails ?? 0;
      }
      if (used === undefined) continue;
      // 同じキーへの書き込みは、超えた書き込みが失敗する（料金データの onExceed）が、サイト全体は止まらない。
      // 止める（block）のでなく遅くなる（throttle）として返すのは仮定（D-24 X-3）
      const perKey = limit.measure === 'writes-per-second-per-key';
      out.push(
        threshold({
          id: `limit:${b.provider}:${b.planId}:${limit.id}:${node.id}`,
          text:
            limit.premise ??
            `${plan!.name} の ${limit.id} は ${limit.value} ${limit.unit} まで`,
          ...(perKey
            ? {
                assumption: `集中するキーへの書き込みの割合 ${node.config.kind === 'kv' ? node.config.hotKeyShare : 0}（仮定）。超えた書き込みは失敗しますが、サイト全体は止まらないので遅くなるとして扱います（仮定）`,
              }
            : {}),
          effect: perKey
            ? 'throttle'
            : limit.onExceed === 'bill'
              ? 'cost'
              : limit.onExceed,
          nodeIds: [node.id],
          provider: b.provider,
          planId: b.planId,
          used,
          limit: limit.value,
          unit: limit.unit,
          accumulates: limit.measure === 'storage-gb',
          ...perRequestDetail(sim, node, plan!.name, limit, used),
        }),
      );
    }
  }

  // 2b. ノードが挙げた事実（部品の選び方しだいで効く。D-24）
  for (const node of sim.architecture.nodes) {
    const b = node.billing;
    if (!b || node.facts.length === 0) continue;
    const plan = books.get(b.provider)?.plans.find((p) => p.id === b.planId);
    for (const id of node.facts) {
      const fact = plan?.facts.find((f) => f.id === id);
      if (!fact) continue;
      out.push({
        id: `fact:${b.provider}:${b.planId}:${fact.id}`,
        text: fact.premise,
        kind: 'fact',
        effect: 'info',
        nodeIds: [node.id],
        provider: b.provider,
        planId: b.planId,
        hit: false,
      });
    }
  }

  // 2c. 負荷で伸びる DB の容量（D-260）。下限を超えると止まらずに伸び、費用が増える
  for (const node of sim.architecture.nodes) {
    const c = node.config;
    const peakUnits = sim.nodes[node.id]!.peakCapacityUnits;
    if (c.kind !== 'managed-db' || !c.autoscale || peakUnits === undefined)
      continue;
    const { unitName, cpuMsPerQuery, vcpuPerUnit } = c.autoscale;
    out.push(
      threshold({
        id: `db:capacity:${node.id}`,
        text: `${shortLabel(node)} は、最も混む時間帯の DB の CPU が ${c.capacityUnits} ${unitName} に収まる間は増えず、超えると自動で伸びて ${unitName} の時間の費用が増えます`,
        effect: 'cost',
        nodeIds: [node.id],
        ...(node.billing
          ? { provider: node.billing.provider, planId: node.billing.planId }
          : {}),
        used: peakUnits,
        limit: c.capacityUnits,
        unit: 'count',
        assumption: `問い合わせ 1 件の DB の CPU ${cpuMsPerQuery} ms・1 ${unitName} = ${vcpuPerUnit} vCPU（仮定）。メモリの不足で伸びる分は数えません`,
      }),
    );
  }

  // 3. ホストの容量（値は構成の仮定）
  for (const node of sim.architecture.nodes) {
    const c = node.config;
    const h = sim.nodes[node.id]!.host;
    if (c.kind !== 'host' || !h) continue;
    const base = {
      nodeIds: [node.id],
      ...(node.billing
        ? { provider: node.billing.provider, planId: node.billing.planId }
        : {}),
    };
    out.push(
      threshold({
        ...base,
        id: `host:line:${node.id}`,
        text: `回線 ${c.lineMbps} Mbps は共有で、使えるのはその一部（ピーク時間帯。話題・Bot の上乗せは短い期間に集中すると仮定）`,
        effect: 'throttle',
        used: h.peakMbps,
        limit: c.lineMbps * c.lineUsable,
        unit: 'count',
        assumption: `使える割合 ${c.lineUsable}`,
      }),
      threshold({
        ...base,
        id: `host:cpu:${node.id}`,
        text: `${c.vcpu} vCPU をピーク時間帯に使い切ると遅くなります（話題・Bot の上乗せは短い期間に集中すると仮定）`,
        effect: 'throttle',
        used: h.peakCores,
        limit: c.vcpu * c.cpuUtilMax,
        unit: 'count',
        assumption: `使用率 ${c.cpuUtilMax} まで`,
      }),
      threshold({
        ...base,
        id: `host:memory:${node.id}`,
        text: c.storesDb
          ? `メモリ ${c.memoryGB} GB に OS・DB・アプリが同居します`
          : `メモリ ${c.memoryGB} GB に OS・アプリが同居します（DB は別の置き場）`,
        effect: 'block',
        used: h.memoryGB,
        limit: c.memoryGB,
        unit: 'gb',
        assumption: '常駐メモリは仮定',
      }),
      threshold({
        ...base,
        id: `host:disk:${node.id}`,
        text: !c.storesDb
          ? c.storesImages
            ? `ディスク ${c.diskGB} GB に画像を置きます（DB は別の置き場）`
            : `ディスク ${c.diskGB} GB にアプリを置きます（DB と画像は別の置き場）`
          : c.storesImages
            ? `ディスク ${c.diskGB} GB に DB と画像を置きます`
            : `ディスク ${c.diskGB} GB に DB を置きます（画像は別の置き場）`,
        effect: 'block',
        used: h.diskGB,
        limit: c.diskGB,
        unit: 'gb',
        accumulates: true,
      }),
    );
  }

  // 4. 利用資格
  for (const v of bill.eligibilityViolations) {
    out.push({
      id: `eligibility:${v.priceRef.provider}:${v.priceRef.planId}:${v.requirement}`,
      text: v.premise,
      kind: 'fact',
      effect: 'policy',
      nodeIds: [],
      provider: v.priceRef.provider,
      planId: v.priceRef.planId,
      hit: true,
    });
  }

  // 当たっている止まる前提 → 当たっている前提 → 近い順
  const severity = (p: PlatformPremise) =>
    p.hit && (p.effect === 'block' || p.effect === 'policy')
      ? 0
      : p.hit
        ? 1
        : 2;
  return out.sort(
    (a, b) => severity(a) - severity(b) || (b.ratio ?? -1) - (a.ratio ?? -1),
  );
}
