// 満足度と開発の工数（prd/07 §9・D-18）。純粋関数だけを置く。
// 段階の境目・重み・成長の係数はシナリオのデータ（prd/07 §10.1）。関数はシナリオの値を引数で受け、既定は記事コミュニティ。
// ここの値（段階の境目・重み・ポイント・率）はすべてゲーム上の仮定で、実在の値ではない。
import type { PlatformPremise } from 'estimator';
import type { SatisfactionRules } from './scenario.ts';
import { ARTICLE_COMMUNITY } from './scenarios/article-community.ts';

export type Stage = 'good' | 'fair' | 'bad';
export const STAGE_VALUE: Record<Stage, number> = {
  good: 1,
  fair: 0.5,
  bad: 0,
};
export const STAGE_LABEL: Record<Stage, string> = {
  good: '良い',
  fair: '普通',
  bad: '悪い',
};

/** どのシナリオにもある満足度の要素。 */
export const BASE_ELEMENTS = [
  'availability',
  'speed',
  'feature',
  'freshness',
  'quality',
] as const;
/**
 * 解析のあるシナリオ（SatisfactionRules.analysis を持つ。棋譜解析）だけで判定する要素（D-238・prd/17 §5.5）。
 * ほかのシナリオでは段階を持たない（Stages に無い）ので、満足度の点も画面も今までのまま。
 */
export const ANALYSIS_ELEMENTS = ['analysisSpeed', 'analysisAccuracy'] as const;
export const ELEMENTS = [...BASE_ELEMENTS, ...ANALYSIS_ELEMENTS] as const;
export type BaseElement = (typeof BASE_ELEMENTS)[number];
export type AnalysisElement = (typeof ANALYSIS_ELEMENTS)[number];
export type Element = (typeof ELEMENTS)[number];
export type Stages = Record<BaseElement, Stage> &
  Partial<Record<AnalysisElement, Stage>>;
/** 要素ごとの重み（解析の要素は持つシナリオだけ）。 */
export type Weights = Record<BaseElement, number> &
  Partial<Record<AnalysisElement, number>>;
export const ELEMENT_LABEL: Record<Element, string> = {
  availability: '可用性',
  speed: '速さ',
  feature: '機能',
  freshness: '反映スピード',
  quality: '画質',
  analysisSpeed: '解析の速さ',
  analysisAccuracy: '解析の正確さ',
};

/** 段階を持つ要素（解析の要素は判定したシナリオの月だけ。画面と集計の並び）。 */
export const elementsOf = (stages: Partial<Stages>): Element[] =>
  ELEMENTS.filter((e) => stages[e] !== undefined);

/** シナリオが判定する要素（解析の要素は SatisfactionRules.analysis を持つシナリオだけ）。 */
export const scenarioElements = (sat: Pick<SatisfactionRules, 'analysis'>) =>
  sat.analysis ? [...ELEMENTS] : [...BASE_ELEMENTS];

/** 満足度のルール（記事コミュニティのシナリオの値。prd/07 §9.1〜9.3）。 */
export const SATISFACTION = {
  ...ARTICLE_COMMUNITY.satisfaction,
  /** 純成長率 = 獲得 × 評判 − 解約 × (1 − 評判)。可用性が悪い月は獲得 0。 */
  growth: ARTICLE_COMMUNITY.growth,
  /** 話題の月の後に残る倍率 = 1 + extra × 評判 / reference。 */
  buzz: ARTICLE_COMMUNITY.buzz,
};

