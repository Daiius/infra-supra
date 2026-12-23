# AGENTS.md

> このファイルがリポジトリの**正典**です（使用する各コーディングエージェント共通）。簡潔・リンク中心に保つこと。
> 詳細仕様は [`prd/`](./prd/) を参照。

## ⚠ main に入ると集計のサーバー（packages/stats）は数分で本番に出る（マージの前に必ず読む）

> **状態: workflow は実装済み・本番の追従は有効（2026-11-19 に有効化）。** 有効化の直後に、本番が main のイメージへ入れ替わり、版の口が main のコミットを返すことを確かめた。

- **集計のサーバーは、main にマージされると数分で本番に出る。** main への push で `infra-supra-stats` のイメージが作られ
  （[`stats-image.yml`](./.github/workflows/stats-image.yml)。`paths` に当たる変更のとき。stats だけでなく、バンドルに入る game・catalog・estimator の変更でも作られる）、
  本番の VPS がレジストリの `latest` を数分おきに見て、変わっていれば自動で入れ替える。
  **「マージしても本番には出ない」と考えない。** 出したくない変更は main に入れない。
- 対象は集計のサーバーだけ。**画面（packages/web）は Vercel**で、この仕組みの外。画面とサーバーの版がずれると、正しいプレイの送信も `mismatch`（422）になる（D-135。入れ替わるまでの数分も同じ）。
- 🔒 **次の PR は、マージの前に所有者と段取りを決める。エージェントは勝手にマージしない。**
  - migration（`packages/stats/src/db/schema.ts` の変更と `packages/stats/drizzle/` の追加）を伴う
  - 環境変数の追加・変更を伴う（VPS の `server.env`・`migrate.env`、Vercel の環境変数。どれも所有者が置く）
  - デプロイの前後に手作業（DB・ロールの変更、データの後処理など）が要る
- **migration はマージすると本番の DB に流れる**（D-264）。入れ替えのときに、サーバーを止める → バックアップ → 流す → 新しいサーバーを起動、の順に自動で進み、**その間は集計が短く止まる**。
  流せなければ DB は変わらず、前のサーバーが起動し直す。流した後で前のサーバーに戻っても DB は戻らないので、**古いサーバーでも動く形（足すだけ）**にする
  （CI の `migrations` の job が確かめる。[prd/15](./prd/15-results-and-stats.md) §7.2・§7.3）。
- 本番の版は `GET /api/version` の `commit` で確かめる（画面からは Vercel の中継の `/api/version`）。
  **おかしいときの戻し方（VPS での切り戻し）は所有者の作業。エージェントは VPS に触らない。**
- 詳細は [prd/15](./prd/15-results-and-stats.md) §7.2（D-228）。デプロイの仕組みの設計は、所有者の非公開のリポジトリにある。

## プロジェクト目的

実在するクラウド／ホスティングの料金体系で、Web アプリのインフラ構成ごとの月額費用と性能上の制約を比べる。
同じ計算エンジンの上に **見積モード**（単独のツールとして切り出せる完成度が目標）と **ゲームモード**（月単位のターンで運営）を載せる。
→ 詳細は [`prd/README.md`](./prd/README.md)。企画書の原文は [`prd/00-concept.md`](./prd/00-concept.md)（正典ではない）。

## ドキュメント（PRD）

