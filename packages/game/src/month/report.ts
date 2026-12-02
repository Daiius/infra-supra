// playMonth の最後の段: 月の報告の組み立てと、ゲームの終わりの判定。
import {
  type Choices,
  componentsOf,
  FRAMEWORKS,
  type Platform,
  SLOT_LABELS,
  type SlotId,
} from 'catalog';
import { buzzLasting } from '../rules.ts';
import { scenarioHasSlot, scenarioOf, scenarioComponentsOf } from '../core.ts';
import { lineLabel } from '../format.ts';
import type { Scenario } from '../scenario.ts';
import { INVALIDATION_METER } from '../setup/estimates.ts';
import { componentLabel, slotIneffective, stackName } from '../stacks.ts';
import type {
  BackgroundJobRun,
  Crossing,
  GameState,
  MonthEvent,
  MonthReport,
} from '../state.ts';
import type { Billed, MonthEstimate } from './bill.ts';
import type { Growth, Judged } from './judge.ts';
import type { Revenue } from './outcome.ts';
import type { Traffic, Volume } from './traffic.ts';
import type { Progress } from './transitions.ts';

/**
 * 事業者のスロットごとの、選べる部品の premiseRefs をまとめたもの（スロットの順）。部品は動かないデータなので、
 * 事業者ごとに一度だけ作る（premiseParts は毎月の前提ごとに引く）。
 */
function premiseRefsOf(
  platform: Platform,
): readonly { slot: SlotId; refs: readonly string[] }[] {
  const hit = premiseRefsCache.get(platform);
  if (hit) return hit;
  const r = (Object.keys(SLOT_LABELS) as SlotId[]).map((slot) => ({
    slot,
    refs: componentsOf(platform, slot).flatMap((o) => o.premiseRefs),
  }));
  premiseRefsCache.set(platform, r);
  return r;
}
const premiseRefsCache = new Map<
  Platform,
  readonly { slot: SlotId; refs: readonly string[] }[]
>();

/**
 * その前提に効く部品の今月の値（「images:r2-variants」。推移を部品の差し替えで区切るのに使う。prd/07 §5）。
 * 効く slot は、その事業者で選べる部品のどれかが premiseRefs でこの前提を挙げている slot。無ければ undefined。
 */
export function premiseParts(
  platform: Platform,
  comps: Choices,
  premiseId: string,
): string | undefined {
  const slots = premiseRefsOf(platform)
    .filter(({ refs }) => refs.some((ref) => premiseId.startsWith(ref)))
    .map(({ slot }) => slot);
  return slots.length
    ? slots.map((slot) => `${slot}:${comps[slot] ?? ''}`).join(' ')
    : undefined;
}