/** 開発の工数のルール（ゲーム上の仮定。prd/07 §9.4）。行動の工数はシナリオによらない共通のルール。 */
export const EFFORT = {
  /** 月の総量と自前運用（VPS）の維持はシナリオの値（ここは記事コミュニティの既定）。 */
  perMonth: ARTICLE_COMMUNITY.effort.perMonth,
  selfHostedUpkeep: ARTICLE_COMMUNITY.effort.selfHostedUpkeep,
  /**
   * 自分で組む構成（OpenNext など）の毎月の維持の工数（デプロイの仕組み・依存の更新・インフラの定義の管理。仮定・D-63）。
   * VPS の自前運用（サーバーそのものの運用）より小さい。
   */
  assembledUpkeep: 1,
  /**
   * コンテナで動かすマネージドの構成（Cloud Run など）の毎月の維持の工数（コンテナのイメージのビルド・ベースイメージと依存の更新・
   * デプロイの設定の管理。仮定・D-88）。インフラの定義を自分で持つ構成（OpenNext の 1）より小さい。
   */
  containerUpkeep: 0.5,
  /** 設定の変更の工数（仮定）。 */
  /**
   * 設定の工数（仮定）。解析の区切り方（D-236）は解析の処理の分け方・保存と再開の書き換えなので 2、候補の数は解析の呼び方と
   * 結果の形を少し変えるだけなので 1。
   */
  setting: {
    format: 1,
    variants: 1,
    isr: 0,
    analysisUnit: 2,
    candidates: 1,
    // 詳細解析の範囲（D-246）: 詳細解析を頼むボタンと、頼まれた局だけを積む処理（仮定）
    analysisScope: 1,
    // 台数（D-251）: 同じ形のマシンを足すだけ（設定をまとめて配る仮定）
    analysisMachines: 1,
  },
  /** ISR の再検証を時間からオンデマンドに切り替える実装（更新のたびに revalidatePath を呼ぶ。D-49。仮定）。 */
  onDemandSwitch: 2,
  /**
   * ページの描き方を替える工数（D-107・RS-08。仮定）。枠 + API にする（ページを Client Component・アイランドと API に分ける）は
   * SSR の最適化と同じ 4、それ以外（毎回描く ↔ キャッシュ・静的 ↔ キャッシュ: キャッシュのヘッダ・消す処理・prerender の切り替え）は 3。
   * 期限 ↔ オンデマンド（S2 ↔ S3）は onDemandSwitch・期限の値だけは設定の工数（0）。フレームワークを替えるのは作り直し（D-81）。
   * comments: ページの部品「コメント欄」の描き方（D-82 の設定をルートの部品に移した。D-109）。コメント欄をサーバーで描く形と
   * ブラウザで読み込む形の書き換え（記事のページに含めるなら、コメントの投稿のたびに再検証・ビルドを起こす実装も）で、どちらの向きも 2。
   */
  route: { toApi: 4, other: 3, comments: 2 },
  optimize: 4,
  /** SSR の最適化 1 段で減る CPU と下限。 */
  optimizeStepMs: 5,
  minSsrCpuMs: 5,
  /** 機能ポイントがこれだけ増えるごとに SSR の CPU が 1 ms 重くなる（上限あり）。 */
  featurePointsPerSsrMs: 10,
  maxSsrDriftMs: 5,
  plan: 0,
  /**
   * さくらの VPS の上位プランへの変更（スケールアップ）: 停止して変更し、ディスクの拡張は利用者の作業（D-27）。
   * 一度きりの工数。停止は計画的で短いので「止まった月」には数えない。
   */
  scaleUp: 2,
  /** さくらの VPS のストレージ変更オプション（スケールアップから申し込む。停止とディスクの拡張。D-30）。 */
  storageOption: 2,
  /**
   * 部品の差し替え（D-24・prd/07 §11.3）。ISR のキャッシュ・画像は翌月から。DB はデータの移行があるので
   * 乗り換えと同じく進行中の状態を持ち、工数を入れ終えた翌月に切り替える（期間中は新旧の両方の DB の費用）。
   */
  component: {
    isrCache: 2,
    images: 2,
    realtime: 4,
    frontCdn: 2,
    ogp: 2,
    // API の応答のキャッシュ（D-37）。ISR のキャッシュ・前段の CDN と同じ大きさ
    apiCache: 2,
    // CloudFront の料金（従量 ↔ 定額のプラン。D-61）。設定の変更に近いので 1（仮定）
    cdnPlan: 1,
    // CDN の無効化のまとめ方（D-79）。自作の無効化の処理（OpenNext の override）を書く・戻すので 1（仮定）
    cdnInvalidation: 1,
    // Cloud Run の最小インスタンス数（D-88）。設定の 1 行を変えて再デプロイするだけなので 1（仮定）
    minInstances: 1,
    // 込みを超えたとき（Amplify Gen 3 の overage。D-256）。コンソールの設定を切り替えるだけなので 1（仮定）
    overage: 1,
    // DB のバックアップ（D-93）。マネージドの DB は設定を変えるだけなので 1（仮定）。VPS の自前のバックアップは selfBackup.setup
    dbBackup: 1,
    // メール送信の先を替える（D-95）。API のキー・SMTP の設定と、送る元のドメインの認証（DNS）を設定し直すので 1（仮定）
    email: 1,
    // 解析の置き場（D-235）。worker を立てる・エンジンを WebAssembly で配る・結果を受ける API を作るので 3（仮定）
    analysis: 3,
    // 保存の形（D-237）。表の作り直しと、たまった結果の詰め直し（移し替え）をするので 3（仮定）
    storage: 3,
  },
  /**
   * VPS の DB の自前のバックアップ（日次のダンプとバイナリログをオブジェクトストレージへ送る。D-93）。仕組みを作る一度きりの工数と、
   * ジョブの失敗の見張り・復元の確かめの毎月の工数（ゲーム上の仮定）。
   */
  selfBackup: { setup: 3, upkeep: 0.5 },
  // DB の差し替えと API の置き場の移し替え（API と DB を一緒に移す。D-65）で共通の大きさ（仮定）
  dbSwap: { perMonth: 6, months: 1 },
  /**
   * 主のアカウント以外の事業者のアカウント 1 つごとの、毎月の維持の工数（請求の確認・権限・障害の窓口・ダッシュボードの設定。
   * AX-11・D-52。D-123 で構成の既定に含まれるアカウントも数え、既定の分は月の工数に足す）。
   */
  accountUpkeep: 0.5,
  /** 新しい事業者のアカウントを足す部品を差すときの、一度きりの工数（接続の設定・ドメイン・秘密の受け渡し。AX-11・D-52）。 */
  accountSetup: 1,
  /** 乗り換え: 月あたりの工数と、必要な月数（VPS が絡むと長い）。 */
  migrationPerMonth: 6,
  /** recontract: 同じ事業者の下位プランへ契約し直してデータを移す（さくらの VPS 4GB → 2GB。D-27）。 */
  migrationMonths: { serverless: 2, selfHosted: 3, recontract: 2 },
  /**
   * アプリの作り直し（フレームワークを替える。D-81・prd/10 F-06）: 月あたりの工数と、必要な月数（仮定）。
   * 合計 24 は乗り換え（12〜18）より重い。月の工数 10 のうち 8 を取るので、作り直しの間は機能開発がほぼ止まる
   * （維持の工数がある構成では残りをすべて取り、そのぶん長くかかる）。
   */
  rewrite: { perMonth: 8, months: 3 },
} as const;