| 文書 | 内容 |
|---|---|
| [prd/README.md](./prd/README.md) | 目的 / 設計の柱 / スコープ / 索引 / 用語 |
| [prd/01-domain-model.md](./prd/01-domain-model.md) | ドメインモデルと計算の流れ（出所・Workload・Architecture・Usage・Bill・Estimate・判断ポイント） |
| [prd/02-architecture.md](./prd/02-architecture.md) | パッケージと依存の向き / 環境非依存 / 数値と決定論 / 技術スタック / 永続化 |
| [prd/03-pricing-schema.md](./prd/03-pricing-schema.md) | 料金データのスキーマ（無料枠プール・メーター・段階料金・クレジット・確約・制限・出典） |
| [prd/04-resource-simulation.md](./prd/04-resource-simulation.md) | Workload → リソース消費量の変換仕様 |
| [prd/05-test-strategy.md](./prd/05-test-strategy.md) | テスト設計（架空料金の扱い・料金計算・性質ベースのテスト・golden） |
| [prd/06-frameworks.md](./prd/06-frameworks.md) | 見積対象のフレームワーク（Vite・Next.js・vinext・Astro（§6）・Next.js の静的書き出し（§7））とビルド出力の中間表現・ホストへの写し方・画面に出す描き方のフレームワークごとの呼び名（§8。D-193） |
| [prd/07-game-design.md](./prd/07-game-design.md) | ゲームデザイン（試作への指摘から決めた満足度・開発の手間・出来事・部品の選択・推移と見込み・評価）と実装の順序 GD-1〜5 |
| [prd/08-roadmap.md](./prd/08-roadmap.md) | フェーズの状態（済み・残り）・見積モードの今の形・Phase 1 のタスク分解 |
| [prd/09-scenario-contract.md](./prd/09-scenario-contract.md) | 2 本目のシナリオ: 受託先の業務アプリの運用（受託は設定だけ・運用費に集中。D-33） |
| [prd/10-framework-branch.md](./prd/10-framework-branch.md) | フレームワークの分岐（Vite の SPA か Next.js か）と API の置き場（確定 D-34。段 1〜3・API の応答のキャッシュ・Astro の API の置き場まで実装済み。D-37・D-65・D-67・D-69） |
| [prd/11-aws-and-cross-provider.md](./prd/11-aws-and-cross-provider.md) | AWS（Amplify・OpenNext）・事業者をまたぐ構成（画像だけ Cloudflare など）・CloudFront の定額・Netlify・Neon・さくらの VPS の前の Cloudflare のプロキシ（§17）・実行ごとのログの費用（§18）・DB のバックアップと PITR（§19）・メールの送信（§20）・ドメインと DNS（§21）・長期の利用の確約（§22）・転送の安い従量の CDN の Bunny（§23）・料金の再確認（§24）・Vercel Pro の Flat Rate CDN と読者の地域の単価（§25）・料金の再確認（2026-11-22。§26）・Amplify Gen 3（定額の 3 プラン。§27・D-256）・料金の再確認（AWS だけ・2026-12-19。§29・D-267）・料金の再確認（Vercel だけ・2026-12-19。§30・D-268）・料金の再確認（残りの provider・2026-12-23。§31・D-269）・Lambda Web Functions（§28・D-259）（論点 AX-01〜14 は D-50 で決定し、実装済み。D-51・D-52・D-61・D-63・D-66・D-71・D-77・D-91・D-92・D-93・D-95・D-96・D-97・D-98・D-110・D-120・D-230。OpenNext・Netlify は一時的に隠している。D-100） |
| [prd/12-external-scenarios-and-ranking.md](./prd/12-external-scenarios-and-ranking.md) | 外部のシナリオ（JSON + zod・ファイル / URL の読み込み）と、再生による検証のランキング（**下書き・未実装・未決 ES-01〜16**） |
| [prd/13-route-strategies.md](./prd/13-route-strategies.md) | ページごとの描き方（S1〜S6）・フレームワーク × 事業者の対応表・プリセット・`applyRouteStrategies`（段 0〜5 は実装済み。D-106〜D-109。RS の残りは未決） |
| [prd/14-composable-parts.md](./prd/14-composable-parts.md) | 部品を事業者をまたいで組む: 役割と接続の口・接続の規則（つなげない組・中継・転送の課金）・公式の文書の調査（**決定 D-114**。段 1（規則への移し替え）・段 2（Vercel × DynamoDB / Aurora）を実装。後で検討する候補: リージョン・接続の数の上限） |
| [prd/15-results-and-stats.md](./prd/15-results-and-stats.md) | ゲームの結果の振り返りと匿名の集計（合否をやめ、完走したら所持金・満足度の平均・機能開発の累計・費用の合計（D-166）の 4 軸の分布の中での位置で振り返る。終わったプレイを匿名で自動に送り、さくらの VPS の Hono RPC（Vercel 経由で同じオリジンの `/api/*`）が再生して照合する。**決定 D-131〜D-139**。段 1 ローカル（実装済み。D-141〜D-145）・段 2 サーバーと送信（実装済み・デプロイ待ち。D-148〜D-155。朝の手順は §7.1）・main への push でサーバーのイメージを作る（§7.2。D-228。本番の追従は有効。2026-11-19 に有効化）・段 3 ヒストグラム（実装済み。統計の画面 D-197）。prd/07 の合否と prd/12 §5 のランキングを置き換え） |
| [prd/16-ui-guidelines.md](./prd/16-ui-guidelines.md) | 画面の情報の絞り方と図の使い方（見せる 3 層・振り分けの問い・残す側の例外・型の一覧・試して戻したもの・進め方）。始める画面（D-214〜D-221）とゲーム中の画面（D-222）の整理の匙加減。画面を整理するときはまずここを読む |
| [prd/17-scenario-kifu.md](./prd/17-scenario-kifu.md) | 3 本目のシナリオ: 将棋の棋譜解析サービス（解析はいつも非同期でキューの費用は数えない。解析の置き場（アプリと同じ・常駐の worker・利用者の端末・併用）・解析の区切り方・1 局面に残す候補の数・保存の形（一手を 1 行 / 1 局を 1 行）を選ばせ、ピークの滞留を満足度に効かせる。**決定 D-231（KF-01〜KF-18）・実装済み（開発中の印つき。公開はユーザーの確認の後。D-242）**。PR の分け方は §9。作りかけのシナリオを隠す開発中の印（`Scenario.preview`・`?preview=1`）は実装済み（§9.1・D-232）。テンプレート `kifuAnalysis`（catalog）と見積モードの選択肢（開発中の印のときだけ）も実装済み（PR-2・D-233）。1 件の CPU・壁時計の上限（測り `wall-ms-per-request`・受け方 `invocation`・設定で上げられる上限は最大で判定）と置き場の候補の全事業者の値も実装済み（PR-3・PR-4・§9.2・D-234）。部品「解析の置き場」（`SlotId` の `analysis`・`stacks/analysis.ts`。非同期の API は estimator の `api-async` のクラス・worker は接続の規則 `vps-worker-app-api`・端末はエンジンを `visitAssets` で配る）も実装済み（PR-5・§5.1・D-235）。設定「解析の区切り方」（局面ごと・1 局まとめて・1 局ずつ小分けに保存）と「1 局面に残す候補の数」（`Settings.analysisUnit`・`candidates`。`Scenario.analysisJob` のあるシナリオだけ。catalog の `applyAnalysisSettings`。1 件ごとの固定の重さの仮定）も実装済み（PR-6・§5.2・§5.3・D-236）。部品「保存の形」（`SlotId` の `storage`・`stacks/storage-shape.ts`。一手を 1 行 / 1 局を 1 行）と、estimator の書く 1 行の大きさ（`api.rowKB`）・返す行の数（`rowsReturnedPerQuery`）・`request-db` の数え方（`countsBy`）も実装済み（PR-7・§5.4・D-237）。満足度の要素「解析の速さ」「解析の正確さ」（`SatisfactionRules.analysis` のあるシナリオだけ・game の `analysis-satisfaction.ts`。ピークの滞留は解析する VPS のピークの比から出す仮定の式）も実装済み（PR-8・§5.5・D-238）。出来事 7 の土台（バックエンドの長時間の処理。効果 `background-job`・状態 `GameState.backgroundJobs`・game の `background-job.ts`。VPS は空いている CPU で月をまたいで進み、サーバーレスはその月に払う）も実装済み（PR-9・§6.3・D-239）。出来事 6 の土台（研究会のリアルタイム。Workload の `realtime` に接続の長さ・配信先の数・同時接続のピーク。Cloudflare 以外の手段 `stacks/realtime.ts`（Vercel Functions の WebSocket・VPS の常駐・Cloud Run・API Gateway の WebSocket API）は optIn で、棋譜解析（`Scenario.realtimeAllPlatforms`）だけで選べる）も実装済み（PR-R3・§6.4・D-240）。シナリオ本体（`SCENARIOS` に開発中の印で登録・出来事 6 つ・文言・図柄・出来事の印。規模は 3 万 PV）も実装済み（PR-10・§6.5・D-241）。遊びの値（収益 1,000 PV あたり $11・参照値 $4,300）と基準プレイ 9 本・KF-16 の基準 1〜5 のテストも実装済み（PR-11・§6.6・D-242。開発中の印は外していない）。解析の置き場を構成・フレームワークと並ぶ ③ のタブにし（`Scenario.ownTabSlots`）、置き方 × 実行先（Lambda・Cloud Run・Workers・Vercel Functions・VPS の worker を Web の事業者から独立して）で選ぶのも実装済み（§5.6・D-245）。実行先に Fargate・EC2・Compute Engine・さくらの大きい VPS と、系列ごとの 1 vCPU の速さの係数（仮定）も実装済み（§5.6・D-247）。Lambda の CPU はメモリに比例（1,769 MB で 1 vCPU。D-248）。解析の設定（区切り方・候補の数・詳細解析の範囲）は始める画面の ③ のタブでも選ぶ（D-249）。満足度は Web と解析の柱の幾何平均・解析の速さは時間から連続の値（§5.5・D-250）。台で借りるマシンの台数（1・2・4・8。D-251）。研究会の出来事は外し（D-252）、初期費用 $2,500・参照値 $2,200・基準プレイ 12 本に決め直した（§6.6・D-253）。③ のタブは置き方 → 払い方 → 事業者 → 実行先と台数 → 解析の設定の段で選び、選んだ枝だけ開く（D-254）） |

