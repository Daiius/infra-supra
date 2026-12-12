// 動いている集計のサーバーに、プレイを送って読み返す（scripts/check-migrations.sh が、版ごとにそのソースで流す）。
//   tsx scripts/smoke.ts <サーバーの URL> <シード>
// 🔒 行を書くので、本番には向けない（localhost 以外は断る）。
import {
  finishedSave,
  submissionOf,
  testPlayId,
} from '../src/plays.test-helpers.ts';

const base = process.argv[2] ?? '';
const seed = Number(process.argv[3]);
if (
  !/^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(base) ||
  !Number.isInteger(seed)
)
  throw new Error(
    '使い方: tsx scripts/smoke.ts http://127.0.0.1:<ポート> <シード>',
  );

async function call(path: string, want: number, body?: unknown) {
  const res = await fetch(`${base}/api${path}`, {
    signal: AbortSignal.timeout(20_000),
    ...(body === undefined
      ? {}
      : {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body),
        }),
  });
  const text = await res.text();
  if (res.status !== want)
    throw new Error(`${path}: ${res.status}（期待 ${want}）${text}`);
  return JSON.parse(text) as Record<string, unknown>;
}

const { token } = await call('/plays', 201, {});
const save = finishedSave(seed);
const sent = { ...submissionOf(save, testPlayId(seed)), token };
await call('/results', 201, sent);
// 同じプレイの二重の送信（保存済みの行を読む道）
const again = await call('/results', 200, sent);
if (again.duplicate !== true) throw new Error('二重の送信を見分けていない');
const scenario = 'article-community';
await call(`/results/histogram?scenario=${scenario}&axis=cash`, 200);
await call(`/results/distribution?scenario=${scenario}&seed=${seed}`, 200);
await call(`/results/groups?scenario=${scenario}&axis=cash&by=stack`, 200);
console.log(`smoke: OK（${base}・シード ${seed}）`);