/**
 * コンテナの冷えた起動（Cloud Run の最小インスタンス 0。D-88）。届いた閲覧のうち、動いているインスタンスが無く起動を待つ割合が
 * heavyShare 以上の月は、速さの重さを 1 つ数える（ゲーム上の仮定。起動の秒数の出典は無い）。
 */
export const COLD_START = { heavyShare: 0.05 } as const;

/** 速さの「重さ」の数（0〜3）。 */
export function speedHeaviness(
  input: {
    ssrCpuMs: number;
    imageKB: number;
    variants: number;
    premises: readonly PlatformPremise[];
    /** SPA の初回表示（シェル → JS → API の順に待つ）。重さを 1 つ数える（ゲーム上の仮定・prd/10 F-05）。 */
    firstLoadHeavy?: boolean;
    /** Astro の初回表示（JS はアイランドの分だけ）。重さを 1 つ減らす（0 より下げない。ゲーム上の仮定・D-68）。 */
    firstLoadLight?: boolean;
    /** コンテナの冷えた起動を待つ閲覧が多い（COLD_START.heavyShare 以上）。重さを 1 つ数える（ゲーム上の仮定・D-88）。 */
    coldStart?: boolean;
  },
  sat: SatisfactionRules = SATISFACTION,
): number {
  const s = sat.speed;
  const near = input.premises.some(
    (p) => p.effect === 'throttle' && !p.hit && (p.ratio ?? 0) >= s.nearRatio,
  );
  const heavy =
    (input.ssrCpuMs >= s.heavySsrCpuMs ? 1 : 0) +
    (input.imageKB >= s.heavyImageKB || input.variants <= 1 ? 1 : 0) +
    (near ? 1 : 0) +
    (input.firstLoadHeavy ? 1 : 0) +
    (input.coldStart ? 1 : 0);
  return input.firstLoadLight ? Math.max(0, heavy - 1) : heavy;
}