> 決定ログ: [`prd/_grilling/decisions.md`](./prd/_grilling/decisions.md)（索引。本文は番号の範囲ごとの `decisions-001-099.md` などに分けてある。新しい決定は最後のファイルの末尾と索引に足す）。未決の論点: [`prd/_grilling/open-issues.md`](./prd/_grilling/open-issues.md)

## 技術スタック / 構成

- フルスタック TypeScript の **pnpm monorepo**。テストは vitest。
- **Front**: React 19（React Compiler）+ Vite + TailwindCSS v4 + daisyUI。サーバーなし・ローカル保存（[prd/02](./prd/02-architecture.md) §4〜5）。
  ルーターはまだ入れていない（画面はゲーム・見積・統計（集計が有効なときだけ。D-197）で、ヘッダーのタブで切り替える。TanStack Router は画面が増えたら。D-73）。グラフは `packages/web/src/charts.tsx` の自前の SVG。

### パッケージ

| パッケージ | 役割 |
|---|---|
| [`packages/estimator`](./packages/estimator) | 見積エンジン（workload / architecture / resource / pricing / performance）と zod スキーマ。**環境非依存**（`lib: esnext` / `types: []`）。他パッケージに依存しない |
| [`packages/catalog`](./packages/catalog) | 料金データ（`src/providers/`: Cloudflare・Vercel・Supabase・さくらの VPS・AWS・Netlify・Neon・Google Cloud・Resend・Bunny・ドメインの登録の原価（registrar）。出典つき・版付き）・フレームワーク（Next.js・Vite の SPA・Astro・Next.js の静的書き出し）とページごとの描き方・対応表（`src/frameworks/`。prd/13）・テンプレート・構成スタック（`src/stacks/`。事業者をまたぐ部品は `cross.ts`。隠した構成は `HIDDEN_PLATFORMS`・D-100）・日本の消費税（`src/tax/`）。estimator の型だけに依存 |
| [`packages/game`](./packages/game) | ゲームエンジン。純粋関数・シード付き乱数。ゲームのバランスの値と出来事はシナリオのデータ `src/scenarios/`（記事コミュニティ・受託の業務アプリ・棋譜解析（開発中。`?preview=1` のときだけ出す。prd/17）。ゲーム上の仮定。prd/07 §10・prd/09）。見積モードと数え方をそろえる口（`estimate-mode.ts`） |
| [`packages/stats`](./packages/stats) | 集計のサーバー（Hono RPC・node・drizzle + Postgres。prd/15 §5.4）。`POST /api/plays`（開始の使い捨てのトークン。Redis・`REDIS_URL`。D-174）・`POST /api/results`（game で再生して 4 軸を照合・合えば保存。大量の送信は印を付けて分布から外す）・`GET /api/results/histogram`・`GET /api/results/distribution`（構成・フレームワークの絞り込みつき）・`GET /api/results/groups`（構成ごとの分位。D-175）・`POST /api/events`（どこまで遊ばれたかの匿名の記録。形の決まった値だけを受け、1 日の件数に上限。web の `usage-client.ts` が送る。D-262・D-266・prd/15 §5.7）・`GET /api/version`。`AppType` を `src/route.ts` から export し、web は型だけを devDependencies で読む。テストは実 Postgres を使わない（PGlite）。ES-15 の決定論のテスト（`determinism.test.ts`）もここ。VPS で動かす形は `Dockerfile.prod`（デプロイは手順 prd/15 §7.1）。停止の合図では処理中のリクエストを返し切ってから DB と Redis を閉じて終わる（`graceful-shutdown.ts`。D-229・prd/15 §5.6）。依存は game → catalog・estimator |
| [`packages/web`](./packages/web) | 画面（Vite + React + Tailwind v4 + daisyUI）。ゲームモード（始める画面（ページの見取り図・ページの描き方を選ぶ・構成図。D-102・D-105・D-107）・月の報告・推移・ヒント）と見積モード（`?mode=estimate`。明細・構成の比較・費用の曲線・席・税込の目安・構成図・ページの描き方。`src/estimate/`。D-73〜D-76。今の形は [prd/08](./prd/08-roadmap.md)「見積モードの今の形」）。① 構成（カードの中で部品も選ぶ: タブで「構成図から選ぶ」（図の箱と図の一番下の段の箱。既定）と「機能から選ぶ」（スロットごとのチップ。図は出さない）を切り替え、どちらでも全部のスロットを選べる。D-116 とその補足）・② フレームワークと描き方（記事のページの行で再検証の間隔などの描き方の設定も選ぶ。`route-plan-field.tsx` の RouteSettingChips。D-119）は両方の画面で共用（`stack-field.tsx`・`scenario-briefing.tsx` の FrameworkField・`setup-components.tsx`。状態と整合は各画面が持つ。D-115）。① と ② はタブ（`SetupTabs`）で切り替えて片方だけ出し（シナリオの `ownTabSlots` のスロットは ③ のタブ。`own-slot-field.tsx`。D-245）、タブの見出しに今の選択と注意の印を出す（選んだタブは画面ごとに localStorage。D-116 の補足・2026-11-04）。① ② の中は入れ子のタブ（`choice-tabs.tsx`。事業者・フレームワークのタブ（daisyUI の tabs-lift）と、選んでいるもののカード 1 枚。構成のプランはカードの中で選ぶ。狭い画面ではタブをロゴだけにして均等に並べる。D-221）。③ 設定の欄はやめた（見積の画像の形式・サイズ違いは ① の画像の行か画像の箱の吹き出し。D-119）。部品の ⓘ は選択肢の比較の表と今の規模での月額（構成全体）の横棒をダイアログに出す（`slot-compare.tsx`・game の `analyzeSlot`。D-124）。ほかの ⓘ の説明もダイアログ（`info.tsx` の `Info`。開いたときだけ描く。構成図の箱の吹き出しは `Popover` のまま。D-129）。ゲームの始める画面は「前回の構成を選ぶ」でシナリオごとの前回の選択をまとめて戻す（`last-setup.ts`。D-127）。完走のダイアログと結果の画面は 4 軸（game の `results.ts`）と手元の結果の履歴との比較（`results-history.ts`・`result-axes.tsx`。D-144）。結果の画面だけ、分布の絞り込みのチップと構成ごとの比較の図（`stats-breakdown.tsx`。D-175）。ヘッダーの 3 つ目のタブ「統計」（`?mode=stats`・`stats-mode.tsx`。集計が有効なときだけ出す）は、遊ばずに 4 軸の全シードの分布と構成ごとの比較の図を見せ、手元の最新の完走を「▼ あなた」で重ねる（D-197）。アイコンは lucide-react（シナリオの図柄 `scenario-art.tsx`・出来事の種類の印 `event-icons.tsx`）。ゲームの途中で構成・部品・フレームワーク・描き方を変えるのはアクションの欄の「構成を変える」1 つの畳んだ欄で、①② のタブを今の状態から選び直し、差を game の `setupChangeOf` が今ある行動に写し取って内訳を出す（`setup-change-field.tsx`。D-185）。選び直すとそのまま来月の行動になり、「次の月へ」の上の行に変更の有無と取り消しを出す（登録のボタンは無い。D-261）。未決の提案があると「次の月へ」で確認を挟む（D-140）。提案の受ける / 断るはイベントのダイアログの開発依頼のページでも選べ、アクションの欄と同じ下書き（`month-draft.ts` の `useMonthDraft`・`proposal-choice.tsx`）を使い、受けると止まりうる上限の今 → 受けると の見込み（game の `acceptPreview`）を出す（D-202・D-203）。今の構成では受けられない提案は返事を待たない知らせになる（D-201）。初めてゲームモードを開くと遊び方（`howto-dialog.tsx`。中身は `howto/` の 1 ページ目 `about-page.tsx`・2〜7 ページ `help-pages.tsx`・図の部品 `figure.tsx`・出していない図 `unused-sketches.tsx`。見た記録は `infra-supra:howto-seen`）を自動で開き、どこから開いても 1 ページ目（構成を選ぶ → 毎月の運営 → 振り返りの 3 段を自動で送るカルーセル。daisyUI の steps・carousel・radial-progress）だけを出して閉じるのを既定にし、2〜7 ページは「詳しい説明を見る」で開く（D-214）。ヘッダーの「遊び方」と歯車の設定（`settings-dialog.tsx`。遊び方を見る・`infra-supra:` のローカルの記録を全部消す。`local-records.ts`）から開き直せる（D-146・D-147）。終わったプレイは `VITE_STATS_ENABLED` が立っているときだけ集計に 1 回送る（`stats-client.ts`。D-152）。どこまで遊ばれたか・画面のエラーは `usage-client.ts` が送り、設定の「利用状況を送る」で止められる（D-265・D-266）。プライバシーポリシーは設定と画面の下のリンクから（`privacy-policy.tsx`。D-153。送るものを変えたら直す）。Vercel の `/api/*` の中継は `vercel.ts`（`API_ORIGIN` が無ければ何もしない。D-150）。ヘッダーのロゴは `logo.tsx`（字体は 8 文字に絞った Philosopher Bold を `public/fonts` から配る。出典とライセンスも同じ場所。括線と空きは em・入れ替えを繰り返す。D-184）。OGP の画像 `public/og.png` は dev でだけ開く `og.html`（`og-card.tsx`）の 1200×630 の箱を撮ったもので、og:image の絶対 URL は Vercel の環境変数 `VITE_SITE_URL` から入れる（無ければ相対。作り直す手順は D-191）。robots.txt・sitemap.xml・canonical は同じ `VITE_SITE_URL` から vite.config.ts の `siteFiles`（中身は `site-meta.ts`）がビルドで出し、manifest と 404 は `public/manifest.webmanifest`・`public/404.html`、安全のヘッダーは `vercel.ts` の `SECURITY_HEADERS`（D-194） |