/** 月の報告を組み立てる（今月の構成・設定は月の初めの状態で見せる）。 */
export function reportOf(
  state: GameState,
  c: {
    month: number;
    platform: Platform;
    traffic: Pick<Traffic, 'buzz' | 'buzzRule' | 'trafficNotes'>;
    volume: Pick<Volume, 'pv' | 'humanPV' | 'botPV' | 'basePV'>;
    revenue: Pick<Revenue, 'revenue' | 'contractRevenue' | 'status'>;
    bill: Billed;
    r: MonthEstimate;
    target: MonthEstimate | null;
    cash: number;
    notes: string[];
    events: MonthEvent[];
    crossings: Crossing[];
    policyWarning: boolean;
    ssrCpuMs: number;
    judged: Pick<Judged, 'stages' | 'comps'>;
    growth: Growth;
    effort: Progress['effort'];
    featurePoints: number;
    /** 今月の費用の見積（長時間の処理をサーバーレスで流した月はその見積。省略は r。D-239）。 */
    billed?: MonthEstimate;
    /** 長時間の処理の進み具合（D-239）。 */
    backgroundJobs?: BackgroundJobRun[];
  },
): MonthReport {
  const { month, r, target, effort, growth } = c;
  const { buzz, buzzRule } = c.traffic;
  const { fee, commitLines, commitUsd } = c.bill;
  const eligibleNow = c.bill.eligible;
  const platformNow = c.platform;
  const stackIndexNow = state.stackIndex;
  const comps: Choices = c.judged.comps;
  const swap = state.componentSwap;
  const rep = growth.rep;
  const slowPenalty = growth.slowPenalty;
  return {
    month,
    stackName: stackName(
      stackIndexNow,
      state.framework,
      true,
      state.components,
    ),
    buzz,
    ...(c.traffic.trafficNotes.length
      ? { trafficNote: c.traffic.trafficNotes.join('・') }
      : {}),
    pv: c.volume.pv,
    humanPV: c.volume.humanPV,
    botPV: c.volume.botPV,
    basePV: c.volume.basePV,
    revenue: c.revenue.revenue,
    infraCost: c.bill.infraCost,
    parallelInfraCost: c.bill.parallelInfraCost,
    cash: c.cash,
    status: c.revenue.status,
    notes: c.notes,
    events: c.events,
    crossings: c.crossings,
    policyWarning: c.policyWarning,
    premises: r.premises.filter((p) => p.hit || (p.ratio ?? 0) >= 0.7),
    snapshots: r.premises
      .filter(
        (p) =>
          p.kind === 'threshold' &&
          p.ratio !== undefined &&
          Number.isFinite(p.ratio),
      )
      .map((p) => {
        const parts = premiseParts(platformNow, comps, p.id);
        return {
          id: p.id,
          text: p.text,
          effect: p.effect,
          ratio: p.ratio!,
          hit: p.hit,
          accumulates: p.accumulates ?? false,
          ...(p.stopsAfterMonths !== undefined
            ? { stopsAfterMonths: p.stopsAfterMonths }
            : {}),
          ...(parts ? { parts } : {}),
        };
      }),
    lines: [
      ...[c.billed ?? r, ...(target ? [target] : [])].flatMap((x) =>
        x.bill.lines
          .filter((l) => l.amount)
          .map((l) => ({
            label: lineLabel(l),
            provider: l.priceRef.provider,
            kind: l.kind,
            ...(l.priceRef.meterId ? { meterId: l.priceRef.meterId } : {}),
            planId: l.priceRef.planId,
            nodeIds: l.nodeIds,
            amount: l.amount!,
            currency: l.currency,
            ...(l.priceRef.meterId === INVALIDATION_METER
              ? { quantity: l.quantity ?? 0 }
              : {}),
          })),
      ),
      ...(fee
        ? [
            {
              label: fee.label ?? `sakura-vps ${fee.name}（手数料・一度だけ）`,
              provider: 'sakura-vps',
              kind: 'fee' as const,
              amount: fee.amount,
              currency: 'JPY',
            },
          ]
        : []),
      ...commitLines.map((l) => ({
        label: l.label,
        provider: l.key.split(':')[0]!,
        kind: 'commitment' as const,
        amount: l.amount,
        currency: l.currency,
      })),
    ],
    unpricedLines:
      (c.billed ?? r).bill.unpricedLines + (target?.bill.unpricedLines ?? 0),
    settings: state.settings,
    ssrCpuMs: c.ssrCpuMs,
    stock: state.stock,
    seats: state.seats,
    satisfaction: {
      stages: c.judged.stages,
      reasons: growth.reasons,
      score: growth.score,
      ...(growth.pillars ? { pillars: growth.pillars } : {}),
      reputation: rep,
      acquisition: growth.acquisition,
      churn: growth.churn,
      growth: buzz
        ? buzzLasting(rep, buzzRule) * (1 - slowPenalty) - 1
        : growth.net,
      ...(slowPenalty > 0 ? { slowPenalty } : {}),
    },
    effort,
    featurePoints: c.featurePoints,
    components: comps,
    componentSummary: (Object.keys(SLOT_LABELS) as SlotId[])
      .filter(
        (slot) =>
          scenarioComponentsOf(
            scenarioOf(state),
            platformNow,
            slot,
            state.framework,
          ).length > 1 &&
          // 解析の置き場・保存の形は非同期の API（解析）を持つシナリオだけ（D-235・D-237）
          scenarioHasSlot(scenarioOf(state), slot) &&
          !slotIneffective(slot, comps, {
            stackIndex: stackIndexNow,
            framework: state.framework,
          }),
      )
      .map(
        (slot) =>
          `${SLOT_LABELS[slot]}: ${componentLabel(platformNow, slot, comps[slot])}`,
      )
      .join('・'),
    ...(c.backgroundJobs?.length ? { backgroundJobs: c.backgroundJobs } : {}),
    contractRevenue: c.revenue.contractRevenue,
    ...(Object.keys(eligibleNow).length
      ? { commitmentEligible: eligibleNow }
      : {}),
    ...(commitLines.length ? { commitmentNet: -commitUsd } : {}),
    ...(swap
      ? {
          componentSwap: {
            label: `${SLOT_LABELS[swap.slot]}を ${componentLabel(platformNow, swap.slot, swap.option)} へ`,
            done: swap.done + effort.migration,
            required: swap.required,
          },
        }
      : {}),
    ...(state.migration
      ? {
          migration: {
            toName: stackName(state.migration.to, state.framework),
            done: state.migration.done + effort.migration,
            required: state.migration.required,
          },
        }
      : {}),
    ...(state.rewrite
      ? {
          rewrite: {
            toLabel: FRAMEWORKS[state.rewrite.to].label,
            done: state.rewrite.done + effort.migration,
            required: state.rewrite.required,
          },
        }
      : {}),
    framework: state.framework,
  };
}

/**
 * ゲームの終わり（規約違反の停止 → 障害の月数 → 所持金 → 最後の月の順に見る）。続くなら undefined。
 * 最後の月まで途中終了の条件に当たらなければ完走（合否の目標の線は見ない。D-131）。
 */
export function endOf(
  sc: Scenario,
  month: number,
  s: {
    accountSuspended: boolean;
    outages: number;
    cash: number;
  },
): GameState['end'] {
  const { accountSuspended, outages, cash } = s;
  const finished = month >= sc.months;
  return accountSuspended
    ? { reason: 'policy', month }
    : outages > sc.goal.maxOutageMonths
      ? { reason: 'outages', month }
      : cash < 0
        ? { reason: 'cash', month }
        : finished
          ? { reason: 'completed', month }
          : undefined;
}
