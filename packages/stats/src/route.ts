/**
 * 集計の API（Hono RPC。D-135・D-149・prd/15 §5）。`AppType` が web の型の出所（web は型だけを devDependencies で読む）。
 * seseraki の packages/server/src/route.ts に倣い、basePath('/api') の鎖 1 本から型を出す。認証は無い。
 *
 * - `POST /api/plays`: 開始のトークン（使い捨て）を発行する（play-tokens.ts。D-174）。
 * - `POST /api/results`: 終わったプレイを受け取り、再生で照合（verify.ts）して合えば保存する。トークンと同じ結果の数を見て、
 *   大量の送信と見たものは印を付けて分布から外す（D-174）。
 * - `POST /api/events`: 利用の記録を 1 件受ける（events.ts。D-262）。保存しても捨てても 204。
 * - `GET /api/results/histogram`: シナリオ・軸（・シード）ごとの完走の分布（histogram.ts）。
 * - `GET /api/results/distribution`: 4 軸 ×（同じシード / 全シード）の 8 本を 1 回で返す（段 3 の画面が使う。D-161）。
 *   `stack`・`framework` で同じ構成・同じフレームワークに絞れる（ST-11・D-175）。
 * - `GET /api/results/groups`: 1 つの軸の構成ごと（またはフレームワークごと）の件数・25%・中央値・75%・共通の区切りでの棒の件数（比較の図。D-175）。
 * - `GET /api/version`: 動いているサーバーのコミット（Vercel の画面と版を手動でそろえるときの確かめ。照合には使わない。D-135・D-155）。
 *
 * 🔒 IP・端末の情報を保存しない・ログに出さない（D-134）。アクセスのログは方法・パス（クエリを除く）・状態・時間だけで、
 * ヘッダー（X-Forwarded-For・User-Agent など）は読まない。例外の文言は応答に載せない。
 */
import { zValidator } from '@hono/zod-validator';
import {
  FRAMEWORKS,
  isPreviewScenario,
  RESULT_AXES,
  SCENARIOS,
  STACKS,
  type ResultAxisId,
} from 'game';
import { DrizzleQueryError } from 'drizzle-orm/errors';
import { Hono, type MiddlewareHandler } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { HTTPException } from 'hono/http-exception';
import { z } from 'zod';
import {
  eventRecordOf,
  eventSchema,
  MAX_EVENT_BODY_BYTES,
  type EventBudget,
  type EventsRepo,
} from './events.ts';
import { histogramOf, type GroupStat, type Histogram } from './histogram.ts';
export type { GroupStat, Histogram, HistogramBin } from './histogram.ts';
export type { GroupBy } from './repo.ts';
import {
  DUP_CAP_MAX,
  DUP_CAP_WINDOW_MS,
  MIN_SECONDS_PER_MONTH,
  newPlayToken,
  PLAY_TOKEN_PATTERN,
  type PlayTokenStore,
} from './play-tokens.ts';
import {
  GROUP_BY,
  reportedInHistogram,
  type GroupBy,
  type ResultFlag,
  type ResultRecord,
  type ResultsRepo,
} from './repo.ts';
import { submissionSchema, verifySubmission } from './verify.ts';

/** 受け取る本文の上限（12 か月の保存は数 KB）。 */
export const MAX_BODY_BYTES = 64 * 1024;

export type BuildVersion = { commit: string; builtAt: string };

export type AppDeps = {
  repo: ResultsRepo;
  /** 開始のトークンの置き場（本番は Redis。テスト・開発はメモリ。D-174）。 */
  tokens: PlayTokenStore;
  /** 利用の記録の保存と、1 日の件数の上限（D-262）。 */
  events: { repo: EventsRepo; budget: EventBudget };
  /** 時刻（ミリ秒。テストで差し替える）。 */
  now?: () => number;
  /** アクセスのログの出し先（既定は console.log）。 */
  log?: (line: string) => void;
  version?: BuildVersion;
};

/** 環境変数（Dockerfile.prod のビルド引数）からビルドの版を読む。読めない値は unknown。 */
export function buildVersionFromEnv(
  env: Record<string, string | undefined>,
): BuildVersion {
  const commit = env.GIT_COMMIT?.trim().toLowerCase() ?? '';
  const builtAt = env.BUILD_TIME?.trim() ?? '';
  return {
    commit: /^[0-9a-f]{40}$/.test(commit) ? commit : 'unknown',
    builtAt: /^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/.test(builtAt) ? builtAt : 'unknown',
  };
}

/** アクセスのログ。🔒 方法・パス・状態・時間だけ（IP・ヘッダー・クエリ・本文を出さない）。 */
export function accessLog(log: (line: string) => void): MiddlewareHandler {
  return async (c, next) => {
    const t0 = performance.now();
    await next();
    log(
      `${c.req.method} ${c.req.path} ${c.res.status} ${Math.round(performance.now() - t0)}ms`,
    );
  };
}

/**
 * ログに出すエラーの文。🔒 DB のエラーは文面に送られた値（params）が入るので、SQL の形と DB の符号だけにする
 * （値をログに残すと、表から消した後も残る。D-262）。
 */