依存の向きは [prd/02](./prd/02-architecture.md) §1（web → game → catalog → estimator。web は catalog・estimator も直接呼ぶ。stats → game。web は stats の型だけ）。

## 守ること

- 🔒 **出典を確認していない数値を、実在の料金・制限のように書かない。** 実在の料金は公式の料金表を一次情報にし、
  出典 URL と取得日を付ける。テスト用の架空料金は provider ID を `fictional-` で始める（`status: 'fictional'`。スキーマが ID と status の一致を検査する）
  （[prd/03](./prd/03-pricing-schema.md) §1・§10）。置き場は `packages/catalog/src/fictional/`（`catalog/fictional` で読む。本番の `loadPriceBooks` には入れない）。
  estimator の単体テストは依存の向き上 catalog を読めないので、`packages/estimator/src/pricing/fixtures.test-helpers.ts` と生成器（`random.test-helpers.ts`）の架空データを使う（D-78）。
- 見積対象のフレームワーク・構成を特定のスタックに寄せない。フレームワーク固有の扱いは FrameworkProfile / DeployTarget のデータに閉じ込める（[prd/06](./prd/06-frameworks.md)）。
- 金額・使用量は number で計算し、課金の切り上げは `ceilUnits` だけを使う（`Math.ceil` を直接使わない）。丸めは表示のときだけ（[prd/02](./prd/02-architecture.md) §3）。
- estimator・catalog・game の計算は純粋関数にする（時刻・乱数・I/O に触れない。乱数はシードを引数で受ける）。
- 画面の文言はです・ます調で書く（体言止めのラベルはそのまま。PRD・コメントは対象外。D-130）。

