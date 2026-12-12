// 見積モード（D-73）の計算と入力の扱い。純粋関数（DOM・時刻・I/O に触れない）。画面は estimate-mode.tsx。
// 料金は catalog の composeStack と estimator の estimate を直接呼ぶ。game から使うのは、選べる部品の規則と
// テンプレートの Workload の組み立て（ゲームの 1 か月目と同じ数え方。game の estimate-mode.ts）と、設定の選択肢だけ。
import {
  composeStack,
  JAPAN_TAX_ASSUMPTION,
  JP_CONSUMPTION_TAX_RATE,
  japanTaxOf,
  loadPriceBooks,
  SLOT_LABELS,
  STACK_DEFS,
  withoutUnusedEmail,
  type Choices,
  type JapanTaxTreatment,
  type SlotId,
} from 'catalog';
import {
  estimate,
  type ArchitectureInput,
  type LineItem,
  type PlatformPremise,
  type PriceBook,
} from 'estimator';
import {
  analyzeSlot,
  setupSlots,
  type SlotCompareRow,
  COMMITMENTS,
  commitmentEligible,
  commitmentTerms,
  PAYMENT_LABEL,
  COMMENTS_IN_BROWSER,
  DEFAULT_ANALYSIS_UNIT,
  DEFAULT_ANALYSIS_MACHINES,
  DEFAULT_ANALYSIS_SCOPE,
  analysisMachinesOf,
  DEFAULT_CANDIDATES,
  defaultRevalidateSec,
  estimateComponents,
  estimateWorkload,
  frameworkOnStack,
  frameworksOf,
  hiddenSettings,
  fixedImageFormat,
  IMAGE_FORMAT_KB,
  imageFormatInactiveReason,
  pageWireframes,
  revalidateSettingOf,
  routePlanRows,
  articleFamily,
  articleShellPerPage,
  partsOfComments,
  publicRouteId,
  ROUTE_PARTS,
  staticBuildOf,
  validRouteOverrides,
  withRouteChoice,
  ROUTE_STRATEGIES,
  SCENARIOS,
  SETTINGS,
  stackName,
  stackOffered,
  STACKS,
  USD_JPY,
  type FrameworkId,
  type RouteOverrides,
  type RoutePlanRow,
  type RouteRowStatus,
  type RouteStrategyId,
  type Scenario,
} from 'game';
import { isStoppingLimit } from '../premise-view.ts';
import { diagramArchitecture } from '../system-diagram-model.ts';
import {
  editParts,
  partsOfStack,
  prunePartsMemory,
  rememberCurrent,
  stackGroupOf,
  type PartsMemory,
} from '../parts-memory.ts';
import { commentOptionsOf } from '../comments-choice.ts';

export const BOOKS: readonly PriceBook[] = loadPriceBooks();

/** テンプレート（ゲームのシナリオのアプリの形を使う。値はテンプレートの既定で実測ではない）。 */
export const TEMPLATES = [
  { id: 'article', scenarioId: 'article-community', label: '記事コミュニティ' },
  {
    id: 'business',
    scenarioId: 'contract-operations',
    label: '業務アプリ（ログインして使う）',
  },
  // 開発中（prd/17 PR-2・D-233）: ゲームのシナリオと同じく `?preview=1` のときだけ選べる（templateOffered）
  {
    id: 'kifu',
    scenarioId: 'kifu-analysis',
    label: '棋譜解析（重い解析・開発中）',
    preview: true,
  },
] as const;
export type TemplateId = (typeof TEMPLATES)[number]['id'];

/** 選べるテンプレートか。開発中のもの（preview）は、開発中の印が立っているとき（web の previewEnabled）だけ。 */
export const templateOffered = (
  id: string | undefined,
  preview: boolean,
): boolean =>
  TEMPLATES.some((t) => t.id === id && (preview || !('preview' in t)));

/** テンプレートの選択肢（登録順。開発中のものは preview のときだけ）。 */
export const templateOptions = (preview: boolean) =>
  TEMPLATES.filter((t) => templateOffered(t.id, preview));

export const PV_PRESETS = [
  10_000, 100_000, 300_000, 1_000_000, 3_000_000, 10_000_000, 30_000_000,
] as const;
const PV_MIN = 1_000;
const PV_MAX = 100_000_000;

export type ImageFormat = keyof typeof IMAGE_FORMAT_KB;
export const IMAGE_FORMATS: readonly { id: ImageFormat; label: string }[] = [
  { id: 'jpeg', label: 'JPEG（そのまま）' },
  { id: 'webp', label: 'WebP' },
  { id: 'avif', label: 'AVIF' },
];
export const VARIANTS = [3, 2, 1] as const;
/** チームの人数（席）の上限。 */
export const SEATS_MAX = 100;

export type EstimateInput = {
  template: TemplateId;
  /** 月の PV。 */
  pv: number;
  framework: FrameworkId;
  /** 構成の id（catalog の STACK_DEFS）。 */
  stack: string;
  /** 選んだ部品（選べるスロットだけ）。 */
  parts: Choices;
  /** 再検証の間隔・API のキャッシュの期間・ビルドの間隔（秒。オンデマンドは 0）。フレームワークで意味が替わる。 */
  revalidateSec: number;
  /**
   * 記事のページのコメント欄（ページの部品。D-82・D-109。0 ブラウザで読み込む・1 記事のページに含める）。
   * 選べないテンプレート・SPA・枠 + API の記事では 0。
   */
  comments: number;
  imageFormat: ImageFormat;
  variants: number;
  /**
   * 解析の区切り方（game の SETTINGS.analysisUnit の値。D-236）と 1 局面に残す候補の数。解析のあるテンプレート（棋譜解析）だけで
   * 選び、ほかのテンプレートでは既定のまま（効かない）。
   */
  analysisUnit: number;
  candidates: number;
  /** 詳細解析の範囲（game の SETTINGS.analysisScope の値。0 全局・1 希望した棋譜だけ。併用の置き場だけで効く。D-246）。 */
  analysisScope: number;
  /** 台で借りるマシンの台数（game の SETTINGS.analysisMachines の値。1・2・4・8。台で借りる実行先だけで効く。D-251）。 */
  analysisMachines: number;
  /** チームの人数（管理画面を使う人。席）。席課金のプランだけ費用が変わる（D-76）。 */
  seats: number;
  /** 選んだページごとの描き方（フレームワークの既定と違うものだけ。D-107）。 */
  routes: RouteOverrides;
};

export const scenarioOfTemplate = (t: TemplateId): Scenario =>
  SCENARIOS[TEMPLATES.find((x) => x.id === t)!.scenarioId]!;

const stackIndexOf = (id: string) => STACKS.findIndex((s) => s.id === id);