export function describeError(err: unknown): string {
  if (err instanceof DrizzleQueryError) {
    const code = (err.cause as { code?: unknown } | undefined)?.code;
    return `DrizzleQueryError: ${typeof code === 'string' ? code : 'unknown'}: ${err.query}`;
  }
  return err instanceof Error ? (err.stack ?? err.name) : String(err);
}

const AXIS_IDS = RESULT_AXES.map((a) => a.id) as [
  ResultAxisId,
  ...ResultAxisId[],
];

const numberParam = z
  .string()
  .regex(/^-?\d+(\.\d+)?(e[+-]?\d+)?$/i)
  .transform(Number)
  .refine(Number.isFinite);

/** シナリオの id（知らない id と開発中のシナリオ（D-232。集計に入れない）は 400）。 */
const scenarioParam = z
  .string()
  .refine((s) => s in SCENARIOS && !isPreviewScenario(s));

const histogramQuery = z.object({
  scenario: scenarioParam,
  axis: z.enum(AXIS_IDS),
  /** 指定すれば同じシードだけの分布。 */
  seed: numberParam.optional(),
  /** 指定すれば、その値の位置（それより大きい数・同じ数）も返す。 */
  value: numberParam.optional(),
});

/** 構成の id（STACKS の id。知らない id は 400）。 */
const stackParam = z.string().refine((s) => STACKS.some((x) => x.id === s));
/** フレームワークの id（知らない id は 400）。 */
const frameworkParam = z.string().refine((s) => Object.hasOwn(FRAMEWORKS, s));

const distributionQuery = z.object({
  scenario: scenarioParam,
  /** 同じシードの分布の元（全シードの分布も一緒に返す）。 */
  seed: numberParam,
  /** 指定すれば、8 本とも同じ構成だけで数える（ST-11・D-175）。 */
  stack: stackParam.optional(),
  /** 指定すれば、8 本とも同じフレームワークだけで数える。stack と両方なら両方に合う行だけ。 */
  framework: frameworkParam.optional(),
  // 軸ごとの自分の値（付けた軸だけ position を返す）
  ...(Object.fromEntries(
    AXIS_IDS.map((id) => [id, numberParam.optional()]),
  ) as Record<ResultAxisId, z.ZodOptional<typeof numberParam>>),
});

const groupsQuery = z.object({
  scenario: scenarioParam,
  axis: z.enum(AXIS_IDS),
  by: z.enum(GROUP_BY),
  /** 指定すれば同じシードだけ。 */
  seed: numberParam.optional(),
});

/**
 * トークンから印を決める（D-174）。トークンは取り出して消す（使い捨て）。no-token は本文に無いとき、bad-token は置き場に無い
 * （期限切れ・使い済み・作り物・形が違う）とき、too-fast は発行から送信までが遊んだ月の数 × 下限の秒数より短いとき。
 */
async function tokenFlag(
  tokens: PlayTokenStore,
  token: string | undefined,
  endMonth: ResultRecord['endMonth'],
  now: number,
): Promise<ResultFlag | null> {
  if (token === undefined) return 'no-token';
  if (!PLAY_TOKEN_PATTERN.test(token)) return 'bad-token';
  const issuedAt = await tokens.take(token);
  if (issuedAt === null) return 'bad-token';
  return now - issuedAt < endMonth * MIN_SECONDS_PER_MONTH * 1000
    ? 'too-fast'
    : null;
}

