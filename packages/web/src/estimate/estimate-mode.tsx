// 見積モードの画面（D-73）。計算は model.ts（純粋関数）、ここは入力と表示だけ。入力は URL のクエリに残す（共有のため）。
import clsx from 'clsx';
import {
  Children,
  cloneElement,
  isValidElement,
  useEffect,
  useId,
  useState,
  type ReactElement,
  type ReactNode,
} from 'react';
import type { PlatformPremise } from 'estimator';
import {
  FRAMEWORKS,
  frameworksOf,
  settingFlavor,
  SETTINGS,
  setupSlots,
  stackName,
  stackUnsupportedReason,
  STACKS,
  type FrameworkId,
} from 'game';
import {
  CurveChart,
  type CurveScale,
  SeriesSwatch,
  type CurveChartSeries,
  type MarkShape,
} from '../charts.tsx';
import { Info } from '../info.tsx';
import { CreditBar } from '../credit-bar.tsx';
import {
  creditUseText,
  isCreditUse,
  isStoppingLimit,
} from '../premise-view.ts';
import { frameworkFallbackNotice, StackField } from '../stack-field.tsx';
import {
  routeChoiceOf,
  routeSettingOf,
  type RoutePlanEditor,
} from '../route-plan-field.tsx';
import { FrameworkField } from '../scenario-briefing.tsx';
import {
  SettingChips,
  SetupSettings,
  SetupTabs,
  type SetupChoices,
} from '../setup-components.tsx';
import {
  type EstimateView,
  compareStacks,
  costCurves,
  frameworkCardRoutes,
  stackCardTotals,
  type ComparisonRow,
  diagramOf,
  routeStatusOf,
  CURVE_PVS,
  curveColorSlot,
  curveStacks,
  fromQuery,
  IMAGE_FORMATS,
  imageFormatLock,
  keptParts,
  normalizeInput,
  type PartsByGroup,
  normalizeSeats,
  PV_PRESETS,
  runEstimate,
  scenarioOfTemplate,
  SEATS_MAX,
  settingsOf,
  slotComparisonOf,
  sortRows,
  templateOffered,
  templateOptions,
  toQuery,
  USD_JPY,
  VARIANTS,
  withFramework,
  withParts,
  withStackRemembered,
  withPartsRemembered,
  withTemplate,
  type EstimateInput,
  type LineView,
  type MemberView,
  type SortKey,
  type TaxView,
  type TemplateId,
} from './model.ts';
import { roundInt, usd } from '../format.ts';
import { previewEnabled } from '../preview.ts';
import { AnalysisSettingChips } from '../analysis-settings.tsx';
import { ownSlotTabs } from '../own-slot-field.tsx';

const jpy = (n: number) => `¥${roundInt(n).toLocaleString('ja-JP')}`;
const money = (n: number, currency: string) =>
  currency === 'JPY' ? jpy(n) : usd(n);
const qty = (n: number) =>
  n.toLocaleString('ja-JP', {
    maximumFractionDigits: Math.abs(n) >= 100 ? 0 : Math.abs(n) >= 1 ? 2 : 3,
  });
const pct = (r: number) =>
  Number.isFinite(r) ? `${Math.round(r * 100)}%` : '∞';

/** 前提の効き方（超えたときに何が起きるか）。 */
const EFFECT_LABEL: Record<PlatformPremise['effect'], string> = {
  block: '止まる',
  'upgrade-required': 'プランの変更が要る',
  throttle: '遅くなる・制限される',
  adjust: '調整される',
  cost: '費用が増える',
  policy: '規約',
  info: '情報',
};

/** 止まらない超過（黄）の印の文言（D-190）。 */
const OVER_LABEL: Partial<Record<PlatformPremise['effect'], string>> = {
  cost: '超過（従量）',
  throttle: '超過（遅くなる）',
  adjust: '超過（調整）',
};