/** 選べる設定（シナリオ・フレームワークで隠すものは出さない）。 */
export function settingsOf(
  template: TemplateId,
  framework: FrameworkId,
  /** 選んだページごとの描き方（記事の描き方で出す設定が変わる。D-107）。 */
  routes?: RouteOverrides,
) {
  const scenario = scenarioOfTemplate(template);
  const hidden = hiddenSettings({ scenario, framework, routes });
  const revalidateKey = revalidateSettingOf(
    framework,
    articleFamily({ scenario, framework, routes }),
  );
  return {
    revalidate: hidden.includes(revalidateKey)
      ? null
      : {
          key: revalidateKey,
          label: SETTINGS[revalidateKey].label,
          note: SETTINGS[revalidateKey].note,
          options: SETTINGS[revalidateKey].options,
        },
    // コメント欄は記事のページの部品（D-109）。選べるのは記事のページが HTML のときだけ
    comments:
      commentOptionsOf(scenario, framework, routes).length === 0
        ? null
        : {
            label: ROUTE_PARTS.comments.label,
            note: ROUTE_PARTS.comments.note,
            options: ROUTE_PARTS.comments.options,
          },
    format: !hidden.includes('format'),
    variants: !hidden.includes('variants'),
    // 解析の区切り方・候補の数（D-236）は解析のあるテンプレートだけ
    analysis: !hidden.includes('analysisUnit'),
  };
}

/** 席の数を 1〜SEATS_MAX の整数に直す（読めない値は 1）。 */
export const normalizeSeats = (n: number | undefined): number =>
  n !== undefined && Number.isFinite(n)
    ? Math.min(SEATS_MAX, Math.max(1, Math.round(n)))
    : 1;

/**
 * 入力を選べる組み合わせに直す（URL から読んだ値・テンプレートを替えた後など）。選べない値は既定にする。
 * 部品は始める画面と同じ規則で選べるものだけを残し、残りは既定（game の estimateComponents）。
 */
export function normalizeInput(raw: Partial<EstimateInput>): EstimateInput {
  const template: TemplateId = TEMPLATES.some((t) => t.id === raw.template)
    ? raw.template!
    : 'article';
  const scenario = scenarioOfTemplate(template);
  const fws = frameworksOf(scenario);
  const framework =
    raw.framework && fws.allowed.includes(raw.framework)
      ? raw.framework
      : fws.default;
  const wanted = raw.stack !== undefined ? stackIndexOf(raw.stack) : -1;
  const stackIndex =
    // 隠した構成（D-100）の URL は、一覧の最初の構成にする
    wanted >= 0 && stackOffered(wanted, framework)
      ? wanted
      : STACKS.find((s) => stackOffered(s.index, framework))!.index;
  const pv =
    raw.pv !== undefined && Number.isFinite(raw.pv)
      ? Math.min(PV_MAX, Math.max(PV_MIN, Math.round(raw.pv)))
      : scenario.scale.startPV;
  const routes = validRouteOverrides(
    scenario,
    stackIndex,
    framework,
    raw.routes,
  );
  const settings = settingsOf(template, framework, routes);
  const parts = estimateComponents(
    scenario,
    stackIndex,
    framework,
    raw.parts ?? {},
  ).chosen;
  const revalidateSec =
    settings.revalidate?.options.some((o) => o.value === raw.revalidateSec) ===
    true
      ? raw.revalidateSec!
      : defaultRevalidateSec(framework, stackIndex, scenario, routes, parts);
  const comments =
    settings.comments?.options.some((o) => o.value === raw.comments) === true
      ? raw.comments!
      : COMMENTS_IN_BROWSER;
  const imageFormat =
    settings.format && IMAGE_FORMATS.some((f) => f.id === raw.imageFormat)
      ? raw.imageFormat!
      : 'jpeg';
  const variants =
    settings.variants && VARIANTS.some((v) => v === raw.variants)
      ? raw.variants!
      : 3;
  const pick = (
    key: 'analysisUnit' | 'candidates' | 'analysisScope' | 'analysisMachines',
    fallback: number,
  ) =>
    settings.analysis && SETTINGS[key].options.some((o) => o.value === raw[key])
      ? raw[key]!
      : fallback;
  const analysisUnit = pick('analysisUnit', DEFAULT_ANALYSIS_UNIT);
  const candidates = pick('candidates', DEFAULT_CANDIDATES);
  const analysisScope = pick('analysisScope', DEFAULT_ANALYSIS_SCOPE);
  const analysisMachines = pick('analysisMachines', DEFAULT_ANALYSIS_MACHINES);
  const seats = normalizeSeats(raw.seats);
  return {
    template,
    pv,
    framework,
    stack: STACKS[stackIndex]!.id,
    parts,
    revalidateSec,
    comments,
    imageFormat,
    variants,
    analysisUnit,
    candidates,
    analysisScope,
    analysisMachines,
    seats,
    routes,
  };
}

/**
 * テンプレート・フレームワーク・構成を替える（始める画面と同じ規則。D-103・D-107）。
 * 再検証・記事のキャッシュ・ビルドの間隔は、替える前の既定のままなら（選んでいない）替えた先の既定にし、
 * 選んだ値は替えた先で選べるときだけ残す（選べないものは normalizeInput が既定にする）。
 * ページごとの描き方（rp.〜）は替えた先で選べるものだけを残す（normalizeInput の validRouteOverrides）。
 */
function withContext(
  input: EstimateInput,
  next: Partial<EstimateInput>,
): Partial<EstimateInput> {
  const followsDefault =
    input.revalidateSec ===
    defaultRevalidateSec(
      input.framework,
      stackIndexOf(input.stack),
      scenarioOfTemplate(input.template),
      input.routes,
      input.parts,
    );
  if (!followsDefault) return next;
  // 替えた先の既定（revalidateSec を渡さずに直す）
  const { revalidateSec: _, ...rest } = { ...input, ...next };
  return { ...next, revalidateSec: normalizeInput(rest).revalidateSec };
}

/**
 * 構成を選ぶ（構成のタブ・比較の表）。別の構成に替えるときだけ部品の選択を空にして既定にする。
 * 今の構成を選び直しても部品は保つ（OCL-83383F50）。再検証などの値は withContext の規則で付け替える。
 * 構成が先（D-113・D-115）なので、今のフレームワークを載せられない構成（Astro × AWS など）を選ぶと、フレームワークを
 * シナリオの並びで最初の載せられるもの（game の frameworkOnStack。始める画面と同じ）に替える。
 */