export type JudgeInput = {
  /** 止まる前提に当たった（block・upgrade-required。規約違反は別に扱う）。 */
  blocked: boolean;
  /** 偶発的な障害・乗り換えの切り替えの月。 */
  degraded: boolean;
  ssrCpuMs: number;
  imageKB: number;
  variants: number;
  revalidateSec: number;
  /** 今月までの累積の機能ポイント。 */
  featurePoints: number;
  month: number;
  premises: readonly PlatformPremise[];
  /** ISR のキャッシュを使わない（毎回 SSR なので記事は常に新しい。D-24）。 */
  uncached?: boolean;
  /** 書き込みが他の拠点にすぐ反映されない DB（KV を DB の代わり）。反映スピードを 1 段下げる（仮定・D-24）。 */
  eventuallyConsistent?: boolean;
  /** 即時反映（オンデマンド ISR）の要件を満たさない。さらに 1 段下げる（仮定・D-32）。 */
  onDemandUnmet?: boolean;
  /**
   * 新しく投稿された記事が、投稿した人に開けるまでの許容を超える（記事をビルドし直す形。ビルドまでページが無い）。
   * さらに 1 段下げる（コミュニティの要件を満たさない。仮定・D-104）。
   */
  newPostDelayed?: boolean;
  /**
   * コメントが遅れて見える時間と、コメントの反映スピードの段階の境目（D-85）。コメントを記事のページに含め、時間で再検証・ビルドするときだけ
   * （遅れ = 間隔）。省略はコメントがすぐ見える（ブラウザで読み込む・オンデマンド・キャッシュしない）。反映スピードは記事とコメントの悪い方。
   */
  commentFreshness?: { delaySec: number; good: number; fair: number };
  /** SPA の初回表示（速さの重さを 1 つ数える。仮定・prd/10 F-05）。 */
  firstLoadHeavy?: boolean;
  /** Astro の初回表示（速さの重さを 1 つ減らす。仮定・D-68）。 */
  firstLoadLight?: boolean;
  /** コンテナの冷えた起動を待つ閲覧が多い（速さの重さを 1 つ数える。仮定・D-88）。 */
  coldStart?: boolean;
  /** 画質の判定に使う大きさ（省略は imageKB。画像の形式では画質を下げない。D-47・D-58）。 */
  qualityImageKB?: number;
  /** 画質を 1 段下げる（記事のデザインの刷新を断った・粗い画像が多い。仮定・D-47）。 */
  qualityDown?: boolean;
  /** 速さを 1 段下げる（CDN の定額のプランの込みを超え続け、配信の性能が調整された。仮定・D-61）。 */
  speedDown?: boolean;
  /**
   * メールの送信の上限に当たり、判定の日（平日・休日・話題の日のうち最も多い日）に届かなかったメールの割合（0〜1。D-117）。
   * 0 より大きければ機能を 1 段下げ、EMAIL_UNDELIVERED.badShare 以上なら「悪い」にする。サイトは動いているので、
   * 可用性ではなく機能で数える（登録の確認・パスワードの再設定・通知が届かない。ゲーム上の仮定）。
   */
  emailUndeliveredShare?: number;
};

/**
 * メールが届かない月の機能の段階（D-117・ゲーム上の仮定・出典なし）。判定の日のメールの半分以上が届かない
 * （通数が上限の 2 倍以上）なら、登録の確認を待つ新しい会員の多くが登録を終えられないとみて「悪い」にする。
 */
export const EMAIL_UNDELIVERED = { badShare: 0.5 } as const;

/**
 * CDN の定額のプランの込みを超えたときの性能の調整（ゲーム上の仮定・D-61）。公式は「最初の月の 3 倍までの急増は影響しない」
 * 「超えた状態は 2〜3 か月以上で評価する」「調整は超えた量に比例する」と書く（CloudFront の定額のプラン）。
 * ゲームでは、込みの spikeRatio 倍を超えた月、または sustainedMonths か月続けて超えた月に、速さを 1 段下げる。
 */
export const FLAT_PLAN_ADJUST = { spikeRatio: 3, sustainedMonths: 2 } as const;

export const STAGE_DOWN: Record<Stage, Stage> = {
  good: 'fair',
  fair: 'bad',
  bad: 'bad',
};

