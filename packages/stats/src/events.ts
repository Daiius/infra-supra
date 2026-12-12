// 利用の記録（どこまで遊ばれたか。D-262・prd/15 §5.7）。web が出来事ごとに `POST /api/events` で 1 件ずつ送り、表 events に 1 行ずつ足す。
// 🔒 名前・IP・端末の情報（User-Agent など）は受け取らず、読まず、残さない（D-134 と同じ）。
// 🔒 認証の無い口なので、届く値は細工されうる。自由な文字列は受けない（知っている id か、決まった形だけ）。知らない欄があれば 400。
//   値は集計に使うだけで、ほかの利用者の画面には出さない。
import { FRAMEWORKS, isPreviewScenario, SCENARIOS, STACKS } from 'game';
import type { Redis } from 'ioredis';
import { z } from 'zod';

/** 受け取る本文の上限。 */
export const MAX_EVENT_BODY_BYTES = 2 * 1024;

/** 1 回の訪問（visitId）で受ける件数の上限（seq は 0 からこの手前まで。1 プレイは 15 件ほど）。 */
export const MAX_EVENTS_PER_VISIT = 200;

/**
 * 全体で 1 日（UTC）に受ける件数の上限。visitId は送る側が決めるので、訪問ごとの上限だけでは量を止められない。
 * 約 300 プレイ分。保存は 90 日なので、上限まで毎日送られても 45 万行で頭打ちになる。
 */
export const MAX_EVENTS_PER_DAY = 5_000;

/** 保存する日数。過ぎた行は purge-events.ts が消す（プライバシーポリシーに書く期間と合わせる）。 */
export const EVENT_RETENTION_DAYS = 90;

/** 記録する月の上限（どのシナリオも 12 か月）。 */
const MAX_MONTH = 12;

/** 受けるエラーの種類。知らない種類は、送る側で Other にする。 */
export const APP_ERROR_NAMES = [
  'Error',
  'TypeError',
  'RangeError',
  'ReferenceError',
  'SyntaxError',
  'DOMException',
  'Other',
] as const;

export const EVENT_TYPES = [
  'setup_viewed',
  'setup_completed',
  'play_started',
  'month_advanced',
  'app_error',
] as const;
export type EventType = (typeof EVENT_TYPES)[number];

const uuid = z
  .string()
  .regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);

/** 始めたときの選択（どれも知っている id だけ）。 */
const setup = {
  scenario: z
    .string()
    .refine((s) => Object.hasOwn(SCENARIOS, s) && !isPreviewScenario(s)),
  stack: z.string().refine((s) => STACKS.some((x) => x.id === s)),
  framework: z.string().refine((s) => Object.hasOwn(FRAMEWORKS, s)),
};

export const eventSchema = z.strictObject({
  /** ページを開くたびに作る乱数（端末に残さない）。 */
  visitId: uuid,
  /** その訪問で何番目の出来事か。visitId と組で、二重の送信を 1 行にする。 */
  seq: z
    .number()
    .int()
    .min(0)
    .max(MAX_EVENTS_PER_VISIT - 1),
  /** 画面の版（コミットの SHA）。 */
  app: z.string().regex(/^[0-9a-f]{7,40}$/),
  event: z.discriminatedUnion('type', [
    /** 始める画面を開いた。 */
    z.strictObject({ type: z.literal('setup_viewed') }),
    /** 始められるところまで選び終えた。 */
    z.strictObject({ type: z.literal('setup_completed'), ...setup }),
    /** 運営を始めた。playId は web の nonce（results の play_id の前半と同じなので、終わり方とつなげる）。 */
    z.strictObject({ type: z.literal('play_started'), playId: uuid, ...setup }),
    /** month か月目の報告まで進んだ。 */
    z.strictObject({
      type: z.literal('month_advanced'),
      playId: uuid,
      month: z.number().int().min(1).max(MAX_MONTH),
    }),
    /** 画面でエラーが起きた。種類と場所（ビルドした JS の名前:行:列）だけで、文面は受け取らない。 */
    z.strictObject({
      type: z.literal('app_error'),
      name: z.enum(APP_ERROR_NAMES),
      at: z
        .string()
        .regex(/^[\w-]{1,40}\.js:\d{1,7}:\d{1,7}$/)
        .optional(),
    }),
  ]),
});
export type EventSubmission = z.infer<typeof eventSchema>;

/** 表 events の 1 行（id と受け付けた日時は DB が付ける）。 */
export type EventRecord = {
  visitId: string;
  seq: number;
  playId: string | null;
  type: EventType;
  month: number | null;
  app: string;
  /** 種類ごとの残りの欄（構成の id・エラーの種類と場所）。 */
  props: Record<string, string>;
};

export function eventRecordOf({
  visitId,
  seq,
  app,
  event,
}: EventSubmission): EventRecord {
  const base = { visitId, seq, app, type: event.type };
  const none = { playId: null, month: null };
  switch (event.type) {
    case 'setup_viewed':
      return { ...base, ...none, props: {} };
    case 'setup_completed': {
      const { scenario, stack, framework } = event;
      return { ...base, ...none, props: { scenario, stack, framework } };
    }
    case 'play_started': {
      const { playId, scenario, stack, framework } = event;
      const props = { scenario, stack, framework };
      return { ...base, playId, month: null, props };
    }
    case 'month_advanced':
      return { ...base, playId: event.playId, month: event.month, props: {} };
    case 'app_error': {
      const { name, at } = event;
      return { ...base, ...none, props: { name, ...(at ? { at } : {}) } };
    }
  }
}

export interface EventsRepo {
  /** 1 行足す。同じ訪問の同じ番号がすでにあれば何もしない。 */
  insert(record: EventRecord): Promise<void>;
}

/** 1 日の件数の上限。 */
export interface EventBudget {
  readonly max: number;
  /** 1 件分を使い、今日の何件目かを返す。max を超えていれば保存しない。 */
  take(now: number): Promise<number>;
}

/** UTC の日付（YYYY-MM-DD）。 */
const dayOf = (now: number) => new Date(now).toISOString().slice(0, 10);

const KEY_PREFIX = 'infra-supra:events:';

/** Redis の実装。日ごとの鍵を数え上げる。鍵は 2 日で消える。 */
export function redisEventBudget(
  redis: Redis,
  max = MAX_EVENTS_PER_DAY,
): EventBudget {
  return {
    max,
    async take(now) {
      const key = KEY_PREFIX + dayOf(now);
      const res = await redis
        .multi()
        .incr(key)
        .expire(key, 2 * 24 * 60 * 60)
        .exec();
      const [err, n] = res?.[0] ?? [new Error('MULTI が中断されました')];
      if (err) throw err;
      if (typeof n !== 'number') throw new Error('件数を読めません');
      return n;
    },
  };
}

/** メモリ上の実装（テスト・開発用）。 */
export function memoryEventBudget(max = MAX_EVENTS_PER_DAY): EventBudget {
  let day = '';
  let n = 0;
  return {
    max,
    async take(now) {
      const d = dayOf(now);
      if (d !== day) {
        day = d;
        n = 0;
      }
      n += 1;
      return n;
    },
  };
}

/** 手元の実装（テスト用）。 */
export function memoryEventsRepo(): EventsRepo & { rows: EventRecord[] } {
  const rows: EventRecord[] = [];
  return {
    rows,
    async insert(record) {
      if (
        !rows.some((r) => r.visitId === record.visitId && r.seq === record.seq)
      )
        rows.push(record);
    },
  };
}