export function withStack(
  input: EstimateInput,
  stack: string,
  /** 替えた先の部品（覚えている構成の記憶。省略は空 = 既定）。再検証の既定はこの部品で決める（D-125・OCL-3CBB2E6A）。 */
  parts: Choices = {},
): Partial<EstimateInput> {
  if (stack === input.stack) return {};
  const i = stackIndexOf(stack);
  const framework =
    i < 0
      ? input.framework
      : frameworkOnStack(
          scenarioOfTemplate(input.template),
          i,
          input.framework,
        );
  return withContext(
    input,
    framework === input.framework
      ? { stack, parts }
      : { stack, framework, parts },
  );
}

/**
 * 部品の選択の記憶（組 = 同じ事業者のプランの組 → 生の選択。D-116 の補足・D-176）。同じ組のプラン（Vercel の Hobby / Pro など）は
 * 選択を共有し、今のプランで選べないものも残して、選べるプランに戻ったら戻す。今の構成の組の記憶は、構成を替えるときに今の選択で
 * 書き戻す（rememberCurrent）ので、部品を選び直すときは withPartsRemembered で選び直したスロットだけを書き換える。
 */
export type PartsByGroup = PartsMemory;

/**
 * 構成を替えるときの部品の記憶: 今の構成の選択を組の記憶へ書き戻し、替えた先の組の記憶をその構成で選べるものにして部品にする
 * （withStack に渡し、再検証の既定もその部品で決める。OCL-3CBB2E6A）。フレームワークが替わる（載せられない構成を選んだ）ときは、
 * 組のどのプランでも選べなくなったものを記憶から落とす（keptParts）。計算・URL は今の構成の parts だけ。
 */
export function withStackRemembered(
  input: EstimateInput,
  stack: string,
  memory: PartsByGroup,
): { input: EstimateInput; memory: PartsByGroup } {
  const scenario = scenarioOfTemplate(input.template);
  const saved = rememberCurrent(
    memory,
    input.parts,
    scenario,
    stackIndexOf(input.stack),
    input.framework,
  );
  const i = stackIndexOf(stack);
  const parts =
    i < 0 ? {} : (partsOfStack(saved, scenario, i, input.framework) ?? {});
  const next = normalizeInput({
    ...input,
    ...withStack(input, stack, parts),
  });
  return {
    input: next,
    memory: next.framework === input.framework ? saved : keptParts(saved, next),
  };
}

/**
 * テンプレート・フレームワークを替えたときの記憶: 今の構成の選択（替える前の input）を組の記憶へ書き戻し、組のどのプランでも
 * 替えた後のテンプレート・フレームワークで選べなくなったものを落とす（戻しても復活しない。OCL-09D12A43）。
 */
export function keptParts(
  memory: PartsByGroup,
  next: EstimateInput,
  before?: EstimateInput,
): PartsByGroup {
  const saved = before
    ? rememberCurrent(
        memory,
        before.parts,
        scenarioOfTemplate(before.template),
        stackIndexOf(before.stack),
        before.framework,
      )
    : memory;
  return prunePartsMemory(
    saved,
    scenarioOfTemplate(next.template),
    next.framework,
  );
}

/**
 * 今の構成で部品を選び直したときの記憶: 選び直したスロットだけを今の組の記憶に書き換える（今のプランで選べずに残している
 * 記憶は触らない。D-176）。prev・next は選び直す前・後の入力（normalizeInput 済み）。
 */
export function withPartsRemembered(
  memory: PartsByGroup,
  prev: EstimateInput,
  next: EstimateInput,
): PartsByGroup {
  if (next.stack !== prev.stack) return memory;
  const g = stackGroupOf(stackIndexOf(prev.stack));
  return { ...memory, [g]: editParts(memory[g], prev.parts, next.parts) };
}

/** フレームワークを選ぶ。再検証などの値・ページごとの描き方は withContext の規則で付け替える。 */
export function withFramework(
  input: EstimateInput,
  framework: FrameworkId,
): Partial<EstimateInput> {
  return framework === input.framework ? {} : withContext(input, { framework });
}

/**
 * 部品を選ぶ。再検証などの値は withContext の規則で付け替える（既定のままなら、替えた部品でオンデマンドが選べるかで既定を
 * 付け替える。選んだ値は残す。D-125）。
 */
export function withParts(
  input: EstimateInput,
  parts: Choices,
): Partial<EstimateInput> {
  return withContext(input, { parts });
}

/** テンプレートを選ぶ。再検証などの値は withContext の規則で付け替える。 */
export function withTemplate(
  input: EstimateInput,
  template: TemplateId,
): Partial<EstimateInput> {
  return template === input.template ? {} : withContext(input, { template });
}

// ---- URL のクエリ（共有のため。mode=estimate と一緒に置く）----

const PART_PREFIX = 'c.';
/** ページごとの描き方（ルートの id → 描き方。D-107）。 */
const ROUTE_PREFIX = 'rp.';
/** ページの部品のコメント欄（rp.<ルート>.comments。D-109）。前の版の URL の cm も読む。 */
const COMMENTS_PART = 'comments';

export function toQuery(input: EstimateInput): URLSearchParams {
  const q = new URLSearchParams();
  q.set('mode', 'estimate');
  q.set('t', input.template);
  q.set('pv', String(input.pv));
  q.set('fw', input.framework);
  q.set('s', input.stack);
  q.set('r', String(input.revalidateSec));
  // 記事のページの部品（コメント欄。D-109）は rp.<ルート>.comments（前の cm も読む）
  const article = publicRouteId(scenarioOfTemplate(input.template));
  if (input.comments !== COMMENTS_IN_BROWSER && article !== undefined)
    q.set(`${ROUTE_PREFIX}${article}.${COMMENTS_PART}`, String(input.comments));
  q.set('img', input.imageFormat);
  q.set('v', String(input.variants));
  // 解析の設定（D-236）は既定と違うときだけ
  if (input.analysisUnit !== DEFAULT_ANALYSIS_UNIT)
    q.set('au', String(input.analysisUnit));
  if (input.candidates !== DEFAULT_CANDIDATES)
    q.set('ac', String(input.candidates));
  if (input.analysisScope !== DEFAULT_ANALYSIS_SCOPE)
    q.set('as', String(input.analysisScope));
  if (input.analysisMachines !== DEFAULT_ANALYSIS_MACHINES)
    q.set('am', String(input.analysisMachines));
  q.set('seats', String(input.seats));
  for (const [slot, id] of Object.entries(input.parts))
    if (id !== undefined) q.set(PART_PREFIX + slot, id);
  for (const [route, s] of Object.entries(input.routes))
    if (s !== undefined) q.set(ROUTE_PREFIX + route, s);
  return q;
}