export function EstimateMode() {
  // 開発中のテンプレート（D-233）は開発中の印が立っているときだけ選べる。印は開いたときに 1 回だけ読む
  const [preview] = useState(previewEnabled);
  const [input, setInputState] = useState<EstimateInput>(() => {
    const raw = fromQuery(window.location.search);
    if (!templateOffered(raw.template, preview)) delete raw.template;
    return normalizeInput(raw);
  });
  const setInput = (next: Partial<EstimateInput>) =>
    setInputState((cur) => normalizeInput({ ...cur, ...next }));
  // 入力を URL に残す（履歴は増やさない）
  useEffect(() => {
    window.history.replaceState(
      null,
      '',
      `${window.location.pathname}?${toQuery(input)}`,
    );
  }, [input]);

  // 構成を替えて、今のフレームワークを載せられないので付け替えたときの知らせ（D-113・D-115）。構成・フレームワーク・テンプレートを替えると消す
  const [notice, setNotice] = useState<string | null>(null);
  // 部品の選択の記憶（組 = 同じ事業者のプランの組ごと。D-116 の補足・D-176）。構成を替えても覚えておき、戻ったら戻す。同じ組の
  // プランは選択を共有し、今のプランで選べないものも記憶には残す。見積・URL は今の構成の parts（選べるものだけ）
  const [partsByGroup, setPartsByGroup] = useState<PartsByGroup>({});
  const pickStack = (stack: string) => {
    const { input: next, memory } = withStackRemembered(
      input,
      stack,
      partsByGroup,
    );
    setPartsByGroup(memory);
    setNotice(
      next.framework === input.framework
        ? null
        : frameworkFallbackNotice(
            STACKS.findIndex((s) => s.id === stack),
            input.framework,
            next.framework,
            Object.keys(input.routes).some((r) => next.routes[r] === undefined),
          ),
    );
    setInputState(next);
  };
  const pickFramework = (framework: FrameworkId) => {
    setNotice(null);
    // 構成ごとの記憶からも、替えた先のフレームワークで選べなくなった部品を落とす
    const next = normalizeInput({
      ...input,
      ...withFramework(input, framework),
    });
    setPartsByGroup(keptParts(partsByGroup, next, input));
    setInputState(next);
  };
  // 部品を選び直す（記憶は選び直したスロットだけ書き換える。D-176）
  const pickParts = (parts: SetupChoices) => {
    const next = normalizeInput({ ...input, ...withParts(input, parts) });
    setPartsByGroup(withPartsRemembered(partsByGroup, input, next));
    setInputState(next);
  };
  const view = runEstimate(input);
  // 他の構成は覚えている部品（無ければ既定）で数える（D-116 の補足）。構成のカードの月額・費用の曲線も同じ
  const rows = compareStacks(input, partsByGroup);
  const diagram = diagramOf(input);
  const routeStatus = routeStatusOf(input);
  // 再検証の間隔などの描き方の設定は、記事のページの行で選ぶ（D-119。ゲームの始める画面と同じ部品）
  const revalidate = settingsOf(
    input.template,
    input.framework,
    input.routes,
  ).revalidate;
  const setting = revalidate
    ? routeSettingOf({
        scenario: scenarioOfTemplate(input.template),
        stackIndex: STACKS.findIndex((s) => s.id === input.stack),
        framework: input.framework,
        components: input.parts,
        routes: input.routes,
        value: input.revalidateSec,
        options: revalidate.options.map((o) => ({
          ...o,
          flavor: settingFlavor(revalidate.key, o.value) ?? '',
        })),
        onChange: (revalidateSec) => setInput({ revalidateSec }),
      })
    : undefined;
  // ページの描き方を選ぶ（フレームワークのカードのチップと下の表で共有する。行と判定は見積の PV で。D-115）
  const editor: RoutePlanEditor = {
    rows: diagram.routes,
    status: routeStatus,
    onSelect: (row, alt) => {
      const next = routeChoiceOf(
        scenarioOfTemplate(input.template),
        STACKS.findIndex((s) => s.id === input.stack),
        input.framework,
        input.routes,
        row,
        alt,
      );
      setInput({
        routes: next.routes,
        ...(next.revalidateSec !== undefined
          ? { revalidateSec: next.revalidateSec }
          : {}),
      });
    },
    setting,
  };

  return (
    <div className="space-y-4">
      <p className="text-sm opacity-70">
        アプリの形と規模を選ぶと、構成ごとの月の費用と、当たるプラットフォームの上限・制限を出します。料金は各社の公式の料金表（出典と取得日は下）、利用の形はテンプレートの仮定（実測ではありません）です。
      </p>
      <Conditions
        input={input}
        preview={preview}
        setInput={(p) => {
          if (p.template === undefined) return setInput(p);
          setNotice(null);
          // テンプレートを替えたときも、構成ごとの記憶は替えた先で選べるものだけを残す
          const next = normalizeInput({ ...input, ...p });
          setPartsByGroup(keptParts(partsByGroup, next, input));
          setInputState(next);
        }}
        mau={view.mau}
        rows={rows}
        memory={partsByGroup}
        notice={notice}
        onPickStack={pickStack}
        onPickFramework={pickFramework}
        onPickParts={pickParts}
        editor={editor}
        // 全体の図（費用の曲線）を条件の直下・① の上に置き、そこからカードで詳しく見る（D-182）
        overview={<CostCurve input={input} rows={rows} memory={partsByGroup} />}
      />
      <Card title={`月の費用: ${view.name}`}>
        <div className="flex flex-wrap items-baseline gap-x-3">
          <span className="text-3xl font-bold tabular-nums">
            {usd(view.totalUsd)}
          </span>
          <span className="opacity-70">/ 月</span>
          <span className="text-sm opacity-70">
            約 {jpy(view.totalJpy)}（1 USD = {USD_JPY} 円の仮定）
          </span>
          <TaxInclusive tax={view.tax} />
        </div>
        <Commitments view={view} />
        <Members members={view.members} seats={view.seats} />
        {view.totals.JPY !== undefined && (
          <p className="text-xs opacity-70">
            内訳の通貨: {usd(view.totals.USD ?? 0)} + {jpy(view.totals.JPY)}
            （円建ての事業者は円で請求されます）
          </p>
        )}
        {view.unpricedLines > 0 && (
          <p className="text-sm text-warning">
            料金未取得の明細が {view.unpricedLines}{' '}
            件ある（合計に含まないので、合計は下限）
          </p>
        )}
        <Premises
          thresholds={view.thresholds}
          facts={view.facts}
          unpriced={view.unpricedLines}
        />
      </Card>
      <Card title="明細（事業者・メーターごと）">
        <p className="text-xs opacity-70">
          使用量のうち「プランに含まれる分」は無料枠やプランで賄える量で、残りが課金対象です。クレジットは従量の金額に当てます（当てられる額
          / 上限）。
        </p>
        {view.providers.map((p) => (
          <details key={p.provider} open className="min-w-0">
            <summary className="cursor-pointer font-semibold">
              {p.provider}（{p.plans.join('・')}）:{' '}
              {money(p.subtotal, p.currency)}
            </summary>
            <Lines lines={p.lines} />
          </details>
        ))}
      </Card>
      <Comparison
        rows={rows}
        // 行を押すと構成のタブもその構成へ移る（値は同じ入力。D-115）
        onPick={pickStack}
      />
      <Card title="料金データの出典">
        <ul className="space-y-2 text-sm">
          {view.sources.map((s) => (
            <li key={s.provider}>
              <details>
                <summary className="cursor-pointer">
                  {s.provider}（版 {s.version}・取得日 {s.retrievedAt}・
                  {s.currency}
                  {s.taxIncluded ? '・税込' : '・税別'}）: {s.links.length} 件
                </summary>
                <ul className="mt-1 list-disc space-y-1 pl-5 text-xs">
                  {s.links.map((l) => (
                    <li key={l.id} className="break-all">
                      <a
                        className="link"
                        href={l.url}
                        target="_blank"
                        rel="noreferrer"
                      >
                        {l.url}
                      </a>{' '}
                      <span className="opacity-70">（{l.retrievedAt}）</span>
                    </li>
                  ))}
                </ul>
              </details>
            </li>
          ))}
        </ul>
        <ShareButton />
      </Card>
    </div>
  );
}

function Card({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="card bg-base-100 shadow">
      <div className="card-body min-w-0 gap-3 px-3 py-4 sm:p-6">
        <h2 className="card-title text-base sm:text-lg">{title}</h2>
        {children}
      </div>
    </section>
  );
}