## 開発コマンド

```bash
pnpm install
pnpm typecheck    # 全パッケージ tsc --noEmit
pnpm test         # 全パッケージ vitest run
pnpm test:fast    # 組み合わせの総当たり（game の combo-sweep.*.test.ts）を除く全部（CI の test の job。worker 8・パッケージは 1 つずつ（下の環境変数）で手元で約 62 秒。2026-11-26 の測定）
pnpm test:sweep   # combo-sweep.*.test.ts だけ（構成のすべて × 部品の pairwise。シナリオ・作り直し・1 か月目の見込みごとのファイル（棋譜解析はフレームワークごと）を並べて回す。worker 8 で手元で約 50 秒。2026-11-26 の測定。CI の combo-sweep の job。2 つを合わせると pnpm test と同じ範囲）
pnpm format       # prettier（*.md は対象外）
pnpm format:check # prettier の検査だけ（書き換えない）
pnpm dev          # web を 127.0.0.1:5173 で起動
pnpm dev:remote   # web を .env.remote の設定で起動（Cloudflare Tunnel 越しの確認用）
pnpm play         # ゲームのスパイク（spikes/game-2026-10-31。今の packages/game より前の形）をターミナルで遊ぶ
pnpm hooks:install # clone 後に一度だけ（下の「git hooks」）
pnpm --filter stats db:generate # 集計の表（packages/stats/src/db/schema.ts）を変えたら migration を生成する（DB には繋がない）
bash packages/stats/scripts/check-migrations.sh origin/main # migration を使い捨ての Postgres で確かめる（前提の環境変数はファイルの先頭。CI の migrations の job と同じ。D-263・prd/15 §7.3）
```