/** クエリから読む（読めない値は捨てる。選べる組み合わせへの直しは normalizeInput）。 */
export function fromQuery(search: string): Partial<EstimateInput> {
  const q = new URLSearchParams(search);
  const num = (k: string) => {
    const v = q.get(k);
    if (v === null || v.trim() === '') return undefined;
    const n = Number(v);
    return Number.isFinite(n) ? n : undefined;
  };
  const str = (k: string) => q.get(k) ?? undefined;
  const parts: Choices = {};
  for (const [k, v] of q)
    if (k.startsWith(PART_PREFIX) && k.slice(PART_PREFIX.length) in SLOT_LABELS)
      parts[k.slice(PART_PREFIX.length) as SlotId] = v;
  const routes: Partial<Record<string, RouteStrategyId>> = {};
  let comments: number | undefined;
  for (const [k, v] of q) {
    if (!k.startsWith(ROUTE_PREFIX)) continue;
    if (k.endsWith(`.${COMMENTS_PART}`)) {
      const n = v.trim() === '' ? NaN : Number(v);
      if (Number.isFinite(n)) comments = n;
    } else if (v in ROUTE_STRATEGIES)
      routes[k.slice(ROUTE_PREFIX.length)] = v as RouteStrategyId;
  }
  const out: Partial<EstimateInput> = { parts, routes };
  const set = <K extends keyof EstimateInput>(
    k: K,
    v: EstimateInput[K] | undefined,
  ) => {
    if (v !== undefined) out[k] = v;
  };
  set('template', str('t') as TemplateId | undefined);
  set('pv', num('pv'));
  set('framework', str('fw') as FrameworkId | undefined);
  set('stack', str('s'));
  set('revalidateSec', num('r'));
  set('comments', comments ?? num('cm'));
  set('imageFormat', str('img') as ImageFormat | undefined);
  set('variants', num('v'));
  set('analysisUnit', num('au'));
  set('candidates', num('ac'));
  set('analysisScope', num('as'));
  set('analysisMachines', num('am'));
  set('seats', num('seats'));
  // 前の版の税込の目安の切り替え（tax=0/1）は常に出すことにしたので読まない（D-177）
  return out;
}

// ---- 計算 ----

export type LineView = {
  kind: LineItem['kind'];
  label: string;
  /** 使用量（メーターの単位）。 */
  quantity?: number;
  unit?: string;
  /** 無料枠・込み分で賄った量。 */
  allowance?: number;
  billable?: number;
  /** 金額（明細の通貨）。料金未取得は null。 */
  amount: number | null;
  currency: string;
  status: LineItem['status'];
  /** 込みを超えた分の挙動（止まる・遅くなる・止まらない）。 */
  overage?: LineItem['overage'];
  /** クレジット: 当てられる従量の金額と上限。 */
  credit?: { limit: number; eligible: number };
  note?: string;
};

export type ProviderView = {
  provider: string;
  plans: string[];
  currency: string;
  /** その事業者の小計（明細の通貨・料金未取得を除く）。 */
  subtotal: number;
  lines: LineView[];
};

export type SourceView = {
  provider: string;
  version: string;
  retrievedAt: string;
  taxIncluded: boolean;
  currency: string;
  links: { id: string; url: string; retrievedAt: string }[];
};

export type MemberView = {
  provider: string;
  plan: string;
  /** 料金データの members。無ければ unknown（席の料金は未取得）。 */
  pricing: 'per-seat' | 'included' | 'not-stated' | 'unknown';
  premise: string;
  /** 席課金の基本料（席の数ぶん。明細の通貨）。 */
  seatFee?: { amount: number; currency: string; seats: number };
};

export type TaxLine = {
  provider: string;
  status: JapanTaxTreatment['status'];
  premise: string;
  /** その事業者の小計（円。USD は為替の仮定で換算）。 */
  subtotalJpy: number;
  /** 足す消費税（円）。added の事業者だけ。 */
  taxJpy: number;
  /** 税込の価格に含まれる消費税（円）。included の事業者だけ。合計には足さない（OCL-66B5BAF1）。 */
  includedTaxJpy: number;
  sources: { url: string; retrievedAt: string }[];
};

export type TaxView = {
  /** 税込の目安（円）。未確認の事業者は税抜のまま足す。 */
  totalJpy: number;
  /** 税抜の価格に足した消費税（円）。 */
  taxJpy: number;
  /** 税込の価格に含まれる消費税（円）。totalJpy に含まれていて、足してはいない。 */
  includedTaxJpy: number;
  lines: TaxLine[];
  /** 消費税の扱いを確かめられなかった事業者。 */
  unconfirmed: string[];
  assumption: string;
};

export type EstimateView = {
  name: string;
  /** 月の合計（USD。円建ての明細は為替の仮定で換算）。料金未取得の明細は含まない（下限）。 */
  totalUsd: number;
  totalJpy: number;
  totals: Partial<Record<string, number>>;
  unpricedLines: number;
  providers: ProviderView[];
  /** 量の境目がある前提（使用率の高い順）。 */
  thresholds: PlatformPremise[];
  /** 量によらず効く事実。 */
  facts: PlatformPremise[];
  sources: SourceView[];
  mau: number;
  seats: number;
  /** 構成が使うプランの席（メンバー）の料金。 */
  members: MemberView[];
  tax: TaxView;
  /** 1 年の確約を結んだときの月額の目安（この月の対象の使用を確約で覆うとき。D-97）。 */
  commitments: CommitmentView[];
};

export type CommitmentView = {
  label: string;
  payment: string;
  /** 確約で覆う月の額（オンデマンド。USD）と、確約したときの月の支払い（前払いは 12 で割った額）。 */
  coversUsd: number;
  paidUsd: number;
  /** 確約したときの月額の合計（USD）。 */
  totalUsd: number;
  premise: string;
};

/**
 * この月の明細で結べる確約と、結んだときの月額（D-97）。時間あたりの額の確約はこの月の対象の額で結ぶとみる。
 * 前払いは 1 年分を 12 で割り、月の額にそろえて比べる（ゲームでは所持金から一度に引く）。
 */
function commitmentsOf(lines: readonly LineItem[], totalUsd: number) {
  const eligible = commitmentEligible(lines, COMMITMENTS);
  return COMMITMENTS.flatMap((d) => {
    const spend = eligible[d.key];
    if (!spend) return [];
    const fx = (n: number) => (d.currency === 'JPY' ? n / USD_JPY : n);
    return d.commitment.payments.flatMap((p): CommitmentView[] => {
      const t = commitmentTerms(d, p.payment, spend);
      if (!t) return [];
      const covered = fx(Math.min(spend, t.covers));
      const paidUsd = fx(t.monthly + t.upfront / d.commitment.termMonths);
      return [
        {
          label: d.commitment.label,
          payment: PAYMENT_LABEL[p.payment],
          coversUsd: fx(t.covers),
          paidUsd,
          totalUsd: totalUsd - covered + paidUsd,
          premise: d.commitment.premise,
        },
      ];
    });
  });
}

const toUsd = (totals: Partial<Record<string, number>>) =>
  (totals.USD ?? 0) + (totals.JPY ?? 0) / USD_JPY;