function Field({
  label,
  info,
  children,
}: {
  label: string;
  info?: string | undefined;
  children: ReactNode;
}) {
  // 外側を label にしない: label の中で最初の操作できる要素が ⓘ のボタンになり、欄のどこを押しても説明が開く。
  // 見出しの文字だけを label にして、htmlFor で最初の入力（select・input）に結ぶ（ⓘ は label の外に置く）
  const id = useId();
  const [first, ...rest] = Children.toArray(children);
  const control = isValidElement(first)
    ? cloneElement(first as ReactElement<{ id?: string }>, { id })
    : first;
  return (
    <div className="block min-w-0">
      <span className="mb-1 block text-sm font-semibold">
        <label htmlFor={id}>{label}</label>
        {info && (
          <>
            {' '}
            <Info label={`${label} の説明`}>{info}</Info>
          </>
        )}
      </span>
      {control}
      {rest}
    </div>
  );
}

function Conditions({
  input,
  preview,
  setInput,
  mau,
  rows,
  memory,
  notice,
  onPickStack,
  onPickFramework,
  onPickParts,
  editor,
  overview,
}: {
  input: EstimateInput;
  /** 開発中のテンプレートも選択肢に出すか（D-233）。 */
  preview: boolean;
  setInput: (p: Partial<EstimateInput>) => void;
  mau: number;
  /** 構成の比較の行（構成のカードの月額に使う）。 */
  rows: readonly ComparisonRow[];
  /** 組ごとに覚えている部品（選んでいないカードの月額・図に使う。D-116 の補足・D-176）。 */
  memory: PartsByGroup;
  /** 構成を替えてフレームワークを付け替えたときの知らせ（D-113・D-115）。 */
  notice: string | null;
  onPickStack: (stack: string) => void;
  onPickFramework: (framework: FrameworkId) => void;
  /** 部品を選び直す（記憶も書き換える。D-176）。 */
  onPickParts: (parts: SetupChoices) => void;
  /** 選んでいるフレームワークのページの描き方を選ぶ（カードのチップ。D-112・D-115）。 */
  editor: RoutePlanEditor;
  /** 条件の直下・① の上に置く全体の図（費用の曲線。D-182）。 */
  overview?: ReactNode;
}) {
  const scenario = scenarioOfTemplate(input.template);
  // 構成の id ↔ STACKS の index の変換はここで 1 回（共用の欄は index で持つ）
  const stackIndex = STACKS.findIndex((s) => s.id === input.stack);
  const settings = settingsOf(input.template, input.framework, input.routes);
  const comments = settings.comments ? input.comments : undefined;
  const cardTotals = stackCardTotals(input, rows, memory);
  const allowed = frameworksOf(scenario).allowed;
  // フレームワークのカードの描き方（そのフレームワークを選んだときの行）。載せられないものは引かない（D-113）
  const fwRoutes = new Map(
    frameworksOf(scenarioOfTemplate(input.template))
      .allowed.filter(
        (id) =>
          stackUnsupportedReason(
            STACKS.findIndex((s) => s.id === input.stack),
            id,
          ) === undefined,
      )
      .map((id) => [id, frameworkCardRoutes(input, id)] as const),
  );
  const [pvText, setPvText] = useState(String(input.pv));
  useEffect(() => setPvText(String(input.pv)), [input.pv]);
  const select = 'select select-bordered select-sm w-full';
  // 画像の形式・サイズ違い（画像の部品の行のチップの下か、構成図の画像の箱の吹き出しの中。D-119・D-116 の補足）
  const imagesRow = setupSlots(
    scenario,
    stackIndex,
    input.framework,
    input.parts,
  ).some((x) => x.slot === 'images');
  const formatLock = settings.format ? imageFormatLock(input) : null;
  const imageSettings =
    settings.format || settings.variants ? (
      <div className="space-y-1.5">
        {settings.format && (
          <SettingChips
            setting="format"
            label="画像の形式"
            note={SETTINGS.format.note}
            // 原本を配る・閲覧のときに形式を自分で選ぶ部品では選べない（ゲームの設定の欄と同じ理由。D-58 の補足）
            options={IMAGE_FORMATS.map((f) => ({
              value: f.id,
              label: f.label,
              ...(formatLock ? { why: formatLock.reason } : {}),
            }))}
            value={formatLock?.format ?? input.imageFormat}
            onChange={(imageFormat) => setInput({ imageFormat })}
          >
            {formatLock && (
              <p className="text-xs opacity-70">
                今は効かない: {formatLock.reason}
              </p>
            )}
          </SettingChips>
        )}
        {settings.variants && (
          <SettingChips
            setting="variants"
            label="画像のサイズ違い"
            note={SETTINGS.variants.note}
            options={VARIANTS.map((v) => ({ value: v, label: `${v} 種` }))}
            value={input.variants}
            onChange={(variants) => setInput({ variants })}
          />
        )}
      </div>
    ) : null;
  // 解析の区切り方・候補の数（D-236）は解析の置き場の行（と構成図の箱の吹き出し）で選ぶ。解析のあるテンプレートだけ
  const analysisSettings = settings.analysis ? (
    <AnalysisSettingChips
      value={{
        analysisUnit: input.analysisUnit,
        candidates: input.candidates,
        analysisScope: input.analysisScope,
        analysisMachines: input.analysisMachines,
      }}
      analysis={input.parts.analysis}
      onChange={(v) => setInput(v)}
    />
  ) : null;
  const partsExtra = {
    ...(imageSettings ? { images: imageSettings } : {}),
    ...(analysisSettings ? { analysis: analysisSettings } : {}),
  };
  return (
    <>
      <Card title="条件">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="テンプレート">
            <select
              className={select}
              value={input.template}
              onChange={(e) =>
                setInput(withTemplate(input, e.target.value as TemplateId))
              }
            >
              {templateOptions(preview).map((t) => (
                <option key={t.id} value={t.id}>
                  {t.label}
                </option>
              ))}
            </select>
          </Field>
          <Field
            label="月の PV"
            info="1 か月のページビュー。MAU はテンプレートの仮定（1 人あたりの月の PV。下に出す）から出します。月の中の伸びは扱いません"
          >
            <input
              className="input input-bordered input-sm w-full"
              type="number"
              inputMode="numeric"
              min={1000}
              step={1000}
              list="estimate-pv-presets"
              value={pvText}
              onChange={(e) => setPvText(e.target.value)}
              onBlur={() => setInput({ pv: Number(pvText) })}
              onKeyDown={(e) => {
                if (e.key === 'Enter') setInput({ pv: Number(pvText) });
              }}
            />
            <datalist id="estimate-pv-presets">
              {PV_PRESETS.map((v) => (
                <option key={v} value={v} />
              ))}
            </datalist>
            <span className="mt-1 flex flex-wrap gap-1">
              {PV_PRESETS.map((v) => (
                <button
                  key={v}
                  type="button"
                  className={`btn btn-xs ${v === input.pv ? 'btn-primary' : 'btn-ghost'}`}
                  onClick={() => setInput({ pv: v })}
                >
                  {v >= 1e6 ? `${v / 1e6}M` : `${v / 1e3}K`}
                </button>
              ))}
            </span>
            <span className="mt-1 block text-xs opacity-70">
              MAU 約 {Math.round(mau).toLocaleString('ja-JP')}
              {mau > 0 &&
                `（テンプレートの仮定: 1 人あたり月 ${Math.round(input.pv / mau).toLocaleString('ja-JP')} PV）`}
            </span>
          </Field>
          <Seats seats={input.seats} setInput={setInput} />
        </div>
      </Card>
      {overview}
      <section
        className="card bg-base-100 shadow"
        aria-label="インフラの構成とフレームワークを選ぶ"
        data-setup-card
      >
        <div className="card-body min-w-0 gap-3 px-3 py-4 sm:p-6">
          {/* ① インフラの構成・② フレームワークとページの描き方はゲームの始める画面と同じタブ（D-115・D-221）。タブで切り替え、
          見出しにそれぞれの今の選択と注意を出す（D-116 の補足） */}
          <SetupTabs
            storageKey="infra-supra:setup-tab:estimate"
            stack={{
              label: 'インフラ構成',
              summary: stackName(
                stackIndex,
                input.framework,
                false,
                input.parts,
              ),
              warn:
                (cardTotals[input.stack]?.blocking ?? 0) > 0
                  ? `止まる・プランの変更が要る上限 ${cardTotals[input.stack]!.blocking} 件`
                  : undefined,
              // 「止まる」は明細・上限の一覧と同じ赤（D-178）
              warnTone: 'error',
              panel: (
                <StackField
                  scenario={scenario}
                  framework={input.framework}
                  value={stackIndex}
                  onChange={(i) => onPickStack(STACKS[i]!.id)}
                  components={input.parts}
                  comments={comments}
                  routes={input.routes}
                  effort={false}
                  diagramCaption="選んだ部品で描いています。"
                  // 部品は構成のカードの構成図の下のチップと図の箱で選ぶ（D-116）。normalizeInput が選べるものに直す
                  onComponentsChange={onPickParts}
                  partsNote="選んでいないスロットは既定の部品で見積もります"
                  partsExtra={
                    Object.keys(partsExtra).length > 0 ? partsExtra : undefined
                  }
                  // 部品の ⓘ の比較: 今の条件で、そのスロットだけ替えた月額（D-124）
                  partsCompare={(slot) => ({
                    rows: slotComparisonOf(input, slot),
                    basis: `今の条件（月 ${input.pv.toLocaleString('ja-JP')} PV・選んだ設定と他の部品）で、このスロットだけを替えた月の費用（構成全体）。縦の線は選んでいる部品の額です`,
                  })}
                  cardExtra={(i) => {
                    const t = cardTotals[STACKS[i]!.id];
                    if (!t) return null;
                    return (
                      <p className="text-sm" data-stack-total={STACKS[i]!.id}>
                        今の条件で月{' '}
                        <strong className="tabular-nums">
                          {usd(t.totalUsd)}
                        </strong>
                        {t.framework !== input.framework &&
                          `（${FRAMEWORKS[t.framework].label} にしたとき）`}
                        {t.blocking > 0 && (
                          <span
                            className="ml-1 text-xs text-error-strong"
                            data-stack-stop
                          >
                            止まる・プランの変更が要る上限 {t.blocking} 件
                          </span>
                        )}
                      </p>
                    );
                  }}
                />
              ),
            }}
            // ③ テンプレートが別のタブで選ぶスロット（解析の置き場。D-245）
            own={ownSlotTabs({
              scenario,
              stackIndex,
              framework: input.framework,
              components: input.parts,
              onChange: onPickParts,
              compare: (slot) => ({
                rows: slotComparisonOf(input, slot),
                basis: `今の条件（月 ${input.pv.toLocaleString('ja-JP')} PV・選んだ設定と他の部品）で、このスロットだけを替えた月の費用（構成全体）。縦の線は選んでいる部品の額です`,
              }),
              slotExtra:
                Object.keys(partsExtra).length > 0 ? partsExtra : undefined,
            })}
            framework={{
              label: 'フレームワーク',
              summary: FRAMEWORKS[input.framework].label,
              warn: notice,
              live: notice,
              panel: (
                <FrameworkField
                  scenario={scenario}
                  allowed={allowed}
                  value={input.framework}
                  onChange={onPickFramework}
                  comments={comments}
                  routePlan={(id) => fwRoutes.get(id) ?? []}
                  routes={input.routes}
                  resolvedRoutes={(id) =>
                    Object.fromEntries(
                      (fwRoutes.get(id) ?? []).map((r) => [
                        r.route,
                        r.strategy,
                      ]),
                    )
                  }
                  unsupported={(id) => stackUnsupportedReason(stackIndex, id)}
                  notice={notice}
                  editor={editor}
                  text={{
                    heading: '② アプリのフレームワークとページの描き方',
                    footnote: null,
                    wireframeNote:
                      '見取り図はテンプレートの仮定です。描き方のチップを変えると、隣の見取り図の札も変わります。',
                  }}
                />
              ),
            }}
          />
          {/* 画像の形式・サイズ違いは ① の画像の部品の行で選ぶ（D-119）。画像の行が無い構成だけ ③ 設定に出す */}
          {imageSettings && !imagesRow && (
            <SetupSettings>{imageSettings}</SetupSettings>
          )}
        </div>
      </section>
    </>
  );
}

