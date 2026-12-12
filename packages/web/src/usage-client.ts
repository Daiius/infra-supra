// 利用状況の送信（どこまで遊ばれたか・画面のエラー。D-262・D-265・D-266・prd/15 §5.7）。POST /api/events に 1 件ずつ送る。
//
// - 送るのは、集計が有効なビルド（VITE_STATS_ENABLED）で、画面の版（index.html の app-commit）が分かり、設定の「利用状況を送る」がオンのときだけ。
//   版はビルドのときだけ入るので、開発サーバーからは送らない。
// - 失敗しても画面には何も出さず、送り直さない。応答も読まない。
// - visitId はページを開くたびの乱数で、端末に残さない。設定をオフにしたら捨てる（オンに戻しても、前の記録とつながらない）。
// - 送るものを変えたら、プライバシーポリシー（privacy-policy.tsx の USAGE_ITEMS）も直す。
import { isPreviewScenario, STACKS, type SaveData } from 'game';
import { hc } from 'hono/client';
import type { AppType } from 'stats';
import { setUsageAllowed, usageAllowed } from './local-records.ts';
import { newPlayNonce } from './play-nonce.ts';
import { statsEnabled } from './stats-client.ts';

type UsageClient = ReturnType<typeof hc<AppType>>;
type UsageEvent = Parameters<
  UsageClient['api']['events']['$post']
>[0]['json']['event'];
type AppError = Extract<UsageEvent, { type: 'app_error' }>;

/** サーバーが 1 回の訪問で受ける件数（packages/stats の MAX_EVENTS_PER_VISIT と同じ）。 */
const MAX_EVENTS_PER_VISIT = 200;
/** 1 回の訪問で送るエラーの件数（同じエラーが続いても 1 日の件数を使い切らない）。 */
export const MAX_ERRORS_PER_VISIT = 5;
/** サーバーが受けるエラーの種類（packages/stats の APP_ERROR_NAMES と同じ）。ほかは Other。 */
const ERROR_NAMES: readonly AppError['name'][] = [
  'Error',
  'TypeError',
  'RangeError',
  'ReferenceError',
  'SyntaxError',
  'DOMException',
];

type Visit = {
  id: string;
  seq: number;
  /** この訪問で 1 回だけ送る出来事と、送ったエラー。 */
  sent: Set<string>;
  errors: number;
};
let visit: Visit | null = null;

let client: UsageClient | undefined;
const usageClient = (): UsageClient =>
  (client ??= hc<AppType>('', {
    // 呼ぶときの fetch を使う（テストが差し替えた fetch も効く）。cookie は送らない。keepalive: 直後にページを離れても届く
    fetch: (input: string | URL | Request, init?: RequestInit) =>
      fetch(input, { ...init, credentials: 'omit', keepalive: true }),
  }));

/** 画面の版（ビルドしたコミットの SHA）。開発サーバー・分からないビルドでは null。 */
function appCommit(): string | null {
  const v = document.querySelector<HTMLMetaElement>(
    'meta[name="app-commit"]',
  )?.content;
  return v && /^[0-9a-f]{7,40}$/.test(v) ? v : null;
}

/** 1 件送る。once があれば、この訪問でその鍵は 1 回だけ。例外は出さない。 */
function send(event: UsageEvent, once?: string): void {
  try {
    const app = appCommit();
    if (!statsEnabled() || !app || !usageAllowed()) return;
    visit ??= { id: newPlayNonce(), seq: 0, sent: new Set(), errors: 0 };
    if (once && visit.sent.has(once)) return;
    if (event.type === 'app_error' && visit.errors >= MAX_ERRORS_PER_VISIT)
      return;
    if (visit.seq >= MAX_EVENTS_PER_VISIT) return;
    if (once) visit.sent.add(once);
    if (event.type === 'app_error') visit.errors++;
    usageClient()
      .api.events.$post({
        json: { visitId: visit.id, seq: visit.seq++, app, event },
      })
      .catch(() => {
        // 届かなくても遊べる
      });
  } catch {
    // 送れなくても画面を壊さない
  }
}

/** 設定の「利用状況を送る」を切り替える。 */
export function changeUsageAllowed(allowed: boolean): void {
  if (!allowed) visit = null;
  setUsageAllowed(allowed);
}

type Setup = Pick<SaveData, 'scenarioId' | 'stackIndex' | 'framework'>;

/** 送る選択の id。開発中のシナリオ（D-232）は送らない（サーバーも受け付けない）。 */
function setupIds(setup: Setup) {
  const stack = STACKS[setup.stackIndex];
  if (!stack || isPreviewScenario(setup.scenarioId)) return null;
  return {
    scenario: setup.scenarioId,
    stack: stack.id,
    framework: setup.framework,
  };
}

/** 始める画面を開いた（1 回の訪問で 1 回）。 */
export const trackSetupViewed = () =>
  send({ type: 'setup_viewed' }, 'setup_viewed');

/** 始められるところまで選び終えた（1 回の訪問で最初の 1 回）。 */
export function trackSetupCompleted(setup: Setup): void {
  const ids = setupIds(setup);
  if (ids) send({ type: 'setup_completed', ...ids }, 'setup_completed');
}

/** 運営を始めた。 */
export function trackPlayStarted(save: Setup, playId: string): void {
  const ids = setupIds(save);
  if (ids) send({ type: 'play_started', playId, ...ids });
}

/** month か月目の報告まで進んだ。 */
export function trackMonthAdvanced(
  save: Setup,
  playId: string,
  month: number,
): void {
  if (setupIds(save)) send({ type: 'month_advanced', playId, month });
}

/**
 * エラーから送る中身を作る（種類と、このアプリの JS の中の場所だけ。文面は送らない）。
 * 場所がこのアプリの JS（origin の /assets/）でなければ null（ブラウザの拡張機能などのエラーを送らない）。
 */
export function appErrorOf(error: unknown, origin: string): AppError | null {
  // DOMException は環境によって Error を継ぐかが違うので、形だけで見る
  const { name, stack } = (
    typeof error === 'object' && error !== null ? error : {}
  ) as { name?: unknown; stack?: unknown };
  if (typeof stack !== 'string') return null;
  // 一番上の枠だけを見る。Chrome の stack は先頭が「種類: 文面」なので、URL を含む行から探す
  const top = stack.split('\n').find((l) => /:\d+:\d+\)?$/.test(l.trim()));
  const prefix = `${origin}/assets/`;
  const i = top?.indexOf(prefix) ?? -1;
  if (!top || i < 0) return null;
  const at = /^([\w-]{1,40}\.js:\d{1,7}:\d{1,7})\)?$/.exec(
    top.slice(i + prefix.length).trim(),
  )?.[1];
  if (!at) return null;
  const known =
    typeof DOMException !== 'undefined' && error instanceof DOMException
      ? 'DOMException'
      : ERROR_NAMES.find((n) => n === name);
  return { type: 'app_error', name: known ?? 'Other', at };
}

/** 画面で拾われなかったエラーを送る（描画のエラーも React が window の error に出す）。main.tsx が 1 回だけ呼ぶ。 */
export function trackAppErrors(): void {
  const report = (error: unknown) => {
    const e = appErrorOf(error, window.location.origin);
    // 同じエラーは 1 回だけ
    if (e) send(e, `${e.name}@${e.at}`);
  };
  window.addEventListener('error', (e) => report(e.error));
  window.addEventListener('unhandledrejection', (e) => report(e.reason));
}