const toJpy = (amount: number, currency: string) =>
  currency === 'JPY' ? amount : amount * USD_JPY;

/**
 * 日本から契約するときの税込の目安（D-76）。事業者の小計（明細の通貨・料金未取得を除く）に、
 * 文書で確かめた事業者（added）だけ消費税 10% を足す。税込の価格（included）と未確認（unconfirmed）は足さない。
 * 個人・登録番号なしの想定の 1 つだけ（catalog の JAPAN_TAX_ASSUMPTION）。
 */
export function japanTax(
  subtotals: readonly { provider: string; currency: string; amount: number }[],
): TaxView {
  const lines: TaxLine[] = [];
  for (const s of subtotals) {
    const t = japanTaxOf(s.provider);
    const status = t?.status ?? 'unconfirmed';
    const subtotalJpy = toJpy(s.amount, s.currency);
    const prev = lines.find((l) => l.provider === s.provider);
    if (prev) {
      prev.subtotalJpy += subtotalJpy;
      continue;
    }
    lines.push({
      provider: s.provider,
      status,
      premise:
        t?.premise ?? `${s.provider} の消費税の扱いは未確認（税抜のまま）`,
      subtotalJpy,
      taxJpy: 0,
      includedTaxJpy: 0,
      sources: t?.sources ?? [],
    });
  }
  // 税は事業者の小計（クレジットを引いた後）に当てる
  // 税込の価格は内税を割り戻すだけで足さない
  for (const l of lines) {
    const base = Math.max(0, l.subtotalJpy);
    if (l.status === 'added') l.taxJpy = base * JP_CONSUMPTION_TAX_RATE;
    if (l.status === 'included')
      l.includedTaxJpy =
        (base * JP_CONSUMPTION_TAX_RATE) / (1 + JP_CONSUMPTION_TAX_RATE);
  }
  const taxJpy = lines.reduce((a, l) => a + l.taxJpy, 0);
  return {
    totalJpy: lines.reduce((a, l) => a + l.subtotalJpy, 0) + taxJpy,
    taxJpy,
    includedTaxJpy: lines.reduce((a, l) => a + l.includedTaxJpy, 0),
    lines,
    unconfirmed: lines
      .filter((l) => l.status === 'unconfirmed')
      .map((l) => l.provider),
    assumption: JAPAN_TAX_ASSUMPTION,
  };
}

const subtotalsOf = (lines: readonly LineItem[]) =>
  lines.map((l) => ({
    provider: l.priceRef.provider,
    currency: l.currency,
    amount: l.amount ?? 0,
  }));

/**
 * 構成のアカウントすべてに席の数を置く（席課金のプランだけ費用が変わる。game の architectureFor と同じ形）。
 * 構成が決めた契約の値（地域・CDN の料金。D-120）は残して席を重ねる。
 */
export function withSeats(
  arch: ArchitectureInput,
  seats: number,
): ArchitectureInput {
  if (seats <= 1) return arch;
  const ids = [
    ...new Set(
      arch.nodes.flatMap((n) => (n.billing ? [n.billing.accountId] : [])),
    ),
  ];
  const given = new Map((arch.accounts ?? []).map((a) => [a.id, a]));
  return {
    ...arch,
    accounts: ids.map((id) => ({ ...(given.get(id) ?? { id }), seats })),
  };
}