/** チームの人数（席。D-76）。入力中は文字列で持ち、確定（blur・Enter）で直す。 */
function Seats({
  seats,
  setInput,
}: {
  seats: number;
  setInput: (p: Partial<EstimateInput>) => void;
}) {
  const [text, setText] = useState(String(seats));
  useEffect(() => setText(String(seats)), [seats]);
  // 直した値を欄にも戻す（値が変わらないと上の effect が走らないため。OCL-5160B6D1）
  const commit = () => {
    const n = normalizeSeats(text.trim() === '' ? undefined : Number(text));
    setText(String(n));
    setInput({ seats: n });
  };
  return (
    <Field
      label="チームの人数（管理画面を使う人）"
      info="事業者の管理画面に入るメンバー（席）の数です。メンバー（席）ごとに料金がかかるプランだけ月額が変わります。席の料金が料金データに無い事業者は、席の料金の行で「未取得」と出します"
    >
      <input
        className="input input-bordered input-sm w-full"
        type="number"
        inputMode="numeric"
        min={1}
        max={SEATS_MAX}
        step={1}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') commit();
        }}
      />
    </Field>
  );
}

const MEMBER_BADGE: Record<MemberView['pricing'], string> = {
  'per-seat': 'メンバー（席）ごとに課金',
  included: 'メンバー（席）の料金なし',
  'not-stated': '記載なし',
  unknown: '未取得',
};