### テストの並列の数（環境ごと・リポジトリには書かない）

テストは CPU を使い切るので、手元で上限を付けたいときは**リポジトリの外の環境変数**で渡す（値は環境ごとに違うので設定ファイルに書かない。CI は付けずに既定のまま）。

- `VITEST_MAX_WORKERS=8`: vitest の worker の数の上限（vitest 自身が読み、設定ファイルの `maxWorkers` より優先する）。
- `pnpm_config_workspace_concurrency=1`: `pnpm -r` がパッケージを並べて回す数（pnpm の設定の環境変数。`npm_config_…` は読まない）。パッケージごとの worker が掛け算で増えないよう、1 つずつ回す。

シェルの設定（`~/.bashrc` など）に `export` で置く。

### リモート dev（Cloudflare Tunnel 越し）

ローカルと設定を分けず、差分は `.env.remote`（gitignore 対象）だけに集約する。`cp .env.remote.example .env.remote` で値を埋める。

- `WEB_BIND`: web(Vite) の待ち受け。`127.0.0.1` の 1 ポートだけにし、cloudflared をここへ向ける。
- `DEV_ALLOWED_HOST`: 公開ホスト名。Vite の `allowedHosts` と、HMR の `wss://<host>:443` に使う（ローカルから開くと HMR だけ失敗するのは想定どおり）。
- トンネル側（公開ホスト名 → `http://localhost:<WEB_BIND のポート>`、Access の制限）は Cloudflare のダッシュボードで設定する。実ドメインは公開文書に書かない。
- パッケージをまたぐ変更（estimator・catalog・game）が画面に反映されないときは、`packages/web/vite.config.ts` の `watchWorkspacePackages` を確かめるか、開発サーバーを再起動する。
- API・DB がないので compose は使わない（必要になったら seseraki と同じく compose を env で切り替える形にする）。