/** 構成が使うプランの席の料金（料金データの members。無いプランは「席の料金は未取得」）。 */
function membersOf(
  used: { provider: string; planId: string }[],
  lines: readonly LineItem[],
  seats: number,
): MemberView[] {
  const seen = new Set<string>();
  const out: MemberView[] = [];
  for (const u of used) {
    const key = `${u.provider}|${u.planId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const plan = planOf(u.provider, u.planId);
    const members = plan?.members;
    const fee = lines.find(
      (l) =>
        l.kind === 'base-fee' &&
        // 容量の段の月額（Flat Rate CDN。D-120）は席の基本料ではない
        !l.capacityTier &&
        l.priceRef.provider === u.provider &&
        l.priceRef.planId === u.planId,
    );
    out.push({
      provider: u.provider,
      plan: plan?.name ?? u.planId,
      pricing: members?.pricing ?? 'unknown',
      premise:
        members?.premise ??
        `${u.provider} ${plan?.name ?? u.planId} のメンバー（席）の料金は未取得`,
      ...(members?.pricing === 'per-seat' && fee && fee.amount !== null
        ? { seatFee: { amount: fee.amount, currency: fee.currency, seats } }
        : {}),
    });
  }
  return out;
}

function planOf(provider: string, planId: string) {
  return BOOKS.find((b) => b.provider === provider)?.plans.find(
    (p) => p.id === planId,
  );
}

function lineView(l: LineItem): LineView {
  const plan = planOf(l.priceRef.provider, l.priceRef.planId);
  const meter = l.priceRef.meterId
    ? plan?.meters.find((m) => m.id === l.priceRef.meterId)
    : undefined;
  // 料金データの表示名（D-75）。無ければ ID から作る
  const label =
    l.label ??
    (l.kind === 'base-fee'
      ? `${plan?.name ?? l.priceRef.planId} の基本料`
      : l.kind === 'credit'
        ? `クレジット（${l.credit?.id ?? ''}）`
        : `${plan?.name ?? l.priceRef.planId}・${l.priceRef.meterId ?? ''}`);
  return {
    kind: l.kind,
    label,
    ...(l.quantity !== undefined ? { quantity: l.quantity } : {}),
    ...(meter ? { unit: meter.unit } : {}),
    ...(l.allowanceApplied !== undefined
      ? { allowance: l.allowanceApplied }
      : {}),
    ...(l.billableQuantity !== undefined
      ? { billable: l.billableQuantity }
      : {}),
    amount: l.amount,
    currency: l.currency,
    status: l.status,
    ...(l.overage !== undefined ? { overage: l.overage } : {}),
    ...(l.credit
      ? { credit: { limit: l.credit.limit, eligible: l.credit.eligible } }
      : {}),
    ...(l.note !== undefined ? { note: l.note } : {}),
  };
}

/** 構成が使うプランの出典（プラン・メーター・制限・クレジット・事実・無料枠のプールが挙げる出典だけ）。 */
function sourcesOf(used: { provider: string; planId: string }[]): SourceView[] {
  const providers = [...new Set(used.map((u) => u.provider))];
  return providers.map((provider) => {
    const book = BOOKS.find((b) => b.provider === provider)!;
    const ids = new Set<string>();
    for (const u of used.filter((x) => x.provider === provider)) {
      const plan = book.plans.find((p) => p.id === u.planId);
      if (!plan) continue;
      for (const x of [
        plan,
        ...plan.meters,
        ...plan.limits,
        ...plan.credits,
        ...plan.facts,
      ])
        x.sourceIds.forEach((id) => ids.add(id));
      for (const m of plan.meters)
        if (m.allowancePool)
          book.allowancePools
            .find((p) => p.id === m.allowancePool)
            ?.sourceIds.forEach((id) => ids.add(id));
    }
    return {
      provider,
      version: book.version,
      retrievedAt: book.retrievedAt,
      taxIncluded: book.taxIncluded,
      currency: book.currency,
      links: [...ids]
        .filter((id) => book.sources[id])
        .sort()
        .map((id) => ({ id, ...book.sources[id]! })),
    };
  });
}

type Resolved = {
  scenario: Scenario;
  stackIndex: number;
  components: Choices;
};

function resolve(input: EstimateInput, stackId = input.stack): Resolved {
  const scenario = scenarioOfTemplate(input.template);
  const stackIndex = stackIndexOf(stackId);
  const { components } = estimateComponents(
    scenario,
    stackIndex,
    input.framework,
    stackId === input.stack ? input.parts : {},
  );
  return { scenario, stackIndex, components };
}

/**
 * 画像の形式の欄が今の画像の部品で効かない理由と、配る形式（ゲームの設定の欄と同じ判定。D-58 とその補足）。
 * 原本をそのまま配る部品は形式が無い（format は省略）。閲覧のときに変換して形式を自分で選ぶ部品は、その形式で数える。効くなら null。
 */
export function imageFormatLock(
  input: EstimateInput,
): { reason: string; format?: ImageFormat } | null {
  const r = resolve(input);
  const platform = STACKS[r.stackIndex]!.provider;
  const images = r.components.images;
  const reason = imageFormatInactiveReason(platform, input.framework, images);
  if (reason === undefined) return null;
  const fixed = fixedImageFormat(platform, input.framework, images)?.format;
  return fixed ? { reason, format: fixed } : { reason };
}

function run(input: EstimateInput, r: Resolved) {
  const workload = estimateWorkload(r.scenario, {
    pv: input.pv,
    stackIndex: r.stackIndex,
    framework: input.framework,
    components: r.components,
    settings: {
      imageKB: IMAGE_FORMAT_KB[input.imageFormat],
      variants: input.variants,
      revalidateSec: input.revalidateSec,
      analysisUnit: input.analysisUnit,
      candidates: input.candidates,
      analysisScope: input.analysisScope,
      analysisMachines: input.analysisMachines,
    },
    routes: input.routes,
    routeParts: partsOfComments(r.scenario, input.comments),
  });
  // アプリがメールを送らないテンプレートでは送信のノードを外す（D-101）
  const architecture = withSeats(
    withoutUnusedEmail(
      composeStack(STACK_DEFS[r.stackIndex]!, r.components, {
        framework: input.framework,
        // 選んだ描き方（S1 のビルド・Astro の記事のキャッシュの有無。D-107）。構成ごとに使えないものは既定に戻す
        ...staticBuildOf(
          r.scenario,
          r.stackIndex,
          input.framework,
          input.routes,
        ),
        // 台で借りるマシンの台数（D-251）
        ...(analysisMachinesOf(input, r.components.analysis) !== undefined
          ? {
              analysisMachines: analysisMachinesOf(
                input,
                r.components.analysis,
              )!,
            }
          : {}),
      }),
      workload,
    ),
    input.seats,
  );
  return estimate({ workload, architecture, books: BOOKS });
}

/**
 * 構成図（D-105）に描く構成とページの見取り図、ページごとの描き方（D-106）。費用の計算と同じ部品の選択・設定・composeStack から
 * 組む（メールを送らないテンプレートは送信のノードを外す。D-101）。ページの名前は流れの凡例に添える。
 */
export function diagramOf(input: EstimateInput): {
  architecture: ArchitectureInput;
  pages: ReturnType<typeof pageWireframes>;
  routes: RoutePlanRow[];
} {
  const r = resolve(input);
  const comments = settingsOf(input.template, input.framework, input.routes)
    .comments
    ? input.comments
    : undefined;
  // 描き方は見積の Workload（run）と同じ設定・部品から。見取り図・構成図も表と同じ実際の描き方で描く（OCL-CD192A98）
  const rows = routePlanRows(r.scenario, {
    framework: input.framework,
    stackIndex: r.stackIndex,
    settings: { revalidateSec: input.revalidateSec },
    components: r.components,
    routes: input.routes,
    routeParts: partsOfComments(r.scenario, input.comments),
  });
  return {
    architecture: diagramArchitecture(
      r.scenario,
      r.stackIndex,
      input.framework,
      r.components,
      input.routes,
    ),
    pages: pageWireframes(
      r.scenario,
      input.framework,
      comments,
      input.routes,
      Object.fromEntries(rows.map((x) => [x.route, x.strategy])),
    ),
    routes: rows,
  };
}

/**
 * フレームワークのカルーセルのカードに出すページごとの描き方（D-115）: そのフレームワークを選んだときの入力（withFramework。
 * 替えた先で選べる描き方は残す）の行。選んでいるフレームワークは今の行（diagramOf と同じ）。
 */
export function frameworkCardRoutes(
  input: EstimateInput,
  framework: FrameworkId,
): RoutePlanRow[] {
  return diagramOf(
    framework === input.framework
      ? input
      : normalizeInput({ ...input, ...withFramework(input, framework) }),
  ).routes;
}

/**
 * ページごとの描き方の行の判定（D-107。見積の PV で）: SNS のカード・1 リクエストの CPU の制限（D-99 の causes をその行で絞る）と、
 * ほかの描き方にしたときの月額の差と止まる前提の数の差。反映スピードはゲームの満足度の判定なので、見積モードでは出さない。
 */
export function routeStatusOf(input: EstimateInput): RouteRowStatus[] {
  const r = resolve(input);
  const rows = routePlanRows(r.scenario, {
    framework: input.framework,
    stackIndex: r.stackIndex,
    settings: { revalidateSec: input.revalidateSec },
    components: r.components,
    routes: input.routes,
    routeParts: partsOfComments(r.scenario, input.comments),
  });
  const base = run(input, r);
  const blockingOf = (res: ReturnType<typeof run>) =>
    res.premises.filter(isStoppingLimit);
  const baseUsd = toUsd(base.bill.totals);
  const baseBlocking = blockingOf(base).length;
  return rows.map((row) => {
    const cpuHit = base.premises.filter(
      (p) =>
        p.hit &&
        p.id.startsWith('limit:') &&
        p.causes?.some((c) => c.routeId === row.route),
    );
    const deltas: RouteRowStatus['deltas'] = {};
    for (const alt of row.alternatives) {
      if (!alt.available) continue;
      const res = run(
        {
          ...input,
          routes: withRouteChoice(
            r.scenario,
            {
              framework: input.framework,
              platform: STACKS[stackIndexOf(input.stack)]!.provider,
            },
            input.routes,
            row.route,
            alt.strategy,
          ),
          revalidateSec: alt.value ?? input.revalidateSec,
        },
        r,
      );
      deltas[alt.strategy] = {
        costUsd: toUsd(res.bill.totals) - baseUsd,
        blocking: blockingOf(res).length - baseBlocking,
      };
    }
    return {
      route: row.route,
      ...(row.traits?.needsOgp
        ? {
            ogp:
              row.strategy === 'shell-api' &&
              !articleShellPerPage({
                scenario: r.scenario,
                framework: input.framework,
                stackIndex: r.stackIndex,
                routes: input.routes,
              }) &&
              r.components.ogp !== 'prerender'
                ? {
                    ok: false,
                    text: 'HTML に中身が無いので、記事ごとの SNS のカードが出ません',
                  }
                : {
                    ok: true,
                    text: '記事ごとの SNS のカードは HTML に入ります',
                  },
          }
        : {}),
      cpu: cpuHit.length
        ? { ok: false, text: cpuHit.map((p) => p.detail ?? p.text).join('・') }
        : { ok: true },
      deltas,
    };
  });
}

/**
 * 部品の ⓘ の比較（D-124）: 今の条件（PV・設定・他の部品）で、そのスロットだけ各選択肢に替えた見積を引き、game の analyzeSlot で
 * 表の行にする。選ぶと整合（estimateComponents）で外れる選択肢（部品どうしの依存で選べないもの）は「計算できない」にする。
 */
export function slotComparisonOf(
  input: EstimateInput,
  slot: string,
): SlotCompareRow[] {
  const r = resolve(input);
  const options =
    setupSlots(r.scenario, r.stackIndex, input.framework, input.parts).find(
      (x) => x.slot === slot,
    )?.options ?? [];
  return analyzeSlot({
    options: options.map((o) => ({ ...o, slot: slot as SlotId })),
    results: options.map((o) => {
      const sel = { ...input, parts: { ...input.parts, [slot]: o.id } };
      const rr = resolve(sel);
      return rr.components[slot as SlotId] === o.id ? run(sel, rr) : null;
    }),
    current: r.components[slot as SlotId],
    provider: STACKS[r.stackIndex]!.provider,
  });
}

/** 選んだ条件の見積（入力は normalizeInput を通したもの）。 */
export function runEstimate(input: EstimateInput): EstimateView {
  const r = resolve(input);
  const result = run(input, r);
  const { bill } = result;
  const byProvider = new Map<string, LineItem[]>();
  for (const l of bill.lines)
    byProvider.set(l.priceRef.provider, [
      ...(byProvider.get(l.priceRef.provider) ?? []),
      l,
    ]);
  const providers: ProviderView[] = [...byProvider].map(([provider, ls]) => ({
    provider,
    plans: [
      ...new Set(
        ls.map(
          (l) => planOf(provider, l.priceRef.planId)?.name ?? l.priceRef.planId,
        ),
      ),
    ],
    currency: ls[0]!.currency,
    subtotal: ls.reduce((a, l) => a + (l.amount ?? 0), 0),
    // 基本料 → 従量（金額の大きい順）→ クレジット
    lines: [...ls]
      .sort(
        (a, b) =>
          order(a) - order(b) ||
          Math.abs(b.amount ?? 0) - Math.abs(a.amount ?? 0),
      )
      .map(lineView),
  }));
  const thresholds = result.premises
    .filter((p) => p.kind === 'threshold')
    .sort((a, b) => (b.ratio ?? 0) - (a.ratio ?? 0));
  // 同じ事実を複数のノードが挙げることがある（Lambda が 2 つある構成など）ので、1 つにまとめて出す
  const facts = result.premises.filter(
    (p, i, all) =>
      p.kind === 'fact' && all.findIndex((q) => q.id === p.id) === i,
  );
  const used = result.simulation.architecture.nodes.flatMap((n) =>
    n.billing
      ? [{ provider: n.billing.provider, planId: n.billing.planId }]
      : [],
  );
  const totalUsd = toUsd(bill.totals);
  return {
    name: stackName(r.stackIndex, input.framework, true, r.components),
    totalUsd,
    totalJpy: totalUsd * USD_JPY,
    totals: bill.totals,
    unpricedLines: bill.unpricedLines,
    providers,
    thresholds,
    facts,
    sources: sourcesOf(used),
    mau: result.simulation.workload.input.traffic.mau ?? 0,
    seats: input.seats,
    members: membersOf(used, bill.lines, input.seats),
    tax: japanTax(subtotalsOf(bill.lines)),
    commitments: commitmentsOf(bill.lines, totalUsd),
  };
}

const order = (l: LineItem) =>
  l.kind === 'base-fee' ? 0 : l.kind === 'credit' ? 2 : 1;

export type ComparisonRow = {
  stack: string;
  name: string;
  totalUsd: number;
  /** 日本から契約するときの税込の目安（円。D-76）。 */
  taxInclJpy: number;
  unpricedLines: number;
  /** 当たっている前提のうち、止まる・プランの変更が要るもの（費用の増えるだけの前提は除く）。 */
  blocking: number;
  /** 当たっている前提の数。 */
  hits: number;
  /** 使用率の最も高い前提。 */
  top?: { text: string; ratio: number };
  /** 選んだ構成か。 */
  current: boolean;
};

/**
 * その構成を選んだときの入力（比較の表の行を押したときと同じ withStackRemembered）。他の構成の月額は、
 * 選んだ後の部品（覚えている構成はその記憶、無ければ既定。D-116 の補足）・再検証などの値（替えた先の既定。withContext）・
 * 描き方で数え、選んだ後の見積と一致させる（OCL-417D9CCA）。
 */
const selectedInput = (
  input: EstimateInput,
  stack: string,
  memory: PartsByGroup,
): EstimateInput =>
  stack === input.stack
    ? input
    : withStackRemembered(input, stack, memory).input;

/**
 * 選んだ条件（テンプレート・PV・フレームワーク・設定）で、そのフレームワークを載せられる全構成の月額。
 * 他の構成は、その構成を選んだときの入力で数える（部品は覚えている構成はその記憶、無ければ既定。selectedInput）。
 */
export function compareStacks(
  input: EstimateInput,
  memory: PartsByGroup = {},
): ComparisonRow[] {
  return STACKS.filter((s) => stackOffered(s.index, input.framework)).map(
    (s) => {
      const sel = selectedInput(input, s.id, memory);
      const r = resolve(sel);
      const res = run(sel, r);
      const hit = res.premises.filter((p) => p.hit);
      const top = res.premises
        .filter((p) => p.kind === 'threshold')
        .sort((a, b) => (b.ratio ?? 0) - (a.ratio ?? 0))[0];
      return {
        stack: s.id,
        name: stackName(s.index, input.framework, false, r.components),
        totalUsd: toUsd(res.bill.totals),
        taxInclJpy: japanTax(subtotalsOf(res.bill.lines)).totalJpy,
        unpricedLines: res.bill.unpricedLines,
        blocking: hit.filter(isStoppingLimit).length,
        hits: hit.length,
        ...(top ? { top: { text: top.text, ratio: top.ratio ?? 0 } } : {}),
        current: s.id === input.stack,
      };
    },
  );
}

/** 構成のカードに出す月額（D-115）。 */
export type StackCardTotal = {
  totalUsd: number;
  /** その構成を選んだときのフレームワーク（今のものを載せられなければ替わる先）。 */
  framework: FrameworkId;
  /** 当たっている前提のうち、止まる・プランの変更が要るもの。 */
  blocking: number;
};

/**
 * 構成のカルーセルのカードに出す月額（D-115）: 隠した構成（D-100）以外の全構成を、その構成を選んだときの入力（selectedInput。
 * 載せられないフレームワークは替わる先）で数える。比較の表にある構成は表の行をそのまま使う（同じ値を数え直さない）。
 */
export function stackCardTotals(
  input: EstimateInput,
  rows: readonly ComparisonRow[],
  /** 構成ごとに覚えている部品（compareStacks に渡したものと同じ）。 */
  memory: PartsByGroup = {},
): Partial<Record<string, StackCardTotal>> {
  const out: Partial<Record<string, StackCardTotal>> = {};
  for (const s of STACKS) {
    if (s.hidden) continue;
    const row = rows.find((r) => r.stack === s.id);
    if (row) {
      out[s.id] = {
        totalUsd: row.totalUsd,
        framework: input.framework,
        blocking: row.blocking,
      };
      continue;
    }
    const sel = selectedInput(input, s.id, memory);
    const res = run(sel, resolve(sel));
    out[s.id] = {
      totalUsd: toUsd(res.bill.totals),
      framework: sel.framework,
      blocking: res.premises.filter(isStoppingLimit).length,
    };
  }
  return out;
}

// ---- 費用の曲線（D-74）----

/** 曲線の PV の刻み（対数でほぼ等間隔。1 万〜3,000 万）。点の数は再計算の重さに効くので増やしすぎない。 */
export const CURVE_PVS = [
  10_000, 30_000, 100_000, 300_000, 1_000_000, 3_000_000, 10_000_000,
  30_000_000,
] as const;

export type CurvePoint = {
  pv: number;
  totalUsd: number;
  unpricedLines: number;
  /** 当たっている止まる前提（`block`・`upgrade-required`）の文。空なら止まらない。 */
  blocking: string[];
};

export type CurveSeries = {
  stack: string;
  name: string;
  /** 事業者（色に使う）。 */
  provider: string;
  /** 同じ会社の構成の中での順（形に使う。STACKS の並びで固定。AWS の Amplify と OpenNext は同じ会社）。 */
  variant: number;
  current: boolean;
  points: CurvePoint[];
};

/**
 * 今の条件（テンプレート・フレームワーク・設定）のまま PV だけを振った、構成ごとの月額。
 * 他の構成は、その構成を選んだときの入力で数える（部品は覚えている構成はその記憶、無ければ既定・再検証などは替えた先の既定。
 * compareStacks と同じ）。載せられない構成の id は捨てる。
 */
export function costCurves(
  input: EstimateInput,
  stacks: readonly string[],
  pvs: readonly number[] = CURVE_PVS,
  memory: PartsByGroup = {},
): CurveSeries[] {
  return stacks.flatMap((id) => {
    const index = stackIndexOf(id);
    if (index < 0 || !stackOffered(index, input.framework)) return [];
    const sel = selectedInput(input, id, memory);
    const r = resolve(sel);
    const provider = STACKS[index]!.provider;
    const points = pvs.map((pv): CurvePoint => {
      const res = run({ ...sel, pv }, r);
      return {
        pv,
        totalUsd: toUsd(res.bill.totals),
        unpricedLines: res.bill.unpricedLines,
        blocking: res.premises.filter(isStoppingLimit).map((p) => p.text),
      };
    });
    return [
      {
        stack: id,
        name: stackName(index, input.framework, false, r.components),
        provider,
        variant: STACKS.filter(
          (s) =>
            !s.hidden &&
            vendorOf(s.provider) === vendorOf(provider) &&
            s.index < index,
        ).length,
        current: id === input.stack,
        points,
      },
    ];
  });
}

/**
 * 曲線に出す構成: 載せられる全構成（比較の表の行。隠した構成は入らない。D-183）。並びは STACKS の順
 * （表示の順位で色や並びが入れ替わらないように）。
 */
export function curveStacks(rows: readonly ComparisonRow[]): string[] {
  return inStackOrder(rows.map((r) => r.stack));
}

/**
 * 色を分ける単位の会社。AWS の構成（Amplify Hosting・OpenNext・Amplify Gen 3・Lambda Web Functions）は同じ会社なので同じ色にし、形（variant）で分ける
 * （事業者が 7 つになり 6 色の枠を超えたため。D-88）。形は隠していない構成だけで数える（estimate-mode.tsx の SHAPES の 5 つまで。D-256・D-259）。
 */
const vendorOf = (provider: string): string =>
  provider === 'aws-opennext' ||
  provider === 'aws-amplify-gen3' ||
  provider === 'aws-lambda-web'
    ? 'aws'
    : provider;

/** 曲線の色の枠（0 始まり）。会社ごとに STACKS に初めて出る順で固定する（表示の順位で塗り替えない）。 */
export function curveColorSlot(provider: string): number {
  return [...new Set(STACKS.map((s) => vendorOf(s.provider)))].indexOf(
    vendorOf(provider),
  );
}

/** 構成の id を STACKS の順に並べる（重複は除く）。 */
export function inStackOrder(ids: readonly string[]): string[] {
  const set = new Set(ids);
  return STACKS.filter((s) => set.has(s.id)).map((s) => s.id);
}

export type SortKey = 'cost' | 'name' | 'blocking';

export function sortRows(
  rows: readonly ComparisonRow[],
  key: SortKey,
  desc = false,
): ComparisonRow[] {
  const cmp = (a: ComparisonRow, b: ComparisonRow) =>
    key === 'cost'
      ? a.totalUsd - b.totalUsd
      : key === 'blocking'
        ? a.blocking - b.blocking || a.totalUsd - b.totalUsd
        : a.name.localeCompare(b.name, 'ja');
  const out = [...rows].sort(cmp);
  return desc ? out.reverse() : out;
}

export { USD_JPY };