/** 1 年の確約を結んだときの月額（D-97）。結べる確約が無い構成では出さない。 */
function Commitments({ view }: { view: EstimateView }) {
  if (!view.commitments.length) return null;
  return (
    <div className="space-y-1 text-sm">
      <h3 className="font-semibold">1 年契約を結んだときの月額</h3>
      <ul className="space-y-1">
        {view.commitments.map((c) => (
          <li key={`${c.label}|${c.payment}`} className="min-w-0">
            <span className="break-words">
              {c.label}（{c.payment}）: 月 {usd(c.totalUsd)}（
              {usd(view.totalUsd - c.totalUsd)} 安い）
            </span>{' '}
            <Info label={`${c.label}の説明`}>
              {c.premise}
              。この月の対象の使用（{usd(c.coversUsd)}
              ）を 1 年契約で覆うとみた額です。前払いは 1 年分を 12
              で割りました。取り消せず、使わなくなっても支払いは残ります。
            </Info>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** 構成が使うプランの席の料金（料金データの members）。 */
function Members({ members, seats }: { members: MemberView[]; seats: number }) {
  const unknown = members.filter(
    (m) => m.pricing === 'not-stated' || m.pricing === 'unknown',
  );
  const stated = members.filter((m) => !unknown.includes(m));
  return (
    <div className="space-y-1 text-sm">
      <h3 className="font-semibold">
        チーム {seats} 人のメンバー（席）の料金
        {seats > 1 && unknown.length > 0 && (
          <span className="ml-2 text-xs font-normal text-warning">
            席の料金が書かれていない事業者 {unknown.length}{' '}
            件（月額に含めていない）
          </span>
        )}
      </h3>
      {stated.length > 0 && <MemberList members={stated} />}
      {unknown.length > 0 && (
        // 「記載なし」「未取得」の行は読む所が少ないので、最後にまとめて既定で畳む（D-181）
        <details data-members-unknown={unknown.length}>
          <summary className="cursor-pointer text-xs opacity-80">
            席の料金の記載なし・未取得の項目（{unknown.length} 件）
          </summary>
          <MemberList members={unknown} />
        </details>
      )}
    </div>
  );
}

function MemberList({ members }: { members: MemberView[] }) {
  return (
    <ul className="space-y-1">
      {members.map((m) => (
        <li key={`${m.provider}|${m.plan}`} className="min-w-0">
          <span
            className={clsx(
              'badge badge-sm mr-1',
              m.pricing === 'per-seat'
                ? 'badge-info'
                : m.pricing === 'included'
                  ? 'badge-ghost'
                  : 'badge-warning',
            )}
          >
            {MEMBER_BADGE[m.pricing]}
          </span>
          <span className="break-words">
            {m.provider} {m.plan}: {m.premise}
            {m.seatFee &&
              `（${m.seatFee.seats} 席で ${money(m.seatFee.amount, m.seatFee.currency)}）`}
          </span>
        </li>
      ))}
    </ul>
  );
}

const TAX_BADGE: Record<TaxView['lines'][number]['status'], string> = {
  added: '消費税 10% を足す',
  included: '税込の価格',
  unconfirmed: '未確認（税抜のまま）',
};

/**
 * 日本から契約するときの税込の目安（D-76）。合計の円の横に常に出し（D-177）、
 * 事業者ごとの消費税の扱いと出典は ⓘ のダイアログに出す。
 */
function TaxInclusive({ tax }: { tax: TaxView }) {
  return (
    <span className="text-sm" data-testid="tax-inclusive">
      税込 約 {jpy(tax.totalJpy)}
      <Info label="税込の目安の説明" title="日本から契約するときの税込の目安">
        <TaxDetails tax={tax} />
      </Info>
    </span>
  );
}

function TaxDetails({ tax }: { tax: TaxView }) {
  return (
    <div className="space-y-2 text-sm">
      <p>
        税込の目安は 約 {jpy(tax.totalJpy)} です（うち消費税 約{' '}
        {jpy(tax.taxJpy + tax.includedTaxJpy)}
        {tax.includedTaxJpy > 0 &&
          `: 足した分 ${jpy(tax.taxJpy)}・税込の価格に含まれる分 ${jpy(tax.includedTaxJpy)}`}
        ）。
        {tax.unconfirmed.length > 0 &&
          `${tax.unconfirmed.join('・')} は消費税の扱いが未確認のため、税抜のまま足しています。`}
      </p>
      <p className="font-semibold">事業者ごとの消費税の扱い（出典つき）</p>
      <ul className="space-y-1 text-xs">
        {tax.lines.map((l) => (
          <li key={l.provider} className="break-words">
            <span
              className={`badge badge-xs mr-1 ${l.status === 'unconfirmed' ? 'badge-warning' : 'badge-ghost'}`}
            >
              {TAX_BADGE[l.status]}
            </span>
            {l.provider}: {l.premise}
            {l.status === 'added' && `（+${jpy(l.taxJpy)}）`}
            {l.status === 'included' &&
              `（うち消費税 ${jpy(l.includedTaxJpy)}）`}{' '}
            {l.sources.map((x) => (
              <a
                key={x.url}
                className="link mr-1 break-all opacity-70"
                href={x.url}
                target="_blank"
                rel="noreferrer"
              >
                出典（{x.retrievedAt}）
              </a>
            ))}
          </li>
        ))}
      </ul>
      <p className="text-xs opacity-70">{tax.assumption}</p>
    </div>
  );
}

/** 当たる前提（量の境目の使用率と、超過の印）。止まる前提と、費用が増えるだけの前提・クレジットの消費は見た目を分ける。 */
export function Premises({
  thresholds,
  facts,
  unpriced,
}: {
  thresholds: PlatformPremise[];
  facts: PlatformPremise[];
  unpriced: number;
}) {
  // 「超過」（赤）に数えるのは止まる・プランの変更が要るもの（① のカードの数え方と同じ。D-190）。クレジットの消費は数えない。
  // 遅くなる・調整は黄で、止まる数には入れず別に数える
  const stops = thresholds.filter(isStoppingLimit).length;
  const costs = thresholds.filter(
    (p) => p.hit && p.effect === 'cost' && !isCreditUse(p),
  ).length;
  const slows = thresholds.filter(
    (p) => p.hit && (p.effect === 'throttle' || p.effect === 'adjust'),
  ).length;
  return (
    <div className="space-y-2">
      <h3 className="font-semibold">
        上限と課金の境目
        <span className="ml-2 text-sm font-normal opacity-70">
          超過 {stops} 件{costs > 0 ? `・従量に回る ${costs} 件` : ''}
          {slows > 0 ? `・遅くなる・調整される ${slows} 件` : ''}・
          {thresholds.length} 件中
          {unpriced > 0 ? `・料金未取得 ${unpriced} 件` : ''}
        </span>
      </h3>
      <ul className="space-y-2">
        {thresholds.map((p) => {
          const r = p.ratio ?? 0;
          if (isCreditUse(p)) {
            return (
              <li key={p.id} className="min-w-0 text-sm">
                <div className="flex flex-wrap items-center gap-x-2">
                  <span className="badge badge-info badge-sm">
                    付属クレジットの消費
                  </span>
                  <span className="tabular-nums font-semibold">{pct(r)}</span>
                  <span className="text-xs opacity-70">
                    超えた分は従量で請求（止まらない）
                  </span>
                </div>
                <CreditBar ratio={r} label={`${p.text} ${pct(r)}`} />
                <span className="block break-words">
                  {creditUseText(p, (n) => money(n, p.currency!))}
                </span>
                <span className="block break-words text-xs opacity-80">
                  {p.text}
                </span>
              </li>
            );
          }
          const stopped = isStoppingLimit(p);
          const costOnly = p.hit && !stopped;
          return (
            <li key={p.id} className="min-w-0 text-sm">
              <div className="flex flex-wrap items-center gap-x-2">
                {stopped ? (
                  <span className="badge badge-error badge-sm">超過</span>
                ) : costOnly ? (
                  // 遅くなる・調整・課金は黄（D-190。ゲームの画面の hitTone と同じ）
                  <span className="badge badge-warning badge-sm">
                    {OVER_LABEL[p.effect] ?? '超過'}
                  </span>
                ) : r >= 0.7 ? (
                  <span className="badge badge-warning badge-sm">近い</span>
                ) : null}
                <span className="tabular-nums font-semibold">{pct(r)}</span>
                <span className="text-xs opacity-70">
                  超えると: {EFFECT_LABEL[p.effect]}
                </span>
              </div>
              <progress
                className={clsx(
                  'progress w-full',
                  stopped
                    ? 'progress-error'
                    : costOnly || r >= 0.7
                      ? 'progress-warning'
                      : 'progress-success',
                )}
                value={Math.min(1, Number.isFinite(r) ? r : 1) * 100}
                max={100}
                aria-label={`${p.text} ${pct(r)}`}
              />
              <span className="block break-words">{p.text}</span>
              {p.detail && (
                <span className="block break-words text-xs opacity-80">
                  {p.detail}
                </span>
              )}
            </li>
          );
        })}
      </ul>
      {facts.length > 0 && (
        <details>
          <summary className="cursor-pointer text-sm">
            量によらず効く事実（{facts.length} 件）
          </summary>
          <ul className="mt-1 list-disc space-y-1 pl-5 text-sm">
            {facts.map((p) => (
              <li key={p.id}>
                {/* 規約に当たる事実は赤（D-190。ゲームの画面の規約違反と同じ） */}
                {p.hit && p.effect === 'policy' && (
                  <span className="badge badge-error badge-xs mr-1">規約</span>
                )}
                {p.text}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

/**
 * 事業者の明細。料金未取得（`unpriced`）の行は金額が「—」だけで読む所が少ないので、表の最後に既定で畳んでまとめる
 * （D-181。開けば同じ列で読める。合計の計算は変えない）。
 */
export function Lines({ lines }: { lines: LineView[] }) {
  const unpriced = lines.filter((l) => l.status === 'unpriced');
  const rest = lines.filter((l) => l.status !== 'unpriced');
  return (
    <>
      {rest.length > 0 && <LineTable lines={rest} />}
      {unpriced.length > 0 && (
        <details className="mt-1" data-unpriced-lines={unpriced.length}>
          <summary className="cursor-pointer text-xs opacity-80">
            料金の記載なし・未取得の項目（{unpriced.length}{' '}
            件。合計に含めていません）
          </summary>
          <LineTable lines={unpriced} />
        </details>
      )}
    </>
  );
}

function LineTable({ lines }: { lines: LineView[] }) {
  return (
    <div className="overflow-x-auto">
      <table className="table table-xs">
        <thead>
          <tr>
            <th>項目</th>
            <th className="text-right">使用量</th>
            <th className="text-right">プランに含まれる分</th>
            <th className="text-right">課金対象</th>
            <th className="text-right">金額</th>
          </tr>
        </thead>
        <tbody>
          {lines.map((l, i) => (
            <tr key={i}>
              <td className="min-w-32">
                {l.label}
                {l.status === 'unpriced' && (
                  <span className="badge badge-warning badge-xs ml-1">
                    料金未取得
                  </span>
                )}
                {l.status === 'blocked' && (
                  <span
                    className={`badge badge-xs ml-1 ${l.overage === 'adjust' || l.overage === 'throttle' ? 'badge-warning' : 'badge-error'}`}
                  >
                    {l.overage === 'adjust'
                      ? 'プランの枠を超過'
                      : l.overage === 'throttle'
                        ? '遅くなる'
                        : '止まる'}
                  </span>
                )}
                {l.credit && (
                  <span className="block text-xs opacity-70">
                    当てられる従量 {money(l.credit.eligible, l.currency)} / 上限{' '}
                    {money(l.credit.limit, l.currency)}
                  </span>
                )}
              </td>
              <td className="text-right tabular-nums whitespace-nowrap">
                {l.kind === 'usage' && l.quantity !== undefined
                  ? `${qty(l.quantity)} ${l.unit ?? ''}`
                  : ''}
              </td>
              <td className="text-right tabular-nums whitespace-nowrap">
                {l.allowance !== undefined ? qty(l.allowance) : ''}
              </td>
              <td className="text-right tabular-nums whitespace-nowrap">
                {l.billable !== undefined ? qty(l.billable) : ''}
              </td>
              <td className="text-right tabular-nums whitespace-nowrap">
                {l.amount === null ? '—' : money(l.amount, l.currency)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Comparison({
  rows,
  onPick,
}: {
  rows: ReturnType<typeof compareStacks>;
  onPick: (stack: string) => void;
}) {
  const [sort, setSort] = useState<{ key: SortKey; desc: boolean }>({
    key: 'cost',
    desc: false,
  });
  const sorted = sortRows(rows, sort.key, sort.desc);
  const header = (key: SortKey, label: string, className = '') => (
    <th
      className={className}
      aria-sort={
        sort.key === key ? (sort.desc ? 'descending' : 'ascending') : 'none'
      }
    >
      <button
        type="button"
        className="link link-hover font-semibold"
        onClick={() =>
          setSort((s) => ({
            key,
            desc: s.key === key ? !s.desc : false,
          }))
        }
      >
        {label}
        {sort.key === key ? (sort.desc ? ' ▼' : ' ▲') : ''}
      </button>
    </th>
  );
  return (
    <Card title="構成を比べる">
      <p className="text-xs opacity-70">
        同じテンプレート・PV・フレームワーク・設定で、載せられる全構成の月額です。部品は選んだ構成だけ今の選択、他は既定です。行を押すとその構成の見積を出します。
      </p>
      <div className="overflow-x-auto">
        <table className="table table-sm">
          <thead>
            <tr>
              {header('name', '構成')}
              {header('cost', '月額', 'text-right')}
              <th className="text-right">税込の目安</th>
              {header('blocking', '止まる上限', 'text-right')}
              <th>使用率の最も高い上限</th>
            </tr>
          </thead>
          <tbody>
            {sorted.map((r) => (
              <tr
                key={r.stack}
                className={clsx(
                  'cursor-pointer hover:bg-base-200',
                  r.current && 'bg-base-200 font-semibold',
                )}
                onClick={() => onPick(r.stack)}
              >
                <td className="min-w-40">
                  <button
                    type="button"
                    className="text-left"
                    aria-current={r.current ? 'true' : undefined}
                    onClick={(e) => {
                      e.stopPropagation();
                      onPick(r.stack);
                    }}
                  >
                    {r.name}
                  </button>
                </td>
                <td className="text-right tabular-nums whitespace-nowrap">
                  {usd(r.totalUsd)}
                  {r.unpricedLines > 0 && (
                    <span className="block text-xs text-warning">
                      未取得 {r.unpricedLines}
                    </span>
                  )}
                </td>
                <td className="text-right tabular-nums whitespace-nowrap">
                  {jpy(r.taxInclJpy)}
                </td>
                <td className="text-right tabular-nums">
                  {r.blocking > 0 ? (
                    <span className="badge badge-error badge-sm">
                      {r.blocking}
                    </span>
                  ) : (
                    <span className="opacity-70">0</span>
                  )}
                  {r.hits > r.blocking && (
                    <span className="block text-xs opacity-70">
                      費用増など {r.hits - r.blocking}
                    </span>
                  )}
                </td>
                <td className="min-w-48 text-xs">
                  {r.top && (
                    <>
                      <span
                        className={clsx(
                          'font-semibold',
                          r.top.ratio > 1 && 'text-error-strong',
                        )}
                      >
                        {pct(r.top.ratio)}
                      </span>{' '}
                      {r.top.text}
                    </>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

const SHAPES: readonly MarkShape[] = [
  'circle',
  'square',
  'diamond',
  'triangle',
  'triangle-down',
];
const pvLabel = (v: number) => (v >= 1e6 ? `${v / 1e6}M` : `${v / 1e3}K`);
const usdTick = (v: number) => (v >= 1e3 ? `$${v / 1e3}K` : `$${v}`);
const usdShort = (n: number) =>
  `$${n.toLocaleString('en-US', { maximumFractionDigits: n >= 100 ? 0 : 2, signDisplay: 'negative' })}`;

/** 費用の曲線（D-74）。今の条件のまま PV だけを振った月額。系列の色は事業者、点の形は事業者の中のプランで固定。 */
/** 費用の曲線の軸の目盛りの記憶（D-179。既定は通常）。 */
const CURVE_SCALE_KEY = 'infra-supra:estimate-curve-scale';
const CURVE_SCALES: readonly {
  value: CurveScale;
  label: string;
  note: string;
}[] = [
  {
    value: 'linear',
    label: '通常',
    note: '等間隔の目盛りです。小さい PV の差は左下に詰まります。',
  },
  {
    value: 'log',
    label: '対数',
    note: '1 目盛りで 10 倍です。小さい PV・安い構成の差も広げて見せます。',
  },
];

function readCurveScale(): CurveScale {
  try {
    return localStorage.getItem(CURVE_SCALE_KEY) === 'log' ? 'log' : 'linear';
  } catch {
    return 'linear';
  }
}

/** 最初に止まる点の添字（止まらなければ null）。凡例に「〜 PV から止まります」と言葉で出す（D-180）。 */
function stopsFrom(points: readonly { blocking: readonly string[] }[]) {
  const i = points.findIndex((p) => p.blocking.length > 0);
  return i < 0 ? null : i;
}

function CostCurve({
  input,
  rows,
  memory,
}: {
  input: EstimateInput;
  rows: ReturnType<typeof compareStacks>;
  /** 構成ごとに覚えている部品（比較の表と同じ部品で数える。D-116 の補足）。 */
  memory: PartsByGroup;
}) {
  // 凡例で選んだ構成（その線を強調し、ほかを薄くする。もう一度押すと戻す。D-183）
  const [focus, setFocus] = useState<string | null>(null);
  const [scale, setScaleState] = useState<CurveScale>(readCurveScale);
  const setScale = (v: CurveScale) => {
    setScaleState(v);
    try {
      localStorage.setItem(CURVE_SCALE_KEY, v);
    } catch {
      // 覚えられなくても表示は替える
    }
  };
  // 載せられる全構成を線にする（D-183。隠した構成は比較の表と同じく入らない）
  const curves = costCurves(input, curveStacks(rows), CURVE_PVS, memory);
  const focused = curves.some((c) => c.stack === focus) ? focus : null;
  const series: CurveChartSeries[] = curves.map((c) => ({
    id: c.stack,
    label: c.current ? `${c.name}（今の構成）` : c.name,
    color: `var(--series-${curveColorSlot(c.provider) + 1})`,
    shape: SHAPES[c.variant] ?? 'circle',
    points: c.points.map((p) => ({ y: p.totalUsd, flags: p.blocking })),
    // 今の構成は太い線で一番上に描き、① のカードとつなぐ（D-182）。凡例で選んだ構成があればそれを強調する（D-183）
    emphasis:
      focused === null
        ? c.current
          ? ('strong' as const)
          : ('normal' as const)
        : focused === c.stack
          ? ('strong' as const)
          : ('muted' as const),
  }));
  const anyStop = curves.some((c) => c.points.some((p) => p.blocking.length));
  const unpriced = curves.some((c) =>
    c.points.some((p) => p.unpricedLines > 0),
  );
  return (
    <Card title="費用の曲線（月の PV を振る）">
      <p className="text-xs opacity-70">
        今のテンプレート・フレームワーク・設定のまま、月の PV
        だけを変えたときの月額（USD）です。載せられる全構成を線にし、部品は今の構成だけ今の選択、他は既定です。凡例を押すとその線を強調します。
        {anyStop &&
          '上限（無料プランの上限など）に達して止まる規模は、線を薄い破線にしています（その月額では運用できません）。止まるまでの範囲は通常の線です。'}
        {unpriced && '料金未取得の明細がある点は合計が下限です。'}
      </p>
      <div
        role="group"
        aria-label="軸の目盛り"
        className="flex flex-wrap items-center gap-2 text-xs"
      >
        <span className="opacity-70">軸の目盛り</span>
        {CURVE_SCALES.map((o) => (
          <button
            key={o.value}
            type="button"
            className={`btn btn-xs ${scale === o.value ? 'btn-primary' : 'btn-outline'}`}
            aria-pressed={scale === o.value}
            data-curve-scale={o.value}
            title={o.note}
            onClick={() => setScale(o.value)}
          >
            {o.label}
          </button>
        ))}
        <span className="opacity-70">
          {CURVE_SCALES.find((o) => o.value === scale)!.note}
        </span>
      </div>
      <ul
        className="viz-root flex flex-wrap gap-1 text-xs text-[var(--text-secondary)]"
        aria-label="構成の凡例（押すとその線を強調します）"
      >
        {series.map((s, i) => {
          const c = curves[i]!;
          const stop = stopsFrom(c.points);
          const on = focused === s.id;
          return (
            <li key={s.id} className="min-w-0" data-curve-legend={s.id}>
              <button
                type="button"
                className={clsx(
                  'flex min-w-0 items-center gap-1 rounded-box border px-1.5 py-0.5 text-left',
                  on
                    ? 'border-primary bg-primary/10'
                    : c.current
                      ? 'border-[var(--text-secondary)]'
                      : 'border-base-300',
                  s.emphasis === 'strong' &&
                    'font-semibold text-[var(--text-primary)]',
                  s.emphasis === 'muted' && 'opacity-60',
                )}
                aria-pressed={on}
                onClick={() => setFocus(on ? null : s.id)}
              >
                <SeriesSwatch color={s.color} shape={s.shape} />
                <span className="min-w-0 break-words">
                  {c.name}
                  {c.current && <span className="opacity-80">（今）</span>}
                  {stop !== null && (
                    <span className="text-error-strong" data-stops-from>
                      {stop === 0
                        ? '・どの規模でも止まります（上限）'
                        : `・${pvLabel(CURVE_PVS[stop]!)} PV から止まります（上限）`}
                    </span>
                  )}
                </span>
              </button>
            </li>
          );
        })}
        {anyStop && (
          <li
            className="flex min-w-0 items-center gap-1 px-1.5 py-0.5"
            data-stopped-key
          >
            <SeriesSwatch
              color="var(--text-secondary)"
              shape="circle"
              stopped
            />
            <span>薄い破線: 上限に達して止まる区間</span>
          </li>
        )}
      </ul>
      <CurveChart
        scale={scale}
        series={series}
        xs={CURVE_PVS}
        formatX={pvLabel}
        formatY={usdTick}
        formatValue={usdShort}
        marker={{ x: input.pv, label: '今の PV' }}
        label="月の PV ごとの月額（構成ごと）"
      />
      <details>
        <summary className="cursor-pointer text-sm">表で見る</summary>
        <div className="overflow-x-auto">
          <table className="table table-xs">
            <thead>
              <tr>
                <th>構成</th>
                {CURVE_PVS.map((v) => (
                  <th key={v} className="text-right">
                    {pvLabel(v)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {curves.map((c) => (
                <tr key={c.stack}>
                  <td className="min-w-40">{c.name}</td>
                  {c.points.map((p) => (
                    <td
                      key={p.pv}
                      className="text-right tabular-nums whitespace-nowrap"
                      title={
                        p.blocking.length
                          ? `止まる: ${p.blocking.join(' / ')}`
                          : undefined
                      }
                    >
                      {usdShort(p.totalUsd)}
                      {p.blocking.length > 0 && (
                        <span className="block text-error-strong">止まる</span>
                      )}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </Card>
  );
}

function ShareButton() {
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex flex-wrap items-center gap-2">
      <button
        type="button"
        className="btn btn-sm"
        onClick={() => {
          void navigator.clipboard
            ?.writeText(window.location.href)
            .then(() => setCopied(true));
        }}
      >
        この条件の URL をコピー
      </button>
      {copied && <span className="text-sm opacity-70">コピーしました</span>}
    </div>
  );
}