export function createApp({
  repo,
  tokens,
  events,
  now = Date.now,
  log = console.log,
  version = { commit: 'unknown', builtAt: 'unknown' },
}: AppDeps) {
  const app = new Hono().basePath('/api');
  app.onError((err, c) => {
    // 本文の JSON が壊れているときなど（Hono の HTTPException）は、その状態で同じ形のエラーにする
    if (err instanceof HTTPException && err.status < 500)
      return c.json({ error: 'invalid' as const }, 400);
    log(describeError(err));
    return c.json({ error: 'internal' as const }, 500);
  });
  app.use('*', accessLog(log));
  return (
    app
      .get('/version', (c) => c.json(version))
      // 開始のトークン（D-174）。個人の情報を含まない乱数で、発行時刻だけを置き場に残す
      .post('/plays', async (c) => {
        const token = newPlayToken();
        await tokens.put(token, now());
        return c.json({ token }, 201);
      })
      .post(
        '/results',
        bodyLimit({
          maxSize: MAX_BODY_BYTES,
          onError: (c) => c.json({ error: 'too-large' as const }, 413),
        }),
        zValidator('json', submissionSchema, (r, c) => {
          if (!r.success) return c.json({ error: 'invalid' as const }, 400);
        }),
        async (c) => {
          const sub = c.req.valid('json');
          const v = verifySubmission(sub);
          if (!v.ok)
            return c.json(
              { error: v.code, ...(v.fields ? { fields: v.fields } : {}) },
              422,
            );
          // 照合を通ってからトークンを使う（照合で落ちた送信ではトークンを消さない）
          const t = now();
          const record: ResultRecord = {
            ...v.record,
            flag: await tokenFlag(tokens, sub.token, v.record.endMonth, t),
          };
          const { status, stored } = await repo.insert(record, {
            since: new Date(t - DUP_CAP_WINDOW_MS),
            max: DUP_CAP_MAX,
          });
          // inHistogram: 保存されている行が分布に入るか（画面が自分を数えるかに使う。D-162・OCL-9B705B16）。
          // no-token 以外の印は、印が無いときと同じ値を返す（弾いたことを悟らせない。D-174）
          const inHistogram = reportedInHistogram(stored);
          return status === 'inserted'
            ? c.json({ ok: true as const, duplicate: false, inHistogram }, 201)
            : c.json({ ok: true as const, duplicate: true, inHistogram }, 200);
        },
      )
      // 利用の記録（D-262）。上限で捨てたときも、二重の送信も、同じ 204 を返す（何で落ちたかを試させない）
      .post(
        '/events',
        bodyLimit({
          maxSize: MAX_EVENT_BODY_BYTES,
          onError: (c) => c.json({ error: 'too-large' as const }, 413),
        }),
        zValidator('json', eventSchema, (r, c) => {
          if (!r.success) return c.json({ error: 'invalid' as const }, 400);
        }),
        async (c) => {
          const { max } = events.budget;
          const n = await events.budget.take(now());
          if (n <= max)
            await events.repo.insert(eventRecordOf(c.req.valid('json')));
          // 応答では分からないので、その日の初めの 1 回だけログに残す（減り方の数字を離脱と読み違えない）
          else if (n === max + 1)
            log(
              `events: 1 日の上限 ${max} 件に達しました（UTC の翌日まで捨てます）`,
            );
          return c.body(null, 204);
        },
      )
      .get(
        '/results/histogram',
        zValidator('query', histogramQuery, (r, c) => {
          if (!r.success) return c.json({ error: 'invalid' as const }, 400);
        }),
        async (c) => {
          const { scenario, axis, seed, value } = c.req.valid('query');
          const values = await repo.histogramValues({
            scenarioId: scenario,
            axis,
            ...(seed !== undefined ? { seed } : {}),
          });
          return c.json(
            {
              scenarioId: scenario,
              axis,
              seed: seed ?? null,
              ...histogramOf(values, value),
            },
            200,
          );
        },
      )
      .get(
        '/results/distribution',
        zValidator('query', distributionQuery, (r, c) => {
          if (!r.success) return c.json({ error: 'invalid' as const }, 400);
        }),
        async (c) => {
          const q = c.req.valid('query');
          const scenarioId = q.scenario;
          const filter = {
            ...(q.stack !== undefined ? { stackId: q.stack } : {}),
            ...(q.framework !== undefined ? { framework: q.framework } : {}),
          };
          const entries = await Promise.all(
            AXIS_IDS.map(async (axis) => {
              const [same, all] = await Promise.all([
                repo.histogramValues({
                  scenarioId,
                  axis,
                  seed: q.seed,
                  ...filter,
                }),
                repo.histogramValues({ scenarioId, axis, ...filter }),
              ]);
              return [
                axis,
                {
                  seed: histogramOf(same, q[axis]),
                  all: histogramOf(all, q[axis]),
                },
              ] as const;
            }),
          );
          return c.json(
            {
              scenarioId,
              seed: q.seed,
              stack: q.stack ?? null,
              framework: q.framework ?? null,
              axes: Object.fromEntries(entries) as Record<
                ResultAxisId,
                { seed: Histogram; all: Histogram }
              >,
            } satisfies Distribution,
            200,
          );
        },
      )
      .get(
        '/results/groups',
        zValidator('query', groupsQuery, (r, c) => {
          if (!r.success) return c.json({ error: 'invalid' as const }, 400);
        }),
        async (c) => {
          const { scenario, axis, by, seed } = c.req.valid('query');
          const { binEdges, groups } = await repo.groupStats({
            scenarioId: scenario,
            axis,
            by,
            ...(seed !== undefined ? { seed } : {}),
          });
          return c.json(
            {
              scenarioId: scenario,
              axis,
              by,
              seed: seed ?? null,
              binEdges,
              groups,
            } satisfies Groups,
            200,
          );
        },
      )
  );
}

/** `GET /api/results/distribution` の応答（web の型の出所）。stack・framework は絞り込み（無ければ null。D-175）。 */
export type Distribution = {
  scenarioId: string;
  seed: number;
  stack: string | null;
  framework: string | null;
  axes: Record<ResultAxisId, { seed: Histogram; all: Histogram }>;
};

/** `GET /api/results/groups` の応答（構成ごと / フレームワークごとの要約。D-175）。 */
export type Groups = {
  scenarioId: string;
  axis: ResultAxisId;
  by: GroupBy;
  seed: number | null;
  /** 全部の行で共通の棒の区切り（GROUP_BINS + 1 個。行が無ければ空）。 */
  binEdges: number[];
  groups: GroupStat[];
};

export type AppType = ReturnType<typeof createApp>;