/** 機能開発の累計と期待の比から「機能」の段階を決める（メールが届かない分の下げは含めない。judgeStages と画面で共用）。 */
export function featureStageOf(
  ratio: number,
  ft: SatisfactionRules['feature'],
): Stage {
  return ratio >= ft.good ? 'good' : ratio >= ft.fair ? 'fair' : 'bad';
}

export function judgeStages(
  i: JudgeInput,
  sat: SatisfactionRules = SATISFACTION,
): Stages {
  const throttled = i.premises.some((p) => p.hit && p.effect === 'throttle');
  const heavy = speedHeaviness(i, sat);
  const q = sat.quality;
  const f = sat.freshness;
  const ft = sat.feature;
  const featureRatio = i.featurePoints / (ft.expectedPerMonth * i.month);
  const speed: Stage =
    throttled ||
    heavy >= 3 ||
    i.imageKB >= (sat.speed.veryHeavyImageKB ?? Infinity)
      ? 'bad'
      : heavy >= 1
        ? 'fair'
        : 'good';
  return {
    availability: i.blocked ? 'bad' : i.degraded ? 'fair' : 'good',
    speed: i.speedDown ? STAGE_DOWN[speed] : speed,
    feature: ((): Stage => {
      const base = featureStageOf(featureRatio, ft);
      const share = i.emailUndeliveredShare ?? 0;
      if (share >= EMAIL_UNDELIVERED.badShare) return 'bad';
      return share > 0 ? STAGE_DOWN[base] : base;
    })(),
    freshness: ((): Stage => {
      const base: Stage = i.uncached
        ? 'good'
        : i.revalidateSec <= f.good
          ? 'good'
          : i.revalidateSec <= f.fair
            ? 'fair'
            : 'bad';
      const a = i.eventuallyConsistent ? STAGE_DOWN[base] : base;
      const unmet = i.onDemandUnmet ? STAGE_DOWN[a] : a;
      const article = i.newPostDelayed ? STAGE_DOWN[unmet] : unmet;
      const c = i.commentFreshness;
      if (!c) return article;
      const comment: Stage =
        c.delaySec <= c.good ? 'good' : c.delaySec <= c.fair ? 'fair' : 'bad';
      return STAGE_VALUE[comment] < STAGE_VALUE[article] ? comment : article;
    })(),
    quality: ((): Stage => {
      const kb = i.qualityImageKB ?? i.imageKB;
      const base: Stage = kb >= q.good ? 'good' : kb >= q.fair ? 'fair' : 'bad';
      return i.qualityDown ? STAGE_DOWN[base] : base;
    })(),
  };
}

/** 満足度 S（0〜1）= Σ 重み × 段階の数値。 */
export function satisfactionScore(
  stages: Stages,
  weights: Weights = SATISFACTION.weights,
): number {
  // 段階の無い要素（解析の要素を判定しないシナリオ）は足さない。足す順は今までと同じ（記事・受託の点は 1 ビットも変わらない）
  return elementsOf(stages).reduce(
    (sum, e) => sum + (weights[e] ?? 0) * STAGE_VALUE[stages[e]!],
    0,
  );
}

/** 評判 = (今月 + 前月) / 2。1 か月目は今月の値（U-3）。 */
export function reputation(current: number, previous?: number): number {
  return previous === undefined ? current : (current + previous) / 2;
}

/** 純成長率の内訳。可用性が「悪い」月は獲得 0（見られないので口コミが止まる）。 */
export function growthFromReputation(
  rep: number,
  availabilityBad: boolean,
  g: { acquisition: number; churn: number } = SATISFACTION.growth,
): { acquisition: number; churn: number; net: number } {
  const acquisition = availabilityBad ? 0 : g.acquisition * rep;
  const churn = g.churn * (1 - rep);
  return { acquisition, churn, net: acquisition - churn };
}

/** 話題の月の後に基準の PV に掛かる倍率。 */
export function buzzLasting(
  rep: number,
  b: { extra: number; reference: number } = SATISFACTION.buzz,
): number {
  return 1 + (b.extra * rep) / b.reference;
}