## 秘密の検査（Betterleaks）

public リポジトリなので、秘密（トークン・`.env*` など）のコミットを push の前と CI で止める。規則は [`.betterleaks.toml`](./.betterleaks.toml)
（組み込みの規則 + `.env*` をファイル名で止める規則。`.example` などの雛形は通す）。**設定は自動では読まれないので、`betterleaks` を直接叩くときは `--config .betterleaks.toml` を渡す。**

- push 前: [`.githooks/pre-push`](./.githooks/pre-push) が、送るコミットだけを検査して止める（betterleaks が無いホストでは警告してスキップ）。
  範囲は新しいブランチなら origin の他のブランチに無いコミットだけで、手元の 2 段目の網。CI が毎回全履歴を見るので取りこぼしはそちらで拾う。
  merge commit にだけ足した内容と内容を変えない改名も見るよう、`--diff-merges=separate --no-renames` を渡している（CI も同じ）。
- CI: [`.github/workflows/secret-scan.yml`](./.github/workflows/secret-scan.yml)（全ブランチの push と PR。範囲を計算せず毎回全履歴・全 ref を検査する）。バイナリは checksums.txt と照合して取得する。最終の砦。
- pre-commit の検査は、ホストのグローバル hook（`hook.betterleaks`）に任せ、リポジトリ側では持たない。

### git hooks（git 2.55+ の config ベース hooks）

**clone 後に `pnpm hooks:install` を一度だけ実行する。** [`.githooks/install.sh`](./.githooks/install.sh) が
[`.githooks.gitconfig`](./.githooks.gitconfig) を `include.path` で冪等に登録する。
`pnpm install` の `prepare` には相乗りさせない（install は CI など git と無関係な環境でも走るため。叩き忘れても壊れるのはローカルの hooks だけで、CI が砦）。

## Git / PR 運用

- **レビュー中の PR は追加コミットを積む**。`git commit --amend` + `git push --force` はしない。
- マージは **merge commit**（2026-11-01 に推奨案で決定）。作業ブランチを積み重ねるため、squash だと上の段の rebase で衝突が増える。D-番号ごとのコミットを履歴に残す。
- PR は oculibis のレビューの指摘がゼロになってからマージする。

## ローカル専用メモ（存在すれば読む）

`.claude-personal/CLAUDE.md`（gitignore 対象）が**存在する場合は、セッション開始時に必ず読む**。