/** 機能開発で重くなった分を含む SSR の CPU（ms）。 */
export function effectiveSsrCpuMs(
  baseMs: number,
  optimizations: number,
  featurePoints: number,
): number {
  const drift = Math.min(
    EFFORT.maxSsrDriftMs,
    Math.floor(featurePoints / EFFORT.featurePointsPerSsrMs),
  );
  return Math.max(
    EFFORT.minSsrCpuMs,
    baseMs + drift - EFFORT.optimizeStepMs * optimizations,
  );
}

export type EffortBreakdown = {
  total: number;
  upkeep: number;
  /** 他の事業者の管理（主のアカウント以外のアカウントの維持。D-52・D-123）。古い保存の報告には無い。 */
  accounts?: number;
  /**
   * 月の工数（total）のうち、構成の既定の部品での他の事業者の管理の分として基礎に足した量（D-123）。
   * total − accountAllowance がシナリオの基礎（チームが増えた分を含む）。古い保存の報告には無い（0 とみなす）。
   */
  accountAllowance?: number;
  interrupt: number;
  /** 機能の追加の作業（提案への対応。機能開発に数える。D-29）。 */
  featureWork: number;
  /** 提案の機能の加点（作業の月に足す。総量の外）。 */
  featureBonus: number;
  migration: number;
  actions: number;
  /** その月の機能開発 = 余り + 機能の追加の作業 + 加点。 */
  feature: number;
};

/**
 * 月の工数の配分（prd/07 §9.4）。維持 → 割り込み → 乗り換え → 行動の順に取り、余りが機能開発。繰り越さない。
 * 乗り換えは残りがあるだけ進める（足りなければ延びる）。行動は事前に残りの範囲で選ばせる前提で、足りなければ削る。
 */
export function allocateEffort(input: {
  upkeep: number;
  /** 他の事業者の管理（D-52・D-123）。維持の次に取る。 */
  accounts?: number;
  /** 構成の既定の部品での他の事業者の管理の分（D-123）。月の総量に足す。 */
  accountAllowance?: number;
  interrupt?: number;
  /** 機能の追加の作業（提案への対応）と、その加点（作業が削られたら同じ割合で減る）。 */
  featureWork?: number;
  featureBonus?: number;
  /** 乗り換えに今月入れたい量（0 なら乗り換え中でない）。 */
  migrationWanted: number;
  actions: number;
  /** 月の基礎の総量（チームが増えると増える）。accountAllowance は別に足す。 */
  perMonth?: number;
}): EffortBreakdown {
  const accountAllowance = input.accountAllowance ?? 0;
  const total = (input.perMonth ?? EFFORT.perMonth) + accountAllowance;
  let left = total;
  const take = (want: number) => {
    const got = Math.max(0, Math.min(want, left));
    left -= got;
    return got;
  };
  const upkeep = take(input.upkeep);
  const accounts = take(input.accounts ?? 0);
  const interrupt = take(input.interrupt ?? 0);
  const wanted = input.featureWork ?? 0;
  const featureWork = take(wanted);
  const featureBonus =
    wanted > 0 ? ((input.featureBonus ?? 0) * featureWork) / wanted : 0;
  const migration = take(input.migrationWanted);
  const actions = take(input.actions);
  return {
    total,
    accountAllowance,
    upkeep,
    accounts,
    interrupt,
    featureWork,
    featureBonus,
    migration,
    actions,
    feature: left + featureWork + featureBonus,
  };
}

export type PolicyOutcome = 'ok' | 'warned' | 'grace' | 'suspended';

/**
 * 規約違反（利用資格の前提）の扱い（D-19）。最初の月は指摘、翌月も違反したままならアカウント停止。
 * 指摘を受けてから乗り換えを始めていれば、乗り換えの期間中は猶予を満たしたとみなす（新旧を両方動かしている期間）。
 * プラン変更は翌月から効くので、指摘の月に変えれば翌月は違反しない。
 */
export function policyStep(input: {
  warnedMonth: number | null;
  violating: boolean;
  migrating: boolean;
  month: number;
}): { warnedMonth: number | null; outcome: PolicyOutcome } {
  if (!input.violating) return { warnedMonth: null, outcome: 'ok' };
  if (input.warnedMonth === null)
    return { warnedMonth: input.month, outcome: 'warned' };
  return {
    warnedMonth: input.warnedMonth,
    outcome: input.migrating ? 'grace' : 'suspended',
  };
}
