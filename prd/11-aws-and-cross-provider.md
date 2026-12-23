# 11. AWS の追加と、事業者をまたぐ構成（Netlify・Neon・Google Cloud・Bunny を含む）

> 状態: **論点は決定済み（2026-11-01・D-50）・段 1（AWS・D-51）と段 2 の最初の組（Vercel・AWS + 画像だけ Cloudflare・D-52・§2.5・§3.6）を実装した**。
> その後、Aurora 系（§11・D-51 の追記）・CloudFront の定額（§12・D-61。AX-07 の改め）・OpenNext（§13・D-63・D-66）・Netlify（§14・D-71）・DB だけ Neon（§15・D-77）・Google Cloud（§16・D-88）・さくらの VPS の前の Cloudflare のプロキシ（§17・D-91）・実行ごとのログの費用（§18・D-92）・転送の安い従量の CDN の Bunny（§23・D-98）も実装した。料金の再確認は §24（2026-11-03・D-110）・§26（2026-11-22・D-230）・§29（AWS だけ・2026-12-19・D-267）。§0〜§8 は草案のときの文で、今の形は §9 以降。
> 未取得・未決の残りは [open-issues](./_grilling/open-issues.md) に集めた。ユーザーの依頼「AWS の追加や部品の構成も追加したい。事業者をまたいだリソースの選定
> （DB だけ Cloudflare だが Vercel + Next.js など）も入れてみたい」に対し、今までの積み重ね（prd/06・07 §11・10 §3、D-20・D-24・D-31・D-37・D-44〜D-48）の上に載せるならどうするかの案。
> 料金・制限の数値は §1.5・§2.1 に**公式で確かめたものだけ**を出典 URL と取得日（2026-11-01）つきで書く。確かめていないことは「未確認」「推測」と書く。
> 手間・倍率・遅延の値は**ゲーム上の仮定**で、実在の値ではない。
> **一時的に隠している（2026-11-03・D-100）**: AWS の OpenNext（§13）と Netlify（§14）は、選ぶ場所（始める画面・乗り換え先・見積モード・結果の比較の基準プレイ）に出さない。
> 料金のデータと計算は残している。戻すときは catalog の `HIDDEN_PLATFORMS` から消す。

## 0. 要約

- **AWS は 4 つ目の事業者（`platform: 'aws'`）として足せる。** ただし Next.js の載せ方が 1 つに決まらない（Amplify Hosting・OpenNext・コンテナ）。
  段 1 は **Amplify Hosting の Next.js（従量）+ DynamoDB または RDS** の 1 構成に絞り、OpenNext は DeployTarget の `emulated` として後の段に回す案（§1.1・AX-02）。
- AWS の見どころは **「CloudFront の常時無料 1 TB・1,000 万リクエスト」と「DB は時間課金（RDS・Aurora）か完全従量（DynamoDB）か」**。
  Vercel と同じ従量の世界だが、無料枠と DB の固定費の形が違う。新規のアカウントは 2025 年以降のクレジット制の無料プランになっていて、**12 か月の無料枠はもう新規には無い**（§1.4）。
- **事業者をまたぐ構成**は、今の `ComponentOption` に `provider`・`accountId` を持たせる決めごと（prd/07 §11.6）を実際に使い、
  「土台の事業者」+「スロットごとに同じ事業者 / 他の事業者の部品」で表す（§2.2）。組み合わせは**表で許した組だけ**（prd/10 F-11 と同じ考え）。
- 現実の可否（§2.1）: **「Vercel + D1」は D1 を直接は使えない**（D1 の REST API は管理用の面で、Cloudflare API 全体の上限 5 分 1,200 回に当たる）。
  現実に組むなら「Vercel → Cloudflare Workers の API → D1」で、prd/10 の「API を別の事業者に置く」と同じ形になる。
  逆向きの「Workers → 外部の Postgres」は Hyperdrive（Worker の binding から使う）で、これは既にある（D-24 X-6）。
- **ユーザーの方針（2026-11-01）: 勝ち筋はおおらかでよい。** 今は Vercel Pro + Supabase Pro を選ぶと固定費とクレジットを超えた従量で目標に届かない（何もしない方針は 0 / 50）。
  従量で小さく始められる道筋（AWS の従量の構成・Vercel + 従量の DB・Vercel + 画像だけ Cloudflare）を増やし、
  **基準プレイで「新しい道筋のどれかが記事コミュニティで合格するか」を確かめる**（§3.4・§3.5）。
  ただし、今ある数字（D-48）を見ると Vercel Pro の負けの主因は **Fast Data Transfer（画像の配信）** で、DB の固定費（Supabase Pro の $25）ではない。
  DB だけを従量に替えても届かない見込みが高く、**画像を他の事業者に出す方が効く**、という見立て（§3.4。要基準プレイ）。

## 1. AWS を事業者として足す

### 1.1 Next.js の載せ方（現実に選ばれている形）

| 載せ方 | 中身 | 課金の形 | 制約（公式で確かめた範囲） | DeployTarget（prd/06 §2.3） |
|---|---|---|---|---|
| **Amplify Hosting**（マネージド） | ビルド・CDN・SSR の計算を Amplify がまとめて持つ | ビルド分・配信の転送量・SSR の計算（リクエスト + GB 時間）・保存量（§1.5） | Next.js **12〜15** を対象。ISR・ミドルウェア・画像の最適化は対応。**オンデマンド ISR・ストリーミング・Edge のミドルウェア・静的アセットと最適化した画像へのミドルウェアは非対応**（[Amplify の文書](https://docs.aws.amazon.com/amplify/latest/userguide/ssr-amplify-support.html)） | `native`（ただし `onDemandIsr: false`。D-32 の即時反映の提案を満たさない） |
| **OpenNext**（Lambda + CloudFront + S3 など） | Next.js のビルド出力を Lambda 向けのパッケージに直す。サーバーの関数・画像の最適化の関数・再検証のキュー・タグのキャッシュ・ウォーマーに分かれる | 部品ごとの AWS の従量（Lambda・CloudFront・S3・DynamoDB・SQS） | 「OpenNext does not create the underlying infrastructure」（[architecture](https://opennext.js.org/aws/inner_workings/architecture)）。構築は SST などの別の道具。保守は SST のコミュニティ（[opennext.js.org/aws](https://opennext.js.org/aws)）。ISR のキャッシュの置き場・タグの表の DB は文書のこのページでは名指しされていない（**未確認**。S3・DynamoDB と広く言われるが推測） | `emulated`（自前で ISR を再現。prd/06 §2.3 の emulated の定義どおり） |
| **ECS Fargate + ALB**（コンテナ） | `next start` をコンテナで常駐 | Fargate の vCPU 時間・メモリ時間 + ALB の時間 + LCU（§1.5） | 常駐なので VPS に近い。ISR は各タスクのディスク（複数のタスクでは共有されない。Next.js の一般的な性質で、ここでは推測） | `native`（Node のサーバー。VPS の `next start` と同じ扱い） |
| App Runner | — | — | **2026-04-30 で新規の受付を終了**（[App Runner の可用性の変更](https://docs.aws.amazon.com/apprunner/latest/dg/apprunner-availability-change.html)）。AWS は ECS Express Mode を勧めている | 入れない |

- **段 1 の推奨は Amplify Hosting**（AX-02）。理由: ① 1 つのサービスの料金表で完結し、Vercel と同じ「マネージドの Next.js」として比べやすい。
  ② OpenNext は部品が多く（5 種類以上のサービス）、ISR の置き場が文書から確定しない。③ Fargate は固定費の常駐で、VPS と同じ側の比較になる（後の段で「AWS で常駐」の選択肢として足す）。
- ⚠ Amplify の対象は Next.js 15 まで。vinext の調査（prd/06 §5）は Next.js 16 を前提にしている。catalog の Next.js の FrameworkProfile は版を持っていないので、
  **「Next.js 16 の機能を使わない」前提の文**を Amplify の DeployTarget に付ける（AX-03）。
- Amplify の SSR の計算が内部で何で動くか（Lambda かどうか）は確かめていない。料金表の単位（リクエスト数・GB 時間）だけで写す。

### 1.2 SPA の載せ方

| 形 | 静的 | API | 備考 |
|---|---|---|---|
| S3 + CloudFront + Lambda（API Gateway の HTTP API 経由） | S3 を CloudFront の origin に（AWS の origin からの取得は無料・§1.5） | Lambda（HTTP API の前段） | 典型の形。ディープリンクは CloudFront のエラー応答の設定か CloudFront Functions で `index.html` に寄せる（手順は**未確認**） |
| Amplify Hosting の静的 + Lambda | Amplify の配信 | 同上 | Amplify の配信の単価（§1.5）は CloudFront より高い。CloudFront の常時無料 1 TB は Amplify には効かない（推測。Amplify の料金表は別の行） |

- SPA の API を Lambda の関数 URL で直接受ける形もあるが、関数 URL の料金・制限は**未確認**。段 1 は HTTP API（$1.29 / 100 万）で写す。

### 1.3 部品の候補（スロットごと）

| スロット | 候補 | 当たる前提・課金の形（§1.5 の単価） | 写すノード（estimator） |
|---|---|---|---|
| ISR のキャッシュ | Amplify の既定 / キャッシュしない | Amplify の ISR の置き場の料金は料金表に行が無い（**未確認**）。段 1 は「CDN のヒット率の式（D-37 の λT/(1+λT)）+ 再生成は SSR の計算」で写す | `cdn` の `ttlClasses` + `function` |
| 〃（OpenNext・後の段） | S3（incremental cache）+ DynamoDB（タグ） | S3 の PUT/GET・DynamoDB の読み書き | `object-storage`・`kv`（新しい `mode` が要るかは要検討） |
| 画像 | Amplify の画像の最適化 / CloudFront + Lambda で変換 / 投稿のときに縮める / 最適化しない | Amplify の最適化の単価は料金表に別の行が無い（SSR の計算に含まれるかは**未確認**）。最適化しないは CloudFront（または Amplify）の転送量に乗る | `image-optimizer`・`function` |
| DB | **DynamoDB オンデマンド** / **RDS PostgreSQL（db.t4g.micro）** / Aurora Serverless v2 | DynamoDB: 読み書きの単位で完全従量・保存 25 GB まで無料。RDS: 時間課金の固定費（約 $18/月 + ストレージ）。Aurora SV2: 0.5 ACU 以上は時間課金・0 ACU にすると接続が無い間は止まる（ただし再開に約 15 秒） | DynamoDB は新しい種類か `kv` の `db` 相当（AX-05）・RDS / Aurora は `managed-db` |
| リアルタイム | API Gateway の WebSocket | 接続分（$0.315 / 100 万分）+ メッセージ（$1.26 / 100 万）。AppSync は**未確認** | `durable-object` とは課金の形が違う（接続時間で課金）。新しい種類 |
| ファイル | S3（標準） | 保存 $0.025/GB 月・PUT $0.0047 / 1,000・GET $0.0037 / 1 万。配信は CloudFront 経由が前提 | `object-storage` |

- **Aurora Serverless v2 の 0 ACU は記事コミュニティでは止まらない**: 自動の一時停止は「ユーザーの接続が指定の時間ない」ときだけで、最短 300 秒（[auto-pause の文書](https://docs.aws.amazon.com/AmazonRDS/latest/AuroraUserGuide/aurora-serverless-v2-auto-pause.html)）。
  常に閲覧があるサイトでは常時動く。RDS Proxy を付けると一時停止しない（同じ文書）。受託の業務アプリ（夜間に使われない）なら効きうる。**事実だが誤解を誘う部品の典型**（§3.2）。
- DynamoDB は「行で課金される SQL（D1）」とも「時間で買う DB（Supabase）」とも違う第 3 の形（要求の単位で課金）。記事コミュニティのアプリを DynamoDB で書く手間（RDB を前提にしない設計）は、
  prd/07 §10.11 の「RDB を前提にする複雑なデータ管理」の出来事の反対側として効かせられる（ゲーム上の仮定）。

### 1.4 無料枠の扱い

AWS の無料枠は 3 つの層がある。どれも公式の文書で確かめたが、**文書どうしで食い違う点**がある。

| 層 | 内容（公式） | 出典 | 扱いの案 |
|---|---|---|---|
| 常時無料 | 「30+ AWS services are always free within monthly usage limits on both the Free and Paid plans」。Lambda 100 万リクエスト・40 万 GB 秒 / 月、CloudFront（従量の料金）1 TB・1,000 万リクエスト・CloudFront Functions 200 万 / 月、DynamoDB の保存 25 GB 月、インターネットへの転送 100 GB / 月（全サービス・全リージョンの合計） | [aws.amazon.com/free](https://aws.amazon.com/free/)・各料金ページ（§1.5） | 今の**無料枠のプール**（prd/03 §4）でそのまま表せる。転送 100 GB はアカウント全体のプール（`scope: 'account'`） |
| 新規のクレジット | 新規のアカウントに $100、主要なサービスを試すと最大 $100 を追加（計 $200）。Free plan は「6 months after you open it or when your credits run out」で閉じる。Paid plan に移ってもクレジットは使える | [aws.amazon.com/free](https://aws.amazon.com/free/)・[FAQ](https://aws.amazon.com/free/free-tier-faqs/) | **今のスキーマで表せない**（prd/03 §7 のクレジットは `period: 'month'`・繰り越さない）。「1 回きり・期限つき」のクレジットが要る（§4.2・AX-06） |
| 旧来の 12 か月の無料枠 | 2025-07-15 より前に作ったアカウントは、RDS の一部のインスタンスを「up to 12 months after your sign-up date」無料（RDS の無料のページ） | [aws.amazon.com/rds/free](https://aws.amazon.com/rds/free/) | **入れない**。ゲームは新しいアカウントで始める前提にし、前提の文で明示する |

- **決定（AX-06・D-50）: ゲームでは常時無料だけを入れる**（既存のアカウントを想定。新規の 1 回きりのクレジットは入れず、スキーマの追加は要らない）。下の新規のクレジットの記述は事実の記録として残す。
- ⚠ **食い違い**: FAQ はクレジットの期限を「6 months from the date you create your AWS account」とも「12 months after you create your account」とも書いている。
  FAQ には「the new sign-up experience in October 2026」という記述もあり、2026-10 に申し込みの形が変わった可能性がある（日付の 2025-07-15 は RDS の無料のページにだけある）。
  D-10 と同じく**最もらしい方に固定して記録**する: 案は「Free plan は 6 か月で閉じる。Paid plan に移った後のクレジットの期限は 12 か月」。ゲームは 12 か月なので、どちらでも「最初の数か月だけ効く」ことは変わらない。
- **無料の Free plan のまま運営はできない**（6 か月で閉じ、Paid に移す必要がある）。ゲームは既存のアカウント（Paid plan・常時無料だけ）で始める（AX-06）。
- CloudFront には別に**定額のプラン**（Free $0・Pro $15・Business $200 / 月、超過の課金なし）がある（[CloudFront の料金](https://aws.amazon.com/cloudfront/pricing/)）。
  Free は 100 万リクエスト・100 GB、Pro は 1,000 万リクエスト・50 TB。「flat-rate plans can't be combined with other offers」。
  **込み分を超えたときの挙動は確かめられていない**（未確認）。Cloudflare の Free / Pro に近い「プラン」の選択として面白いが、挙動が分かるまで段 1 では入れない（AX-07）。

### 1.5 確かめた料金（東京リージョン `ap-northeast-1`・USD・2026-11-01 取得）

一次情報は **AWS の Price List API**（公式の機械可読の料金表。`https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/<サービス>/current/ap-northeast-1/index.json`）と各料金ページ。
Price List API の版の日付（publicationDate）も残す。料金ページは東京の値を表で出さない（JavaScript の表）ため、数値は Price List API を正とした。

| サービス | 項目 | 単価 | 出典（版） |
|---|---|---|---|
| Lambda | リクエスト | $0.20 / 100 万（x86・Arm とも） | AWSLambda（2026-10-30） |
| Lambda | 計算（x86） | $0.0000166667 / GB 秒（60 億 GB 秒まで。以降 $0.000015・150 億超 $0.0000133334） | 同上 |
| Lambda | 計算（Arm） | $0.0000133334 / GB 秒（75 億 GB 秒まで。以降 $0.0000120001・187.5 億超 $0.0000106667） | 同上 |
| Lambda | 無料枠 | 100 万リクエスト・40 万 GB 秒 / 月 | [Lambda の料金](https://aws.amazon.com/lambda/pricing/) |
| CloudFront | 転送（日本の拠点からインターネット） | $0.114/GB（最初の 10 TB）・$0.089（次の 40 TB）… | AmazonCloudFront（2026-10-19） |
| CloudFront | HTTPS リクエスト（日本） | $0.012 / 1 万（HTTP は $0.009 / 1 万） | 同上 |
| CloudFront | CloudFront Functions | 最初の 200 万回は $0・以降 $0.10 / 100 万 | 同上 |
| CloudFront | Lambda@Edge（東京） | $0.0000006 / リクエスト・$0.00005001 / GB 秒 | 同上 |
| CloudFront | 常時無料（従量の料金） | 1 TB・1,000 万 HTTP/HTTPS リクエスト・CloudFront Functions 200 万 / 月。AWS の origin からの取得は無料 | [CloudFront の従量の料金](https://aws.amazon.com/cloudfront/pricing/pay-as-you-go/) |
| データ転送 | 東京 → インターネット | $0.114/GB（全体の無料枠を超えた最初の 10 TB）・$0.089（次の 40 TB）…。東京 → CloudFront は $0 | AWSDataTransfer（2026-09-16） |
| データ転送 | 無料枠 | 100 GB / 月（全サービス・全リージョンの合計） | [EC2 の料金](https://aws.amazon.com/ec2/pricing/on-demand/) |
| S3 標準 | 保存 | $0.025/GB 月（最初の 50 TB） | AmazonS3（2026-10-15） |
| S3 標準 | PUT・COPY・POST・LIST | $0.0047 / 1,000 | 同上 |
| S3 標準 | GET など | $0.0037 / 1 万 | 同上 |
| RDS | db.t4g.micro・PostgreSQL・Single-AZ | $0.025 / 時間（730 時間で $18.25 / 月） | AmazonRDS（2026-10-29） |
| RDS | gp3 ストレージ | $0.138/GB 月 | 同上 |
| Aurora | Serverless v2（PostgreSQL・標準） | $0.15 / ACU 時間（I/O 最適化は $0.20） | 同上 |
| Aurora | ストレージ・I/O | $0.12/GB 月・$0.24 / 100 万 I/O | 同上 |
| DynamoDB | オンデマンドの読み取り・書き込み | $0.1425 / 100 万 RRU・$0.715 / 100 万 WRU | AmazonDynamoDB（2026-09-11） |
| DynamoDB | 保存 | 最初の 25 GB 月は $0・以降 $0.285/GB 月 | 同上 |
| API Gateway | HTTP API | $1.29 / 100 万（最初の 3 億） | AmazonApiGateway（2026-10-13） |
| API Gateway | REST API | $4.25 / 100 万（最初の 3.33 億） | 同上 |
| API Gateway | WebSocket | メッセージ $1.26 / 100 万（最初の 10 億）・接続 $0.315 / 100 万分 | 同上 |
| Amplify Hosting | SSR の計算 | $0.30 / 100 万リクエスト・$0.20 / GB 時間 | AWSAmplify（2026-09-11） |
| Amplify Hosting | 配信の転送・保存・ビルド | $0.15/GB・$0.023/GB・$0.01 / 分（標準のビルド） | 同上 |
| Fargate | vCPU・メモリ | $0.05056 / vCPU 時間・$0.00553 / GB 時間 | AmazonECS（2026-10-19） |
| ALB | 時間・LCU | $0.0243 / 時間・$0.008 / LCU 時間 | AWSELB（2026-09-11） |
| VPC | 使用中のパブリック IPv4 | $0.005 / 時間（730 時間で $3.65 / 月） | AmazonVPC（2026-10-16） |

計算の例（上の単価からの算出。ゲームの値ではない）:

- RDS の最小の固定費: db.t4g.micro $18.25 + gp3 20 GB $2.76 ≒ **$21 / 月**。他の事業者（Vercel）から接続するためにパブリックにすると、IPv4 の $3.65 が足される（パブリックにするかは構成の選択で、推測）。
- Aurora SV2 を 0.5 ACU で常時動かす: 0.5 × $0.15 × 730 = **$54.75 / 月**（+ ストレージ・I/O）。
- Fargate 0.25 vCPU・0.5 GB を 1 タスク常駐: 約 $11.25 / 月 + ALB 約 $17.74 / 月（+ LCU）。

### 1.6 確かめられなかったもの（未確認）

| 項目 | 状態 |
|---|---|
| Lambda の Arm の料金の表（料金ページ） | ページの表が読めなかった。Price List API の値は取れた（§1.5） |
| Amplify Hosting の無料枠（ビルド分・転送量など） | 料金ページを読んでいない。Price List API には無料枠が載らない |
| Amplify の ISR・画像の最適化の課金の内訳 | 料金表に専用の行が無い。SSR の計算に含まれるか未確認（2026-11-02 に料金ページ・Next.js の対応・デプロイの仕様を読み直したが、課金の記載は無い。D-84） |
| CloudFront の定額のプランで込み分を超えたときの挙動 | 「no overage charges」だけ確認。止まるのか・速度が落ちるのか未確認 |
| Lambda の関数 URL の料金・制限、RDS Proxy、AppSync、SQS、ECS Express Mode の料金 | 未取得 |
| OpenNext の ISR のキャッシュの置き場・タグの表のサービス名 | 文書のページでは名指しされていない |
| AWS の新規のクレジットの期限（6 か月か 12 か月か） | FAQ の中で食い違い（§1.4） |

## 2. 事業者をまたぐ構成

### 2.1 例と現実の可否（公式の文書で確かめた範囲）

| 組 | 現実の可否 | 根拠（公式・2026-11-01 取得） | 表し方の案 |
|---|---|---|---|
| **Vercel + Next.js で、DB だけ Cloudflare D1** | **直接は向かない**。D1 の REST API は「primarily interacts with the control plane, and allows you to create/manage your D1 database」。Cloudflare API 全体の上限は「1,200 requests per five minute period per user」（平均で毎秒 4 回）。アプリのクエリの経路には D1 のクエリの REST の端点（`/query`）もあるが、本番のアプリ向けかの記述は無い | [D1 の問い合わせ方](https://developers.cloudflare.com/d1/best-practices/query-d1/)・[API の上限](https://developers.cloudflare.com/fundamentals/api/reference/limits/)・[D1 の Worker の API](https://developers.cloudflare.com/d1/worker-api/) | **「Vercel → Cloudflare Workers の API → D1（binding）」として表す**。これは prd/10 §3.1 の「静的は Vercel・API は Cloudflare Workers」と同じ形で、Next.js でも API を別に置く（F-14）を先に入れる必要がある。REST で直接つなぐ選択は「不適切」相当の部品として残すか（AX-10） |
| Cloudflare Workers + 外部の Postgres（Supabase・Neon・AWS） | **可**。Hyperdrive は「supports any Postgres or MySQL database」、ホストの例に AWS・Supabase・Neon を挙げる。Worker の binding から使う（「You must create a binding in your Wrangler configuration file for your Worker」） | [Hyperdrive](https://developers.cloudflare.com/hyperdrive/)・[private database](https://developers.cloudflare.com/hyperdrive/configuration/connect-to-private-database/) | 既にある（D-24 X-6。接続先は Supabase の 1 組）。接続先に RDS を足すのは表に 1 行足すだけ |
| Vercel + Supabase の代わりに **Neon** | **可**（Vercel の Marketplace にもある）。ただし Neon の AWS のリージョンに**東京が無い**（近いのはシンガポール） | [Neon のリージョン](https://neon.com/docs/introduction/regions)・[Neon の料金](https://neon.com/pricing) | Vercel の関数を東京（hnd1）に置くと DB との往復がシンガポールまで延びる。遅延を計算しない間（§2.3）は**前提の文**で出す |
| Vercel + **AWS RDS / Aurora / DynamoDB** | **可**。Vercel の Marketplace に Aurora PostgreSQL・Aurora DSQL・DynamoDB・S3 があり、「All billing is handled directly through AWS」 | [Vercel Marketplace の AWS](https://vercel.com/marketplace/aws) | 課金先は AWS のアカウント（`accountId: 'aws'`）。Vercel の関数 → AWS の DB の応答は AWS からインターネットへの転送（$0.114/GB・全体で 100 GB 無料） |
| Vercel + **画像だけ Cloudflare（R2 + Images）** | **可（D-52 で確かめた）**。R2 の転送は「There are no charges for egress bandwidth for any storage class」（[R2 の料金](https://developers.cloudflare.com/r2/pricing/)）。公開バケットの本番の配信はカスタムドメインで、「The domain being used must have been added as a zone in the same account as the R2 bucket」（r2.dev は「rate-limited and should only be used for development purposes」。[公開バケット](https://developers.cloudflare.com/r2/buckets/public-buckets/)）。URL の変換は「`https://<ZONE>/cdn-cgi/image/<OPTIONS>/<SOURCE-IMAGE>`」で「Transformations can be requested on every Cloudflare zone that has transformations enabled」（[URL で変換](https://developers.cloudflare.com/images/transform-images/transform-via-url/)）、元の画像は「Cloudflare will always allow source images from the same zone where your transformations are served」（[元の画像](https://developers.cloudflare.com/images/transform-images/sources/)）。Free のプランでも「optimize images stored outside of Images」（[Images の料金](https://developers.cloudflare.com/images/pricing/)）。Next.js の `loaderFile` に Cloudflare の例がある（[next.config.js の images](https://nextjs.org/docs/app/api-reference/config/next-config-js/images)）。→ **画像のドメイン（R2 のカスタムドメイン）を Cloudflare のゾーンに置けば、Vercel のサイトから URL の変換を使える** | R2 の料金（保存 $0.015/GB 月・Class A $4.50 / 100 万・Class B $0.36 / 100 万・無料 10 GB・100 万・1,000 万） | 画像のスロットに Cloudflare の部品（今の `images`・`r2-variants`）を差す。経路 `image-read` が Vercel の CDN を通らなくなり、**Fast Data Transfer が減る**（§3.4 でいちばん効く見込み） |
| VPS の前段に Cloudflare | 既にある（D-31・`frontCdn`） | — | 1 例目。データの形はこれに揃える |
| Vercel の関数の置き場 | 新規のプロジェクトは `iad1`（米国東部）が既定。「ideally close to your data source」。Hobby は 1 リージョン | [Vercel の関数のリージョン](https://vercel.com/docs/functions/configuring-functions/region) | 既に prd/10 §3.3 にある事実。DB を別の事業者の東京に置くなら、関数も hnd1 に置く前提の文を出す |

- D1 の料金（Workers Paid: 読み取り 250 億行 / 月込み + $0.001 / 100 万行・書き込み 5,000 万行込み + $1.00 / 100 万行・保存 5 GB 込み + $0.75/GB 月）は catalog にある（[D1 の料金](https://developers.cloudflare.com/d1/platform/pricing/)）。
  「Vercel + D1」は D1 の単価が安いことより、**Workers Paid（$5）を足して API の層を 1 つ持つ**ことが本体になる。

### 2.2 データの形

今の `composeStack(platform, plan, choices)` は、事業者ごとに部品の選択肢が固定（`componentsOf(platform, slot)`）。これを次のように広げる。

```ts
// catalog（データ）。部品は自分の事業者を持つ（prd/07 §11.6 の決めごと 1 を実際に使う）
type ComponentOption = {
  id: string; slot: SlotId;
  platform: Platform;                 // 部品の事業者（今と同じ。'aws' を足す）
  hosts?: Platform[];                 // この部品を差せる土台の事業者。省略は「同じ事業者だけ」（今の部品はすべてこれ）
  link?: CrossLink;                   // 土台と別の事業者のときの接続の形（下）
  /** … 既存の label・note・premiseRefs・onDemandIsr・frameworks … */
};
type CrossLink = {
  via: 'binding' | 'tcp' | 'http' | 'proxy-binding';   // Workers の binding / DB への TCP / HTTP の API / Hyperdrive
  requires?: { slot: SlotId; option: string }[];       // 例: Vercel + D1 は api: 'cloudflare-workers' が要る
  facts: string[];                                     // 現実の可否の根拠（§2.1）を前提の文として出す
};
```

- **組み合わせの可否の表**（`CROSS_PAIRS`）を catalog に持ち、許した組だけを `hosts` に書く。表に無い組は始める画面に出さない（prd/10 F-11 の「決まった組だけ」）。
  `componentConflict`（D-45 の依存の規則）に「`requires` を満たさない」を足せば、始める画面とゲーム中で同じ規則が効く。
- ノードの `billing.accountId` は部品の事業者のアカウント（今の Hyperdrive の Supabase・前段の CDN の Cloudflare と同じ）。アカウントの数は `nodes` の `billing.accountId` の種類で数えられる。
- **段 2 で許す組の案**（少数）:

| 土台 | スロット | 他の事業者の部品 | 要るもの |
|---|---|---|---|
| Vercel | images | Cloudflare（R2 + Images / 投稿のときにサイズ違いを R2） | なし（画像の URL を外に出すだけ） |
| Vercel | db | AWS RDS（PostgreSQL）/ DynamoDB | なし（TCP / HTTPS） |
| Vercel | db | Cloudflare D1 | `api: 'cloudflare-workers'`（prd/10 の API の置き場） |
| Cloudflare | db | Hyperdrive 経由で AWS RDS | なし（今の Supabase の行の接続先違い） |
| AWS | images | Cloudflare（R2 + Images） | なし |
| さくら | frontCdn | Cloudflare | 既存（D-31） |

### 2.3 経路と課金

| 論点 | 案 | 根拠 |
|---|---|---|
| 事業者の間の転送 | **送り出す側の egress のメーターで数える**（受け取る側は数えない）。AWS → インターネット $0.114/GB・Supabase の egress・Neon の公開の egress（500 GB 込み + $0.10/GB）・R2 は無料・Vercel の関数から外への通信の課金は**未確認** | 各社の料金（§1.5・§2.1） |
| 経路の表し方 | 今の `routes`（クラスごとのノードの列）のまま。隣り合うノードの `billing.provider` が違えば、その継ぎ目を**境界**として印を付ける（`crossings(arch)` の純関数）。prd/01 §4.2 の `ArchEdge.boundary` を、辺を持たずに経路の列から導く形 | `schema.ts` は辺を持たない（prd/07 §11.6 の 3） |
| 往復の遅延 | 段 2 は**計算しない**（prd/10 F-12・GD-4 の Hyperdrive と同じ）。前提の文で「事業者をまたぐ往復は計算していない」と出す。段 3 で境界ごとの往復（ms・仮定）× 1 リクエストあたりのクエリ数を壁時計時間に足し、速さの満足度に効かせる | rtt の公式の値は無い（仮定になる） |
| 関数とDBのリージョン | Vercel の関数の既定は iad1 で、DB が東京なら太平洋を往復する。前提の文に「関数を hnd1 に置く（地域料金）」を出し、hnd1 の地域料金で計算する | §2.1 |
| D1 の REST API | 直接つなぐ部品を残すなら、Cloudflare API の上限（5 分 1,200 回）を `limit` として持ち、超えたら `block`（429）の前提にする | §2.1 |

### 2.4 アカウントが増える手間

- 今のルール: 自前運用（VPS）を含むと `selfHostedUpkeep` を足す。サーバーレス同士は足さない（prd/10 §3.4）。
- 案: **課金のアカウントが 2 つ目以降になるごとに、毎月の維持の手間を 0.5（仮定）足す**（請求の確認・権限・障害の窓口が増える分）。手間のバー（D-36）の「維持」の色に入る。
  一度きりの手間（接続の設定・CORS・秘密の受け渡し）は、他の事業者の部品を差すときの手間（2）に 1 を足す（prd/10 F-13 の一度きりの手間と同じ考え）。
- 可用性: どちらかの事業者の障害で止まりうる。今の偶発的な障害は VPS だけなので、段 2 では効かせない（前提の文だけ）。

### 2.5 実装した形（D-52・2026-11-01）

- **catalog の `stacks/cross.ts`**: `CROSS_PAIRS`（土台の事業者 × スロット × 部品の事業者 + 根拠の要約と出典）・`CROSS_COMPONENTS`（他の事業者の部品）・`applyCross`（構成に差す）・`accountsOf`（課金のアカウント）。
  `ComponentOption` に `hosts`（差せる土台の事業者。省略は自分の事業者だけ）と `link`（`via: 'http'`・`as`: 振る舞いが同じ部品の id）を足した。`componentsOf(土台, スロット)` は `hosts` で引く。表に無い組の部品はテストで弾く。
- 今の組は 1 つ: **Vercel（Hobby・Pro、Next.js・SPA）の画像 × Cloudflare**。部品は 2 つ。
  - `cf-images`「Cloudflare: R2 に置き、閲覧のときに Images で変換」（`as: 'images'`）: Vercel の `image`・`blob` のノードを外し、`cf-cache`（画像のドメインのキャッシュ・ヒット率 0.9 は仮定で Cloudflare の構成と同じ値）→ `cf-r2`（R2 Standard）と、`cf-images`（Hobby は Images Free・Pro は Images Paid。**どちらを使うかは仮定**）。前提の文に R2 のカスタムドメイン・URL の変換の条件・Next.js のローダー（Next.js だけ）を出す。
  - `cf-resize`「Cloudflare: 投稿のときに一律で縮めて R2 に置く」（`as: 'resize'`）: 変換のサービスなし。画像の大きさ・サイズ違い・保存量・デザインの刷新の提案は Vercel の「一律で縮める」と同じ扱い（`imagesBehavior` で振る舞いの id を引く）。
  - 『R2 にサイズ違いを置く（投稿のときに変換）』は入れていない。Vercel の関数で変換すると Vercel の CPU、Cloudflare Images で変換すると URL の変換を投稿のときに呼ぶ形になり、どちらも今のモデルにない経路になる（段 3 の候補）。
- 経路: `image-read` は `cf-cache → cf-r2`（Vercel の CDN を通らない＝Fast Data Transfer・CDN Requests にならない）。投稿 `image-write` は今と同じく Vercel の関数が受けて R2 に書く（Class A）。
  **関数から外への通信の Vercel の課金**は [CDN の料金と使用量](https://vercel.com/docs/manage-cdn-usage)（2026-09-14 更新）に記載が無い（Fast Origin Transfer は「Data sent between the CDN and Vercel Functions」）ので**未確認として数えない**。R2 の受信（書き込みの転送）は料金表に項目が無い。
- アカウントの手間（AX-11）: **構成の既定より増えた課金のアカウント 1 つにつき毎月 0.5**、増える部品を差すときに一度きり **1**（ゲーム上の仮定・`EFFORT.accountUpkeep`・`accountSetup`）。
  → D-123 で毎月の手間は主のアカウント以外の数そのもので数え、構成の既定の分を月の手間に足す形に改めた（prd/07 §9.4）。
  既定の Vercel + Supabase の Supabase は数えない。**既存の Cloudflare + Hyperdrive（Supabase）・VPS + 前段の CDN（Cloudflare）にも同じ規則が効く**（基準プレイ・golden はどれも変わらなかった）。
  月の手間の内訳に「他の事業者の管理」を出し（増えていなければ出さない）、始める画面の手間のバー（D-36）では**マスの左半分を薄い維持の色で塗る**（0.5 の表示の形）。選んでいる構成のカードだけ、選んだ部品で増えるアカウントの名前を添える。
- **AWS への拡張（D-52 の追記・2026-11-01）**: `CROSS_PAIRS` に AWS × 画像 × Cloudflare を足し、2 つの部品の `hosts` を `['vercel', 'aws']` にした。土台ごとの差は `cross.ts` の `hostImageShape` に閉じる（aws.ts は変えない）。
  - Amplify（Next.js）: 画像の最適化（`image`）・画像だけの CloudFront（`cf`）・S3 を外す。投稿は Amplify の SSR から R2 へ。**Amplify の SSR から外への通信の課金は [Amplify の料金](https://aws.amazon.com/amplify/pricing/) に記載が無い**（転送は「per GB served」だけ）ので未確認として数えない。
  - S3 + CloudFront + Lambda（SPA）: S3 を外す（CloudFront はシェルと API に残る）。投稿は Lambda から R2 へ書き、その転送を**東京 → インターネットの転送**で数える。
    [Lambda の料金](https://aws.amazon.com/lambda/pricing/): 関数とリージョンの外とのデータの出入りは「charged at the Amazon EC2 data transfer rates」。
    AWSDataTransfer（東京・版 2026-09-16）の「AWS Outbound」: $0.114/GB（「first 10 TB / month data transfer out beyond the global free tier」）・$0.089・$0.086・$0.084。
    [EC2 の料金](https://aws.amazon.com/ec2/pricing/on-demand/): 「100 GB of free data transfer out to the internet free each month」（全サービス・リージョンの合計）。providers/aws.ts にプラン `data-transfer-out` とプール `internet-free-transfer` を足した。記事コミュニティの投稿は月 1 GB 未満で、無料の内に収まる。
  - 変換は Images Paid（仮定）。
- 未確認: R2 を使うのに支払い方法の登録・別の申し込みが要るか（料金表は「applies regardless of your Workers plan」だけ）。
- Images Paid の基本料: 無いとみる（D-84）。[料金のページ](https://developers.cloudflare.com/images/pricing/)（2026-10-19 更新）に基本料の記載が無く、Paid の例の月の合計（変換 $2.50 + R2 $0.22 = $2.72）に基本料が入っていない。料金データは前から基本料なしで、値は変わらない。
  R2 のカスタムドメインを部分的な（CNAME の）設定で置くときのプランの条件。Cloudflare の CDN の規約（画像の割合）が R2 のカスタムドメインの配信にどう当たるか（Cloudflare の構成と同じく前提に出していない）。

## 3. ゲームへの載せ方

### 3.1 始める画面

今: シナリオ → 構成のカード（フレームワーク・構成・部品）。部品は構成ごと（D-45）。

案:

1. **構成のカードに AWS を足す**（段 1）。他の構成と同じ並び。
2. 段 2 から、部品のスロットごとに**「同じ事業者」と「他の事業者」の 2 つの小見出し**で選択肢を並べる。他の事業者の部品には事業者の名前を前に付ける（例: 「Cloudflare: R2 + Images」）。
   選べない組（`requires` を満たさない）は無効にして理由を出す（D-45 の `componentConflict` と同じ見せ方）。
3. 他の事業者の部品を 1 つでも選ぶと、手間のバー（D-36）の維持の分が増えて見える（§2.4）。アカウントの数を「請求先: Vercel・Cloudflare」と添える。
4. 「基盤の事業者」という言葉は画面に出さず、構成の名前（例: 「Vercel Pro + Next.js」）がそれにあたる。DB の既定（Supabase）も「同じ構成の既定」として並べる。

### 3.2 説明文（フレーバー）の方針

D-41・D-45 と同じ: **事実として間違っていないが、それだけで選ぶと外れうる文。** 数値は書かない。他の事業者の部品は利点だけを書き、損（手間・遅延・転送）は ⓘ の `note` と前提の文で分かるようにする。

| 部品 | 説明文の案 | 外れうる点（ⓘ・前提で分かる） |
|---|---|---|
| AWS: Amplify Hosting の Next.js | 大手のクラウドのマネージドなホスティング。使った分だけの支払いで、無料で使える量も多い | 無料の量は CloudFront の話で Amplify の配信には効かない（推測）。即時反映は非対応 |
| AWS: Aurora Serverless v2（0 まで縮む） | 使われていない間は止まり、費用がかからない DB | 閲覧が続くサイトでは止まらない。止まると再開に十数秒 |
| AWS: DynamoDB | 使った分だけの支払いで、保存も一定量まで無料 | RDB ではないので、複雑なデータの扱いに手間がかかる |
| AWS: RDS | 定番の Postgres。小さいインスタンスから始められる | 時間課金で、使わなくても毎月かかる |
| Cloudflare: D1（Vercel から） | 安い SQL のデータベース。ほかの事業者からも使える | Worker の API を挟む必要がある（直接は管理用の API） |
| Cloudflare: R2 + Images（Vercel から） | 転送量に課金されないストレージから画像を配る | アカウントが 1 つ増える。画像の配信が別のドメインになる |
| Neon（Vercel から） | 使っていない間は止まり、従量で小さく始められる Postgres | 東京のリージョンが無い |

### 3.3 提案・出来事の候補

| 種類 | 内容 | 効き方（ゲーム上の仮定） |
|---|---|---|
| 提案 | **画像の配信を別の事業者に移す**（Vercel・AWS のとき・転送量の前提が 70% を超えた月） | 受けると画像のスロットを Cloudflare に差し替える（手間 2 + 1）。以後、アカウントの維持 0.5 |
| 提案 | **DB を別の事業者に移す**（固定費の DB を従量の DB へ・または D1 の 10 GB に近づいたとき RDS へ） | 今の DB の差し替え（6 × 1 か月・新旧両方の費用）に、またぐ分の手間 1 を足す |
| 出来事 | 事業者の障害（片方だけ） | 段 3。可用性の 1 段下げ（どちらかに依存する機能だけ） |
| 出来事（既存の流用） | 込み分・クレジットの 70% を超えた（D-48） | AWS の常時無料のプール（CloudFront 1 TB など）にもそのまま効く |

### 3.4 勝ち筋の方針（ユーザーの入力・2026-11-01）と、各案の評価

ユーザーの方針: 「勝ち筋はおおらかでよい。どの構成でも正解に持って行きやすいシナリオがあってもいいし、正解がほぼ 1 つに絞られるシナリオがあってもいい。
最初の要求がシビアなほど難易度が高い（正解が絞られる）のが自然。シナリオを不自然にしてまで調整しない。今は Vercel + Supabase Pro を選んだ時点で固定費が大きいので、
従量課金の AWS や事業者をまたぐ構成（例: Vercel + 従量の DB）を入れて、正解の道筋を増やす方向で考えたい」。

→ 目標の値（記事コミュニティ $1,730・受託 $1,700）は**動かさない**。道筋を増やすのは構成と部品の側で行い、合否は基準プレイで確かめる。
（D-64: AWS の基準プレイが出たあとに決め方を改めて確かめ、どちらも動かさないことにした。prd/07 §10.8）

| 候補 | 固定費を下げるか | 従量で小さく始められるか | 記事コミュニティで効きそうか（今ある数字からの見立て・要基準プレイ） |
|---|---|---|---|
| Vercel Pro + **画像だけ Cloudflare** | 変わらない（Vercel $20/席・Supabase $25 のまま + Workers の $5 が要るかは部品しだい） | — | **最も効く見込み**。D-48 で Vercel Pro の費用の大半は Fast Data Transfer（12 か月目に約 1.36 TB）で、その多くは画像。R2 の転送は無料 |
| Vercel Pro + **従量の DB**（DynamoDB・Neon） | Supabase Pro の $25 → 0 に近づく | 〇 | **単独では届かない見込み**。月 $25 × 12 = $300 は、D-48 の後の Vercel Pro の所持金（$546〜$768）と目標（$1,730）の差より小さい |
| Vercel Pro + **RDS** | $25 → 約 $21（+ IPv4 $3.65） | × | ほぼ変わらない。「AWS の DB は安い」は誤解を誘う好例 |
| **AWS（Amplify + DynamoDB）** | Vercel の席の $20 が無い・DB の固定費が無い | 〇（常時無料のプールが効く） | 不明。Amplify の転送 $0.15/GB は Vercel と同じ側の単価で、画像が多い記事コミュニティでは画像の部品しだい |
| **AWS（S3 + CloudFront + Lambda の SPA・または OpenNext）** | 固定費がほぼ無い | 〇（CloudFront の常時無料 1 TB・1,000 万リクエスト） | **勝てる見込みがある**。1 TB / 月の無料の転送は記事コミュニティの前半をほぼ覆う。リクエストは 1,000 万を超えると $0.012 / 1 万 |
| 受託（業務アプリ）で Aurora の 0 ACU | 夜間・休日に止まる | 〇 | 受託は閲覧が業務時間に寄るので効きうる。→ D-89 の時間帯の形と D-90 で入れた（§11 の追記。受託で月 約 $21 下がるが、0.5 ACU の固定費が大きく届かない） |

- 見立ての数字は D-48 の記録と §1.5 の単価だけから出したもので、基準プレイを回していない。
- **ユーザーの「Vercel + 従量の DB」の直感は、今のモデルでは単独では届かない**見込みで、基準プレイでそれを確かめて見せる価値がある（D-12 の「前提が生むポイント」: 固定費に見えて、実は転送量が支配的）。
  道筋を増やす目的には「画像だけ Cloudflare」を段 2 の最初の組にする案（AX-09）。

### 3.5 基準プレイで確かめる観点

| 観点 | 基準プレイの案 | 期待（仮説） |
|---|---|---|
| AWS の何もしない方針がどの程度か | AWS（段 1 の構成）・何もしない・シード 1〜50（記事コミュニティ・受託 × Next.js・SPA） | CF Paid と Vercel Pro の間。合格は画像の部品しだい |
| AWS の従量の構成が記事コミュニティで勝てるか | AWS・画像は投稿のときにサイズ違い・提案を受ける | 合格がありうる（CloudFront の無料 1 TB） |
| Vercel Pro + 従量の DB | Vercel Pro・DB を DynamoDB（段 2）・何もしない | **不合格のまま**（仮説）。費用の差を「DB の差し替えで減った分」として出す |
| Vercel Pro + 画像だけ Cloudflare | Vercel Pro・images を Cloudflare・何もしない | 合格の数が 0 / 50 から増える（仮説） |
| またぐ構成が負けるケース | Vercel + D1（Workers の API を挟む） | 手間（一度きり + 維持）と Workers Paid の $5 で、Vercel + Supabase と同程度か悪い |
| 詰まない | シード 1〜50 のどれでも、基準プレイの少なくとも 1 本が合格（今の性質） | 構成が増えても保たれる |

### 3.6 基準プレイの結果（D-52・2026-11-01）

記事コミュニティ × Vercel Pro。D-58（画像の形式）を取り込んだ後の値（画像の形式は既定の JPEG）。シード 1〜20・何もしない（提案に返事をしない）+ 1 か月目の終わりに画像の部品を替える（替えないものは既定）。12 か月の費用は事業者別の中央値（請求の明細を事業者で足した。クレジットを引いた後）。

| フレームワーク | 画像の部品 | 達成 | 12 か月の費用 | うち Vercel / Supabase / Cloudflare | 所持金 |
|---|---|---|---|---|---|
| Next.js | （比較）CF Paid・既定 | **20 / 20** | $182 | — / — / $182 | $2,152 |
| Next.js | 既定（Vercel の画像の最適化） | 0 / 20 | $1,491 | $1,191 / $300 / — | $851 |
| Next.js | Vercel で一律で縮める | 0 / 20 | $1,624 | $1,324 / $300 / — | $714 |
| Next.js | **Cloudflare: R2 + Images** | 0 / 20 | $1,082 | $666 / $300 / $116 | $1,255 |
| Next.js | **Cloudflare: R2 に一律で縮める** | 0 / 20 | $968 | $666 / $300 / $2 | $1,369 |
| SPA | （比較）CF Paid・既定 | **20 / 20** | $175 | — / — / $175 | $1,870 |
| SPA | 既定 | 0 / 20 | $1,274 | $974 / $300 / — | $774 |
| SPA | Vercel で一律で縮める | 0 / 20 | $1,220 | $920 / $300 / — | $830 |
| SPA | **Cloudflare: R2 + Images** | 0 / 20 | $825 | $416 / $300 / $109 | $1,222 |
| SPA | **Cloudflare: R2 に一律で縮める** | 0 / 20 | $718 | $416 / $300 / $2 | $1,328 |

- **仮説の前半（Vercel Pro の負けの主因は画像の Fast Data Transfer）は当たった。** 画像を Cloudflare に出すと Vercel の請求が約半分になる（Next.js $1,191 → $666。D-58 の前はシード 1 の Fast Data Transfer が $980 → $341）。
  同じ「一律で縮める」でも、Vercel に置くと 12 か月の費用がかえって $133 増える（D-58 で既定の next/image が WebP で配るようになり、一律で縮めた JPEG より小さい。転送は Vercel の CDN を通る）のに、R2 に置くと $523 減る。**効いているのは画像の大きさでなく配信の事業者**で、「転送量の単価が支配的」という D-12 の前提が生むポイントが見える。
- **仮説の後半（画像だけ Cloudflare で勝ち筋ができる）は外れた: 0 / 20。** 所持金は約 $400〜$520 増えるが、目標 $1,730 に $360〜$480 届かない（SPA は $400〜$510）。
  残る費用は Vercel の席の基本料（$360）・HTML と JS の Fast Data Transfer（$340）・CDN Requests（$118）と、Supabase Pro の基本料（$300）。
  Supabase を従量の DB に替えて $300 が消えても約 $1,560〜$1,670 で、まだ届かない見込み（推測・回していない）。**記事コミュニティの Vercel Pro は、画像と DB の両方を替えてもぎりぎり届かない側**にある。
- CF Paid・既定（目標の根拠）は変わらない（20 / 20・既存の golden もすべて同じ）。D-58 を取り込んで変わったのは Vercel Pro の Next.js の行だけ（既定の所持金 $647 → $851・Cloudflare に出した行は $5〜$6 増）。SPA と AWS の表は変わらない。満足度は替えても同じ（速さは「普通」のまま。またぐ往復の遅延は計算しない・AX-13）。
- 目標の値は動かさない（§3.4 のユーザーの方針）。道筋を増やすなら、次は「従量の DB」（AX-09 の ②）と組んだ基準プレイで確かめる。

**AWS（D-51 の構成・常時無料だけ）× 画像だけ Cloudflare**（同じ条件。AWS の既定の画像は「投稿のときに縮める」）:

| フレームワーク | 画像の部品 | 達成 | 12 か月の費用 | うち AWS / Cloudflare | 所持金 |
|---|---|---|---|---|---|
| Next.js（Amplify） | 既定 | 10 / 20 | $623 | $623 / — | $1,702 |
| Next.js（Amplify） | **Cloudflare: R2 + Images** | **20 / 20** | $501 | $385 / $116 | $1,835 |
| Next.js（Amplify） | **Cloudflare: R2 に一律で縮める** | **20 / 20** | $387 | $385 / $2 | $1,948 |
| SPA（S3 + CloudFront + Lambda） | 既定 | 19 / 20 | $179 | $179 / — | $1,860 |
| SPA | **Cloudflare: R2 + Images** | **20 / 20** | $140 | $31 / $109 | $1,905 |
| SPA | **Cloudflare: R2 に一律で縮める** | **20 / 20** | $33 | $31 / $2 | $2,012 |

- D-58 との整合（形式を WebP・AVIF に替えて 3 か月回して確かめた）: Cloudflare: R2 + Images は形式で変換の数が増えない（変換の請求は同じ）。Cloudflare: R2 に一律で縮めるは JPEG のフォールバックも R2 に置く（Vercel・VPS の一律で縮めると同じ扱い・保存量が増える）。
  Cloudflare の変換の URL（`format=auto`）は、ブラウザに合わせて AVIF（対応しなければ WebP）を返す。「画像の形式」の欄を無効にして AVIF に固定し、その大きさで数える（D-58 の補足・2026-11-04。前は設定の形式で配る扱いだった）。
- AWS の Next.js は既定で半分のシードが所持金で落ちる（Amplify の転送 $0.15/GB）。画像を R2 に出すと AWS の請求が $238 減り、**全シードで合格**する。**AWS では「画像だけ Cloudflare」が勝ち筋を作る**（Vercel Pro では作らない。席の基本料と Supabase Pro の固定費の差）。
- SPA は既定でも CloudFront の常時無料 1 TB にほぼ収まっている。画像を出すと残りの 1 シードも合格する。Lambda から R2 への転送は月 100 GB の無料の内（費用 0）。
- **CloudFront の定額のプラン（D-61）との組み合わせ**（記事コミュニティ・シード 1〜20・始める画面で選んで 12 か月）: 画像を R2 に出すと CloudFront に残るのは HTML・JS・API だけになり、壊れる組は無い。
  - Next.js・前段の CloudFront なし: Amplify には画像だけの CloudFront しか無いので、R2 に出すと CloudFront が無くなり、定額のプランは何にも当たらない（従量と同じ結果: 20 / 20）。プランの選択肢は残る（基本料も数えない）。
  - Next.js・前段の CloudFront（静的と画像だけ）: 定額 Pro は R2 + Images 20 / 20（所持金 $1,849）・R2 に一律で縮める 20 / 20（$1,968）。定額 Free は 12 か月目に転送が込みの 1.3 倍で、速さが落ちて 0 / 20。
  - SPA: 定額 Pro は R2 に一律で縮める 20 / 20（$1,833）、R2 + Images は 8 / 20（$1,720。定額 $15 と変換の費用が重なり目標にわずかに届かない）。定額 Free はリクエストの込みを超えて 0 / 20。

## 4. 既存の仕組みで足りないもの

### 4.1 estimator

| 足りないもの | 案 | 段 |
|---|---|---|
| DynamoDB 型（要求の単位で課金する DB） | `kv` の `mode: 'db'` に近いが、読み取り 1 単位 = 4 KB・書き込み 1 単位 = 1 KB で数える（単位の大きさは**未確認**・DynamoDB の文書で確かめる）。新しい種類 `request-db` か、`kv` に `unitKB` を足す（AX-05） | 1 |
| 時間課金の DB の止まる / 止まらない | `managed-db` に `minCapacity`・`pausable` を足し、記事コミュニティでは常時動く（止まらない）と判定する。Aurora の ACU の伸縮は段 1 では最小の値で固定（仮定） | 2 |
| 接続時間で課金するリアルタイム（API Gateway の WebSocket） | `durable-object` とは別の種類（接続分 + メッセージ）。チャットの提案を AWS で出すとき | 3 |
| 事業者の境界 | 経路の列から境界を導く純関数（§2.3）。段 2 は印と前提の文だけ、段 3 で遅延 | 2・3 |
| ~~1 回きり・期限つきのクレジット~~ | AX-06 で入れないことにした（常時無料だけ）。入れるなら prd/03 §7 の `Credit` に `period: 'once'`・`expiresAfterMonths` を足す | — |
| 全サービス共通の転送の無料枠 | 今のプール（`scope: 'account'`）で表せる。AWS の複数のサービス（S3・EC2・RDS）が同じプールを食う形 | 1 |

### 4.2 catalog

| 足りないもの | 案 |
|---|---|
| `providers/aws.ts` | 段 1 のサービスだけ（Amplify Hosting・CloudFront・Lambda・S3・DynamoDB・RDS・データ転送）。出典は Price List API の URL と版の日付 + 料金ページ |
| `Platform` に `'aws'` | `STACK_DEFS` に AWS の構成を後ろに足す（添字を変えない。sakura-4gb と同じ作法） |
| DeployTarget | Next.js × AWS（Amplify・`native`・`onDemandIsr: false`・Next.js 15 まで）、Vite の SPA × AWS（S3 + CloudFront） |
| `ComponentOption.hosts`・`link`・`CROSS_PAIRS` | §2.2。段 2 |
| 説明文 | `STACK_FLAVOR`・`COMPONENT_FLAVOR` に AWS と他の事業者の部品（§3.2） |

### 4.3 game

| 足りないもの | 案 |
|---|---|
| アカウントの数による維持の手間 | `upkeepOf` に「課金のアカウントの数 − 1」× 0.5（仮定）を足す（§2.4） |
| 提案・出来事 | §3.3（画像を別の事業者に・DB を別の事業者に） |
| 乗り換え | AWS への・AWS からの乗り換え（手間は今の乗り換えと同じ 12〜18） |

## 5. 段階の計画

| 段 | 入れるもの | 規模の目安（推測） | golden |
|---|---|---|---|
| **段 1** | AWS の 1 構成（Amplify Hosting の Next.js + DynamoDB）と部品数個（DB: DynamoDB / RDS、画像: Amplify の最適化 / 投稿のときに縮める / 最適化しない、ISR: Amplify の既定 / しない）。SPA は S3 + CloudFront + Lambda（HTTP API）。常時無料のプール（AX-06）。estimator に DynamoDB 型（`request-db`） | catalog: `providers/aws.ts`（新規・約 400 行）・`stacks/index.ts`（`composeAws`・約 150 行）・`frameworks`・`flavor`。estimator: 種類 1 つ。テスト: 料金の単体（架空の料金・prd/05）・構成の検証・基準プレイ 2〜3 本。ファイル 8〜10 | 既存の基準プレイは変わらない（新しい構成を足すだけ）ことを確かめる |
| **段 2** | またぐ構成のデータの形（`hosts`・`link`・`CROSS_PAIRS`・境界の印）と少数の組（Vercel + 画像だけ Cloudflare・Vercel + RDS / DynamoDB・Cloudflare + Hyperdrive → RDS）。アカウントの維持の手間。提案「画像を別の事業者に」 | catalog の部品 5〜6 個・`componentConflict` の拡張・game の手間。テスト: 組の可否の性質・アカウントの数・基準プレイ 3〜4 本。ファイル 6〜8 | 既定の選択では変わらない。維持の手間を入れるコミットで、またぐ既存の構成（Hyperdrive・前段の CDN）の基準プレイが変わる |
| **段 3** | 往復の遅延（境界 × rtt の仮定）・API の置き場（prd/10 F-14）と組んだ「Vercel + Workers の API + D1」・Aurora の 0 ACU と受託の稼働時間帯・OpenNext・CloudFront の定額のプラン（挙動を確かめてから）・AWS のリアルタイム | 種類・仮定が増える。シナリオの値の見直しが要りうる | 速さの満足度が変わるので golden が広く変わる |

- 段 1 と段 2 は独立に近い（段 2 は AWS が無くても Vercel + Cloudflare の組で始められる）。**道筋を増やす効果が大きいのは段 2 の「Vercel + 画像だけ Cloudflare」**（§3.4）なので、順番を入れ替える案もある（AX-01）。

## 6. 既存の設計との関係

- prd/07 §4（G-04「Cloudflare を先に深く」）・§11.6・D-20 の将来の範囲（「画像だけ Cloudflare・DB だけ AWS」）を、この文書で具体化する。D-20 の例がそのまま段 2 の組になる。
- prd/10 §3（API の置き場・F-10〜F-14）と同じ「決まった組だけ・遅延は計算しない」を採る。「Vercel + D1」は API の置き場（F-14）が前提になるので段 3。
- prd/README の「MVP の対象外: AWS 全般」を改める必要がある（段 1 を決めるとき）。

## 7. 論点の一覧（2026-11-01 に決定・D-50）

> 番号の接頭辞は AX（AWS と cross-provider）。G-xx は D-17 で使っているので避けた。
> **決定**: AX-01 は「両方を並行で」（推奨の ② ではなく ③ に近い形。AWS の段 1 と、Vercel + 画像だけ Cloudflare を別々のブランチで同時に進める）、AX-06 は「常時無料だけ」（推奨の ① から改めた）。ほかはすべて推奨のとおり。
> **決まったもの（ユーザーの決定・2026-11-01・D-52）**: AX-01 は ③（AWS の段 1 と並行で、まず「Vercel + 画像だけ Cloudflare」）・AX-08 ①・AX-10 ①・AX-11 ①（0.5 はマスの半分で出す）・AX-13 ①。

| # | 論点 | 選択肢 | 推奨 |
|---|---|---|---|
| AX-01 | 段の順番 | ① AWS の 1 構成が先（段 1）・またぐ構成が後（段 2）② またぐ構成（Vercel + 画像だけ Cloudflare）が先 ③ 同時 | **決定: ③（並行）**。推奨は ② だった:ユーザーの目的（Vercel を選んでも正解に持って行ける道筋）にいちばん効き、AWS の料金データを待たずに既存の事業者 2 つだけで入れられる。AWS はその後 |
| AX-02 | AWS の Next.js の載せ方（段 1） | ① Amplify Hosting ② OpenNext（Lambda + CloudFront + S3 + DynamoDB + SQS）③ ECS Fargate + ALB ④ 複数 | **①**。料金表 1 つで完結。② は ISR の置き場が文書で確定せず部品が多い。③ は VPS と同じ側の比較で後の段 |
| AX-03 | Amplify が Next.js 15 までであること | ① 前提の文で「16 の機能を使わない」と出す ② FrameworkProfile に版を持たせて弾く ③ 無視 | **①**。今の FrameworkProfile は版を持たない（prd/06 §2.2 の `version` は未実装） |
| AX-04 | AWS の SPA の形 | ① S3 + CloudFront + Lambda（HTTP API）② Amplify の静的 + Lambda | **①**。CloudFront の常時無料が効き、Amplify との違いが前提として出る |
| AX-05 | DynamoDB を estimator でどう表すか | ① 新しい種類 `request-db` ② `kv` の `mode: 'db'` に `unitKB` を足す | **①**。KV（同じキー 1 秒 1 回・反映の遅れ）の前提を引きずらない。単位の大きさは DynamoDB の文書で確かめてから |
| AX-06 | AWS の無料枠・クレジット | ① Paid plan + 新規のクレジット $100（1 回きり・期限は §1.4 で固定）+ 常時無料のプール ② 常時無料だけ ③ 旧来の 12 か月の無料枠も | **決定: ②**（既存のアカウントを想定。スキーマの追加は要らない）。推奨は ① だった:追加の $100（試すと付く）は入れない（プレイの行動と結びつかない）。期限の食い違いは「6 か月」に固定し、D-10 と同じく記録する |
| AX-07 | CloudFront の定額のプラン（→ D-61 で入れた・§12） | ① 超えたときの挙動を確かめるまで入れない ② Pro $15 をプランとして入れる | **①** |
| AX-08 | 他の事業者の部品の選べる範囲 | ① 表で許した組だけ（§2.2）② 全部の事業者 × 全部のスロット ③ 同じ事業者だけ | **①**（prd/10 F-11 と同じ理由） |
| AX-09 | 段 2 で最初に入れる組 | ① Vercel + 画像だけ Cloudflare ② Vercel + 従量の DB ③ 両方 | **③**。① は道筋を増やす、② は「固定費に見えて転送量が支配的」を見せる（届かないことが学び）。どちらも基準プレイで確かめる |
| AX-10 | D1 を REST API で直接つなぐ部品 | ① 出さない（Workers の API を挟む形だけ・段 3）② 不適切相当の部品として出し、API の上限（5 分 1,200 回）に当てる | **①**。API の上限で止まる以前に、管理用の面をアプリに使う前提の文が弱い（本番向けかの記述が無い） |
| AX-11 | アカウントが増える手間 | ① 2 つ目以降 1 つごとに維持 0.5 + 差すときの一度きり 1 ② 足さない ③ 一度きりだけ | **①**。値は基準プレイで確かめて確定 |
| AX-12 | Aurora の 0 ACU（止まる DB）をいつ入れるか（→ ユーザーの決定で段 1 に前倒し・§11） | ① 段 3（受託に稼働時間帯を入れるときと一緒）② 段 1 から（記事コミュニティでは止まらないと出すだけ） | **①**。今の受託は稼働時間帯が無い（prd/09）ので、効く場面が無い |
| AX-13 | 往復の遅延 | ① 段 2 は計算せず前提の文 ② 段 2 から仮定の rtt で速さに効かせる | **①**（prd/10 F-12 と同じ） |
| AX-14 | Neon（東京が無い）を入れるか | ① 入れて前提の文に「最寄りはシンガポール」② 入れない | **①**（段 2 の後半）。遅延を計算しない間は前提の文だけだが、「従量で小さく始められる Postgres」の代表で、ユーザーの「Vercel + 従量の DB」の具体例になる。料金は §2.1 の Neon の料金ページの値を取り直してから。→ 入れた（D-77・§15） |

## 8. 出典（2026-11-01 取得）

- AWS Price List API（東京）: AWSLambda・AmazonCloudFront（全体の index）・AmazonS3・AmazonRDS・AmazonDynamoDB・AmazonApiGateway・AWSDataTransfer・AWSAmplify・AmazonECS・AWSELB・AmazonVPC・AWSAppRunner。
  `https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/<offer>/current/ap-northeast-1/index.json`（CloudFront は `…/AmazonCloudFront/current/index.json`）。版の日付は §1.5 の表。
- AWS: [Free Tier](https://aws.amazon.com/free/)・[Free Tier FAQ](https://aws.amazon.com/free/free-tier-faqs/)・[RDS の無料](https://aws.amazon.com/rds/free/)・[Lambda の料金](https://aws.amazon.com/lambda/pricing/)・
  [CloudFront の料金](https://aws.amazon.com/cloudfront/pricing/)・[CloudFront の従量の料金](https://aws.amazon.com/cloudfront/pricing/pay-as-you-go/)・[EC2 の料金（データ転送）](https://aws.amazon.com/ec2/pricing/on-demand/)・
  [Amplify の Next.js の対応](https://docs.aws.amazon.com/amplify/latest/userguide/ssr-amplify-support.html)・[Aurora の auto-pause](https://docs.aws.amazon.com/AmazonRDS/latest/AuroraUserGuide/aurora-serverless-v2-auto-pause.html)・[App Runner の可用性の変更](https://docs.aws.amazon.com/apprunner/latest/dg/apprunner-availability-change.html)
- OpenNext: [opennext.js.org/aws](https://opennext.js.org/aws)・[architecture](https://opennext.js.org/aws/inner_workings/architecture)
- Cloudflare: [D1 の問い合わせ方](https://developers.cloudflare.com/d1/best-practices/query-d1/)・[D1 の Worker の API](https://developers.cloudflare.com/d1/worker-api/)・[D1 の料金](https://developers.cloudflare.com/d1/platform/pricing/)・
  [API の上限](https://developers.cloudflare.com/fundamentals/api/reference/limits/)・[Hyperdrive](https://developers.cloudflare.com/hyperdrive/)・[Hyperdrive の private database](https://developers.cloudflare.com/hyperdrive/configuration/connect-to-private-database/)・[R2 の料金](https://developers.cloudflare.com/r2/pricing/)
- Vercel: [関数のリージョン](https://vercel.com/docs/functions/configuring-functions/region)（2026-08-11 更新）・[Marketplace の AWS](https://vercel.com/marketplace/aws)
- Neon: [料金](https://neon.com/pricing)・[リージョン](https://neon.com/docs/introduction/regions)

## 9. 実装（段 1・2026-11-01・D-51）

- 料金: `packages/catalog/src/providers/aws.ts`（provider `aws`・東京・常時無料のプールだけ）。Amplify Hosting・Lambda（x86）・API Gateway（HTTP API）・CloudFront（従量の料金・日本）・S3 標準・DynamoDB（オンデマンド）・RDS for PostgreSQL（db.t4g.micro）。
  Amplify の画像の最適化は料金表に専用の行が無いので `unpriced`（料金未取得。明細に残り合計に入らない）。Amplify の無料枠は「Free for 12 months」なので入れない（AX-06）。メンバーと SLA は「取得していない」の文（`not-stated`）。
- 構成: `packages/catalog/src/stacks/aws.ts`（`composeAws`・部品・既定の選択）。`stacks/index.ts` は登録の数行だけ（`Platform` に `aws`・`STACK_DEFS`・`COMPONENTS`・`DEFAULT_CHOICES`・`composeStack` の分岐）。構成の添字は 6（既存の後ろ）。
  - Next.js: Amplify の CDN（転送 $0.15/GB）→ Amplify の SSR（リクエスト + GB 時間）→ DB。ISR は CDN の期間つきのキャッシュ（D-37 の式）で、miss は SSR が返す。オンデマンド ISR は非対応（`onDemandIsr: false`）。
  - SPA: CloudFront → API Gateway（HTTP API）→ Lambda → DB。シェルと静的なファイルは CloudFront が返す。
  - 部品: ISR（Amplify の ISR / キャッシュしない）・画像（Amplify の最適化（Next.js だけ）/ 最適化しない / 投稿のときに縮める。後の 2 つは S3 + CloudFront で配る）・DB（DynamoDB / RDS）・API の応答のキャッシュ（SPA・CloudFront）・ファイル（S3・固定）。既定は ISR・縮める・DynamoDB。
- estimator: ノードの種類 `request-db`（読み取りは応答を 4 KB 単位で切り上げ・結果整合は半分、書き込みは 1 行を 1 KB 単位。1 行の大きさ 1 KB は仮定）と、リソース `read-request-units`・`write-request-units`。単位の換算に GB 時間 ↔ GB 秒を足した。
- 仮定: Amplify の SSR と Lambda のメモリ 1 GB（Amplify は公式の記載が見当たらない）・画像の CDN のヒット率 0.9（Vercel と同じ）・DynamoDB の 1 行 1 KB。RDS のストレージは DB の大きさで近似（PostgreSQL の gp3 は 20 GiB からで、20 GiB に満たない DB は 20 GiB で数える。最小の課金量・D-84・D-85）、アプリと RDS の間の転送は数えない（未確認）。

### 9.1 基準プレイ（何もしない・シード 1〜20・目標は今の値）

| シナリオ | 構成・部品 | 合格 | 12 か月の費用（中央値） | 所持金（中央値） | 当たった前提 |
|---|---|---|---|---|---|
| 記事コミュニティ | AWS Next.js・既定（ISR・縮める・DynamoDB） | 10 / 20 | $671 | $1,751 | CloudFront の転送 1 TB |
| 〃 | AWS Next.js・Amplify の画像の最適化 | 0 / 20 | $832（＋料金未取得。D-58 の前は $1,016） | $1,525 | — |
| 〃 | AWS Next.js・最適化しない | 0 / 20（1 か月目に所持金が尽きる） | $237 | −$102 | CloudFront の転送 1 TB |
| 〃 | AWS Next.js・RDS | 0 / 20 | $885 | $1,537 | CloudFront の転送 1 TB |
| 〃 | AWS Next.js・キャッシュしない | 10 / 20 | $670 | $1,753 | CloudFront の転送 1 TB |
| 〃 | AWS SPA・既定（縮める・DynamoDB） | 19 / 20 | $197 | $1,885 | Lambda の 100 万・CloudFront の 1 TB・1,000 万 |
| 〃 | AWS SPA・API を CloudFront でキャッシュ | 19 / 20 | $197 | $1,886 | 同上 |
| 〃 | AWS SPA・RDS | 8 / 20 | $412 | $1,670 | 同上 |
| 〃 | CF Paid・何もしない（目標の根拠） | 20 / 20 | $182 | $2,153 | 変わらない |
| 受託 | AWS Next.js・既定 | 20 / 20 | $180 | $1,873 | — |
| 〃 | AWS Next.js・RDS | 0 / 20 | $388 | $1,665 | — |
| 〃 | AWS SPA・既定 | 20 / 20 | $50 | $2,003 | Lambda の 100 万 |
| 〃 | AWS SPA・RDS | 20 / 20 | $258 | $1,795 | — |
| 〃 | CF Paid・何もしない（目標の根拠） | 20 / 20 | $68 | $2,037 | 変わらない |

- 未達の理由はすべて所持金（満足度は 0.85〜0.89 で目標を超える）。受託は画像のスロットを出さないので、画像の部品の違いは効かない。
- **Next.js の AWS は目標の前後**（Amplify の転送 $0.15/GB が効く）。画像を Amplify で最適化すると転送が増えて届かない。**SPA の AWS は CloudFront の常時無料で記事コミュニティでも勝てる**（§3.4 の見立てどおり）。RDS の固定費（約 $18/月 + ストレージ）は小さな規模ほど効く。
- 「API を CloudFront でキャッシュ」がほぼ効かないのは、ゲームの API のキャッシュの期間の設定（D-37）が既定で 0 だから（他の事業者と同じ）。
- 所持金の目標と広告の単価は、この表を見て決め直す（D-50）。既存の golden（CF・Vercel・VPS の基準プレイ）は変わらない。

### 9.2 Amplify の前段の自前の CloudFront（2026-11-01・D-51 の追記）

ユーザーの問い: 「CloudFront を使ったキャッシュの設定を入れられないか。普通にプレイすると data-transfer-out で厳しい。Amplify で構成するとデフォルトで入らなかったか」。

公式で確かめたこと（2026-11-01 取得）:

| 問い | 事実 | 出典 |
|---|---|---|
| Amplify は CloudFront を使うか | 「Amplify uses Amazon CloudFront to manage the caching configuration」。ただし Amplify が管理する配信で、課金は Amplify の料金表（「$0.15 per GB served」）。料金表に CloudFront・キャッシュのヒットの扱いの記述は無い | [caching](https://docs.aws.amazon.com/amplify/latest/userguide/caching.html)・[Amplify の料金](https://aws.amazon.com/amplify/pricing/) |
| Amplify の既定のキャッシュ | 静的なファイルは 1 年、SSR（reverse proxy）の応答は 0 秒（キャッシュしない）。SSR の応答の `Cache-Control`（`s-maxage`）に従い、カスタムヘッダーで上書きできる | [caching](https://docs.aws.amazon.com/amplify/latest/userguide/caching.html)・[Cache-Control](https://docs.aws.amazon.com/amplify/latest/userguide/Using-headers-to-control-cache-duration.html) |
| CloudFront の常時無料は Amplify に効くか | CloudFront の料金ページの無料の取得の例は S3・EC2・ELB などで、**Amplify は挙がっていない**。Amplify の配信に CloudFront の常時無料（1 TB）を当てる記述は無い | [CloudFront の従量の料金](https://aws.amazon.com/cloudfront/pricing/pay-as-you-go/) |
| 自前の CloudFront を前に置けるか | Amplify の利用者ガイドに手順は無い。AWS Prescriptive Guidance に「Amplify の前に CloudFront を置く」パターンがある（本文は取得できず、検索の要約だけ）。re:Post の回答も同じ形（Amplify の既定のドメインを origin にする・独自ドメインは CloudFront 側に）。**Amplify 側の origin への応答の課金は記載が無い** | [Prescriptive Guidance のパターン](https://docs.aws.amazon.com/prescriptive-guidance/latest/patterns/enable-aws-waf-for-web-applications-hosted-by-aws-amplify.html)・re:Post |

- 既存のモデルでも ISR のページは Amplify の CDN でキャッシュしていた（D-37 の式）。問題は**キャッシュしたものも Amplify の配信（$0.15/GB）として課金される**こと。
- 入れた部品「前段の CDN」（AWS × Next.js だけ。D-31 と同じ id）: なし / 自前の CloudFront（静的と画像だけ）/ 自前の CloudFront（ISR のページもキャッシュ）。
  前段のヒット分は CloudFront の単価・常時無料、外れた分と HTML・API は **Amplify の配信としても課金**（二重）とみなす（catalog の `front-cloudfront` の解釈。高めの側の読み）。キャッシュは前段の 1 層で数え、Amplify の CDN は前段が持つクラスを素通しにする。
  「ISR のページも」は D-31 と同じく鮮度を 1 段下げる（オンデマンドの再検証が届かない。Amplify はもともとオンデマンド ISR に非対応）。手間は前段の CDN と同じ 2。
- 同じ確認で、課金の明細のメーターの名前を `amplify-transfer-out` と `cloudfront-transfer-out` に分けた（どちらも `data-transfer-out` で、画面で見分けられなかった）。

基準プレイ（記事コミュニティ × AWS Next.js・何もしない・シード 1〜20。D-58 の画像の形式を取り込んだ後の値）:

| 画像 | 前段 | 合格 | 12 か月の費用 | 所持金（中央値） | 満足度 |
|---|---|---|---|---|---|
| 縮める（既定。画像はもともと S3 + CloudFront） | なし | 10 / 20 | $671 | $1,751 | 0.89 |
| 〃 | 静的と画像 | 10 / 20 | $623 | $1,779 | 0.89 |
| 〃 | ISR のページも | 8 / 20 | $518 | $1,706 | 0.84（鮮度） |
| Amplify の最適化（料金未取得・費用は下限） | なし | 0 / 20 | $832 以上 | $1,525 以下 | 0.89 |
| 〃 | 静的と画像 | 20 / 20（下限の費用での合格） | $261 以上 | $2,083 以下 | 0.89 |
| 〃 | ISR のページも | 20 / 20（同上） | $232 以上 | $1,912 以下 | 0.84 |

- 縮める画像（既定）では、画像の配信がもともと CloudFront にあり、前段で減るのは HTML と静的なファイルだけ。HTML・API は二重に課金されるので効果は小さい。
- Amplify で最適化した画像を前段の CloudFront から配ると、記事コミュニティで全シード合格する（画像の転送が Amplify の $0.15/GB から CloudFront の常時無料 1 TB へ移る）。**ただし変換の料金が未取得（0 として合計に入っていない）ので、この合格は下限の費用でのもので、最適な選択とは言えない**（§9.3）。
- 前段の課金の解釈（外れた分を Amplify の配信として数える）が逆なら、さらに安くなる。

## 10. Amplify の制限（文書化だけ・2026-11-01）

ユーザーが確かめた Amplify の制限。ゲームで使う仕組み（依存の大きさ・応答の大きさ・ストリーミング）が今は無いので、catalog の前提には入れず、ここに記録する（Next.js の版とオンデマンド ISR は既存の部品・事実で出している）。

| 制限 | 内容 | 出典 |
|---|---|---|
| SSR のビルド出力 | 計算のリソースの束は展開して 220 MB まで | [デプロイの仕様](https://docs.aws.amazon.com/amplify/latest/userguide/ssr-deployment-specification.html) |
| 応答の大きさ | Next.js 12 以降（Web Compute）の応答は 5.72 MB まで。超えると 504（中身なし） | [SSR のトラブルシューティング](https://docs.aws.amazon.com/amplify/latest/userguide/troubleshooting-SSR.html) |
| 画像の最適化の出力 | 出力する画像は 4.3 MB まで | [Amplify の Next.js の対応](https://docs.aws.amazon.com/amplify/latest/userguide/ssr-amplify-support.html) |
| 非対応の機能 | オンデマンド ISR・ストリーミング・Edge のミドルウェア・静的アセットと最適化した画像へのミドルウェア・`unstable_after` | 同上 |
| Next.js の版 | 12〜15 | 同上 |
| 実行の時間・一時領域 | 実行は最大 15 分、一時領域は 512 MB（`/tmp` だけ書ける） | [デプロイの仕様](https://docs.aws.amazon.com/amplify/latest/userguide/ssr-deployment-specification.html)（検索の要約で確認。本文は未読） |

ゲームで扱うなら（将来の出来事の候補・仮定）:

- **依存を足す提案**（機能追加で大きなライブラリ・画像処理のネイティブの依存が増える）→ SSR のビルド出力が 220 MB に近づき、超えるとデプロイできない。対策は依存の整理（手間）か、重い処理だけ Lambda・別の事業者へ出す（prd/10 F-14 の API の置き場と重なる）。
- **大きな応答**（一覧のページ・CSV の出力など）→ 5.72 MB を超えると 504。受託の業務アプリの「帳票の出力」の出来事の候補。
- **ストリーミングを前提にする機能**（AI の応答の逐次表示など）→ Amplify では使えない。Vercel・Cloudflare では使える、という前提の差として出せる。
- **原本の大きい画像**（4.3 MB を超える出力）→ D-47 の「最適化しない＝原本 4 MB」の近くにある。原本の大きさを上げる出来事と組むと当たる。

## 11. Aurora 系の DB（2026-11-01・D-51 の追記。AX-12 の「段 3」を前倒し）

ユーザーの決定で、AWS の DB に Aurora Serverless v2 と Aurora DSQL を足した。確かめた事実（2026-11-01 取得）:

| 項目 | 事実 | 出典 |
|---|---|---|
| Serverless v2 の料金（東京・PostgreSQL） | 標準 $0.15 / ACU 時間・保存 $0.12/GB 月・I/O $0.24 / 100 万。I/O-Optimized は $0.20 / ACU 時間・保存 $0.27/GB 月で I/O に課金されない | Price List API（AmazonRDS・2026-10-29）・[Aurora の料金](https://aws.amazon.com/rds/aurora/pricing/) |
| I/O-Optimized の目安 | 「if your I/O spend exceeds 25% of your total Aurora database spend, you can save up to 40%」 | 同上 |
| 0 ACU と自動停止 | 最小の容量を 0 ACU にすると、ユーザーの接続が指定の時間（最短 300 秒・既定も 300 秒）無いと止まり、止まっている間はインスタンスの料金が 0。再開はふつう約 15 秒、24 時間を超えて止まると 30 秒以上。RDS Proxy を付けると止まらない。0 にしないときの最小は 0.5 ACU | [auto-pause](https://docs.aws.amazon.com/AmazonRDS/latest/AuroraUserGuide/aurora-serverless-v2-auto-pause.html) |
| DSQL の料金（東京） | $0.00001 / DPU（$10 / 100 万 DPU）・保存 $0.40/GB 月。毎月 10 万 DPU と 1 GB は無料（常時無料） | Price List API（AuroraDSQL・2026-09-11）・[DSQL の料金](https://aws.amazon.com/rds/aurora/dsql/pricing/)・[RDS の無料](https://aws.amazon.com/rds/free/) |
| DSQL の DPU | SQL の処理（ComputeDPU）と保存の読み書き（ReadDPU・WriteDPU）などの量。**1 件あたりの DPU は書かれていない**。料金ページに「10 万 DPU ≈ TPC-C 由来の 70 万トランザクション（読み 95%）」の例 | [DSQL の料金](https://aws.amazon.com/rds/aurora/dsql/pricing/) |
| DSQL の制約 | 一時テーブル・トリガー・PL/pgSQL が無い（PL/pgSQL とトリガーは後から対応した。§29）。1 トランザクションで変更できる行は 3,000 まで・DDL と DML は別のトランザクション。分離レベルは Repeatable Read に固定・楽観的な並行制御で競合すると再試行。接続は 1 時間で切れる | [PostgreSQL との違い](https://docs.aws.amazon.com/aurora-dsql/latest/userguide/working-with-postgresql-compatibility-unsupported-features.html) |

扱い（判断）:

- **Serverless v2 は I/O-Optimized を既定（唯一）にした**。標準の I/O は「1 件あたりの I/O の数」という確かめられない量に依るため（I/O を料金未取得にすると標準が不当に安く見える）。
- 部品は「最小 0.5 ACU」と「0 ACU まで縮める」の 2 つ。容量は最小の 0.5 ACU で固定していたが、DB の CPU で伸びる形にした（D-260。下の追記）。
- **追記（D-260・2026-12-12）: 負荷で伸びる分を数える**。[公式の文書](https://docs.aws.amazon.com/AmazonRDS/latest/AuroraUserGuide/aurora-serverless-v2.how-it-works.html)（2026-12-12 取得）:
  1 ACU は約 2 GiB のメモリと、それに見合う CPU・通信。CPU・メモリ・通信のどれかが足りなくなると伸び、刻みは最小 0.5 ACU。東京は platform version 4（0〜384 ACU）に対応。
  - 数えるのは CPU だけ（式は [prd/04](./04-resource-simulation.md) §3.5.2）。仮定は問い合わせ 1 件 0.3 ms（VPS の DB と同じ値）と 1 ACU = 0.25 vCPU
    （[公式](https://docs.aws.amazon.com/AmazonRDS/latest/AuroraUserGuide/aurora-serverless-v2.setting-capacity.html)が 16 ACU と同じくらいとする db.r6g.xlarge が 4 vCPU。vCPU と ACU の比そのものの記載は無い）。
  - **今のシナリオの規模では伸びない**。最も混む時間帯に要る ACU:

    | シナリオ | 月の PV | 1 件 0.3 ms | 1 件 2 ms（重め） |
    |---|---|---|---|
    | 記事 | 300 万 | 0.01 | 0.06 |
    | 記事 | 3,000 万 | 0.08 | 0.55 |
    | 記事 | 3 億 | 0.71 | 4.73 |
    | 受託 | 300 万 | 0.05 | 0.33 |
    | 受託 | 3,000 万 | 0.50 | 3.30 |
    | 棋譜解析 | 300 万 | 0.34 | 2.26 |

    Aurora が高く見えるのは負荷ではなく、下限の 0.5 ACU（月 $73）のため。
  - メモリで伸びる分は数えない。DB の大きい棋譜解析（30 万 PV で約 39 GB）では実際はもっと伸びうるが、「よく読むデータの割合」の仮定だけで額が決まってしまうため。
  - Amplify Gen 3 の込みのバックエンド（BCU。§27）は対象外で、0.5 のまま。
- **0 ACU の止まり方は素直に計算する**: 接続の無い時間 T（300 秒）の間に DB へ 1 件も届かない割合を、月の平均の到着率 λ から `1 / (1 + λT)` で近似し、動いている割合 `λT / (1 + λT)` だけ ACU を課金する（キャッシュのヒット率と同じ近似。estimator の `managed-db` に `capacityUnits`・`pauseAfterIdleSeconds`）。
  記事コミュニティ・受託ともに常に誰かが見ているので、**ほぼ止まらない**（動いている割合 0.9 を超える）。再開の待ち（約 15 秒）は止まる時間がほぼ無いので速さに入れない（前提の文で出す）。
- **追記（D-90・2026-11-02）: 時間帯で数える**。Workload に時間帯の形（D-89 の `hourlyProfile`）があれば、区間ごとに `1 − e^(−λ_b × (T + 処理の時間))` で動いている割合を出して積む
  （区間の頭は直前の時間帯の到着も数える。式は prd/04 §3.5.1）。形が無ければ上の `λT / (1 + λT)` のまま。T の既定は公式で再確認した（「The minimum interval that you can set is 300 seconds (five minutes). That's the default」・2026-11-02 取得）。
  受託は 0〜5 時に閲覧が無く休日は 1/8 なので、月 30 万 PV で動いている割合は 0.99 → 0.71。記事は深夜も少し見られていて 0.986 → 1.000（止まらない）。
  再開を待つ件数は DB に届く件数の 0.01% 未満（夜に止まった DB を朝の 1 件目が起こすだけ）で、速さには入れない。
  基準プレイ（何もしない・シード 1〜20・SPA）: 受託 × Amplify の 0 ACU $76.1 → $55.3・OpenNext × Next.js $73.7 → $52.9（0.5 ACU は $76.5 で不変）。記事 × Amplify の 0 ACU $87.5 → $88.1（0.5 ACU と同じ）。達成数はすべて 0/20 のまま（0 ACU でも月 $50 台）。
- DSQL は estimator の新しい種類 `processing-db`（DB に届く 1 件 = 0.14 DPU。料金ページの例からの**仮定**）。DPU の単価・無料枠は公式の値。

基準プレイ（何もしない・シード 1〜20・ほかの部品は既定（ISR・縮める・前段なし））:

| シナリオ | フレームワーク | DynamoDB | RDS | Aurora（0.5 ACU） | Aurora（0 ACU まで） | DSQL |
|---|---|---|---|---|---|---|
| 記事コミュニティ | Next.js | 10/20・$671 | 0/20・$885 | 0/20・$1,543 | 0/20・$1,537 | 10/20・$684 |
| 記事コミュニティ | SPA | 19/20・$197 | 8/20・$412 | 0/20・$1,070 | 0/20・$1,063 | 19/20・$207 |
| 受託 | Next.js | 20/20・$180 | 0/20・$388 | 0/20・$1,048 | 0/20・$1,043 | 20/20・$189 |
| 受託 | SPA | 20/20・$50 | 20/20・$258 | 0/20・$918 | 0/20・$913 | 20/20・$59 |

（合格数・12 か月の費用の中央値。未達の理由はすべて所持金）

- **Aurora Serverless v2 は AWS を有利にしない**（ユーザーの見立てどおり）。最小 0.5 ACU × $0.20 で月約 $73 の固定費になり、12 か月で約 $870 増える。0 ACU まで縮めても止まらないので、差は $5 前後しか縮まない。
- DSQL は DynamoDB とほぼ同じ（無料の 10 万 DPU の後は月数ドル）。ただし DPU の量は仮定に強く依る（1 件 0.14 DPU）。RDB を使えるが制約がある、という前提の文で選び分ける形になる。

### 9.3 Amplify の画像の最適化の課金（2026-11-01・D-51 の追記）

「Next.js の画像の最適化は SSR の compute で動き、compute のリクエストと GB 時間で課金されるはず」という見立てを公式で確かめた。

| 確かめたこと | 事実 | 出典 |
|---|---|---|
| 料金表 | SSR の行はリクエスト数（$0.30 / 100 万）と時間（$0.20 / GB 時間）だけ。画像の最適化の行も、SSR に含むという記述も無い | [Amplify の料金](https://aws.amazon.com/amplify/pricing/)・Price List API（AWSAmplify） |
| 仕組み | デプロイの仕様は **Compute とは別の基本の仕組み（primitive）として Image optimization を挙げる**（「Provides frameworks with a service to optimize images at runtime」）。経路の行き先も `Compute` と `ImageOptimization` で別 | [デプロイの仕様](https://docs.aws.amazon.com/amplify/latest/userguide/ssr-deployment-specification.html) |
| Next.js の対応 | 画像の最適化に対応・Sharp は Amplify が入れる・出力は 4.3 MB まで。課金の記述は無い | [Amplify の Next.js の対応](https://docs.aws.amazon.com/amplify/latest/userguide/ssr-amplify-support.html) |

- **compute のリクエストと GB 時間として数える根拠は見つからなかった**（公式は別の仕組みとして書いている）。そのため推測で compute に載せず、**料金未取得のまま**にした。
- 誤解を減らすため、部品の名前を「Amplify の画像の最適化（料金未取得）」にし、ⓘ の説明の先頭に「⚠ 料金未取得（この部品を選ぶと費用は下限）」、短い説明に「変換の料金は未取得で、費用は下限」を入れた。月の明細には前から「（料金未取得 N 件。費用は下限）」が出ている。
- 基準プレイの数字は変わらない（§9.1・§9.2 の Amplify の最適化の行に「下限」と注記した）。確かめ方: 実際の請求で、画像の最適化が別の行で来るか、SSR のリクエスト・時間に含まれるかを見る。

## 12. CloudFront の定額のプラン（2026-11-01・D-61）

ユーザーの方針（より現実的なコスト感・費用を抑える複雑な構成も可能にしたい）を受けて、AX-07（定額のプランは挙動を確かめるまで入れない）を改め、超えたときの挙動を公式で確かめて入れた。

確かめた事実（2026-11-01 取得）:

| 項目 | 事実 | 出典 |
|---|---|---|
| プランと込みの量（1 distribution あたり月額） | Free $0（100 万リクエスト・100 GB）/ Pro $15（1,000 万・50 TB）/ Business $200（1 億 2,500 万・50 TB）/ Premium $1,000（5 億・50 TB） | [CloudFront の料金](https://aws.amazon.com/cloudfront/pricing/)・[定額のプランの文書](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/flat-rate-pricing-plan.html) |
| 込みのもの | WAF・DDoS の保護・Route 53・TLS 証明書・CloudFront Functions（サーバーレスのエッジの計算）・ログの取り込み・S3 Standard の保存のクレジット。Lambda@Edge は従量 | 同上 |
| 超えたとき | 「you will not incur overage charges, regardless of how much you exceed your allowance」。最初の急増は込みの 3 倍までその月に影響しない。超えた状態は 2〜3 か月以上で評価。続けて大きく超えると、より少ない・遠い拠点から配るなど性能が調整されうる（超えた量に比例）。止めるとは書かれていない | [定額のプランの文書](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/flat-rate-pricing-plan.html)・[紹介のブログ](https://aws.amazon.com/blogs/networking-and-content-delivery/introducing-flat-rate-pricing-plans-with-no-overages) |
| 制約 | 1 プラン = 1 distribution。Free は 1 アカウントで 3 つまで。他の割引と併用できない。オリジンの例は S3・ALB・API Gateway（AWS のオリジンからの転送は無料のまま） | 同上 |
| 未確認 | Amplify・Lambda の関数 URL をオリジンにできるか。東京での違い | — |

入れた形:

- 部品のスロット「CDN の料金のプラン」（`cdnPlan`。AWS の Next.js・SPA の両方）: 従量（常時無料つき・既定）/ 定額 Free / Pro / Business。ゲーム中の切り替えは手間 1（設定の変更に近い。仮定）。Premium は部品に出していない（規模に合わない）。
  → 2026-11-03（D-110）: Premium（月 $1,000・5 億リクエスト・50 TB）を料金データ（`cloudfront-flat-premium`）にだけ足した（§24.2）。部品の選択肢・基準プレイは不変。
  AWS の構成の CloudFront（SPA の配信・画像の S3 + CloudFront・Amplify の前段）を **1 つの distribution にまとめる**とみなし、選んだプランで数える（基本料は 1 回）。
- 料金データ: 定額のプランは基本料 + 込みの量のプール（リクエスト・転送）。超えたときの挙動に新しい種類 `adjust`（請求は増えず止まりもしないが、続くと性能が調整されうる）を足し、前提の効き方も `adjust` で出す。S3 の保存のクレジットは数えていない（費用は高めの側）。
- 性能の調整（**ゲーム上の仮定**。`FLAT_PLAN_ADJUST`）: 込みの **3 倍を超えた月**、または **2 か月続けて超えた月**に、速さを 1 段下げる。収益の直接の減り（遅延の `throttle` のような損）は入れない。月の報告と速さの理由に「配信の性能が調整された」を出す。
- Amplify の前段に定額を使うと、前提の文に「Amplify をオリジンにする構成は公式に未確認」を出す（選べなくはしない）。

基準プレイ（何もしない・シード 1〜20・画像は既定の「投稿のときに縮める」）:

| シナリオ | 構成 | 従量 | 定額 Free | 定額 Pro |
|---|---|---|---|---|
| 記事コミュニティ | Next.js・前段 CF（静的と画像） | 10/20・$623 | 0/20・$141（満足度 0.79） | **20/20・$381** |
| 〃 | Next.js・前段 CF（ISR も） | 8/20・$518 | 0/20・$127（0.74） | 20/20・$361 |
| 〃 | SPA | 19/20・$197 | 0/20・$28（0.79） | 20/20・$218 |
| 受託 | Next.js・前段 CF（静的と画像 / ISR も） | 20/20・$154 | 0/20・$133（0.71） | 16/20・$334 |
| 〃 | SPA | 20/20・$50 | 0/20・$44（0.71） | 20/20・$230 |

（合格数・12 か月の費用の中央値）

- **記事コミュニティでは定額 Pro が全シードで合格**する（Next.js の前段の CloudFront で、従量の 1 TB・1,000 万を超えた分が込みに入る）。公式どおりの結果として受け入れる（目標と単価は後でまとめて決め直す）。
- 定額 Free は安いが込み（100 万・100 GB）を最初から大きく超え、2 か月目から速さが下がり続けて満足度で落ちる。受託でも同じ。
- 受託のように小さな規模では、Pro の $15 × 12 が従量の常時無料より高くつく（従量のほうが安い）。規模によって最適が入れ替わる例になる。

## 13. AWS の 2 つ目の構成: OpenNext（2026-11-01・D-63）

> 今は隠している（D-100）。計算とテストは残す。

AX-02 で Amplify を選んだときの対案（§1.1 の OpenNext）を、2 つ目の AWS の構成として足した。ユーザーの方針「より現実的なコスト感・費用を抑える複雑な構成も可能にしたい」による。

確かめた事実（2026-11-01 取得）:

| 項目 | 事実 | 出典 |
|---|---|---|
| 対象 | OpenNext の AWS 向けは V3。「aims to support all Next.js 15 features」。ISR・ミドルウェア・画像の最適化・`after` などを挙げる | [opennext.js.org/aws](https://opennext.js.org/aws) |
| 部品 | サーバーの関数（SSR・ISR・SSG・API）・画像の最適化の関数・再検証の待ち行列（FIFO）と関数・タグの表・ウォーマー。インフラは作らない（SST などで組む） | [architecture](https://opennext.js.org/aws/inner_workings/architecture) |
| 既定の置き場 | 「By default, OpenNext uses S3 as the default incremental cache」「DynamoDB …（タグ）」「SQS as the default revalidation queue」。再検証の関数が HEAD でサーバーの関数を呼んで作り直す | [server（node）](https://opennext.js.org/aws/inner_workings/components/server/node) |
| オンデマンドの再検証 | S3 の ISR のキャッシュは更新されるが、CloudFront のキャッシュは別に無効化が要る（自動の無効化は既定で無効）。`revalidateTag` はタグの表で対象のパスを引く | [caching](https://opennext.js.org/aws/inner_workings/caching)・[自動の CDN の無効化](https://opennext.js.org/aws/config/overrides/automatic_cdn_invalidation) |
| 画像の最適化 | `/_next/image` で受け、既定では S3 の API で原本を読む | [image optimization](https://opennext.js.org/aws/inner_workings/components/image_optimization) |
| 入口 | 既定のラッパーは AWS Lambda、既定の変換は API Gateway v2 の形式。どの入口（関数 URL・API Gateway）を作るかは組む道具しだい（文書では確定しない） | [components overview](https://opennext.js.org/aws/inner_workings/components/overview) |
| SQS（東京） | FIFO $0.50 / 100 万リクエスト（標準 $0.40）。毎月 100 万リクエストは無料（全リージョンの合計）。64 KB ごとに 1 リクエスト | Price List API（AWSQueueService・2026-09-11）・[SQS の料金](https://aws.amazon.com/sqs/pricing/) |
| CloudFront の無効化 | 月 1,000 パスまで $0・以降 1 パス $0.005。上限はアカウントのすべての distribution の合計。ワイルドカード（`/images/*`）・タグ 1 つは 1 パス。1 回の要求にまとめても 1 パスずつ数える（D-66） | Price List API（AmazonCloudFront）・[無効化の料金](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/PayingForInvalidation.html) |
| 関数 URL | 料金表に専用の行が無い（追加の料金が無いとは明記されていない） | Price List API（AWSLambda）・[関数 URL](https://docs.aws.amazon.com/lambda/latest/dg/urls-configuration.html) |

入れた形:

- 事業者（Platform）`aws-opennext`・構成 `aws-opennext`「AWS（OpenNext・自分で組む）」（添字 7）。課金先は AWS の料金データをそのまま使い、SQS（FIFO）だけ足した。Amplify の構成の id・経路は変えていない。Amplify との行き来はプラン変更でなく乗り換え。
- 経路（Next.js）: 1 つの CloudFront → サーバーの Lambda（関数 URL を入口とみなす）→ DB。ISR のページは CloudFront が期間でキャッシュし、外れると関数が S3 のキャッシュと DynamoDB のタグを読む。再生成は SQS（1 件 = 送信・受信・削除の 3 リクエスト。仮定）→ サーバーの関数（別の実行）→ DB・S3 に書く・タグを書く。**オンデマンドの再検証に対応**（`onDemandIsr: ok`。即時反映の提案を受けられる）。
- 部品: ISR（S3 + タグ + SQS / キャッシュしない）・画像（OpenNext の画像の最適化 = Lambda / 最適化しない / 投稿のときに縮める）・DB（Amplify と同じ 5 つ）・CDN の料金のプラン（従量 / 定額。D-61）・ファイル S3。SPA では OpenNext を使わず、AWS の SPA と同じ形。
- 仮定: 関数のメモリ 1 GB・画像の変換 1 回 150 ms（VPS の `imageTransformCpuMs` と同じ）・CloudFront の外れた分ごとに変換・タグの読み書きは 1 回 1 単位・関数 URL と Lambda → CloudFront の転送に追加の料金なし（AWS のオリジンからの取得は無料の扱い）。
- 数えていないもの（D-66 で更新。§13.1）: ウォーマー（既定で無効）・デプロイのときの無効化（SST は既定で全体 `/*` を 1 パス）・SQS を Lambda が待つ空の受信・S3 の fetch のキャッシュ。
  D-63 で残した CloudFront の無効化・再検証の関数・S3 のキャッシュの保存量は §13.1 で数えた。
- レビューの指摘で直したもの: 画像の最適化の関数は外れた分ごとに S3 の原本を読む（GET を数える。OCL-A575F009）。AVIF は変換 1 回の時間を 1.5 倍にする（Workload の `images.transformWorkFactor`。OCL-ECDEF8A1）。
- 「画像だけ Cloudflare」（D-52 の `cf-images`・`cf-resize`）を OpenNext にも許した（`CROSS_PAIRS`）。画像の関数と S3 を外し、投稿はサーバーの関数が受けて R2 に書く（Lambda → インターネットの転送で数える）。CloudFront はページと静的に残る。
- **維持の手間 1 / 月**（ゲーム上の仮定。デプロイの仕組み・依存の更新・インフラの定義の管理。VPS の 3 より小さい）。手間のバーに「維持 1」と出る（自前の障害の確率は出さない）。

基準プレイ（何もしない・シード 1〜20・合格数・12 か月の費用の中央値）:

| シナリオ | 構成 | 従量 | 定額 Pro |
|---|---|---|---|
| 記事コミュニティ | Amplify・既定 | 10/20・$671 | 17/20・$579 |
| 〃 | Amplify・前段 CF（静的と画像） | 10/20・$623 | 20/20・$381 |
| 〃 | OpenNext・既定（画像を縮める） | 18/20・$475 | 20/20・$237 |
| 〃 | OpenNext・画像の最適化（Lambda） | **20/20・$74** | 20/20・$241 |
| 〃 | OpenNext・画像だけ Cloudflare（R2 + Images。D-52） | 20/20・$170 | 20/20・$350 |
| 受託 | Amplify・既定 | 20/20・$180 | 8/20・$360 |
| 〃 | Amplify・前段 CF（静的と画像） | 20/20・$154 | 16/20・$334 |
| 〃 | OpenNext・既定 / 画像の最適化 | 20/20・$22 | 20/20・$202 |

- OpenNext は Amplify より大幅に安い（Amplify の配信 $0.15/GB と SSR の計算が無く、CloudFront の常時無料と Lambda の無料枠に収まる）。代わりに毎月の維持の手間 1 がかかり、機能開発に回せる手間が減る。
- OpenNext で画像を Lambda で最適化すると、縮めて置く（1 枚 400 KB）より配信が小さく、記事コミュニティでも CloudFront の常時無料（1 TB）にほぼ収まる。
- 受託のような小さな規模では、定額 Pro の $15 × 12 が従量の無料枠より高い。
- 即時反映の提案: OpenNext は満たせる（Amplify は満たせない）。

### 13.1 OpenNext の運用の費用を足す（2026-11-01・D-66）

ユーザーの方針「より現実的な Web アプリケーション運用のコスト感」に沿って、§13 で数えていなかったものを公式で確かめて足した。

確かめた事実（2026-11-01 取得）:

| 項目 | 事実 | 出典 |
|---|---|---|
| 自動の CDN の無効化 | 「Not enabled by default」（既定は何もしない）。「used by OpenNext when routes have been On-Demand revalidated」（`revalidatePath`・`revalidateTag`・`res.revalidate()`）。時間の ISR では呼ばない。CloudFront の実装はルートごとに「the route itself and its data route」の 2 パスを送る。タグの再検証は多くの要求を起こしうる | [automatic_cdn_invalidation](https://opennext.js.org/aws/config/overrides/automatic_cdn_invalidation) |
| 定額のプランの無効化 | 機能の表に「Fast cache invalidations」が全段（Free〜Premium）で挙がる。プランが覆う費用は「Your CloudFront distribution」など。無効化を別に請求するとは書かれていない → **込みと読む（解釈）**。タグでの無効化は Pro 以上 | [定額のプランの文書](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/flat-rate-pricing-plan.html) |
| 再検証の関数 | 「polls the queue for messages and sends a HEAD request to the specified route」。SST は FIFO の SQS を作り、関数を購読させる（タイムアウト 30 秒・1 回に最大 5 件） | [architecture](https://opennext.js.org/aws/inner_workings/architecture)・[SST の Nextjs](https://sst.dev/docs/component/aws/nextjs/) |
| ウォーマー | 「Warming is optional」。5 分ごとに起動。SST の `warm` は既定 0（温めない） | [warming（V2）](https://opennext.js.org/aws/v2/inner_workings/warming)・[SST の Nextjs](https://sst.dev/docs/component/aws/nextjs/) |
| S3 のキャッシュ | ページごとに、ビルドのときの `html` と `json` または `rsc` を「merged into a single `.cache` file」 | [architecture](https://opennext.js.org/aws/inner_workings/architecture) |

入れた形:

- **CloudFront の無効化**: オンデマンドの再検証で ISR のページを CloudFront にキャッシュする形（ISR の部品が既定）では、自動の無効化を有効にしたものとみなす（即時反映には要る）。
  月のパス = 内容の更新 × 1 回の更新で再検証するページ **2**（記事と一覧。ゲーム上の仮定 `ON_DEMAND_PAGES_PER_UPDATE`）× 1 ページ **2 パス**（公式）。
  従量は月 1,000 パスまで無料・以降 $0.005。定額のプランは込み（$0。解釈）。時間の再検証・ISR をキャッシュしない部品では 0。
- **再検証の関数**: 再生成ごとに 1 回起動し、サーバーの関数の再生成が終わるまで待つ（壁時計時間は再生成と同じ・メモリ 1 GB。仮定）。経路は SQS → 再検証の関数 → サーバーの関数。
- **S3 のキャッシュの保存量**: ISR のページ数 × ページの応答の大きさ × 2（HTML と RSC。倍率は仮定）。記事コミュニティで約 0.24 GB（月 $0.006）。
  → D-212（2026-11-11）で × 1 に直した。ページの応答の大きさが App Router の RSC の埋め込みの分（`documentKBFactor` 2.5）を含むようになり、× 2 のままだと RSC を二重に数えるため。応答は圧縮後（D-211）で、記事コミュニティで約 0.05 GB（月 $0.001。S3 の .cache は圧縮しない形なので少なめに数えている。差は月 $0.01 未満）。
- **ウォーマー**: 既定で無効なので数えない（0）。参考に 1 インスタンスを温めると、5 分ごと × 730 時間 = 月 8,760 回のウォーマーと 8,760 回のサーバーの関数の起動（公式の試算の 100 ms・1 GB で 876 GB 秒）。Lambda の常時無料（100 万リクエスト・40 万 GB 秒）に収まる。

規模の目安（D-70 で更新の回数を改めた後）: 記事コミュニティの 1 か月目（30 万 PV）で更新 300 回 → 1,200 パス → **約 $1 / 月**（従量）。12 か月目（約 240 万 PV）は約 9,700 パス・約 $43 / 月。
（D-66 の時点は、コメントも記事のページを作り直す仮定で更新 1.5 万回 → 6 万パス → $295 / 月・12 か月目は約 $2,400 / 月。下の表と箇条はその時点の値。）

基準プレイ（何もしない・シード 1〜20・合格数・12 か月の費用の中央値。前 → 後）:

| シナリオ | 画像 | 再検証 | 従量 | 定額 Pro |
|---|---|---|---|---|
| 記事コミュニティ | 縮める | 5 分 | 18/20・$442 → 17/20・$444 | 20/20・$236 → $237 |
| 〃 | 最適化（Lambda） | 5 分 | 20/20・$70 → $72 | 20/20・$240 → $241 |
| 〃 | 縮める | オンデマンド | 19/20・$405 → **0/20**（$296） | 20/20・$200 → $200 |
| 〃 | 最適化（Lambda） | オンデマンド | 20/20・$34 → **0/20**（$296） | 20/20・$203 → $204 |
| 受託 | 縮める / 最適化 | 5 分 | 20/20・$22 → $22 | 20/20・$202 → $202 |

（受託はオンデマンドを選べない。0/20 は 1 か月目の無効化 $295 で所持金が尽きて終わる。12 か月の費用はそこまでの額）

- D-70 の後（記事のページを作り直すのは記事の投稿・編集だけ）: オンデマンド × 従量は（費用は中央値）、縮めるで **0/20 → 10/20**（$558）、最適化（Lambda）で **0/20 → 20/20**（$184）。
  無効化は月 $1（1 か月目）〜 $43（12 か月目）で、5 分の再検証（17/20・$444、20/20・$72）より高い。定額 Pro はどちらも 20/20 のまま（$197・$200）。
- （D-66 の時点）**オンデマンドの再検証 × 従量は、記事コミュニティでは 1 か月目で破綻する。** 1 回の更新（コメントも含む）ごとに 4 パス・$0.02 かかるため。公式の文書も「Use it only if you understand the costs」と注意している。
  避け方はゲームの中にある: 定額のプラン（無効化が込み）・ISR をキャッシュしない部品（毎回 SSR。オンデマンドでも 20/20・$29）・時間の再検証。即時反映の提案を受けると、OpenNext でも費用の判断が要る。
  選ぶ前に分かるように、再検証の設定の「オンデマンド」に今月の規模での無効化の見込み（パスと金額。定額は込み）を出す。負けたときの次のプレイへのヒントも、無効化が主因なら定額・時間の再検証・まとめる方向を出す。
- 5 分の再検証は再検証の関数の GB 秒の分だけ増える（数ドル）。縮める・従量の 18 → 17/20 は、ぎりぎりのシード 1 つが所持金の目標に届かなくなったもの。
- 数えていないもの: ウォーマー（既定で無効）・デプロイのときの全体の無効化（1 回 1 パス）・SQS を Lambda が待つ空の受信（未確認）・fetch のキャッシュ・タグの表の保存量。

#### 無効化のまとめ方（2026-11-02・D-79）

ユーザーの方針「費用を抑えるより複雑な構成も可能にしたい」で、D-66 の未決（ワイルドカード・タグの無効化を部品にするか）を決めた。

確かめた事実（2026-11-02 取得）:

| 項目 | 事実 | 出典 |
|---|---|---|
| ワイルドカードの課金 | 「A path that includes the `*` wildcard counts as one path even if it causes CloudFront to invalidate thousands of files」。`/*` も 1 パス。1 回の要求にまとめても 1 パスずつ数える | [無効化の料金](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/PayingForInvalidation.html) |
| ワイルドカードの書き方 | `*` はパスの最後だけ。`/directory-path*` はそのディレクトリ自身と配下のすべて。クエリ文字列の違いも `*` で消せる | [無効化のパス](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/invalidation-specifying-objects.html) |
| タグの無効化（CloudFront） | 対応している。distribution に `CacheTagConfig`（タグを返す応答ヘッダーの名前）を設定し、オリジンが応答にタグを付け、`#タグ` で無効化する。1 オブジェクトのタグは 50 まで・タグにワイルドカードは使えない。課金はパスと同じ（タグ 1 つ = 1 パス・同じ月 1,000 の無料枠） | [タグの無効化](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/invalidation-by-tags.html)・[注意点](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/invalidation-specifying-tags.html)・[無効化の料金](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/PayingForInvalidation.html) |
| タグの無効化（定額のプラン） | 機能の表で「Invalidations by cache tag」は Pro・Business・Premium（Free には無い） | [定額のプランの文書](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/flat-rate-pricing-plan.html) |
| 無効化の上限 | パスとタグで毎秒 150・ワイルドカードは毎秒 1。1 回のワイルドカード・タグが消すファイルの数に上限は無い | [クォータ](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/cloudfront-limits.html) |
| OpenNext の自動の無効化 | 選べるのは Dummy（既定・何もしない）と CloudFront だけで、パスの指定・まとめ方の設定は無い。CloudFront の実装は、App Router のルートごとに `/<path>` と `/<path>?_rsc=*` の 2 パスを 1 回の要求で送る（ソース）。自作の実装を書くときの参考としてソースを示している | [automatic_cdn_invalidation](https://opennext.js.org/aws/config/overrides/automatic_cdn_invalidation)・[cloudfront.ts](https://github.com/opennextjs/opennextjs-aws/blob/main/packages/open-next/src/overrides/cdnInvalidation/cloudfront.ts) |
| OpenNext とワイルドカード | caching の文書が「if multiple paths require invalidation, it is more economical to invalidate a wildcard path」と書き、`/page/*` が関係ない `page/d` も消す例を挙げる | [caching](https://opennext.js.org/aws/inner_workings/caching) |
| OpenNext とタグ | 2026-10-30 に CDN の無効化の handler へ任意の `invalidateTags` が足された（PR #1308。目的は Cloudflare のアダプター）。CloudFront の実装はパスだけで、応答に CloudFront のタグのヘッダーを付ける仕組みも文書に無い | [PR #1308](https://github.com/opennextjs/opennextjs-aws/pull/1308)・[issue #986](https://github.com/opennextjs/opennextjs-aws/issues/986) |

入れた形:

- 部品のスロット「CDN の無効化のまとめ方」（`cdnInvalidation`。OpenNext × Next.js だけ）: **ページごと**（既定・OpenNext の CloudFront の実装。D-66 のまま）/ **ワイルドカードでまとめる**（自作の無効化の処理）。差し替えの手間 1（override を書く・戻す。仮定）。
  ISR をキャッシュしない部品では効かないので出さない。受託（オンデマンドを選べない）では出さない。
- ワイルドカード: 1 回の内容の更新で **1 パス**（`/articles*` で記事・一覧・RSC のデータをまとめて消す。記事を `/articles/<slug>`、一覧を `/articles` に置く URL の構成は**ゲーム上の仮定**）。
  代わりに、更新のたびに記事のページ全部が CloudFront から消える。エンジンは、ページあたり 更新 U × 閲覧 / (U + ページあたりの閲覧) を CDN の外れとみなす（`cdnFlushMissFlow`。D-56 の最大寿命の分も足す）。
  外れた閲覧はサーバーの関数が S3 の ISR のキャッシュから返す（関数・S3 の GET・タグの読み取りが増える）。**S3 の ISR のキャッシュは消えないので再生成は増えない**（OpenNext は CloudFront と ISR のキャッシュが別。D-66）。
  記事コミュニティの記事のページの CDN のヒット率は、1 か月目（30 万 PV・更新 300）で 75% → 0%、240 万 PV・更新 2,400 で 96% → 19%。
- **タグの無効化は入れない**。CloudFront は対応しているが、OpenNext の CloudFront の実装はパスだけで、応答にタグのヘッダーを付ける方法も公式に無い（自作の範囲が広く、確かめられない）。OpenNext が CloudFront のタグに対応したら部品に足す。
- 選ぶ前の見込み: 再検証の設定の「オンデマンド」の見込み（D-66）に、ページごとの従量なら「ワイルドカードでまとめると 約 N パス・約 $X（代わりに更新していないページの CDN のキャッシュも消える）」を添える。まとめているときは「ワイルドカードでまとめた分」と出す。
  負けたときのヒントは「部品『CDN の無効化のまとめ方』でワイルドカードにまとめる」を出す（タグは消した）。
- 説明文（COMPONENT_FLAVOR）: ページごと「更新したページだけを消すので、ほかのページは CDN から返り続ける。設定は要らない」、ワイルドカード「まとめて消すので、無効化の数が更新するページの数に比例しない。処理は自分で書く」。

基準プレイ（記事コミュニティ・OpenNext・オンデマンド・CDN 従量・何もしない・シード 1〜20。合格数・12 か月の費用の平均 / 中央値・1 プレイの無効化の平均）:

| 更新の回数 | 画像 | ページごと（既定） | ワイルドカード |
|---|---|---|---|
| D-70（記事の投稿・編集だけ。0.01） | 縮める | 10/20・$553 / $558・4.3 万パス $154 | **18/20**・$412 / $416・6,000 パス $11 |
| 〃 | 最適化（Lambda） | 20/20・$203 / $184・4.3 万パス $154 | 20/20・**$63 / $45**・6,000 パス $11 |
| コメントも作り直す（0.5） | 縮める | 0/20・$296（1 か月目に尽きる） | 0/20・$871 / $634（途中で尽きる）・16 万パス $781 |
| 〃 | 最適化（Lambda） | 0/20・$296（1 か月目に尽きる） | 0/20・$949 / $611・19 万パス $929 |

- 関数・S3・タグの読み取りの増えは 1 プレイで $4〜5 → $8 程度（Lambda の常時無料の中が多い）。CDN のヒット率の低下は費用ではほぼ効かない（速さ・満足度には効かせていない）。
- ワイルドカードはオンデマンドを時間の再検証（5 分: 縮める 17/20・$440、最適化 20/20・$92 / $72）より安くする。
- コメントも作り直す作りでは、パスは 4 分の 1 になるが更新（1 か月目 1.5 万回）ごとに 1 パスなので、1 か月目は越えても PV とともに増えて途中で尽きる。時間で間引く（数分ごとに `/*` を 1 回）などの作りは入れていない。
- CF Paid × Next.js（5 分・目標の根拠）は 20/20・$183 で不変。ページごとの値も D-70 と同じ（既定は変えていない）。

## 14. Netlify（2026-11-02・D-71）

> 今は隠している（D-100）。計算とテストは残す。

ユーザーの方針「より現実的なコスト感・費用を抑える複雑な構成も可能にしたい」「見積対象を作者のスタックに寄せない」に沿って、
Astro の公式アダプターの 1 つで、Next.js（OpenNext のアダプター）にも使われる代表的なホスティングとして Netlify を 5 つ目の事業者（`platform: 'netlify'`）に足した。
料金は `providers/netlify.ts`、構成は `stacks/netlify.ts`（SPA・Astro の形もここで組む）。

### 14.1 確かめた公式の事実（2026-11-02 取得）

| 項目 | 事実 | 出典 |
|---|---|---|
| プラン | Free $0（月 300 クレジット）・Personal $9 / 月（1,000）・Pro $20 / 月・メンバー無制限（3,000。上の段 5,000〜20,000 は価格未取得）・Enterprise は個別。SLA（99.99%）は Enterprise だけ | [pricing](https://www.netlify.com/pricing/)・[credit-based-pricing-plans](https://docs.netlify.com/manage/accounts-and-billing/billing/billing-for-credit-based-plans/credit-based-pricing-plans/) |
| クレジット制への移行 | 「Starting on September 4, 2025, all new Netlify accounts will use the new credit-based pricing plans」。旧来のプラン（Starter・Pro $19 / メンバーなど）は既存のアカウントだけ | [legacy-pricing-plans](https://docs.netlify.com/manage/accounts-and-billing/billing/billing-for-legacy-plans/legacy-pricing-plans/) |
| 消費の単価 | 本番のデプロイ 15 / 回（プレビュー・ブランチは 0、ビルドの時間は数えない）・計算 10 / GB 時間・転送 20 / GB・Web requests 2 / 1 万・フォーム無料・AI 180 / USD | [how-credits-work](https://docs.netlify.com/manage/accounts-and-billing/billing/billing-for-credit-based-plans/how-credits-work/)（2026-08-12 更新） |
| 使い切ったとき | 「all of your web projects (sites/apps) are paused」（Site not available）。Free は hard limit で買えない。自動の補充は Personal 500 クレジット $5・Pro 1,500 クレジット $10、**既定は無効**（Team Owner が有効にする）。買った束は繰り越す。月のクレジットは繰り越さない（Pro の 5,000 以上は 1 か月） | 同上 |
| 関数 | GB 時間 = 実行時間の合計 × メモリ（既定 1 GB。増やせるのはクレジット制の Pro・Enterprise）。同期 60 秒。既定のリージョンは米国東部（cmh）、替えられるのは Pro・Enterprise | [usage-and-billing](https://docs.netlify.com/build/functions/usage-and-billing/)・[configuration](https://docs.netlify.com/build/functions/configuration/)・[optional-configuration](https://docs.netlify.com/build/functions/optional-configuration/) |
| 関数の応答のキャッシュ | 既定はキャッシュしない。`Netlify-CDN-Cache-Control` でキャッシュし、`durable` で拠点をまたいで使い回す。タグで数秒のうちに消せる（同じタグは 5 秒に 2 回） | [caching-overview](https://docs.netlify.com/build/caching/caching-overview/)（2026-10-10 更新） |
| Next.js | OpenNext のアダプターで設定なし（13.5 以降）。ISR は時間・オンデマンド（パス・タグ）とも「Full Support」。SSR・ISR・Route Handler・Server Actions は Functions、ミドルウェアは Edge Functions。next/image は Image CDN | [next-js/overview](https://docs.netlify.com/frameworks/next-js/overview/) |
| Astro | `@astrojs/netlify`。リクエストのたびに描くページは Functions、画像は既定で Image CDN、`cacheOnDemandPages` で描いたページをキャッシュできる | [@astrojs/netlify](https://docs.astro.build/en/guides/integrations-guide/netlify/)・[Netlify の Astro](https://docs.netlify.com/build/frameworks/framework-setup-guides/astro/) |
| Image CDN | 閲覧のときに変換して拠点にキャッシュ。クレジットの表に変換の項目は無く、画像の配信は転送の内訳「Image serving」 | [image-cdn](https://docs.netlify.com/build/image-cdn/overview/)・how-credits-work |
| Blobs | 自分のサイト（関数・Edge Functions）からだけ使える。文書に料金の記載なし。Netlify の比較の記事は「draws from your account's monthly credit pool」・単価は公開しないと書く | [netlify-blobs](https://docs.netlify.com/build/data-and-storage/netlify-blobs/)・[Blobs vs Vercel Blob](https://www.netlify.com/knowledge-base/netlify-blobs-vs-vercel-blob/) |

### 14.2 入れた形

- **クレジットを金額に直す**（解釈。`providers/netlify.ts` の interpretation）: メーターの単価 = 消費のクレジット × 補充の 1 クレジットの金額（Pro $10/1,500・Personal $5/500）、月のクレジット = 込みのクレジット × 同じ金額（Pro $20・Personal $10）の金額のクレジット（prd/03 §7）。
  - Personal・Pro は**自動の補充を有効にして運営する前提**（既定は無効だが、商用のサイトを毎月止める設定のまま続けるとは読まない）。束の余りは繰り越すので、長い目では使った分 × 単価とみる。
  - Free は補充が無く止まる。金額は使用率の判定のための換算（Personal の単価）で、請求は 0。estimator のクレジットに **`onExhausted: 'block'`** を足し、使い切ると前提が block（サービスが止まる）になるようにした（prd/03 §7）。
- **資源**: Web requests = CDN のノードのリクエスト（関数へのリクエストも CDN で数え、関数のノードでは数えない。画像の投稿はリクエストだけを数えるノード `upload` で数え、投稿の大きさは転送に入れない。OCL-0FA096BD）、転送 = CDN の転送、計算 = 関数の GB 時間（壁時計時間 × 1 GB。DB を待つ時間も含む）、本番のデプロイ = 新しい資源 `deploys`（`ci-build` のビルドし直しの回数。Astro の記事の更新）。コードのデプロイは他の事業者と同じく数えない。
- **構成**: Netlify Free + Supabase Free・Netlify Personal + Supabase Free・Netlify Pro + Supabase Pro（STACK_DEFS の 8〜10。添字は既存の後ろ）。DB は Netlify の外（既定は Supabase。推奨案の最小）。
- **部品**: ISR（CDN の期限つきのキャッシュ・オンデマンドに対応）/ キャッシュしない、画像は Image CDN（変換は無料と読む）/ 最適化しない / 投稿のときに縮める、SPA の OGP の前処理・API の応答のキャッシュ（`Netlify-CDN-Cache-Control`）、API の置き場（同居）。ファイルの置き場は Netlify Blobs（固定）。
- **事業者をまたぐ部品**（cross.ts の CROSS_PAIRS に 2 行）: 画像だけ Cloudflare（`cf-images`・`cf-resize`）、Workers の API + D1（SPA の `cf-workers`・Next.js の `cf-workers-server`・Astro の `cf-workers-astro`）。
  関数から外（R2・Worker の API）へ送るデータは、Netlify の転送の定義「sends out to the internet」に含めて**数える**（解釈。受け取る応答は数えない）。Vercel・Amplify は料金の文書に項目が無く数えない、と扱いが分かれる。
- 手間: マネージドなので維持の手間 0（Vercel と同じ）。他の事業者の部品のアカウントの手間は D-52 のまま。

### 14.3 未取得（見積に入れない・料金未取得）

| 項目 | 扱い |
|---|---|
| Netlify Blobs の単価 | 保存量を料金未取得の明細（`blobs-storage`）で残す。操作・転送は数えない（2026-11-02 に Blobs の文書・クレジットの表・料金のページを再確認。単価の記載なし） |
| Pro の上の段（5,000〜20,000 クレジット）の価格 | 扱わない（プランの文書は料金のページを指すが、料金のページにも載っていない。2026-11-02 再確認） |
| ~~Free の商用利用の可否~~ | 確かめた（D-84）: 契約の本体（[Self-Serve Subscription Agreement](https://www.netlify.com/legal/self-serve-subscription-agreement/) 2025-10 版）の §6 Free Usage Tier に商用利用を禁じる記載は無い。Free のサイトは予告なく止め・消せる・SLA なしと書かれている。利用資格は付けない（今のまま） |
| 関数の 1 回ごとの丸め・最低課金 | 書かれていない（`rounding: not-stated`） |
| Edge Functions の計算 | Web requests として数える（文書）。ミドルウェアの計算は数えていない |
| 関数から外への通信が転送に入るか | 書かれていない。数える方を採った（§14.2） |

### 14.4 基準プレイ（何もしない・シード 1〜20・合格数・12 か月の費用の平均）

| 構成 | 記事 Next.js | 記事 SPA | 記事 Astro | 受託 Next.js / SPA / Astro |
|---|---|---|---|---|
| Netlify Free | 0/20・1 か月目に止まる（クレジット） | 0/20・同じ | 0/20・同じ | 0/20・1 か月目に止まる |
| Netlify Personal | 0/20・$602（8 か月目から Supabase Free の転送で止まる） | 0/20・$534 | 0/20・$801 | 0/20・1 か月目に止まる（Supabase Free の DB の大きさ） |
| Netlify Pro | 0/20・$1,072（止まらない） | 0/20・$964 | 0/20・$1,371 | 0/20・$540（月 $45 のまま） |
| （参考）Vercel Pro | 0/20・$1,484 | 0/20・$1,286 | 0/20・$1,712 | 0/20・$557 / $542 / $557 |
| CF Paid（目標の根拠） | 20/20・$183（不変） | 20/20・$174 | 20/20・$189 | 20/20・$68 |

- Netlify Pro は Vercel Pro より 3 割ほど安い（転送 20 クレジット = $0.133/GB と Vercel の $0.15/GB、関数は GB 時間だけ）が、目標には届かない。負けの主因は Vercel と同じく転送（画像）。
- Astro は記事のビルドし直し（月 約 300 回）が本番のデプロイ 1 回 15 クレジットになり、月 約 $30 上がる（Vercel の CPU minute より高い）。ビルドの間隔を延ばす設定が効く。
- 画像だけ Cloudflare（`cf-resize`）にすると、Personal × SPA は $132・Pro × Next.js は $695 に下がる（どちらも 0/20）。
- 基準プレイの戦略（シナリオの `baselines`）には足していない（golden を変えない）。CF Paid × Next.js（目標の根拠）を含む既存の golden はすべて不変。

## 15. DB だけ Neon（2026-11-02・D-77）

ユーザーの方針「費用を抑えるより複雑な構成も可能にしたい」に沿って、AX-14 の推奨案①で入れた。Vercel・Netlify の構成は DB に Supabase（Pro は月 $25 の基本料）を組むので、
その代わりに**従量の Postgres** の Neon を DB のスロットに差せるようにした。料金は `providers/neon.ts`、組み合わせは `stacks/cross.ts`（`CROSS_PAIRS` の 2 行・`applyCrossDb`）。

### 15.1 確かめた公式の事実（2026-11-02 取得）

| 項目 | 事実 | 出典 |
|---|---|---|
| プラン | Free $0・Launch・Scale。有料のプランは「no minimum monthly fee」の従量制（$0.50 未満の請求は取り立てない）。組織のメンバーは全プランで無制限。稼働率の SLA は Scale だけ | [pricing](https://neon.com/pricing)・[plans](https://neon.com/docs/introduction/plans) |
| 計算 | CU 時間 = 大きさ × 動いている時間（「0.25 CU for 4 hours = 1 CU-hour」）。Launch $0.106・Scale $0.222 / CU 時間。1 CU ≒ 4 GB の RAM、最小は 0.25 CU。自動の拡大は Free 2 CU・Launch / Scale 16 CU まで | plans・[computes](https://neon.com/docs/manage/computes) |
| 保存 | Launch・Scale $0.35/GB 月（根のブランチは論理的なデータの大きさ）。instant restore の履歴 $0.20/GB 月（Launch は最長 7 日）。Free は 1 プロジェクト 1 GB・全体 20 GB | pricing・plans |
| 転送 | 公開の転送は Free 5 GB・Launch / Scale 500 GB / プロジェクト・月まで込み、以降 $0.09/GB（2026-12-01 に $0.10 から値下げ。D-269）。私的な転送（Scale）$0.01/GB | pricing・plans |
| Free を超えたとき | CU 時間か転送を使い切ると「compute is suspended until the next billing period」、保存の上限では保存を増やす書き込みが失敗する。データは消えない。Free の 100 CU 時間は「0.25 CU compute … for 400 hours/month」 | plans |
| 止まる仕組み | 問い合わせが 5 分無いと止まり（scale to zero）、「within a few hundred milliseconds」で再開。Free は外せず、Launch は外せ、Scale は 1 分〜常時を選べる。何もしない接続は止まるのを妨げない（idle-in-transaction は妨げる） | [scale-to-zero](https://neon.com/docs/introduction/scale-to-zero)・[compute-lifecycle](https://neon.com/docs/introduction/compute-lifecycle) |
| 接続 | serverless driver は「serverless and edge environments」から HTTP か WebSocket で問い合わせ、HTTP を既定に使う。TCP なら serverless の関数は接続のプール（PgBouncer。`max_client_conn=10000`、0.25 CU の `max_connections` は 104） | [serverless-driver](https://neon.com/docs/serverless/serverless-driver)・[connection-pooling](https://neon.com/docs/connect/connection-pooling) |
| リージョン | AWS の 8 つ（米国 3・欧州 2・シンガポール・シドニー・サンパウロ）。**東京は無い**（Azure は新規の作成不可） | [regions](https://neon.com/docs/introduction/regions) |
| Vercel | Marketplace に Neon（Vercel Native）。新しく作ると「Billing is managed through Vercel」 | [Vercel Marketplace の Neon](https://vercel.com/marketplace/neon) |

### 15.2 入れた形

- **部品**: DB のスロットに「Supabase（Postgres）」（Vercel・Netlify の既定。今までの構成と同じ）と「Neon: 従量の Postgres（閲覧が途切れると止まる）」。Neon は他の事業者の部品（`platform: 'neon'`・`hosts: ['vercel', 'netlify']`）で、`CROSS_PAIRS` に Vercel × db × Neon・Netlify × db × Neon の 2 行。Next.js・SPA・Astro のすべてで選べる。始める画面・ゲーム中の差し替え（データの移行）・見積モードに出る。
  部品の事業者の型を `ComponentProvider`（土台の事業者 + `'neon'`）に広げた（Neon は土台にならない）。
- **プラン**: 土台が無料のプラン（Vercel Hobby・Netlify Free）なら Neon Free、それ以外（Vercel Pro・Netlify Personal・Pro）は Neon Launch。Scale は組まない。
- **計算**: `managed-db` に `capacityUnits: 0.25`・`pauseAfterIdleSeconds: 300`。動いている割合は Aurora Serverless v2 の 0 ACU（D-51）と同じ式（時間帯の形があれば区間ごとに 1 − e^(−λ_b × (T + 処理の時間))、無ければ λT / (1 + λT)。D-90・prd/04 §3.5.1）。最小の 0.25 CU に固定し、自動の拡大は計算しない（解釈）。
  転送は DB の応答を Neon の公開の転送で数え、関数から送る問い合わせは Supabase のときと同じく数えない。instant restore の履歴は変更の量に依るので数えない（プランの注記）。
- **接続**: 関数から serverless driver（HTTP）で直接。接続の数の上限は付けない（Supabase の pooler 200 の制限は外れる）。
- **前提の文**: 東京が無く最寄りはシンガポール（往復の遅延は計算しない。AX-13）・serverless driver・止まる仕組み・0.25 CU の固定。
- **ノード**: Supabase のノード `db` を同じ id のまま Neon に差し替える（経路は変えない）。差し替えの途中は移す先を `db-next` として経路に載せずに足す（Supabase は常に動く分、Neon は件数が無いので止まっている）。API を他の事業者に置くと DB のノードは外れる（D-65 のまま）。構成の名前は実際の組で「Vercel Pro + Neon（Launch）」のように出す（catalog の構成の名前と、game の `stackName` のゲーム中・見積モードの構成名・比較表。始める画面の構成の一覧は STACK_DEFS の名前のまま）。Netlify Personal に Neon Launch を当てるのは、Personal が商用可で Launch に最低料金が無いため（コーディネーターの判断で確定）。
- **アカウントの手間**: D-52 の規則のまま、構成の既定（Vercel + Supabase）に無い Neon を「増えたアカウント」として数える（Supabase は消えるが既定の内なので差し引かない）。
- **税**: 日本の消費税は未確認（`JAPAN_TAX` に `unconfirmed`）。

### 15.3 基準プレイ（何もしない・シード 1〜20・達成数・12 か月の費用の平均 / 月）

| シナリオ × 構成 × フレームワーク | Supabase | Neon | Neon + 画像だけ Cloudflare（`cf-resize`） |
|---|---|---|---|
| 記事 × Vercel Pro × Next.js | 0/20・$123.6 | 0/20・$118.0 | 0/20・$74.8 |
| 記事 × Vercel Pro × SPA | 0/20・$107.2 | 0/20・$101.5 | 0/20・$53.9 |
| 記事 × Netlify Pro × Next.js | 0/20・$89.3 | 0/20・$83.7 | **7/20**・$52.3（Supabase + `cf-resize` は 0/20・$57.9） |
| 記事 × Netlify Pro × SPA | 0/20・$80.4 | 0/20・$74.7 | 0/20・$40.7 |
| 受託 × Vercel Pro × Next.js / SPA | 0/20・$46.4 / 0/20・$45.1 | 0/20・$41.8 / **7/20**・$40.2 | — |
| 受託 × Netlify Pro × Next.js / SPA | 0/20・$45.0 / 0/20・$45.0 | 0/20・$40.1 / **7/20**・$40.0 | — |
| 受託 × Netlify Personal × SPA | 0/20・止まる（Supabase Free の DB の大きさ） | **20/20**・$32.6 | — |
| CF Paid × Next.js（目標の根拠） | 記事 20/20・$15.2・受託 20/20・$5.7（不変） | | |

- 記事コミュニティは常に誰かが見ているので Neon はほとんど止まらず（0.25 CU × 730 時間 ≒ $19.4 / 月）、Supabase Pro の $25 との差は月 $5〜6。単独では届かない（§3.4 の見込みどおり）が、画像だけ Cloudflare と重ねると Netlify Pro × Next.js で 7/20 が届く。
- 受託は Supabase Pro の基本料が消える分が効き、SPA で 7/20、Netlify Personal（$9）+ Neon Launch では 20/20。Netlify Personal + Supabase Free は 1 か月目に DB の大きさで止まっていたので、**従量の DB が「有料の土台 + 無料の DB」の穴を埋める**形になった。
- Vercel Hobby・Netlify Free × Neon Free は記事コミュニティで月 100 CU 時間を 1〜2 か月で使い切って止まる（Supabase Free と同じく商用の規模には足りない）。
- 受託の業務アプリは夜間に使われないので実際はもっと止まるが、月の平均の到着率で数えるので反映していない（AX-12 と同じ。稼働時間帯は段 3）。
  → **D-90 で時間帯で数えた**。下の表は D-90 の後の値（受託で Neon の動いている割合が 0.99 → 0.71 になり、月 約 $5.5 下がる）:

| 受託 × 構成 × フレームワーク（Neon） | D-89 まで | D-90 |
|---|---|---|
| Vercel Pro × Next.js / SPA | 0/20・$41.8 / 7/20・$40.2 | **6/20**・$36.2 / **18/20**・$34.7 |
| Netlify Pro × Next.js / SPA | 0/20・$40.1 / 7/20・$40.0 | **14/20**・$34.6 / **18/20**・$34.5 |
| Netlify Personal × Next.js / SPA | 0/20・$37.3 / 20/20・$32.6 | **19/20**・$31.8 / 20/20・$27.1 |

  記事コミュニティは止まらない（$0.1〜0.2 上がる: 月の平均の式の 0.986 → 1.000。達成数は不変・Netlify Pro × Next.js + `cf-resize` は 7/20・$52.4）。CF Paid × Next.js は不変。
- 既存の golden（CF Paid を含む）はすべて不変。シナリオの `baselines` には足していない。

### 15.4 未取得・扱わないもの

| 項目 | 扱い |
|---|---|
| 負荷と CU の関係（自動の拡大） | 公式に無い。0.25 CU に固定 |
| instant restore の履歴の量 | 変更の量を出していないので数えない（単価 $0.20/GB 月は確認済み） |
| Neon の日本の消費税 | 未確認（税抜のまま）。国税庁の適格請求書発行事業者の公表情報にも登録が見当たらない（D-84） |
| Vercel の Marketplace で作ったときの請求（Vercel にまとまる） | Neon に直接払う形で数える（アカウントの手間も数える）。Vercel の請求にまとまることは [Neon の文書](https://neon.com/docs/guides/vercel-native-integration)で確認、価格が直接の契約と同じかは書かれていない（D-84） |
| Netlify Database（Netlify 自身の Postgres・クレジットで課金） | 扱わない |
| Scale のプラン | 組まない |


## 16. Google Cloud（Cloud Run + Firebase Hosting。2026-11-02・D-88）

ユーザーの方針「より現実的なコスト感・費用を抑えるより複雑な構成も可能にしたい」「作者のスタックに寄せない」に沿って、
コンテナを従量で動かす代表として Google Cloud を 6 つ目の事業者（`platform: 'gcp'`）に足した。料金は `providers/gcp.ts`、構成は `stacks/gcp.ts`
（SPA・Next.js の静的書き出し・Astro の形もここで組む）。リージョンは東京（asia-northeast1）。

### 16.1 確かめた公式の事実（2026-11-02 取得）

| 項目 | 事実 | 出典 |
|---|---|---|
| Cloud Run の課金（リクエストで課金・既定） | 起動・終了の間と 1 件以上を処理している間だけ CPU・メモリを課金。CPU $0.000024 / vCPU 秒・メモリ $0.0000025 / GiB 秒・リクエスト $0.40 / 100 万。最小インスタンスの待機（idle）は CPU $0.0000025・メモリ $0.0000025。インスタンスの時間は 100 ms で切り上げ。インスタンスで課金する設定は CPU $0.000018・メモリ $0.000002（リクエストの料金なし・起動から終了まで） | [Cloud Run pricing](https://cloud.google.com/run/pricing) |
| 東京の Tier | asia-northeast1 は Tier 1（料金ページの「Regional price tiers」）。表の既定（us-central1）と同じ単価 | 同上 |
| 無料の分（リクエストで課金） | 月 18 万 vCPU 秒・36 万 GiB 秒・200 万リクエスト。請求先アカウントごと・毎月リセット、「Tier 1 の単価での金額の割引」 | 同上 |
| 同時実行 | 1 インスタンスの同時のリクエストの上限は既定 80（gcloud は vCPU × 80）・最大 1,000。CPU が混むと上限まで送らない | [about-concurrency](https://cloud.google.com/run/docs/about-concurrency) |
| 最小インスタンス | 1 以上にすると温めておき、処理していない間も安い待機の単価で課金。0 なら待機は課金されない。最小インスタンスも再起動はありうる（best-effort） | [min-instances](https://cloud.google.com/run/docs/configuring/min-instances) |
| 待機の時間 | 使われていないインスタンスの一部は「15-minute idle timeout」まで残す。応答の後に CPU を使う処理があるなら最小インスタンスを 1 以上に、と勧める | [about-instance-autoscaling](https://cloud.google.com/run/docs/about-instance-autoscaling) |
| Cloud Run の転送 | インターネットへの転送は Premium Tier のネットワークの料金。同じリージョンの Google Cloud・Cloud CDN・Media CDN・Cloud Load Balancing への転送は無料（Firebase Hosting は挙げていない） | Cloud Run pricing・[network-pricing](https://cloud.google.com/vpc/network-pricing)（東京 → アジア $0.12 / GiB まで 1 TiB） |
| Firebase Hosting | 保存 10 GB・転送 10 GB / 月まで無料、Blaze は以降 $0.026 / GB・$0.15 / GB。転送は CDN のヒットも外れも数える。Spark で超えると猶予の後にサイトが止まる | [usage-quotas-pricing](https://firebase.google.com/docs/hosting/usage-quotas-pricing)（2026-10-21 更新）・[pricing](https://firebase.google.com/pricing) |
| Hosting → Cloud Run | rewrites で Cloud Run に渡せ、asia-northeast1 に対応。請求先アカウントが要り、Spark のプロジェクトは Blaze になる。60 秒で打ち切り | [hosting/cloud-run](https://firebase.google.com/docs/hosting/cloud-run) |
| Hosting の CDN のキャッシュ | 動的な応答は既定で private。`public, s-maxage` でキャッシュする。デプロイすると全体が消える（パス・タグの指定の削除は文書に無い）。Cookie は `__session` だけが通る | [manage-cache](https://firebase.google.com/docs/hosting/manage-cache)（2026-10-21 更新） |
| Next.js の自前のホスティング | Docker ですべての機能が動く。ISR のキャッシュは既定で各インスタンスのローカル（ディスク）で、複数のインスタンス・使い捨ての計算・前段の CDN では共有の cacheHandler（Redis・S3 など）を自分で書く。next/image は next start でそのまま動く。ISR は `s-maxage` を付ける | [self-hosting](https://nextjs.org/docs/app/guides/self-hosting)・[deploying](https://nextjs.org/docs/app/getting-started/deploying) |
| Cloud Storage（東京） | Standard $0.023 / GiB 月・Class A $0.005 / 1,000・Class B $0.0004 / 1,000。常に無料の分は米国のリージョンだけ。同じリージョンのサービスへの転送は無料 | [storage/pricing](https://cloud.google.com/storage/pricing) |
| Firestore（Standard・東京） | 読み取り $0.038・書き込み $0.115・削除 $0.013（各 10 万）・保存 $0.115 / GiB 月。無料は 1 日 5 万読み取り・2 万書き込み・保存 1 GiB（1 プロジェクトに 1 つ）。同じリージョンからは転送無料 | [firestore/pricing](https://cloud.google.com/firestore/pricing) |
| Cloud SQL（東京） | db-f1-micro（共有の vCPU・0.6 GiB）$0.0122 / 時間（同じページの月額の表示は $10.22 で、730 時間と合わない）・SSD $0.221 / GiB 月。共有の vCPU は SLA の対象外。秒ごとに課金 | [sql/pricing](https://cloud.google.com/sql/pricing) |
| 日本の消費税 | 「Google Cloud usage by customers in Japan is subject to 10% JCT」 | [VAT overview](https://docs.cloud.google.com/billing/docs/resources/vat-overview) |

### 16.2 入れた形

- **構成**: 「Google Cloud（Cloud Run + Firebase Hosting）」1 つ（STACK_DEFS の 12 番目。添字は既存の後ろ）。Firebase の Blaze（Cloud Run に請求先アカウントが要る）。
  - Next.js: `output: 'standalone'` のコンテナを Cloud Run（1 vCPU・512 MiB・同時 80。大きさは仮定）。ISR は Hosting の CDN（`s-maxage`）とインスタンスごとのローカルのキャッシュ（**共有しない**。部品の文と前提に出す）。
    オンデマンドの再検証は CDN に届かない（デプロイでしか消えない）ので `onDemandIsr: false`。共有のキャッシュ（自作の cacheHandler + Memorystore・Cloud Storage）は料金・接続を確かめていないので部品にしていない。
  - SPA・静的書き出し・Astro: Hosting から静的に配り、API（Astro はマイページも。@astrojs/node）を Cloud Run。ビルドし直しは CI でビルドして deploy する前提で数えない（AWS と同じ仮定）。
    Astro の記事は D-103 で、Cloud Run の Node が描いて Hosting の CDN に `s-maxage` でキャッシュする形にした（Next.js の ISR と同じ経路。消せないので期限で取り直す・始めの既定は 5 分）。
- **estimator**: 新しいノードの種類 `container`（Cloud Run 型。prd/04 §3.3.1）と資源 `idle-cpu-hours`・`idle-memory-gb-hours`。アクティブな時間は
  `S × max(1 − e^(−x), x / 同時実行, CPU 秒 / (S × vCPU))`（x = 同時に処理している件数の平均）。閲覧が薄いと重ならず 1 件ずつインスタンスの時間が数えられ、濃いと同時実行でまとまる。
  最小インスタンス m は `max(0, m × 730 − アクティブな時間)` を待機で課金する。冷えた起動の割合は `m = 0` のとき `e^(−λ × 900 秒)`。D-89 で、到着率・アクティブな時間・待機を 1 日の時間帯 × 平日 / 休日の 48 区間で出して積む形にした（`hourlyProfile`。prd/04 §3.3.1）。
- **部品**: ISR（Hosting の CDN + ローカル / キャッシュしない）、画像（Cloud Run で変換 = next/image・SPA と Astro は自作 / 最適化しない / 投稿のときに縮める / 画像だけ Cloudflare 2 つ）、
  DB（**Firestore**: 従量・既定 / **Cloud SQL** db-f1-micro: 固定）、**最小インスタンス数**（新しいスロット `minInstances`: 0 / 1）、SPA の OGP の前処理・API の応答のキャッシュ（Hosting の `s-maxage`）、API は同居だけ。ファイルの置き場は Cloud Storage（固定）。
- **Firestore の数え方**: 要求の単位の DB（`request-db`）で、1 回の問い合わせの読み取り = 応答の大きさ ÷ 1 ドキュメント（1 KB と仮定）の切り上げ、書く行 1 行 = 書き込み 1。
- **無料の分**: Cloud Run の無料の分はアクティブの分にだけ当てる（待機には当てない。料金ページは「アクティブの単価に基づく」と書くだけ）。Hosting・Firestore のプロジェクトごとの無料はアカウントで数える（1 プロジェクト）。
- **転送**: Cloud Run → Hosting の応答は数えない（解釈。料金ページの無料の行に Hosting は無いが、インターネットへの転送とも書かれていない）。利用者への転送は Hosting の $0.15 / GB で数える。画像の投稿は Hosting を通さない。
- **事業者をまたぐ部品**（CROSS_PAIRS に 1 行）: 画像だけ Cloudflare（`cf-images`・`cf-resize`）。Cloud Run から R2 へ送るデータは Premium Tier のインターネットへの転送（ノード `gcp-out`）。API を Workers に置く組は入れていない。
- **ゲーム**: 維持の手間 0.5 / 月（`EFFORT.containerUpkeep`。コンテナのイメージのビルド・ベースイメージの更新・デプロイの設定。OpenNext の 1 より小さい）。最小インスタンス数の切り替えは手間 1。
  冷えた起動を待つ閲覧が 5% 以上の月は速さの重さを 1 つ数える（`COLD_START.heavyShare`。ゲーム上の仮定）。消費税は `added`。見積モードの曲線は AWS の 2 つの構成を同じ色にした（6 色の枠）。

### 16.3 未取得・扱わないもの

| 項目 | 扱い |
|---|---|
| Cloud Run の SLA・Hosting の SLA | 取得していない（`not-stated`。SLA の要件は満たせない扱い） |
| インスタンスの時間の 100 ms の切り上げ・起動と終了の時間 | 数えない（月の時間を連続の値で出す） |
| Cloud Run → Firebase Hosting の転送の課金 | 書かれていない。数えない側を採った |
| 冷えた起動の秒数 | 公式の値が無い。割合だけをゲーム上の仮定で速さに効かせる |
| 共有の ISR のキャッシュ（Memorystore・自作の cacheHandler） | 部品にしていない |
| Cloud SQL の最小の割り当ての量・バックアップ・HA | 確かめていない（使用量で数える）・数えない |
| Hosting の保存（10 GB の後 $0.026） | 静的なファイルの量を数えていない |
| インスタンスで課金する設定・確約の割引（CUD） | 扱わない |
| API を Cloudflare Workers に置く組・DB だけ Neon | 入れていない |

### 16.4 基準プレイ（何もしない・シード 1〜20・達成数・12 か月の費用の平均 / 月）

| シナリオ × フレームワーク | 既定（Firestore・最小 0） | 最小インスタンス 1 | Cloud SQL | 画像だけ Cloudflare（`cf-resize`） |
|---|---|---|---|---|
| 記事 × Next.js | 0/20・$62.0 | 0/20・$71.4 | 0/20・$69.0 | **20/20**・$26.0 |
| 記事 × SPA | 0/20・$54.2 | 0/20・$63.6 | — | **20/20**・$9.7 |
| 受託 × Next.js | 20/20・$12.2 | 20/20・$21.6 | 20/20・$16.7 | （画像のスロットなし） |
| 受託 × SPA | 20/20・$8.6 | 20/20・$18.1 | 20/20・$12.7 | — |
| （参考）CF Paid × Next.js（目標の根拠） | 記事 20/20・$15.2・受託 20/20・$5.7（不変） | | | |

- 記事コミュニティの費用の大半は Hosting の転送（$0.15 / GB。1 か月目 $18.6・12 か月目 $161）。Cloud Run は 1 か月目は無料の分に収まり、12 か月目でも CPU $4.3・リクエスト $1.3。**計算より転送が効く**構成で、画像を Cloudflare に出すと届く。
- 最小インスタンス 1 は月 約 $9.4〜9.7 の待機の費用だけが増える。時間帯の形（D-89）を入れても、基準プレイの PV（月 30 万〜）では
  受託の夜間・休日の薄い時間帯の件数が全体のごく一部で、冷えた起動を待つ閲覧はどの月も 5% に届かない（速さは変わらない）。
  時間帯で見ると冷えた起動の境目が上がる: 受託 × Next.js の月 3,000 PV で 6.5% → 10.5%、1 万 PV で 0.00% → 1.6%（記事は 1 万 PV で 0.1% → 1.8%）。
  最小インスタンスの選択が速さに効くのは月 数千 PV の小さな業務アプリで、今のシナリオの規模ではない（D-89）。
- Cloud SQL は月 約 $8.9 + 保存の固定で、Firestore（従量）より受託でも記事でも高い。
- （参考）記事 × Astro は既定で 20/20・$59.5（記事が静的で速さが「良い」）、記事 × 静的書き出しは画像が「縮めて置く」の既定で 0/20・$152.5。
- 既存の golden・基準プレイ（CF Paid × Next.js を含む）はすべて不変。シナリオの `baselines` には足していない。

## 17. さくらの VPS の前の Cloudflare のプロキシ（2026-11-02・D-91）

小さな VPS で記事サイトを運営するときのよくある費用の抑え方: DNS を Cloudflare のプロキシ（オレンジ雲・Free プラン）にして、
静的なファイル・画像（・設定によっては HTML）を Cloudflare の CDN でキャッシュし、VPS の回線（100 Mbps の共有）と CPU を空ける。
部品はすでに D-31 の「前段の CDN」（さくらの VPS のスロット `frontCdn`）としてあったので、**新しい部品は足さず、同じ id（`none`・`static`・`html`）のまま**
出典を確かめ直し、「HTML も」をパージの連携まで含めた選べる形にした（保存は行動の履歴を再生するので id は変えない。D-26）。

### 17.1 確かめた公式の事実（2026-11-02 取得）

| 項目 | 事実 | 出典 |
|---|---|---|
| 既定のキャッシュ | 拡張子で決めた一覧だけをキャッシュする（JS・CSS・JPG・JPEG・PNG・GIF・WEBP・AVIF・SVG・ICO・WOFF・WOFF2・TTF・OTF・PDF・MP4・WEBM・ZIP など 50 余り）。「The Cloudflare CDN does not cache HTML or JSON by default.」（2026-09-14 更新） | [default-cache-behavior](https://developers.cloudflare.com/cache/concepts/default-cache-behavior/) |
| HTML を対象にする | Cache Rules の「Eligible for cache」で既定の外もキャッシュの対象にでき、Edge TTL は「Use cache-control header if present …」「Ignore cache-control header and use this TTL」を選べる。Cache Everything の例は「This option caches all HTML regardless of the presence of dynamic content」と注意し、Cookie やパスでログインの要るページを外すよう書く | [cache-rules](https://developers.cloudflare.com/cache/how-to/cache-rules/)（2026-08-14 更新）・[settings](https://developers.cloudflare.com/cache/how-to/cache-rules/settings/)（2026-10-15 更新）・[cache-everything](https://developers.cloudflare.com/cache/how-to/cache-rules/examples/cache-everything/) |
| Free の Cache Rules の数 | 10 個（Pro 25・Business 50・Enterprise 300）。静的・画像・`/_next/image`・HTML・API の応答を分けても足りる | 同上 |
| キャッシュの消し方（purge） | Free でも URL・ホスト名・タグ・prefix・すべてを API で消せる。URL は毎秒 800 件、ホスト名・タグ・prefix・すべては 1 分 5 回（貯めて 25 回）・1 回 100 件まで（2026-09-29 更新）。課金の記載は無い | [purge-cache](https://developers.cloudflare.com/cache/how-to/purge-cache/) |
| Free の転送量 | プランの表は Free を「$0 /month」とし、転送量の行が無い。公式ブログ（2024-09-27）は「we're able to continue to offer unmetered bandwidth on the Free plan」 | [plans/network-cdn](https://www.cloudflare.com/plans/network-cdn.md)・[commitment-to-free](https://blog.cloudflare.com/cloudflares-commitment-to-free/) |
| 利用規約（大きなファイル） | 2023-05-16 の改訂で、Self-Serve Subscription Agreement の 2.8（CDN をウェブページに限る・「HTML か否か」の区別）を CDN の Service-Specific Terms へ移した。今の文（2026-09-28 更新）は「Unless you are an Enterprise customer, Cloudflare offers specific Paid Services (e.g., the Developer Platform, Images, and Stream) that you must use in order to serve video and other large files via the CDN」、有料のサービスなしに「video or a disproportionate percentage of pictures, audio files, or other large files」を配ると制限されうる | [service-specific-terms](https://www.cloudflare.com/service-specific-terms-application-services/)・[updated-tos](https://blog.cloudflare.com/updated-tos/) |
| Next.js のヘッダー | ISR のページに `s-maxage={revalidate}, stale-while-revalidate=…`。「CDN-level caching alone does not support on-demand revalidation」「trigger CDN purges alongside your revalidation call … (including both HTML and RSC variants)」（2026-08-25 更新） | [cdn-caching](https://nextjs.org/docs/app/guides/cdn-caching) |

- **未確認**: Free の転送量に上限が入ったという第三者の記事（2026-06 の発表とする）が 1 件あったが、出典の Cloudflare の文書が示されておらず、公式の文書・ブログには見当たらない。課金なしのまま扱う。
- 画像の割合の「不釣り合い」の境目は規約に数値が無い。記事コミュニティの転送の大半は画像なので、事実（`pictures-terms`）として出すだけで制限は計算しない（D-31 と同じ）。

### 17.2 入れた形

- **静的と画像だけ**（`static`）: 変えていない（ヒット率は静的 1・画像 0.9 の仮定）。説明に Free の転送量の事実を足し、`/_next/image` を Cache Rules で対象にする前提を「推測」から公式の機能に直した。
- **HTML も（Cache Rules）**（`html`）: 「不適切」の印（D-45 で表示はやめていた）を外し、すべてのフレームワークで選べるようにした。
  - Next.js: ISR のページを s-maxage（= 再検証の間隔）で CDN が持つ（ヒット率は D-37 の λT/(1+λT)。再生成は CDN を外れて VPS に届いた閲覧だけ。D-55）。
    - **時間の再検証**: CDN の写しは間隔まで残るので、更新は最大で間隔の約 2 倍遅れて見える（`FRONT_CDN_DELAY_FACTOR = 2`。ゲーム上の読み）。
      鮮度の判定は記事・記事のページに含めたコメント（D-82・D-85）とも、遅れ = 間隔 × 2 で境目と比べる。5 分は 10 分になって「普通」（今までの一律 1 段下げと同じ）、1 分は 2 分で「良い」のまま。
    - **オンデマンドの再検証**: `revalidatePath` と一緒に Free の purge の API で、そのページを prefix（HTML と RSC の変種をまとめて）で 1 回消す前提。即時反映の要件を満たし、鮮度は下げない。
      消す回数はノードの `invalidationPathsPerPage: 1` で使用量（`invalidation-paths`）に出す（課金なし）。記事コミュニティの更新は月 300 回、コメントを記事のページに含めても約 1.5 万回で、
      prefix の上限（1 分 5 回・1 回 100 件 = 月 約 2,000 万件）に遠い。
  - SPA: シェル（`document-static`）を CDN が返す。静的書き出し: 記事の静的なページを CDN が返す（ビルドの後に変わったページだけ消す前提で、ヒット率は静的と同じ 1）。鮮度は変わらない。
    Astro（D-103）: 記事は Node のメモリ（`memoryCache()`）にキャッシュし、「HTML も」では Next.js の ISR と同じく CDN の期間つきのキャッシュ + 投稿・編集のときの Free の purge で数える。
  - AWS の「自前の CloudFront（ISR のページも）」も同じ 2 倍の読みで判定する（時間の再検証）。オンデマンドで CloudFront を消さない形は、今までどおり 1 段下げて即時反映も満たさない。
- アカウントの手間は D-52 のとおり（Cloudflare のアカウントが増え、差すときに 1・維持 0.5 / 月）。切り替えの手間は D-31 の 2 のまま（パージの連携の作り込みの手間は分けていない）。
- `CROSS_PAIRS` には載せなかった。前段の CDN は土台（さくらの VPS）のスロットの部品で、課金先のアカウントだけが Cloudflare（`accountsOf` で数える）。
  `CROSS_PAIRS` は他の事業者にもある役割（画像・API・DB）の部品を差す表で、前段の CDN はさくらの VPS にしか無い（AWS は自前の CloudFront で別の部品）。
- Cloudflare の静的 + VPS の API（D-67）の api のサブドメインは DNS だけ（プロキシしない）のまま。API をプロキシして応答をキャッシュする形は入れていない（残した点）。

### 17.3 基準プレイ（何もしない・シード 1〜20。達成数・12 か月の費用の平均 / 月・VPS の回線 / CPU の使用率の最大の中央値）

再検証は既定の 5 分（SPA は API のキャッシュの期間の既定）。費用は VPS の定額だけで、プロキシで変わらない。

| シナリオ × VPS × フレームワーク | なし | 静的と画像だけ | HTML も（5 分） | HTML も（1 分） | HTML も（オンデマンド） |
|---|---|---|---|---|---|
| 記事 × 2GB × Next.js | 10/20・$13.1・回線 132%・CPU 24% | **16/20**・34%・23% | 4/20・21%・16%（鮮度「普通」） | **16/20**・31%・21% | **16/20**・16%・12% |
| 記事 × 4GB × Next.js | 0/20・$26.4・132%・18% | 4/20・34%・17% | 0/20・21%・12%（「普通」） | 4/20・31%・16% | 4/20・16%・9% |
| 記事 × 2GB × SPA | 0/20・$13.1・66%・9% | 0/20・8%・8% | 0/20・8%・8% | — | — |
| 記事 × 4GB × SPA | 0/20・$26.4・66%・7% | 0/20・8%・6% | 0/20・8%・6% | — | — |
| 受託 × 2GB × Next.js | 0/20・$13.1・4%・5% | 0/20・2%・5% | 0/20・2%・5% | 0/20 | 0/20 |
| 受託 × 4GB × Next.js | 8/20・$26.4・4%・4% | 8/20・2%・4% | 8/20・2%・4% | 8/20 | 8/20 |
| 受託 × 2GB × SPA | 1/20・$13.1・2%・4% | 1/20・1%・4% | 1/20・1%・4% | — | — |
| 受託 × 4GB × SPA | 12/20・$26.4・2%・3% | 12/20・1%・3% | 12/20・1%・3% | — | — |

- **前（D-31 の形）との差**: 変わったのは「HTML も」だけ。Next.js × 5 分は同じ（一律 1 段下げ → 10 分の遅れで「普通」）。SPA は「HTML も」が選べず「なし」に戻されていたので、66% → 8% に（静的と画像だけと同じ。シェルは 5 KB で回線への効きは小さい）。
  受託 × Next.js は鮮度の段が「普通」→「良い」（受託の鮮度の境目は実質無制限で、2 倍でも「良い」。今までは一律の 1 段下げで「普通」になっていた）が、
  受託は鮮度の重みが 0 なので達成数は変わらない（受託は VPS の手間・ディスク・SLA で決まる。prd/09 §9.3）。
- 記事 × Next.js は回線が詰まる（なし 132%）ので前段の CDN で 10 → 16/20。HTML までキャッシュすると回線・CPU はさらに下がるが、5 分の再検証のままでは鮮度の損が大きい（16 → 4/20）。
  **1 分かオンデマンド（purge の連携）にすれば損が消えて 16/20**。残る 4 本は前段の CDN と関係なく落ちる（静的と画像だけでも同じ）。
- 記事のページにコメントを含める（D-82）と、HTML も × 5 分は 0/20（コメントの遅れ 10 分が「悪い」）、1 分は 4/20（2 分で「普通」）、オンデマンドは 16/20。静的と画像だけ × 5 分は 4/20（D-85 のまま）。
- （参考）記事 × 2GB × Astro: なし 17/20・回線 115%、静的と画像だけ 17/20・29%、HTML も 17/20・18%。
- **CF Paid × Next.js（目標の根拠）は記事 20/20・$15.2・受託 20/20・$5.7 で不変**。golden（GD-2・GD-4・SPA・受託）・網羅テスト（combo-sweep）も不変。シナリオの `baselines` は変えていない。

### 17.4 残した点

- パージの連携の作り込み（再検証のハンドラーから Cloudflare の API を呼ぶ）の手間を、部品の切り替えの手間と分けて数えること。
- Cloudflare の静的 + VPS の API（D-67）で、api のサブドメインもプロキシして API の応答をキャッシュする形。
- 画像の割合が規約の「不釣り合い」に当たるかの判定（数値の境目が規約に無い）。Free の転送量の上限の噂（17.1 の未確認）。

## 18. 実行ごとのログの費用（2026-11-02・D-92）

> 見落とされやすい現実の費用として、関数・コンテナの実行ごとに出るログを数える。アクセスに比例して増え、取り込みに課金する事業者では明細に出る。
> 数え方は prd/04 §3.3.2、スキーマの置き方は prd/03 §5。1 回の実行あたりの量はゲーム上の仮定。

### 18.1 確かめた公式の事実（2026-11-02 取得）

| 事業者 | 既定で送られるか | 料金・無料の分 | 保持 |
|---|---|---|---|
| AWS CloudWatch Logs（東京） | Lambda は実行ロールに権限があれば既定でロググループ `/aws/lambda/<関数>` に送る（[Lambda の文書](https://docs.aws.amazon.com/lambda/latest/dg/monitoring-cloudwatchlogs.html)）。Amplify は SSR の実行の情報を自分のアカウントの CloudWatch Logs に送り、自動で作るサービスロールに権限が入る（[Amplify の文書](https://docs.aws.amazon.com/amplify/latest/userguide/ssr-supported-features.html)）。API Gateway の HTTP API のアクセスログは既定で無効（[文書](https://docs.aws.amazon.com/apigateway/latest/developerguide/http-api-logging.html)） | 取り込み $0.76 / GB（Standard。Lambda のログは 2025-05 から vended logs の段階つきで 10 TB まで $0.76・次の 20 TB $0.38…）・保存 $0.033 / GB 月。常時無料は月 5 GB（取り込み・保存・Logs Insights の合計）。[Price List API の東京](https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AmazonCloudWatch/current/ap-northeast-1/index.json)（版 2026-10-07）・[料金ページ](https://aws.amazon.com/cloudwatch/pricing/)・[Lambda のログの段階料金の告知](https://aws.amazon.com/about-aws/whats-new/2025/05/amazon-cloudwatch-tiered-pricing-additional-destinations-aws-lambda-logs) | 既定で無期限（[文書](https://docs.aws.amazon.com/AmazonCloudWatch/latest/logs/Working-with-log-groups-and-streams.html)） |
| Google Cloud Logging | Cloud Run の要求ログは自動で作られ、コンテナの stdout・stderr も自動で送る。Cloud Run の側で要求ログの量は変えられず、除外のフィルタで減らす（[Cloud Run の文書](https://cloud.google.com/run/docs/logging)） | ログバケットへの保存 $0.50 / GiB（30 日の保存を含む・1 回きり）。月 50 GiB / プロジェクトまで無料（[料金ページ](https://cloud.google.com/stackdriver/pricing)） | _Default は 30 日（変えられる）。30 日を超えると $0.01 / GiB 月。_Required（監査ログ）は 400 日で無料 |
| Vercel | Runtime Logs は課金なし | Observability Plus は 100 万 event $1.20。**2026-04-03 以降に作った・上げた Pro のチームでは既定で有効**（外せる）。1 件の要求で 1 つ以上の event ができるとあるが、数え方は書かれていない（[Observability Plus](https://vercel.com/docs/observability/observability-plus)・[料金](https://vercel.com/docs/observability/limits-and-pricing)・[使用量](https://vercel.com/docs/pricing/observability)） | Runtime Logs は Hobby 1 時間・Pro 1 日・Observability Plus 30 日（[Runtime Logs](https://vercel.com/docs/logs/runtime)） |
| Netlify | 関数のログ（起動ごとの行と console.log）を出す | 課金の項目に無い | 少なくとも 24 時間・一部のプランは 7 日（[関数のログ](https://docs.netlify.com/build/functions/logs/)） |
| Cloudflare Workers Logs | 新しく作る Worker は既定で有効（observability）。呼び出しのログ 1 件と console.log 1 行ずつが 1 件 | Free は 1 日 20 万件まで（課金なし）。Paid は月 2,000 万件まで込み、超えた分は 100 万件 $0.60。**2026-12-01 から Cloudflare Observability の料金に移る**（§18.5。D-94）（[Workers Logs](https://developers.cloudflare.com/workers/observability/logs/workers-logs/)） | Free 3 日・Paid 7 日 |

確かめられなかったこと: CloudWatch Logs の保存が圧縮後の量で課金されること（料金ページは明記せず、AWS の re:Post の回答と第三者の記事が引く計算機の仮定 15%）・Amplify の SSR のログが vended logs の段階料金に入るか（10 TB までは同じ単価で、このモデルでは差が出ない）・Vercel の Observability Plus の 1 要求あたりの event の数。~~Workers Logs の 2026-12-01 以降の料金~~ → §18.5（D-94）。

### 18.2 入れた形

- estimator: 汎用リソース `log-gb`・`log-events` と、`function`・`container` の `logs`（1 回の実行あたりの KB・件数）。前景の実行ごとに数える（prd/04 §3.3.2）。
- catalog: `stacks/logs.ts` の `withLogs` が、組み終えた構成の関数・コンテナに、課金先のプランごとの値とメーターを差す。
  メーターは Lambda・Amplify Hosting の `logs`（CloudWatch Logs。Lambda は段階つき）・Cloud Run の `logs`（Cloud Logging）・Workers Paid の `workers-logs`。
  Vercel・Netlify・Workers Free は課金が無いので数えず、注記に書いた。Vercel の Observability Plus は数え方が分からないので数えない（外した前提。料金未取得として「確かめ待ち」に載せた）。
- 仮定の値: Lambda・Amplify の SSR 0.5 KB / 回・Cloud Run 1.5 KB / 件・Workers 2 件 / 回（理由は prd/04 §3.3.2）。
- 保持は部品にしない: CloudWatch Logs の既定の無期限は保存の費用を積むが、保存は圧縮後の量（約 15%）× $0.033 で、12 か月ためても 1 か月の取り込みの約 8%（圧縮しないと読んでも約 52%）。
  Cloud Logging の既定 30 日は無料。どちらも部品の選択肢にするほどの差にならないので、メーターの前提の文（`interpretation`）に残した。

### 18.3 基準プレイ（何もしない・シード 1〜20。達成数・12 か月の費用の平均 / 月）

**すべて不変**（前後で同じ値）。月の PV の最大（約 400 万）でも、ほとんどの月が無料の分に収まる。

| 構成 × フレームワーク | 記事 | 受託 | 最も多い月のログ |
|---|---|---|---|
| Amplify × Next.js | 10/20・$51.9 | 20/20・$15.0 | 4.9 GB（5 GB の中） |
| Amplify（S3 + CloudFront + Lambda）× SPA | 19/20・$15.3 | 20/20・$4.2 | 2.7 GB |
| OpenNext × Next.js | 17/20・$36.7 | 20/20・$1.8 | 5.9 GB（その月だけ $0.7） |
| Google Cloud × Next.js | 0/20・$62.0 | 20/20・$12.2 | 13.0 GB（50 GiB の中） |
| Google Cloud × SPA | 0/20・$54.2 | 20/20・$8.6 | 9.0 GB |
| CF Paid × Next.js（目標の根拠） | 20/20・$15.2 | 20/20・$5.7 | 1,592 万件（2,000 万件の中） |
| CF Paid × SPA | 20/20・$14.5 | 20/20・$5.7 | 1,062 万件 |

規模を上げたとき（記事のテンプレート・既定の部品。ログ / 月の合計）:

| 月の PV | Amplify × Next.js | OpenNext × Next.js | Google Cloud × Next.js | CF Paid × Next.js |
|---|---|---|---|---|
| 1,000 万 | $4.9 / $685 | $6.6 / $668 | $0 / $898 | **$12.0 / $46** |
| 3,000 万 | $18.9 / $2,290 | $22.3 / $2,089 | $18.8 / $2,687 | **$60.0 / $138** |

AWS・Google Cloud では他の費用に比べて 1% 前後だが、**Workers Paid は他の費用が安いので、月 1,000 万 PV で合計の 26%・3,000 万 PV で 43% になる**（込みの 2,000 万件を 1 か月目に超える規模のシナリオなら、目標の根拠の構成の額も変わる）。

### 18.4 残した点

- Workers Logs の標本化（`head_sampling_rate`）・呼び出しのログを切る設定、CloudWatch Logs の保持・Infrequent Access のログクラスを部品にすること（基準プレイの規模では差が出ないので入れていない）。
- Vercel の Observability Plus（既定で有効な Pro のチーム）の event の数え方。~~Workers Logs の 2026-12-01 以降の料金~~ → §18.5（D-94）。
- アプリのログの量をシナリオ・フレームワークで変えること（今はどこでもアクセスログ 1 行）。エラーの急増・デバッグのログの出し忘れのような出来事。

### 18.5 Workers Logs → Cloudflare Observability（2026-12-01 から。2026-11-02 取得・D-94）

> 2026-12-01 に施行された。D-269 で基本の料金に移し、件数のメーター `workers-logs` と予告は外した（§31.3）。下は施行の前の記録。

公式で確かめたこと:

| 項目 | 内容 | 出典 |
|---|---|---|
| 施行 | 2026-12-01 から Cloudflare のすべてのログ・トレースが同じ料金になる。Workers Logs の文書も「それまでは今の表」と書く。Free・Pro・Business の既存の利用者は 12-01 に自動で移り、それより前の分はさかのぼって課金しない。Enterprise は契約の更新で | [Observability の料金](https://developers.cloudflare.com/observability/pricing/)（最終更新 2026-10-25）・[Workers Logs](https://developers.cloudflare.com/workers/observability/logs/workers-logs/) |
| 数え方 | 件数でなく量。取り込み（圧縮前。本文・既定の属性・独自の属性を含み、落とした event は含まない）と保存（GB 月 = 各日に問い合わせられる量の最大の和 / 30）の 2 つのメーター。標本化は両方を減らす。込みの分は繰り越さない | 同上・[公式ブログ](https://blog.cloudflare.com/one-observability-platform/)（2026-10-02） |
| Paid | 請求の期間ごとに取り込み 50 GB・保存 10 GB 月まで込み、超えた分は取り込み $0.25 / GB・保存 $0.10 / GB 月。保持は既定 7 日（30・90・365 日は今後） | 同上 |
| Free | 取り込み 1 日 0.5 GB まで。超えると 00:00 UTC まで取り込みを止める（追加の購入なし）。保持 7 日 | 同上 |
| 共有 | Workers Logs・Traces・Containers のログ・R2 のデータアクセスのログ・AI Gateway のログなどがアカウントで 1 つの込みの分を分け合う | [Observability の料金](https://developers.cloudflare.com/observability/pricing/) |

確かめられなかったこと: 表の「Paid」が Workers Paid を指すこと（定義なし。ブログは「Paid and Enterprise」。基本料の記載が無いので Workers Paid と読んだ）・1 件の大きさ（公式に記載なし。仮定）・changelog の告知（2026-10-26〜30 の版に該当の項目なし）。

入れた形:

- 版の仕組みは今の `scheduledChanges`（D-21）のまま。改定 `revision:cloudflare:2026-12-01` に `revisedMeters` を持たせ、`notModeledReason` を外した。
  `revisedMeters` は料金だけを差し替えるので、Workers Paid に取り込み `observability-ingest`（`log-gb`）と保存 `observability-storage`（新しい資源 `log-gb-month`）のメーターを先に置き（施行の前は $0）、
  改定で件数の `workers-logs` を $0・取り込み $0.25 / GB・保存 $0.10 / GB 月にする。込みの分はアカウントのプール（`paid-observability-ingest` 50 GB・`paid-observability-storage` 10 GB 月）。
- どちらの版を使うかは既存の規則のまま: **ゲーム**は始めた日が施行日より前なら、改定の出来事が起きた月（3〜10 か月目）から改定後の料金で数える。施行日の後に始めたゲームは出来事が無く、今の版のまま。
  **見積モード**は今の版（施行日で切り替える機能は無い。「見積モードの残り」の料金の改定の予告）。
- 仮定（ゲーム上の仮定・出典なし）: Workers の 1 回の実行のログ 1.5 KB（呼び出しのログ 約 1 KB + console.log 1 行 約 0.5 KB。Cloud Run と同じ大きさ）・保持は既定の 7 日（保存 = 月の取り込み × 7 / 30）。
- Workers Free は今までどおり数えない（課金なし。1 日 0.5 GB を超えると取り込みが止まるだけ）。

基準プレイ・golden・網羅テスト・**CF Paid × Next.js（目標の根拠）はすべて不変**（最も多い月 1,592 万件 = 約 11.9 GB・保存 約 2.8 GB 月で、込みの分の中）。
規模を上げたとき（記事のテンプレート・既定の部品。CF Paid × Next.js のログ / 月の合計）:

| 月の PV | 取り込み | 今の版（件数） | 改定の後 |
|---|---|---|---|
| 400 万 | 12 GB | $0 / $16.7 | $0 / $16.7 |
| 1,000 万 | 30 GB | $12.0 / $45.7 | **$0 / $33.7** |
| 3,000 万 | 90 GB | $60.0 / $138.0 | **$11.1 / $89.1** |
| 1 億 | 300 GB | $228.1 / $416.4 | **$68.5 / $256.8** |

1 件 1.5 KB の仮定では改定で安くなる（件数の $0.60 / 100 万件は 1 件 0.75 KB で 1 GB $0.80 にあたり、$0.25 の 3 倍）。1 件の大きさが仮定の 3 倍を超えると逆転する。

## 19. DB のバックアップ・任意の時点への復元（PITR）（2026-11-02・D-93）

> 業務アプリの運用で見落とされやすい現実の費用として、DB のバックアップと PITR を数える。DB の部品に「DB のバックアップ: 事業者の既定のまま / 保持を延ばす・PITR を付ける」の 2 択を足し、
> 受託のシナリオ（prd/09 §3.2）に依頼「直近 7 日の任意の時点に戻せることを契約に入れたい」を足した。数え方は prd/04 §3.9、スキーマの置き方は prd/03 §5。

### 19.1 確かめた公式の事実（2026-11-02 取得・東京）

| DB | 既定 | 延ばす・付ける | 料金 | 出典 |
|---|---|---|---|---|
| RDS for PostgreSQL | 自動バックアップ。保持はコンソールの既定 7 日（API・CLI は 1 日。0〜35 日）。保持の間の任意の時点に戻せる。最初は全体・以降は差分 | 35 日まで | リージョンの割り当てた容量の合計まで無料、超えた分 $0.095 / GB 月 | [自動バックアップ](https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/USER_WorkingWithAutomatedBackups.html)・[保持](https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/USER_WorkingWithAutomatedBackups.BackupRetention.html)・Price List API（AmazonRDS 2026-10-29） |
| Aurora（Serverless v2 も） | 常に有効・保持の既定 1 日（1〜35 日）。保持 1 日は課金なし | 7 日など | クラスターの大きさまで無料、超えた分 $0.023 / GB 月 | [バックアップの保存](https://docs.aws.amazon.com/AmazonRDS/latest/AuroraUserGuide/aurora-storage-backup.html)・[バックアップ](https://docs.aws.amazon.com/AmazonRDS/latest/AuroraUserGuide/Aurora.Managing.Backups.html)・Price List API |
| DynamoDB | PITR は既定で無効 | 有効にすると 1〜35 日（既定 35 日） | テーブルの大きさに $0.228 / GB 月（期間によらない） | [PITR](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/PointInTimeRecovery_Howitworks.html)・Price List API（AmazonDynamoDB 2026-09-11） |
| Aurora DSQL | PITR は既定で無効（2026-12-10 に追加。2026-12-12 取得・D-258。それまでは AWS Backup の全体のバックアップだけ） | 有効にすると 1〜35 日 | クラスターの平均の大きさ + 保持の期間の変更のログに $0.12 / GB 月（無料枠の対象外）。復元は $0.024 / GB | [発表](https://aws.amazon.com/about-aws/whats-new/2026/12/aurora-dsql-point-in-time-recovery/)・[料金](https://aws.amazon.com/rds/aurora/dsql/pricing/)・Price List API（AuroraDSQL 2026-12-10） |
| Supabase | Pro は日次のバックアップ 7 日分（込み）。Free はバックアップなし | PITR（7 日）のアドオン。Small 以上の compute が前提。付けると日次のバックアップは取らない | 1 時間 $0.137（月 約 $100）。Small は 1 時間 $0.0206（Micro $0.01344） | [バックアップ](https://supabase.com/docs/guides/platform/backups)・[PITR](https://supabase.com/docs/guides/platform/manage-your-usage/point-in-time-recovery)・[compute](https://supabase.com/docs/guides/platform/compute-and-disk) |
| Neon | 履歴の窓: Free 6 時間（延ばせない・課金なし）、Launch 既定 1 日 | Launch は最長 7 日（Scale 30 日） | 窓の間の変更の履歴に $0.20 / GB 月 | [restore window](https://neon.com/docs/introduction/restore-window)・[プラン](https://neon.com/docs/introduction/plans) |
| Cloud SQL | 自動バックアップ 7 つ（1〜365）。最初の 1 つ以外は差分。Enterprise はコンソールで作ると PITR も既定で有効（ログ 7 日） | — | 使った量に $0.000142466 / GiB 時（月 約 $0.104） | [料金](https://cloud.google.com/sql/pricing)・[バックアップ](https://cloud.google.com/sql/docs/postgres/backup-recovery/backups)・[PITR](https://cloud.google.com/sql/docs/postgres/backup-recovery/configure-pitr) |
| Firestore | PITR は既定で無効 | 有効にすると直近 7 日 | DB の大きさに $0.000267123 / GiB 時（月 約 $0.195） | [料金](https://cloud.google.com/firestore/pricing)・[PITR](https://cloud.google.com/firestore/docs/pitr) |
| D1 | Time Travel は常に有効。Paid は 30 日・Free は 7 日 | — | 履歴と復元に追加の費用なし | [Time Travel](https://developers.cloudflare.com/d1/reference/time-travel/) |
| さくらの VPS | バックアップの機能は標準・オプションとも無い | 自前でさくらのオブジェクトストレージへ | 標準プラン 月 495 円（税込）に 100 GiB 込み、超えると 10 GiB 49.5 円 | [VPS の FAQ](https://manual.sakura.ad.jp/vps/support/others.html)・[オブジェクトストレージ](https://cloud.sakura.ad.jp/products/object-storage/) |

確かめられなかったこと: Cloud SQL の PITR のログ（ディスクに置く）の量の課金（料金ページに記載なし・数えない）・RDS の PITR に別の課金が無いこと（課金の項目が無いことからの読み）・Aurora Serverless v2 に別の規則が無いこと・Acronis（さくらの FAQ が案内する外部のバックアップ）の料金。

### 19.2 入れた形

- estimator に経路を持たないノードの種類 `db-backup` と資源 `backup-gb-month`（無料の分を除いた残す量）・`backup-hours`（時間で課金するアドオン）を足した（prd/04 §3.9）。
- catalog の `stacks/backups.ts`（`withBackups`）が、組み終えた構成の経路に載っている DB ごとに、選んだバックアップの費用のノードを足す（課金先は DB と同じプラン。VPS だけさくらのオブジェクトストレージ）。
  戻せる日数と説明は `backupStatus` が返す（要件の判定・カードの説明）。
- 部品「DB のバックアップ」（スロット `dbBackup`）はどの事業者も `default`・`pitr` の 2 択。今の DB で選んでも変わらない（D1・KV・Cloud SQL・Supabase Free・Neon Free）ときはスロットを出さない（ゲームの部品の欄・始める画面・見積モードで同じ判定 `slotIneffective`。URL に残った値は無視して既定にする。D-94）。

| DB | 既定（default） | 延ばす・付ける（pitr） |
|---|---|---|
| D1 | 30 日（Free 7 日）・費用なし | （出さない） |
| RDS | 7 日・割り当て（20 GiB から）の中は無料 | 35 日 |
| Aurora | 1 日・費用なし | 7 日・クラスターの大きさを超えた分 |
| DynamoDB・Firestore | 戻せない | PITR（DB の大きさに課金） |
| Aurora DSQL（D-258） | 戻せない | PITR 7 日（DB の大きさ + 7 日分の変更のログに課金） |
| Cloud SQL | 7 日・全体 1 つ + 7 日分の差分に課金（前は数えていなかった） | （出さない） |
| Supabase Pro | 戻せない（日次 7 日分） | PITR 7 日（1 時間 $0.137 + Small との差額 $0.00716。計 月 約 $105） |
| Neon Launch | 1 日・変更の履歴に課金（前は数えていなかった） | 7 日 |
| さくらの VPS | 戻せない（何も残らない） | 自前: 日次のダンプ 7 つ + 7 日分のバイナリログをオブジェクトストレージへ（月 495 円）。手間: 作る 3・毎月 0.5 |

- ゲーム上の仮定: 1 行の書き込みが変える量 2 KB（差分・WAL・バイナリログ。索引とログの見出しを含む）・VPS のダンプは DB と同じ大きさ（圧縮を数えない）・手間の値（マネージドは設定で 1、VPS は作る 3・毎月 0.5）。
- 受託の依頼 `c-p-backup`（窓 3〜10 か月目に 1 / 2 の確率・受けると上乗せ $20 / 月を満たす月だけ。確率と額はゲーム上の仮定）。要件 `db-pitr` = 経路の DB がすべて 7 日以上戻せる。

### 19.3 基準プレイ（何もしない・シード 1〜20。達成数・12 か月の費用の平均 / 月）

**既定のまま（default）はどの構成も不変**（前後で同じ値。D1・Supabase Pro・DynamoDB・Firestore・VPS の既定は費用が無い）。**CF Paid × Next.js（目標の根拠。記事 20/20・$15.25・受託 20/20・$5.67）・記事の golden は不変**。
変わったのは、既定で費用を数え始めた部品の DB と、新しい依頼を受ける基準プレイだけ。

| 構成 × フレームワーク | 記事 前 → 後 | 受託 前 → 後 | pitr を選ぶと（記事 / 受託） |
|---|---|---|---|
| Vercel Pro × Next.js | 0/20・$123.6（不変） | 0/20・$46.4（不変） | $160.4 / **$151.7**（Supabase の PITR） |
| Netlify Pro × Next.js | 0/20・$89.3（不変） | 0/20・$45.0（不変） | $151.8 / $150.3 |
| CF Paid + Hyperdrive の Supabase × Next.js | 20/20・$40.3（不変） | 19/20・$30.7（不変） | 0/20・$140.4 / 0/20・$135.9 |
| さくらの VPS 2GB × Next.js | 10/20・$13.1（不変） | 0/20・$13.1（不変） | 6/20・$16.4 / 0/20・$16.4（手間で達成が減る） |
| さくらの VPS 4GB × Next.js | 0/20・$26.4（不変） | 8/20・$26.4（不変） | 0/20・$29.7 / 3/20・$29.7 |
| Amplify × Next.js（DynamoDB） | 10/20・$51.9（不変） | 20/20・$15.0（不変） | $52.0 / $15.5 |
| Google Cloud × Next.js（Firestore） | 0/20・$62.1（不変） | 20/20・$12.2（不変） | $62.1 / $12.7 |
| Google Cloud × Next.js（Cloud SQL） | 0/20・$69.0 → $69.0 | 20/20・$16.7 → **$17.0** | （出さない） |
| Vercel Pro × Next.js（Neon） | 0/20・$118.1（不変） | 6/20・$36.2 → **$36.3** | $118.2 / $36.4 |
| Amplify × Next.js（RDS） | 0/20・$72.5（不変） | 0/20・$34.8（不変） | 不変（35 日でも 20 GiB の中） |
| Amplify × Next.js（Aurora） | 0/20・$124.6（不変） | 0/20・$87.3（不変） | 不変（差分は月 1 セント未満） |

受託の基準プレイ（シード 1〜20）: **CF Paid・依頼を受ける（cf-paid-accept）だけが変わる**。依頼の来たシードで D1 の Time Travel が要件を満たして上乗せが入り、9/20 → **11/20**（golden のシード 42 は $1,589.92・goal → $1,769.92・won）。
乗り換えた先の Vercel Pro + Supabase（既定）は満たさないので、乗り換えた後は「契約の収益が入らなかった」になる。ほかの基準プレイ（依頼を断る・SLA だけ受ける）は不変（窓の出来事は出来事ごとの乱数の列なので、他の出来事の月は動かない）。

### 19.4 残した点

- 保持の日数を 2 択より細かく選ぶこと（Supabase の 14・28 日、RDS の 1 日など）・Supabase の Small の pooler の接続 400 を判定に使うこと（今は Micro の 200）。
- Cloud SQL の PITR のログの量・Enterprise Plus（ログ 14 日）・Firestore の日次 / 週次のバックアップ（$0.038 / GiB 月）・DynamoDB のオンデマンドのバックアップ。
- 実際に壊れて戻す出来事（誤操作・不具合）と、戻せない構成で起きること（データの損失・満足度）。今は依頼の要件のカードだけで、新しい障害の出来事は足していない。

## 20. アプリのメールの送信（2026-11-02・D-95）

> 業務アプリ・コミュニティで要るメール（登録の確認・パスワードの再設定・業務の通知・コメントの通知）の費用を数える。部品「メール送信」（スロット `email`）を足し、
> Workload にメールの通数（利用者あたり + 書き込みあたり）を足した。数え方は prd/04 §3.10、スキーマの置き方は prd/03 §5。

### 20.1 確かめた公式の事実（2026-11-02 取得）

| サービス | 料金・上限 | 出典 |
|---|---|---|
| Amazon SES（東京） | （2026-11-03 にプランの体系を再確認 → §24.1）送信は受け取る人 1 人ごとに 1,000 通 $0.10。常時無料の通数は無い（無料の行はメールボックスのシミュレーターだけ）。添付は 1 GB $0.12。SMTP か API（HTTP）で、AWS の外のアプリからも送れる | Price List API（AmazonSES・版 2026-10-27）・[料金](https://aws.amazon.com/ses/pricing/)・[送信の設定](https://docs.aws.amazon.com/ses/latest/dg/send-email.html) |
| Resend | Free: 月 3,000 通・1 日 100 通（UTC の暦日）、超過の料金なし。Pro: 月 $20 で 5 万通込み、超過 1,000 通 $0.90（込みの 5 倍で止まる）。（10 万通 $35 の段は §24.1）SLA は Enterprise だけ | [料金](https://resend.com/pricing)・[上限](https://resend.com/docs/knowledge-base/account-quotas-and-limits)・[Node.js の送り方](https://resend.com/docs/send-with-nodejs) |
| Cloudflare Email Service（送信） | ベータ（「Email Sending Beta」）。Workers Paid で月 3,000 通込み、超過 1,000 通 $0.35。Workers Free では使えない（確かめた宛先だけ）。新しいアカウントは控えめな 1 日の上限から（数値の記載なし） | [料金](https://developers.cloudflare.com/email-service/platform/pricing/)（最終更新 2026-06-09）・[概要](https://developers.cloudflare.com/email-service/)・[上限](https://developers.cloudflare.com/email-service/platform/limits/)（2026-10-30） |
| Supabase Auth の組み込みのメール | チームのメンバーにしか送れず（他は「Email address not authorized」）、1 時間 2 通。本番では自前の SMTP を設定するよう求めている | [auth-smtp](https://supabase.com/docs/guides/auth/auth-smtp) |

確かめられなかったこと: SendGrid の料金（公式の料金ページがリダイレクトを繰り返して読めない。第三者の記事は無料のプランの廃止を伝える。入れていない）・Resend の日本の消費税の扱い（記載なし。税抜のまま）・Resend Free の上限に当たったときの振る舞い（FAQ は知らせて上のプランを勧めるとだけ。送れないとみる）。

### 20.2 入れた形

- estimator: Workload の `email`（`perMau`・`perWrite`）・経路を持たないノード `email-sender`・資源 `emails`（prd/04 §3.10）。
- catalog: 料金データに Workers Paid の `email-sending`（プール 3,000 通）・AWS のプラン `ses`・新しい事業者 `resend`（Free は 1 日 100 通の日次のプールで `block`・Pro は基本料 $20 + 5 万通のプール）。`stacks/email.ts`（`withEmail`）が構成の最後にノードを 1 つ足す。
- 部品「メール送信」（`email`）:

| 構成 | 構成の既定（`default`） | 選べる別の送り先 |
|---|---|---|
| Cloudflare Paid | 自前の Email Service | AWS: SES・Resend: Free・Resend: Pro |
| Cloudflare Free | Amazon SES（Email Service は Free で使えず、Resend Free は日次の上限で止まる） | 同じ（SES は既定と同じ） |
| AWS（Amplify・OpenNext） | Amazon SES（同じアカウント） | Resend: Free・Resend: Pro |
| Vercel・Netlify・Google Cloud・さくらの VPS | Amazon SES（自前の送信が無く、いちばん安い従量・止まる上限が無い） | Resend: Free・Resend: Pro |

- 既定の送り先のアカウント（SES の AWS など）は構成の既定に含めるので、D-52 の維持の手間は数えない（Vercel + Supabase の Supabase と同じ規則）。替えて増えたアカウント（Resend・Cloudflare Paid からの AWS）は数える。
- 稼働率の SLA の要件（D-24）はメールの送り先を見ない（アプリの稼働に関わらない。D-93 のバックアップの置き場と同じ）。
- Resend Pro の超過は込みの 5 倍（25 万通）で次の請求の期間まで止まる。制限 `monthly-cap`（測り方 `emails-per-month`・`block`）で判定し、上限を超えた分は送れないので課金しない（OCL-F37D88E8）。
- 差し替えの手間は 1（API のキーと送る元のドメインの認証を設定し直す。ゲーム上の仮定）。
- 仮定（ゲーム上の仮定・出典なし）: 記事は利用者の 2% / 月（登録の確認・パスワードの再設定）+ 書き込み 10 回に 1 通（コメントの通知）。受託は利用者 1 人に月 10 通（申請・承認・催促の通知）。

### 20.3 基準プレイ（何もしない・シード 1〜20。達成数・12 か月の費用の平均 / 月）

**CF Paid × Next.js（目標の根拠）は達成が不変で、費用が上がった**（記事 20/20 $15.25 → $17.95・受託 20/20 $5.67 → $13.43）。目標の額は据え置いた（D-95）。
Email Service は込みの 3,000 通を超えると 1,000 通 $0.35 で SES（$0.10）より高く、通数が伸びる受託ほど差が開く（SES に替えると記事 $16.32・受託 $8.25）。

| 構成 × フレームワーク | 記事 前 → 後 | 受託 前 → 後 |
|---|---|---|
| CF Paid × Next.js | 20/20 $15.25 → 20/20 $17.95 | 20/20 $5.67 → 20/20 $13.43 |
| CF Paid × SPA | 20/20 $14.53 → 20/20 $16.75 | 20/20 $5.69 → 20/20 $14.35 |
| さくらの VPS 2GB × Next.js | **10/20** $13.05 → **9/20** $13.94 | 0/20 $13.05 → 0/20 $15.22 |
| さくらの VPS 2GB × SPA | 0/20 → 0/20 | **1/20** → **0/20** $15.32 |
| さくらの VPS 4GB × Next.js | 0/20 → 0/20 $27.29 | **8/20** $26.40 → **4/20** $28.58 |
| さくらの VPS 4GB × SPA | 0/20 → 0/20 | **12/20** $26.40 → **8/20** $28.69 |
| Amplify × Next.js | 10/20 $51.91 → $52.98 | 20/20 $15.03 → $17.33 |
| OpenNext × Next.js | 17/20 $36.68 → $37.75 | 20/20 $1.81 → $4.11 |
| Google Cloud × Next.js | 0/20 $62.05 → $63.12 | 20/20 $12.22 → $14.79 |
| Vercel Pro × Next.js | 0/20 $123.63 → $124.70 | 0/20 $46.44 → $48.96 |
| Netlify Pro × Next.js | 0/20 $89.30 → $90.37 | 0/20 $45.04 → $47.55 |

ほかに達成が変わったもの: 受託 × Vercel Pro × Neon（Next.js 6/20 → 0/20・SPA 18/20 → 14/20）・Netlify Pro × Neon（Next.js 14/20 → 6/20・SPA 18/20 → 16/20）・Netlify Personal × Neon × Next.js 19/20 → 14/20・
受託 × CF Paid の Astro + VPS 2GB の API 12/20 → 9/20、記事 × Netlify Pro × Neon + 画像だけ Cloudflare 7/20 → 3/20・VPS 2GB の SPA → Next.js の作り直しの比較で始めから Next.js 10/20 → 9/20。
golden: 受託のシード 42 の「CF Paid・依頼を受ける」$1,769.92・won → $1,680.24・goal、シード 3 の同じ基準プレイ $1,726.18・won → $1,543.64・goal。記事のシード 42 の VPS・SLA と、シード 3 の Vercel Pro → CF Paid が won → goal。
Resend に替えると: Free はどの構成も 1 日 100 通に当たって止まる（受託は 1 か月目から）。Pro は月 $20 で、Google Cloud × 受託は 20/20 → 18/20。
（D-117 で、送信の上限に当たってもサイトは止まらず、届かないメールの分だけ機能の満足度を下げる形に改めた。prd/07 §11.14）

### 20.4 残した点

- メールの通数の仮定（利用者・書き込みあたり）の確かめ・出来事（大量の通知・送信の失敗・迷惑メールの扱いで届かない）。→ 上限に当たって届かない月と、話題の日の登録の確認の集中は D-117（prd/07 §11.14）。迷惑メールの扱い・Email Service の 1 日の上限は公式の数値が無く、入れていない。
- ~~Resend Pro の上の段（10 万通 $35）~~ → D-110（§24.1。部品「Resend: Pro（10 万通）」）・Scale、SES の専用 IP・Virtual Deliverability Manager、添付ファイルの量。
- SES のプランの体系（2026-07-21 から新しいアカウントは Essentials で始まる）→ D-110（§24.1。à la carte で数える）。
- Cloudflare Email Service の 1 日の上限（数値の記載なし・数えていない）とベータが終わったときの料金の見直し。VPS から自前のメールサーバーで送る形。

## 21. ドメインと DNS（2026-11-02・D-96）

> どの構成でも実際に払うドメインの登録料と DNS の費用を、数え方をそろえて入れる。部品にはせず、構成の既定の DNS だけを持つ（差は月 $0〜0.5 で、選ぶほどの差ではない）。
> 数え方は prd/04 §3.11、年額の基本料は prd/03 §3。

### 21.1 確かめた公式の事実（2026-11-02 取得）

| 対象 | 料金・条件 | 出典 |
|---|---|---|
| Amazon Route 53 | パブリックのホストゾーンは月 $0.50（最初の 25 ゾーン）。標準の問い合わせは 100 万件 $0.40（月 10 億件まで）、その先 $0.20。CloudFront の distribution・ELB・S3 のウェブサイトのエンドポイントへのエイリアスの問い合わせは無料 | [料金](https://aws.amazon.com/route53/pricing/) |
| Google Cloud DNS | 無料の分は無い。ゾーンは 1 時間 $0.000273973（25 ゾーンまで。月 約 $0.20）で、使っていなくても課金。問い合わせは 100 万件 $0.40（月 10 億件まで）、その先 $0.20 | [料金](https://cloud.google.com/dns/pricing) |
| Firebase Hosting | DNS を持たない。独自のドメインは使っている DNS の事業者に A・TXT のレコードを足す | [custom-domain](https://firebase.google.com/docs/hosting/custom-domain) |
| Cloudflare DNS | プランの表で「Fast, Easy-to-use DNS」が Free から全プランにある。製品ページは「our DNS is free」 | [プラン](https://www.cloudflare.com/plans/)・[DNS](https://www.cloudflare.com/application-services/products/dns/) |
| Cloudflare Registrar | 登録所と ICANN の価格を上乗せなしで払う（at cost）。Registrar のドメインは Cloudflare のネームサーバーを使う（他社のネームサーバーは不可）。.com の額は公式の文書に無い（検索の画面に出る） | [FAQ](https://developers.cloudflare.com/registrar/faq/) |
| .com の原価 | Verisign は .com の登録所の卸値を 2026-11-01 から $10.26 → $10.97 に上げた。ICANN の手数料は 1 件 1 年 $0.20（2025-07-01 から）。合計 $11.17 / 年 | [Verisign の 2026 年 1〜3 月期の発表（SEC）](https://www.sec.gov/Archives/edgar/data/1014473/000101447326000019/q12026earningsrelease.htm)・[ICANN](https://www.icann.org/en/announcements/details/icann-accredited-registrars-approve-registrar-level-fees-for-fiscal-year-2026-21-07-2025-en) |
| さくらの VPS | ネームサーバーが標準の機能で、2GB 以下は 5 ゾーン・4GB 以上は 10 ゾーンまで無料 | [仕様](https://vps.sakura.ad.jp/specification/) |
| さくらのクラウドの DNS | 1 ゾーン月 44 円（税込）。問い合わせ・転送の従量課金なし（VPS の構成では使わない。記録だけ） | [DNS](https://cloud.sakura.ad.jp/products/dns/) |
| さくらのドメイン | .com 3,220 円 / 年（税込。記録だけ。原価より高い） | [さくらのドメイン](https://domain.sakura.ad.jp/) |

確かめられなかったこと: Vercel・Netlify の DNS が無料であること（文書に料金の記載が無く、料金表にも DNS の項目が見当たらない。課金の項目が無いことからの読みで $0 とした）・
Route 53 Domains・Vercel・Netlify の .com の登録の額（入れていない。原価に揃えた）・ICANN の手数料の 2026-07 以降の年度の額（告知の PDF を読めなかった。同じ $0.20 とみた）・
登録業者ごとの日本の消費税の扱い（未確認。税抜のまま）。cfdomainpricing.com（第三者）は .com を $10.46 と出していたが、2026-11-01 の値上げ前の額とみて使わない。

### 21.2 入れた形

- **ドメインの登録**: どの構成でも同じ .com を 1 つ持つ。額は登録業者の上乗せの無い原価 $11.17 / 年（新しい料金データ `registrar` のプラン `com`）を **12 で割って毎月の費用に入れる**（$0.93 / 月）。
  年額の扱いは今まで無かったので、基本料に `per: 'year'` を足した（prd/03 §3）。月割りにしたのは、ゲーム・見積モードが月の費用を積む作りで、年に 1 回の前払いを特定の月に置くと
  その月だけ所持金が跳ね、構成の比較（月額）にも出ないため。登録業者の上乗せ（Route 53・さくらのドメインなどは原価より高い）と初年度の割引は数えない（構成の比較の差にはしない）。
- 登録の課金のアカウントは土台の事業者のアカウントに含める（Cloudflare Registrar・Route 53 Domains・Vercel・Netlify・さくらはどれも自前で登録を売る。Google Cloud は Cloud Domains が終わっているので外の登録業者だが、
  同じ扱いにした）。アカウントが増えないので D-52 の維持の手間は数えない。
- **構成の既定の DNS**:

| 構成 | DNS | 費用 | ノード |
|---|---|---|---|
| Cloudflare（Free・Paid） | Cloudflare の DNS | 無料 | なし |
| Vercel（Hobby・Pro） | Vercel の DNS | 料金の項目なし | なし |
| Netlify（Free・Personal・Pro） | Netlify DNS | 料金の項目なし | なし |
| さくらの VPS | VPS に付くネームサーバー | 無料（5・10 ゾーン） | なし |
| AWS（Amplify・OpenNext） | Route 53 | ゾーン $0.50 / 月。サイトの名前は CloudFront へのエイリアスで、問い合わせは無料 | `dns`（`aws/route53`） |
| Google Cloud | Cloud DNS（Firebase Hosting に DNS が無い。同じアカウントで持てる） | ゾーン 約 $0.20 / 月 + 問い合わせ 100 万件 $0.40 | `dns`（`gcp/cloud-dns`） |

- DNS の問い合わせは閲覧に比例する（`dns-queries` = PV × 0.1 × 課金される割合）。**1 閲覧あたり 0.1 件はゲーム上の仮定**（名前を引くのは訪問の初めだけで、ブラウザ・OS・リゾルバが TTL の間キャッシュする）。
  Cloud DNS で 30 万 PV なら月 3 万件・$0.012 で、仮定が 10 倍ずれても月 $0.1 程度。
- 乗り換え中（新旧の両方を払う月。D-18 U-5）は、同じドメインなので新しい構成の側では登録料を数えない（DNS のゾーンは並行して動かす間それぞれにあるので数える。OCL-A580D510）。
- 稼働率の SLA の要件（D-24）はドメインと DNS を見ない（メール・バックアップの置き場と同じ。DNS が止まればサイトに届かないので、本来は見るべき。残した点）。

### 21.3 基準プレイ（何もしない・シード 1〜20。達成数・12 か月の費用の平均 / 月）

**CF Paid × Next.js（目標の根拠）は達成が不変で、登録料の分だけ費用が上がった**（記事 20/20 $17.95 → $18.88・受託 20/20 $13.43 → $14.36）。目標の額は据え置いた（D-96）。
どの構成も $0.93 上がり、AWS は Route 53 のゾーンで $1.43、Google Cloud は Cloud DNS で $1.16〜1.17 上がった。

| 達成が変わった行 | 前 → 後 |
|---|---|
| 記事 × さくらの VPS 2GB × Next.js（静的書き出しも同じ） | 9/20 $13.94 → 8/20 $14.87 |
| 記事 × Amplify × Next.js | 10/20 $52.98 → 9/20 $54.41 |
| 記事 × Amplify × SPA・OpenNext × SPA | 19/20 $16.26 → 18/20 $17.69 |
| 記事 × OpenNext × Next.js | 17/20 $37.75 → 15/20 $39.18 |
| 受託 × さくらの VPS 4GB × Next.js・Astro・静的書き出し | 4/20 $28.58 → 3/20 $29.51 |
| 受託 × さくらの VPS 4GB × SPA | 8/20 $28.69 → 6/20 $29.62 |
| 受託 × Vercel Pro の Next.js・Astro で API（と DB）を Workers に置く | 20/20 → 19/20 |
| 受託 × Netlify Pro × Neon（Next.js・SPA） | 6/20 → 0/20・16/20 → 14/20 |
| 受託 × Netlify Personal × Neon × Next.js | 14/20 → 8/20 |
| 記事 × Netlify Pro × Neon + 画像だけ Cloudflare × Next.js | 3/20 → 1/20 |

golden: 記事のシード 3 の「VPS・前段の CDN」が $1,730.88・won → $1,719.71・goal。ほかの golden は所持金が $2〜17 減るだけで結果は不変。網羅テストは通る。

### 21.4 残した点

- 登録業者ごとの額（Route 53 Domains・Vercel・Netlify・さくらのドメイン）と、登録業者を選ぶ部品。Cloudflare Registrar が Cloudflare の DNS を前提にすることの扱い（今は額だけを使う）。
- 稼働率の SLA の要件で DNS を見ること（Route 53・Cloud DNS の SLA は未取得）。
- メールの送信の認証（SPF・DKIM）の TXT の問い合わせ（Route 53 ではエイリアスでなく標準の問い合わせ）。1 閲覧あたりの問い合わせの仮定の確かめ。
- 見積モード・ゲームの画面で、無料の DNS（Cloudflare・Vercel・Netlify・さくら）を注記として出すこと（今は明細に出ない）。
- Vercel・Netlify の DNS が無料であることの確かめ。.com の卸値の次の値上げ（施行日つきの予告として持つ）。

## 22. 長期の利用の確約（確約・予約・年払い。2026-11-02・D-97）

> 長期の利用を約束して割り引きを受ける仕組みを、ゲームの行動「確約する」として選べるようにする（安さと柔軟さの引き換え）。期間は 1 年だけ（3 年は 12 か月のゲームで扱いにくい）。
> 料金データの形は prd/03 §13、ゲームの行動は prd/07 §11.13。

### 22.1 確かめた公式の事実（2026-11-02 取得・東京）

| 対象 | 料金・条件 | 出典 |
|---|---|---|
| RDS のリザーブドインスタンス（db.t4g.micro・PostgreSQL・Single-AZ） | オンデマンド $0.025 / 時間。1 年: 前払いなし $0.0197 / 時間・一部前払い $82 + $0.0093 / 時間・全額前払い $161。前払いなしは使っていなくても期間中の毎時間を課金し、取り消せない。時間の料金だけを割り引き、ストレージ・バックアップ・I/O には効かない | [Price List（AmazonRDS・東京・版 2026-10-29）](https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AmazonRDS/current/ap-northeast-1/index.json)・[利用者ガイド](https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/USER_WorkingWithReservedDBInstances.html) |
| Compute Savings Plans（Lambda） | 1 時間あたりの額を 1 年・3 年確約する。Lambda の x86 の duration は 1 年・前払いなし $0.000015・全額前払い $0.0000142 / GB 秒（オンデマンド $0.0000166667。10.0%・14.8%）。リクエストは $0.20 / 100 万のまま。確約を超えた分はオンデマンド、その時間の確約は持ち越せない。Fargate・EC2 にも効く（catalog の構成は使っていない） | [Price List（AWSComputeSavingsPlan・東京・版 2026-10-29）](https://pricing.us-east-1.amazonaws.com/savingsPlan/v1.0/aws/AWSComputeSavingsPlan/current/ap-northeast-1/index.json)・[概要](https://docs.aws.amazon.com/savingsplans/latest/userguide/what-is-savings-plans.html)・[当て方](https://docs.aws.amazon.com/savingsplans/latest/userguide/sp-applying.html) |
| Cloud Run の確約利用割引（Compute flexible CUD） | 1 時間あたりの使用の額を 1 年・3 年確約する。リクエストで課金する設定のサービスは 1 年・3 年とも 17%（インスタンスで課金する設定は 1 年 28%・3 年 46%）。超えた分はオンデマンド。ネットワークの料金には効かない | [Cloud Run CUD](https://docs.cloud.google.com/run/cud) |
| Cloud SQL の確約利用割引 | 1 年 25%・3 年 52%。CPU とメモリに効き、ストレージ・バックアップには効かない。**共有の vCPU の種類（db-f1-micro・db-g1-small）は対象外**（catalog の Cloud SQL は db-f1-micro なので確約の行動は無い） | [Cloud SQL CUD](https://docs.cloud.google.com/sql/docs/postgres/cud) |
| さくらの VPS の年額（12 か月一括） | 2GB（東京）は月額 1,958 円・年額 21,538 円、4GB は 3,960 円・43,560 円（税込。月額の 11 か月分）。12 か月一括のままスケールアップすると「スケールアップ先の 1 年分 − 今のプランの使っていない分（日割り・税抜の年額 / 契約日数）」を払う | [仕様](https://vps.sakura.ad.jp/specification/)・[スケールアップ](https://manual.sakura.ad.jp/vps/server/scaleup.html) |

確かめられなかったこと: さくらの年額の途中解約で使っていない分が戻るか（仕様・マニュアルに記載なし。戻らない側に置いた）・Cloud Run の CUD がリクエストの料金に効くか（文書の例は vCPU 秒・GiB 秒だけ。効かない側に置いた）・CUD・Savings Plans と無料枠の順（無料枠を引いた後の明細の額に当てた）。
記録だけ（入れていない）: AWS の Database Savings Plans（1 年・前払いなしだけ。東京の Aurora Serverless v2 の I/O-Optimized は $0.13 / ACU 時間でオンデマンド $0.20 の 35% 引き。db.t4g は対象外。Price List の AWSDatabaseSavingsPlans）・一部前払い・3 年。

### 22.2 入れた形

| 確約（`provider:plan:id`） | 種類 | 支払いの形 | 覆う額 |
|---|---|---|---|
| `aws:rds-postgres-t4g-micro:reserved-instance` | 台数の予約（instance） | 前払いなし・全額前払い | 1 台の月 730 時間 |
| `aws:lambda:compute-savings-plan` | 時間あたりの額（spend） | 前払いなし（10%）・全額前払い（14.8%） | 結んだ月の Lambda の duration の額 |
| `gcp:cloud-run:flexible-cud` | 時間あたりの額（spend） | 前払いなし（17%。GCP の CUD は月ごとの請求） | 結んだ月の CPU・メモリ（アクティブと待機）の額 |
| `sakura-vps:2gb-tokyo:annual`・`4gb-tokyo:annual` | 基本料の前払い（prepay） | 全額前払い（年額） | 基本料の月額 |

- 確約は対象の事業者・プランの明細（無料枠を引いた後のオンデマンドの額）に当てる。覆った分を割り引き（明細に負の行）、前払いなしは毎月の支払い、全額前払いは結んだ月に一度だけ払う（明細の種類 `commitment`）。
- 構成ではなく明細に当てるので、乗り換え・部品の切り替えで対象を使わなくなると割引は無くなり、支払いは残る（取り消せない）。乗り換え先・API の置き場で同じプランを使えば割引は続く（同じアカウント・リージョンの読み）。
- 時間あたりの額は月の平均で当てる（時間ごとの揺れで確約が余る分・超える分は数えない。割引を少し大きく見る近似）。

### 22.3 基準プレイ（何もしない / 確約する・シード 1〜20。達成数・12 か月の費用の平均 / 月・確約で減った額の合計の平均）

確約ありは「結べる最初の月に結ぶ」: RDS は始める画面で前払いなし（全額前払い $161 は始めの所持金 $60 を超える）、さくらの年額は前払いが所持金に収まった月、Lambda・Cloud Run は対象の使用（無料枠を超えた分）が出た最初の月の水準で前払いなし。
**確約なしの結果は D-96 の表から不変**（CF Paid × Next.js は記事 20/20 $18.88・受託 20/20 $14.36。golden も不変）。

| シナリオ × 構成（Next.js） | 確約なし | 確約あり | 確約で減った額 |
|---|---|---|---|
| 記事 × AWS（Amplify）× RDS | 0/20 $74.98 | 0/20 $71.11 | $46.43 |
| 記事 × OpenNext × RDS | 8/20 $59.75 | 8/20 $56.19 | $42.67（全額前払いに替えると $42.87） |
| 記事 × OpenNext（DynamoDB） | 15/20 $39.18 | 15/20 $39.49 | **−$3.76**（流量の増えた月に無料枠を超えた使用の水準で結び、その後は無料枠に収まって確約が余った） |
| 記事 × Google Cloud（最小インスタンス 0） | 0/20 $64.29 | 0/20 $65.24 | **−$11.43**（同じく確約が余った） |
| 記事 × Google Cloud（最小インスタンス 1） | 0/20 $73.63 | 0/20 $72.32 | $15.78 |
| 記事 × さくらの VPS 2GB | 8/20 $14.87 | 9/20 $15.30 | $2.39（前払いの後に障害で終わるシードは損） |
| 記事 × さくらの VPS 4GB | 0/20 $28.21 | 0/20 $29.38 | $1.87 |
| 受託 × AWS（Amplify）× RDS | 0/20 $38.52 | 0/20 $34.65 | $46.43 |
| 受託 × OpenNext × RDS | 19/20 $25.30 | **20/20** $21.43 | $46.43 |
| 受託 × Google Cloud（最小インスタンス 0） | 20/20 $15.94 | 20/20 $16.00 | −$0.72 |
| 受託 × Google Cloud（最小インスタンス 1） | 20/20 $25.36 | 20/20 $24.02 | $16.08 |
| 受託 × さくらの VPS 2GB | 0/20 $16.13 | 0/20 $16.57 | $2.18 |
| 受託 × さくらの VPS 4GB | 3/20 $29.49 | **6/20** $30.36 | $4.84 |

- Amplify × SPA・OpenNext（受託）・CF Paid は確約の対象の使用が無い（Lambda は無料枠の中・Cloudflare に確約の仕組みなし）ので行が同じ。
- 費用の平均が確約ありで上がる行（さくら）は、前払いの月の費用に 1 年分（の残りの月数の分）が乗るため。所持金は確約ありのほうが多い。

### 22.4 残した点

- 時間ごとの使用で確約を当てること（ピークの時間帯は超え、夜は余る）。Savings Plans の確約の額を選べること（今は結んだ月の使用の水準だけ）。
- Database Savings Plans（Aurora Serverless v2）・一部前払い・3 年・EC2 Instance Savings Plans。
- ゲームの終わりの後の月の支払い（前払いなしで、乗り換えで使わなくなった確約の残りの月）を評価に入れること。
- さくらの年額の途中解約の返金の確かめ・Cloud Run の CUD がリクエストに効くかの確かめ。
- 見積モードの構成の比較の表・費用の曲線に確約の月額を出すこと（今は明細の下の注記だけ）。始める画面の 1 か月目の費用の見込みに確約を含めること。

## 23. 転送の安い従量の CDN: Bunny（2026-11-02・D-98）

以前の指摘「AWS だと output transfer の量が多くなると厳しい」には画像だけ Cloudflare（D-52）で対応した。ここでは Cloudflare に寄せない別の選択肢として、
**転送の単価が安い従量の CDN の Bunny（bunny.net）**を、画像の配信と前段の CDN に差せるようにした。料金は `providers/bunny.ts`、組み合わせは `stacks/cross.ts`（`CROSS_PAIRS`）、
ノードは `stacks/bunny.ts`。

### 23.1 確かめた公式の事実（2026-11-02 取得）

| 項目 | 事実 | 出典 |
|---|---|---|
| CDN の転送（Standard network・119 拠点） | 地域ごとの単価: Europe & North America $0.01/GB・Asia & Oceania $0.03/GB・South America $0.045/GB・Middle East & Africa $0.06/GB。段の割引は無い | [CDN の料金](https://bunny.net/pricing/cdn/)・[料金](https://bunny.net/pricing/) |
| CDN の転送（Volume network・10 拠点） | First 500 TB $0.005/GB・500 TB〜1 PB $0.004・1〜2 PB $0.002・2 PB〜は問い合わせ。アジアの拠点の一覧に「Tokyo (Volume)」がある | 同上・[アジアの拠点](https://bunny.net/cdn/content-delivery-asia/) |
| 要求の課金 | 「No Request Fees」「Only pay for the bandwidth you actually use」 | [CDN の料金](https://bunny.net/pricing/cdn/) |
| 月の最低額 | 「$1 monthly minimum」（CDN・Storage のページとも） | [料金](https://bunny.net/pricing/)・[Storage の料金](https://bunny.net/pricing/storage/) |
| Bunny Storage | Standard（HDD）は 1 地域 $0.01/GB・2 地域 $0.02・3 地域 $0.025（追加 1 地域ごと +$0.005、9 地域まで）。Edge（SSD）は 1 地域 $0.02/GB。「Free traffic to Bunny CDN」「No API fees」「Free API egress」。地域に東京がある | [Storage の料金](https://bunny.net/pricing/storage/) |
| Storage を CDN のオリジンに | Pull Zone の Origin Type を「Bunny Storage Zone」に。アップロードは HTTP API の PUT（`storage.bunnycdn.com`） | [Storage の手順](https://bunny.net/docs/storage/quickstart.md) |
| Pull Zone | 「A Pull Zone connects your origin server to the Bunny CDN network」「If not cached, the edge fetches from your origin, caches the response, and delivers it」 | [CDN の文書](https://bunny.net/docs/cdn.md) |
| Bunny Optimizer | 「$9.50/website」・「Unlimited requests / optimizations / transformations FREE」・「Fixed monthly price, regardless of your traffic and scale」・時間ごとの課金 | [Optimizer の料金](https://bunny.net/pricing/optimizer/) |
| 画像の変換 | Pull Zone で Optimizer を有効にし、Dynamic Image API を有効にすると `?width=500`・`?quality=75&format=webp` で変換。結果は拠点でキャッシュ | [Dynamic Images](https://bunny.net/docs/optimizer/dynamic-images/overview.md) |
| SLA | 「99.99% Uptime Guarantee」。下回った月は利用に応じたクレジット（10〜59 分で 12 時間分 … 7 時間以上で 240 時間分）。利用規約は CDN の目標を 99.995% と書く | [SLA](https://bunny.net/sla/)・[利用規約](https://bunny.net/tos/) |
| 試用・支払い | 14 日の無料の試用（カードなし）。「All payments are paid in advance and are not refundable」。月の転送の上限で超える請求を止められる（Overcharge Protection） | [利用規約](https://bunny.net/tos/)・[CDN の料金](https://bunny.net/pricing/cdn/) |
| Next.js | next/image の loaderFile の公式の例（Akamai・CloudFront・Cloudinary・Cloudflare など 16）に Bunny は無い | [next.config.js の images](https://nextjs.org/docs/app/api-reference/config/next-config-js/images) |

- **未確認**: 日本がどの地域の単価か（料金ページは地域の名前だけ）・日本の閲覧を Volume network の単価で配れるか・日本の消費税（料金ページ・SLA・利用規約に記載なし。`tax/japan.ts` は `unconfirmed`）・Storage から CDN 以外への転送の単価。

### 23.2 入れた形

- **料金データ**（`bunny`。USD・税抜）: プラン `standard`（CDN の転送 $0.03/GB・Storage $0.01/GB 月。要求・Storage の API・Storage → CDN の転送は課金なし）と `optimizer`（基本料 $9.50 / 月・ノードごと・変換は $0）。
  - 転送は **Asia & Oceania の $0.03/GB**（解釈: 日本の閲覧者は東京などアジアの拠点から配られる。退けた読み: Europe & North America の $0.01・Volume network の $0.005）。Volume network は入れていない。
  - **月の最低額**は、D-85 の最小の課金量（メーターごとの量の最小）でなく、**基本料 $1 + 同じ額のクレジット（従量すべてに当たる）**で表す（請求 = max($1, 従量)。Vercel Pro の $20 と同じ形）。
    Optimizer の月額は別のプランの明細なので最低額のクレジットに当たらず、従量が $1 未満の月は最大 $1 高めに出る（高めの側）。
  - SLA は `offered`（99.99%）。部品だけの事業者で、セルフサービスのまま SLA がある（catalog のテストを直した）。
- **部品**（`CROSS_COMPONENTS`。`platform: 'bunny'`。アカウントの手間は D-52 のとおり Bunny のアカウントが 1 つ増える）:
  - 画像: `bunny-images`（Storage に置き Optimizer で変換。振る舞いは `images`）・`bunny-resize`（投稿のときに縮めて Storage に置く。振る舞いは `resize`）。
    差せる土台は画像だけ Cloudflare と同じ Vercel・AWS（Amplify・S3 + CloudFront の SPA）・OpenNext・Netlify・Google Cloud。外すノード・投稿の経路は `hostImageShape` をそのまま使い、
    投稿はサーバーが受けて Storage に PUT し、**送るデータは土台の外への転送**（Lambda・OpenNext → AWS のインターネットへの転送、Cloud Run → Premium Tier、Netlify の関数 → Netlify の転送量。Vercel・Amplify は料金の文書に項目が無く数えない）。
    経路は `image-read: bunny-img → bunny-storage`・`image-write: … → bunny-storage`・`image-transform: bunny-optimizer`。CDN のヒット率は画像の他の CDN と同じ 0.9（仮定）。
  - 前段の CDN（`frontCdn` の `bunny`。静的と画像だけ）: **Amplify の Next.js**（自前の CloudFront の前段と同じ形。外れた分と HTML・API は Amplify の配信としても課金される読み）と
    **さくらの VPS**（Cloudflare の「静的と画像だけ」と同じヒット率。VPS に届く量も同じ）。課金だけが Bunny。HTML もキャッシュする形は入れていない（パージの API の確かめが要る）。
    VPS の API の応答のキャッシュは Cloudflare の前段（Cache Rules）だけで、Bunny の前段では選べない（`componentConflict`）。
  - `CROSS_PAIRS` に 7 行（画像 × 5 土台・前段 × Amplify・VPS）。D-91 では「前段は土台のスロットの部品なので表に載せない」としたが、Bunny は部品だけの事業者なので、前段の部品も表で許す。
  - OpenNext・SPA は最初から CloudFront があり、Vercel・Netlify・Google Cloud には前段のスロットが無いので、Bunny の前段は入れていない（画像だけ Bunny で配る）。
- **説明文**（`COMPONENT_FLAVOR`）: `bunny:images:*`・`bunny:frontCdn:bunny`。始める画面・ゲーム中の差し替え・見積モードは選択肢の一覧（`componentsOf`）から自動で出る。網羅テスト（combo-sweep）にも自動で入る。

### 23.3 基準プレイ（何もしない・シード 1〜20。達成数・12 か月の費用の平均 / 月）

**既定の結果・CF Paid × Next.js（記事 20/20 $18.9・受託 20/20 $14.4）・golden・網羅テストは不変**（Bunny は選んだときだけ効く）。

| 構成 × 画像 / 前段 | 記事 | 受託 |
|---|---|---|
| Amplify Next・既定（縮めて S3 + CloudFront） | 9/20 $54.4 | 20/20 $18.8 |
| 〃 画像だけ Cloudflare（縮める / 変換） | 20/20 $34.7 / 20/20 $44.6 | 20/20 $18.8 |
| 〃 Bunny（縮める / 変換） | 0/20 $61.6 / 8/20 $51.4 | 20/20 $18.8 |
| 〃 既定 + 前段 自前の CloudFront / **Bunny** | 10/20 $50.9 / **14/20 $43.3** | 20/20 $16.6 / $17.9 |
| 〃 Amplify の最適化 + 前段 CloudFront / Bunny | 20/20 $25.2 / 20/20 $34.8 | 20/20 $16.6 / $17.9 |
| 〃 Cloudflare で縮める + 前段 Bunny | **20/20 $23.6** | 20/20 $17.9 |
| Amplify SPA・既定 / Cloudflare で縮める / Bunny（縮める / 変換） | 18/20 $17.7 / 20/20 $5.1 / 4/20 $28.5 / 20/20 $20.8 | 20/20 $7.9 |
| OpenNext・既定 / Cloudflare で縮める / Bunny（縮める / 変換） | 15/20 $39.2 / 20/20 $7.2 / **20/20 $34.0 / 20/20 $23.9** | 20/20 $5.5 |
| Google Cloud・既定 / Cloudflare で変換 / Bunny（縮める / 変換） | 0/20 $64.3 / 20/20 $38.0 / 1/20 $55.0 / **20/20 $44.9** | 20/20 $15.9 |
| Vercel Pro・既定 / Cloudflare で変換 / Bunny で変換 | 0/20 $125.6 / $92.3 / $99.2 | 0/20 $49.9 |
| Netlify Pro・既定 / Cloudflare で変換 / Bunny で変換 | 0/20 $91.3 / $69.7 / $76.5 | 0/20 $48.5 |
| さくらの VPS 2GB・前段なし / Cloudflare / Bunny | 8/20 $14.9 / 13/20 $14.9 / 6/20 $25.0 | 0/20 $16.1 / $16.1 / $17.4 |
| さくらの VPS 4GB・前段なし / Cloudflare / Bunny | 0/20 $28.2 / 4/20 $28.2 / 0/20 $38.4 | 3/20 $29.5 / 3/20 $29.5 / 0/20 $30.8 |

- **Cloudflare との比較**: 画像の配信は、どの規模でも **R2（転送が無料）のほうが安い**。Vercel Pro に差した画像のアカウントの月額（記事・Next.js）:

  | 月の PV | 3 万 | 10 万 | 30 万 | 100 万 | 300 万 | 1,000 万 |
  |---|---|---|---|---|---|---|
  | Cloudflare（R2 + Images で変換） | $5.15 | $5.15 | $5.15 | $5.15 | $5.15 | $5.15 |
  | Bunny（Storage + Optimizer） | $10.50 | $10.82 | $13.07 | $20.95 | $43.45 | $122.20 |
  | Cloudflare（R2 に縮めて置く） | $0.15 | $0.15 | $0.15 | $0.15 | $0.15 | $0.15 |
  | Bunny（Storage に縮めて置く） | $1.00（最低額） | $1.33 | $3.58 | $11.45 | $33.95 | $112.70 |

  Bunny が Cloudflare より得になるのは費用ではなく、**Cloudflare に寄せない構成**（DNS・ゾーンを Cloudflare に置かない）・変換を一意な変換の数でなく月額で払うこと（Images Paid の
  一意な変換 $0.50 / 1,000 の 5,000 の後と比べ、変換だけなら月 約 2.4 万を超えると Optimizer の $9.50 が安い。転送の分は別）・VPS の前で画像の割合の規約（D-91）を気にしないこと・SLA があること。
- **土台の転送との比較**: Bunny の $0.03/GB は土台の転送より安い（CloudFront の従量は常時無料 1 TB の後 $0.114/GB → **月 約 1.36 TB を超えると Bunny が安い**、Amplify の配信 $0.15/GB は最初から）。
  そのため Amplify の既定（縮めて S3 + CloudFront）の画像を Bunny に替えると、記事の規模（画像の多くが常時無料の 1 TB に収まる）では**かえって高い**（9 → 0/20）。一方で、Amplify の静的なファイル・
  OpenNext・Google Cloud の画像のように土台の転送の単価がそのままかかる分は Bunny で下がる（Amplify の前段 9 → 14/20・OpenNext の画像 15 → 20/20・Google Cloud の画像 0 → 20/20）。
- **Amplify Next × Bunny で縮める（0/20 $61.6）が既定（9/20 $54.4）より高い理由**（シード 1 の 6 か月目の明細で確かめた。二重計上・漏れは無い）: 3 つとも Amplify の配信 $14.67・SSR は同じで、
  画像の行だけが違う。既定は S3 + CloudFront で、画像の転送（この月 約 529 GB）が CloudFront の常時無料 1 TB に収まり **$0**（S3 の保存・GET・PUT で $0.57）。
  Cloudflare は R2 の転送が無料で保存 $0.17 だけ。Bunny は同じ 529 GB に $0.03/GB で **$15.86** + 保存 $0.21（最低額のクレジットは従量に吸収）。月の合計は $21.66 / $21.22 / $37.13。
  投稿の Storage への書き込みは Amplify の SSR から（料金の文書に項目が無く数えない。Cloudflare と同じ）。差の月 約 $15 と Bunny のアカウントの維持の手間（D-52）で、所持金の目標に届かなくなる。
- さくらの VPS では、前段の効き（VPS の回線・CPU）は Cloudflare と同じで、転送の分（月 約 $10）だけ高く達成も下がる。受託 × VPS 4GB の Bunny の前段は SLA の要件を満たしたまま置けるが、費用で 3 → 0/20。

### 23.4 残した点

- Volume network（日本の閲覧がその単価で配られるかの確かめ）・Storage の複数の地域の複製・Edge（SSD）。
- Bunny の前段で HTML もキャッシュする形（パージの API の確かめ・Next.js の s-maxage との関係）・VPS の API の応答のキャッシュ。
- Vercel・Netlify・Google Cloud の前に Bunny を置く形（各事業者が前段のプロキシを勧めるかの確かめ）・OpenNext の CloudFront を Bunny に替える形。
- Optimizer の月額を最低額に含めること（今は最大 $1 高め）・日本の消費税・往復の遅延。

## 24. 料金の再確認（2026-11-03・D-110）

> 公式の料金ページと catalog の値を突き合わせ直し、差があったものを直した。数値は 2026-11-03 に公式のページ（と AWS Price List API）で確かめたものだけを書く。
> 合っていた項目（Cloudflare・Supabase・Neon・Google Cloud・Bunny・さくらの VPS・AWS の他のサービス）は値を変えていない。

### 24.1 メールの送信（§20 の続き）

| サービス | 確かめた事実（2026-11-03 取得） | 出典 |
|---|---|---|
| Amazon SES のプラン | Essentials（1,000 通 $0.16。1,000 万通を超えた分は $0.14・1 億通を超えた分は $0.11。月額なし）・Pro（$0.22 + アカウント・リージョンごとに月 $105）・Enterprise（$0.23 + 月 $500）と、à la carte（1,000 通 $0.10・月額なし）。「New SES accounts and account x region combinations with no metered SES activity since June 1, 2025 will start on the Essentials plan beginning July 21, 2026. You can upgrade or switch to à-la-carte pricing at any time.」「If you did not explicitly choose a plan and were defaulted to the Essentials plan, your first downgrade or cancellation to à la carte pricing also takes effect immediately.」東京の Price List API にも `APN1-Essentials-Outbound-Email` $0.00016 と従来の `APN1-Recipients` $0.0001 の両方がある。無料の分は新しい AWS のお客の Free Tier のクレジット（最大 $200）だけ | [SES の料金](https://aws.amazon.com/ses/pricing/)・Price List API（AmazonSES・ap-northeast-1・版 2026-10-27） |
| Resend Pro | 「$20/mo」50,000 通・「$35/mo」100,000 通、超過はどちらも 1,000 通 $0.90。超過の上限は「a hard limit of 5x your monthly quota」（段ごとの込みの 5 倍）で、そこで「sending will be paused until the next billing cycle」。Scale は $90 / 10 万通から（同じ通数で Pro より高い） | [料金](https://resend.com/pricing)・[上限](https://resend.com/docs/knowledge-base/account-quotas-and-limits) |

決めたこと:

- **SES は à la carte（1,000 通 $0.10）で数える（値は不変）。** 新しいアカウントは既定で Essentials（$0.16）になるが、料金ページはいつでも à la carte に替えられると書き、既定で Essentials になったアカウントの最初の切り替えはすぐ効く。
  通知のメールは Essentials の込みの機能（到達率の分析・Mail Manager）を使わないので、替えない理由が無い。
  再確認の報告の「従来の $0.10 は古いアカウントだけに残る」という読みは原文と違った（à la carte は誰でも選べる）。Essentials で数える読みは退けた読みとしてメーターの `interpretation` に残し、部品の注記に「à la carte に切り替えておく」を足した。
- **Resend Pro の 10 万通の段を、別のプラン `pro-100k`（基本料 $35・込み 10 万通・超過 $0.90・込みの 5 倍の 50 万通で止まる）と部品「Resend: Pro（10 万通）で送る」（`resend-pro-100k`）として足した。**
  段は前もって選ぶもので、通数で自動に替わらないので、Free・Pro（5 万通）と並ぶ選択肢にした（CloudFront の定額の段・さくらの VPS の 2GB / 4GB と同じ形）。月 約 6.7 万通（$20 + 1.67 万通 × $0.90 / 1,000 = $35）を超えると 10 万通の段が安い。
  基準プレイの規模（受託で最大 月 約 3 万通）では 5 万通の段のほうが安く、この部品は選ばれない。

### 24.2 CloudFront の定額 Premium（§12 の続き）

| 項目 | 確かめた事実（2026-11-03 取得） | 出典 |
|---|---|---|
| Premium | 「$1,000/month No overage charges」。込みは 500M リクエスト・50 TB（「configurable up to 6B」「up to 600TB for a new flat-rate price」）。段は 50 TB・500M $1,000 / 75 TB・750M $1,450 / 125 TB・1.25B $2,250 / 200 TB・2B $3,500 / 350 TB・3.5B $6,000 / 600 TB・6B $10,000。S3 の保存のクレジット 5 TB。段を選べるのは Premium だけ | [CloudFront の料金](https://aws.amazon.com/cloudfront/pricing/)・[定額のプランの文書](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/flat-rate-pricing-plan.html) |
| Custom | 「Connect with a specialist for custom pricing」（6B・600 TB を超えるとき）。公開の価格は無い | 同上 |

- 料金データに `cloudfront-flat-premium`（基本料 $1,000・プール `flat-premium-requests` 5 億・`flat-premium-transfer` 50 TB。超えたときは他の段と同じ `adjust`）を足した。既定の段（$1,000）だけを持ち、上の段・Custom は持たない。
- 部品「CDN の料金のプラン」には出していない（基準プレイの規模の 100 倍以上の量向けで、選ぶ理由が無い。値の網羅のためのデータ）。

### 24.3 Vercel の記録（モデルは変えない。ユーザーの判断待ち → §25・D-120 で既定にした）

- **Flat Rate CDN（2026-09-14 更新の文書を 2026-11-03 に取得）**: 「Flat Rate CDN is available on Pro plans」「Pro includes the lowest tier at no additional cost」。段は Pro に込み（1M リクエスト・1 TB）/ $20（10M・50 TB）/ $100（50M・50 TB）/ $300（150M・50 TB）。
  使うには Billing で「turn on the toggle」して段を選ぶ（既定で有効とは書かれていない）。超えた月の次の請求の期間に上の段に移り、最上の段を超えると On-demand に戻る。
  CDN Requests・Fast Data Transfer・Blob Data Transfer などを段が覆う。対象外に「Large-scale delivery of media or files where such delivery constitutes a majority of bandwidth usage」があり、その場合は Flex CDN への移動などがありうる。
  ([Flat Rate CDN](https://vercel.com/docs/pricing/flat-rate-cdn))
  - 今のモデル（D-48）は「申し込み制なので扱わず、On-demand で $20 のクレジットから数える」。公式の文と矛盾はしないが、**Pro はトグルを入れるだけで 1M・1 TB を追加の料金なしで覆える**ので、それを使う運用なら Vercel Pro の CDN の費用は下がる。
    一方で記事コミュニティの Vercel Pro は画像の配信が転送の大半で、対象外の条件に当たりうる。入れるか（部品にするか・既定にするか）は**ユーザーの判断**に残す。
- **Hobby の ISR の込みの分（reads 100 万・writes 20 万）**: 再確認の報告では「確かめられず」だったが、catalog の出典の [料金ページ](https://vercel.com/pricing) の生の HTML（2026-11-03 取得）に「ISR Reads」「1M / month included」・「ISR Writes」「200k / month included」（Hobby の列）がある。
  [ISR の料金の文書](https://vercel.com/docs/incremental-static-regeneration/limits-and-pricing)（2026-08-11 更新）・Hobby の文書には込みの分の記載が無い（地域の単価だけ）。値は変えない。
  D-48 で Pro の CDN の込み分は料金ページの古い表記として退けたが、Hobby の ISR は文書側に打ち消す記述が無いので料金ページの値のまま使う。

### 24.4 基準プレイ（何もしない・既定の部品・シード 1〜20・12 か月）

既定の部品の費用は変わらない（SES は $0.10 のまま、Resend の 10 万通の段・CloudFront の Premium は既定でも基準プレイの部品でもない）。
2 シナリオ × 4 フレームワーク × 選べる構成（62 行）の達成数・12 か月の費用の中央値・終了時の所持金の中央値は、前後で 1 行も変わらなかった。
目標の根拠の **CF Paid × Next.js は記事 20/20・$225.61・所持金 $2,109.98、受託 20/20・$172.01・$1,931.57**（前後とも）。目標の額は変えていない。

参考（入れていない）: SES を Essentials（$0.16）で数えると、SES を既定にする構成の費用が 12 か月で記事 $5〜$10・受託 $15〜$20 上がり、達成は記事 × VPS 2GB × Next.js 8 → 7、受託 × VPS 4GB（Next.js・Astro・静的書き出し 3 → 0、SPA 6 → 4）が変わる。CF Paid は Email Service なので変わらない。

## 25. Vercel Pro の Flat Rate CDN と読者の地域の単価（2026-11-04・D-120）

ユーザーの決定（2026-11-04）: 新しい Pro の既定の Flat Rate CDN を**既定にし、対象外は前提で示す**。従量（On-demand CDN）は部品として残す。CDN の単価は**読者の地域**（日本の読者なので東京 hnd1）。§24.3 の記録と D-48 の「扱わない」の続き。決定の全体は D-120。

### 25.1 確かめた公式の事実（2026-11-04 取得）

| 項目 | 確かめた事実 | 出典 |
|---|---|---|
| 既定 | 「New Pro teams have Flat Rate CDN on by default, and existing teams can switch over in Billing settings」。超えた量は通常どおり配信し請求しない（spike protection・公平な利用の範囲で） | [changelog](https://vercel.com/changelog/flat-rate-cdn-is-now-ga-for-pro-teams)（2026-09-08） |
| 段 | Pro に込み 1M リクエスト・1 TB / $20 10M・50 TB / $100 50M・50 TB / $300 150M・50 TB。「moves you to a higher tier at the start of the next cycle」「transition you to on-demand pricing if you exceed the highest tier」。段の変更は次の請求の期間から | [Flat Rate CDN](https://vercel.com/docs/pricing/flat-rate-cdn)（2026-09-14 更新）・[Pro](https://vercel.com/docs/plans/pro-plan)（2026-09-15 更新） |
| 段が覆う資源 | CDN requests・Fast Data Transfer・Blob Data Transfer・Sandbox Data Transfer・CDN の要求の Observability events。Fast Origin Transfer は Pro の込みが「Usage-based」（段の外） | 同上・[CDN の料金と使用量](https://vercel.com/docs/manage-cdn-usage)（2026-09-14 更新） |
| 対象外 | 「Large-scale delivery of media or files where such delivery constitutes a majority of bandwidth usage」など。Vercel の判断で Flex CDN への移動・別のプラン・制限 | [Flat Rate CDN](https://vercel.com/docs/pricing/flat-rate-cdn) |
| クレジット | 月 $20 は「managed infrastructure billable resources」の従量に最初から当たる。段の月額に当たるかは**記載なし** | [Pro](https://vercel.com/docs/plans/pro-plan) |
| CDN の地域 | 「pricing varies by the region where requests originate」「Traffic is routed to the nearest region to the visitor」 | [CDN の料金と使用量](https://vercel.com/docs/manage-cdn-usage) |
| hnd1 の単価 | 転送 $0.16/GB・リクエスト $2.60/100 万・FOT $0.27/GB・ISR $0.52/$5.20・画像の変換 $0.0661/1,000・キャッシュ $0.52/$5.20・CPU $0.202/時・メモリ $0.0167/GB 時・Blob の転送 $0.053/GB（iad1 は $0.15・$2.00・$0.06・$0.40/$4.00・$0.05・$0.40/$4.00・$0.128・$0.0106・$0.05） | [hnd1](https://vercel.com/docs/pricing/regional-pricing/hnd1)・[iad1](https://vercel.com/docs/pricing/regional-pricing/iad1)（2026-09-14 更新） |
| 関数・ISR の地域 | 関数は新しいプロジェクトで iad1 が既定。ISR の読み書きは「priced regionally based on the Vercel function region(s)」。画像の最適化は地域の決め方を書かない | [関数の地域](https://vercel.com/docs/functions/configuring-functions/region)・[ISR の料金](https://vercel.com/docs/incremental-static-regeneration/limits-and-pricing)・[画像の最適化の料金](https://vercel.com/docs/image-optimization/limits-and-pricing)（2026-08-11 更新） |

### 25.2 入れた形

- 料金データ: Vercel Pro に容量の段 `flat-rate-cdn`（prd/03 §7b）。次元はリクエスト（CDN Requests）と転送（Fast Data Transfer + Blob Data Transfer。1 TB = 1,000 GB）。対象外の判定は画像の配信が転送の 50% を超えたとき。
- 地域: 読者の地域で引くメーター（`regionBy: 'viewer'`）は CDN Requests・Fast Data Transfer・Blob Data Transfer・Fast Origin Transfer・画像の最適化（変換・キャッシュの読み・書き）。Fast Origin Transfer は CDN の料金の資源としての書き方から読者の地域と読み（関数の地域の $0.06 は退けた読み）、画像の最適化は決め方が書かれていないので高いほうにした。Active CPU・メモリ・ISR・Blob の保存と操作は関数の地域（iad1）。構成の契約は `region: 'iad1'`・`viewerRegion: 'hnd1'`。
- 部品: スロット「CDN の料金のプラン」に Flat Rate CDN（既定）と On-demand CDN（従量）。Hobby では出さない。
- ゲーム: 来月の段は今月の量が収まる最小の段（状態 `capacityTiers`）。1 か月目は Pro に込みの段で、量が超えた月も請求は増えず、翌月から上の段。見積モードは今月の量が収まる段（1 か月の定常の形）。
- 前提: 段の使用率 `capacity:vercel:pro:flat-rate-cdn`（量 / 今月の段の容量・超えると翌月から上の段）。画像の配信が転送の大半なら事実 `…:media`（割合と、対象外とされて従量で払ったときの額）。

### 25.3 見積モードと基準プレイ

| 見積モード（1 か月・既定の部品・Next.js） | 前（従量・iad1） | 今（Flat Rate CDN・東京） | 従量を選んだとき（東京） |
|---|---|---|---|
| 記事 30 万 PV | $56.43 | $66.29（225 万リクエスト・$20 の段） | $63.81 |
| 記事 130 万 PV | $150.95 | $82.55（975 万リクエスト・$20 の段の 97%） | $180.98 |
| 受託 30 万 PV | $47.43 | $67.43（144 万リクエスト・$20 の段） | $47.43 |
| 受託 130 万 PV | $74.68 | $80.95 | $97.15 |

- 量が小さいうちは、従量の CDN が月 $20 のクレジットに収まるので Flat Rate CDN（$20 の段）のほうが高い。記事は約 133 万 PV（1,000 万リクエスト）を超えると $100 の段。
- 基準プレイ（シード 1〜20・何もしない）: Vercel 以外は全部不変（CF Paid × Next.js は記事・受託とも 20 / 20）。記事 × Vercel Pro は Astro が 0 → 14 / 20（DynamoDB・API を Workers に出すと 20 / 20）、Next.js・SPA・静的書き出しは 0 のまま所持金が $250〜350 増える。受託 × Vercel Pro はどの組も 0 / 20（Neon・DynamoDB・API を Workers の組が 14〜20 → 0。従量にすると DynamoDB は 17〜20、Neon の SPA は 6）。最も所持金が残る組は CF Paid × Astro のまま。

### 25.4 残した点

- 段の月額にクレジットが当たるか・Fast Origin Transfer と画像の最適化の地域は、会社の請求で確かめる。
- 関数の地域を選ぶ部品（hnd1 に置くと CPU・メモリ・ISR が東京の単価。DB を東京に置く構成の往復の遅延と合わせて）。
- 対象外とされた後の Flex CDN の料金・CDN Request CPU Duration・Sandbox Data Transfer・Observability events は数えていない。

## 26. 料金の再確認（2026-11-22・D-230）

> §24 の続き。catalog の値を公式の料金ページ・文書・changelog（と AWS Price List API）で突き合わせ直した。数値は 2026-11-22 に公式で確かめたものだけを書く。
> 料金の値に差は無かった。直したのは出典の URL・取得日と、施行済みの予告の置き場だけで、計算の結果は変わらない。

### 26.1 方法

- 事業者ごとに、catalog の値・`scheduledChanges`・出典の URL を、公式の料金ページ・文書（更新日つき）・changelog と並べた（AWS は Price List API の東京の料金表を直接読んだ）。
- 差のあった出典は取り直して確かめた（Savings Plans の料金表・Vercel の料金ページと docs/pricing・runtime-cache の文書・ICANN の承認の文書・D1 の制限の文書・Neon と Vercel の changelog）。

### 26.2 差あり（直したもの）

| 項目 | 確かめた事実（2026-11-22 取得） | 直したこと | 出典 |
|---|---|---|---|
| AWS の Compute Savings Plans の料金表 | 出典の `…/AWSComputeSavingsPlan/current/ap-northeast-1/index.json` は 404。`…/current/region_index.json` の ap-northeast-1 の `versionUrl` が版の URL（今日は版 2026-11-21）。Lambda の 1 年の前払いなし 0.000015・全額前払い 0.0000142 / GB 秒は前と同じ | 出典を版の URL にした（region_index.json は版の URL を指すだけで値を持たないので、値のある版の URL を出典にし、region_index.json はコメントに残す）。値は変えない | [region_index.json](https://pricing.us-east-1.amazonaws.com/savingsPlan/v1.0/aws/AWSComputeSavingsPlan/current/region_index.json)・[版 2026-11-21](https://pricing.us-east-1.amazonaws.com/savingsPlan/v1.0/aws/AWSComputeSavingsPlan/20261121004806/ap-northeast-1/index.json) |
| Vercel Hobby の ISR の込み分（reads 100 万・writes 20 万） | 料金ページに「ISR Reads」「1M / month included」・「ISR Writes」「200k / month included」（Hobby の列）。docs/pricing（2026-09-14 更新）には同じ値の **Runtime Cache** の行（Hobby 1M / 200K）があるが、runtime-cache の文書（2026-08-28 更新）は「Runtime cache is billed separately from ISR reads and writes」と書き、地域の単価の表（iad1）も ISR と Runtime Cache を別の行に並べる。ISR の文書（2026-08-11 更新）には込み分の記載が無い | 再確認の報告は Runtime Cache の行を出典の候補にしたが、別のメーターなので採らない。出典は料金ページのまま、取得日を 2026-11-22 にした（`pricingIsrIncluded`）。値は変えない | [料金ページ](https://vercel.com/pricing)・[docs/pricing](https://vercel.com/docs/pricing)・[Runtime Cache](https://vercel.com/docs/runtime-cache) |
| ICANN の手数料 | FY27（2026-07〜2027-06）の承認の文書に「The per-transaction fee is USD 0.20 per transaction/year」。FY26 と同じ | 出典を FY27 の文書にし、取得日を 2026-11-22 にした。値 $0.20 は同じ | [FY27 の承認](https://itp.cdn.icann.org/en/files/communications/registrar-fee-approved-fy27-30-07-2026-en.pdf) |
| D1 のクエリ結果の上限 50 MB（予告 2026-11-04） | 制限の文書（2026-11-20 更新）の表に「Maximum query result size 50 MB」、脚注に「This limit takes effect on 2026-11-04」 | 施行済みなので `scheduledChanges` から外し、Workers の事実 `d1-query-result-size`（どのノードも挙げていないので前提には出ない）に移した。下の 26.3 | [D1 の制限](https://developers.cloudflare.com/d1/platform/limits/) |

### 26.3 D1 の予告を外したときの影響（調べてから移した）

- game は `scheduledChanges` から改定の月（`state.revisions`）を決める（D-21）。乱数は予告ごとの独立した列（`draws(seed, 予告の id)`）なので、1 つ外しても他の予告の月は変わらない。
- D1 の予告は改定後の料金を持たないので、`applyRevisions` は計算を変えず、知らせ（D-226）も出していなかった。外して変わるのは `state.revisions` の 1 行だけ。保存（`SaveData`）は `revisions` を持たず、再生のたびに作り直す。集計の `playHashOf` は月の結果（`history`）から作る。
- 確かめたこと: 2 シナリオ × すべての構成 × シード 1・2・3・7・42 × 12 か月（始めた日 2026-10-31・何もしない）の最後の状態（`revisions` を除く）と、残る予告の月は、外す前と後でバイト単位で同じだった。`pnpm test:fast`（golden・stats の `determinism.test.ts` を含む）も前後で通る。

### 26.4 計算に影響しない記録

| 項目 | 確かめた事実 | 扱い | 出典 |
|---|---|---|---|
| Neon Free の転送の数え方 | 2026-11-20 の changelog「On the Free plan, data sent out by Neon Functions now counts toward each project's 5 GB public network transfer allowance, along with Postgres and Object Storage. Object Storage traffic now counts even for projects with no compute activity」 | 今の構成は Neon Functions・Object Storage を使わないので影響なし。値（5 GB）は同じ | [Neon の changelog](https://neon.com/docs/changelog) |
| Vercel Functions のリクエストの本文の上限 | 2026-11-20 の changelog「request bodies up to 20MiB in Public Beta, up from 4.5MB」 | catalog は本文の大きさを持たない。金額に影響なし | [Vercel の changelog](https://vercel.com/changelog) |
| CloudFront の定額 Premium | 使う量を設定できる（最大 6B リクエスト・600 TB。別の定額。What's New 2026-05-12）。4 段（Free・Pro・Business・Premium）の値は一致 | catalog は Premium の基本の段（$1,000・500M・50 TB）だけを持つ（§24.2）。変えない | [CloudFront の料金](https://aws.amazon.com/cloudfront/pricing/) |
| Workers Logs → Cloudflare Observability（2026-12-01） | 取り込み 50 GB 込み・$0.25 / GB、保存 10 GB 月込み・$0.10 / GB 月。12-01 より前は課金なし | 施行前で、`scheduledChanges` の値と公式が一致。12 月に入ってから基本の料金へ移す | [Observability の料金](https://developers.cloudflare.com/observability/pricing/)・[Workers Logs](https://developers.cloudflare.com/workers/observability/logs/workers-logs/) |
| Vercel の Invocations $0.60 / 100 万 | 2026-05-29 の changelog「The new rate is $0.0000006 per invocation (previously $0.60 per 1M invocations)」 | 料金の文書の「N/A」の表記を $0.60 / 100 万で読む今の値を裏付ける。値は同じ | [changelog](https://vercel.com/changelog/function-invocations-now-billed-per-unit) |
| AWS の Price List の版 | Lambda・API Gateway・S3・RDS・DynamoDB・Data Transfer・CloudWatch・Route 53・SQS・SES の版が catalog のコメントの版より新しい（2026-11-04〜11-21） | 値は catalog と同じ。コメントの版は書き換えない | Price List API（ap-northeast-1） |

CDN Request CPU Duration（Vercel Pro）は §25.4 で「数えていない」と記録済みなので、新しい差としては扱わない。

### 26.5 確認できなかったもの

- さくらのクラウドの約款の改定（2026-11-19 のお知らせ）の中身。VPS のニュースに料金・プランの変更は無い。
- .com の卸値 $10.97（2026-11-01 から）の一次情報（SEC の原文）は取り直しておらず、二次情報で一致を見ただけ。
- Bunny の changelog は取得していない（料金ページの値は一致）。
- Vercel・Supabase・Neon の changelog は一部だけ読んだ（Vercel は 11-18〜11-20 の項目・Supabase は末尾が未読・Neon は先頭の部分）。Resend の changelog は日付が取れなかった。
- Google Cloud の転送（Premium Tier）・Cloud DNS・Cloud Logging の無料の分、Route 53 のホストゾーンの月額、Hyperdrive の接続の数の上限は今回取得していない。

## 27. Amplify Gen 3（2026-12-02 取得・D-256）

2026-11-30 の re:Invent で発表された新しい AWS Amplify（文書の呼び名は「AWS Amplify (Amplify Gen 3)」、CLI は `aws amplifygen3`）。
ホスティング・PostgreSQL・認証（Better Auth）・Data API（PostgREST 互換）を **1 つの定額のプラン**にまとめたもので、従量の Amplify Hosting（§1〜§10）とは料金も制限も別。Amplify Hosting は続く（既存のアプリはそのまま動く）。

⚠ **出典の URL が入れ替わった。** `docs.aws.amazon.com/amplify/latest/userguide/` と `aws.amazon.com/amplify/pricing/` の中身は Gen 3 になり、Amplify Hosting は `docs.aws.amazon.com/amplify/hosting/userguide/` と `aws.amazon.com/amplify/amplifyhosting/` に移った。
Hosting の料金・制限（$0.15/GB・SSR $0.30 / 100 万・$0.20 / GB 時間・Next.js 12〜15・オンデマンド ISR とストリーミングは非対応・実行 15 分）は読み直して変わっていない。catalog の出典を新しい URL に直した（この文書の前の節の URL は当時のまま）。

### 27.1 料金と込みの量

| | Basic | Pro | Pro Plus | 超過の単価 |
|---|---|---|---|---|
| 月額（席の料金なし） | $0 | $20 | $45 | — |
| CPU（SSR・画像・ビルド共通） | 5 vCPU 時間 | 100 | 150 | $0.12 |
| メモリ（同上） | 400 GB 時間 | 1,000 | 1,500 | $0.0158 |
| CDN のリクエスト | 100 万 | 100 万 | 1,000 万 | なし（請求されない） |
| 転送 | 100 GB | 1 TB | 50 TB | なし（請求されない） |
| バックエンドの計算 | 1 つ 100 BCU 時間 | 300 | 600 | $0.10 |
| DB の保存 | 1 つ 1 GB 月 | 10 | 20 | $0.125 / GB 月 |
| DB 1 つの大きさの上限 | 1 GiB | 10 GiB | 10 GiB | — |
| DB の自動の拡大 | 1 BCU まで | 4 | 16 | — |
| 任意の時点への復元 | 無し | 7 日 | 14 日 | 料金の記載なし |

- **今選べる最上位は Pro Plus**（2026-12-12 に確認）。Enterprise（枠なし・使った分だけ払う・組織の全アカウント）は料金ページ・文書とも「coming soon」で、料金が無いので扱わない。文書は、Pro Plus より多く配信する必要があれば上限に届く前に AWS Support へ連絡するよう案内している。
- 超過の課金は **既定でオフ**（込みを使い切ると止まる）。オンにすると払って続き、上限の額を決められる（月 $300 まで）。Basic にはない。
- 超過の単価は Price List API（AWSAmplifyGen3・版 2026-12-01）の値。リージョンによらない。東京を含む 9 リージョン。
- 月額の外: S3・Aurora DSQL などのつないだ資源・CloudWatch Logs（サーバーの処理のログは全件で止められない）・Route 53。

### 27.2 特性（効くところ）

- **Amplify Hosting にできなかったことができる**: オンデマンドの再検証・ストリーミング・Next.js 16・Astro の公式のアダプター（Astro 7 以降でキャッシュと取り直し）。
- **リクエストの込みは Pro でも 100 万件**（Basic と同じ）。転送 1 TB より先にこちらに当たりやすい。
- **止まり方が 4 つある**: ① 計算の込み → サーバーの処理とビルドが止まる（配信は続く）② BCU の込み → バックエンドが止まり、枠が戻っても**手で再開する** ③ DB が 10 GiB → **どのプランでも**止まる ④ 配信 → その月に 3 倍を超えるか、超えた月が 3 回続くと止まる。
- SSR は 1 回 60 秒・メモリ 2 GB まで（Amplify Hosting は 15 分）。重い処理は別の Lambda。
- バックエンドは 5 分で眠り、数秒で起きる（Basic は 7 日使わないと止まり、手で再開）。リアルタイムの購読は無い。
- SPA はブラウザが Data API で DB を直接読み書きし、行の権限（RLS）で守る。API のサーバーが要らない。
- VPC の中の DB につなぐ形は NAT が要るので扱わない。

### 27.3 モデル（catalog・estimator・game）

- 事業者 `aws-amplify-gen3`・構成 3 つ（`amplify-gen3-basic`・`-pro`・`-pro-plus`。添字は末尾 12〜14）。料金は `providers/amplify-gen3.ts`（AWS の料金データに足す）、構成は `stacks/amplify-gen3.ts`。
- フレームワーク: Next.js・Astro（CDN → 関数 → DB・ISR）、Vite の SPA・静的書き出し（CDN + Data API。画像の投稿の署名だけ Lambda）。
- 部品: DB（込みのバックエンド / Aurora DSQL。公式の連携）・画像（Amplify の最適化 / 縮める / しない。後の 2 つは S3 + CloudFront）・ISR・**プランの枠を超えたとき（`overage`: 止める（既定）/ 払う。有料のプランだけ）**・DB のバックアップ・メール（SES）。
- 画面: 構成を選ぶタブは AWS の中にまとめる。カードで先に製品（従量の組み方 / Amplify Gen 3）を選び、Gen 3 のときだけプラン（Basic・Pro・Pro Plus）の行が 3 つになる。従量の組み方の名前はフレームワークで替える（Next.js は「Amplify Hosting」、SPA・静的書き出しは「S3 + CloudFront」）。土台は別の事業者のまま（web の `tabOf`・`productLabel`。2026-12-02 のユーザーの指摘）。
- estimator: プールの `stopBeyond`（込みの何倍でその月に止まるか・何か月続くと止まるか）。game: 込みを超えた月が続いた数を履歴から数え、3 か月目に止める（`sustained-stop.ts`）。それまでは月の報告で「CDN のリクエストがプランの枠を超えました（2 / 3 か月目）」と短く知らせ（込みの短い名前は料金データの `stopBeyond.label`）、上限の使用率の推移のグラフにも「● 超過 2 / 3 か月目」と ●●○ の枠を出して欄を開く（2026-12-02 のユーザーの指摘）。

### 27.4 文書の食い違いと仮定

| 事項 | 採った読み | ほかの読み |
|---|---|---|
| 配信の込みを超えたとき（Pro・Pro Plus） | 文書「Pricing and spend limits」: 3 倍、または 3 回続くと**止まる** | 料金ページ: 硬い上限ではなく、数か月続くと少し**遅くなる**ことがある（同じ日の取得で食い違う） |
| Basic の DB の保存 | 1 つ 1 GiB で止まる | 文書はアカウントで 2 GB 月・料金ページは 1 つ 1 GB |
| 起きている間の BCU | **0.5**（土台の Aurora の最小と同じ。仮定だったが、料金ページに最小の値として書かれた。§29） | 既定の上限の 1 BCU（BCU 時間は 2 倍） |
| 関数のメモリ・同時の処理 | 2 GB・1 件（高めの側。仮定） | 実際に使った量だけ |
| ビルド | 2 vCPU と仮定して CPU だけ数える。静的なページのビルドし直しだけ | マシンの大きさの記載なし |
| Data API への要求 | CDN のリクエストに数えない（別の口。転送は数える） | 数えるかの記載なし |
| 最初の月の日割り | 数えない（満額） | 有料にした最初の月は日割り |

2026-12-12 に取り直しても、料金ページと文書の食い違いは同じだった（文書: 3 倍を超えるか、3 回続けて超えると配信が止まる。料金ページ: 少し遅くなることがある）。読みは変えない。

### 27.5 効き方（記事コミュニティ・シード 1・何もしない）

| | Next.js | SPA | Astro |
|---|---|---|---|
| Basic | 1 か月目から止まる（BCU・リクエスト） | 〃（BCU） | 〃 |
| Pro・止める（既定） | 1 か月目から止まる（BCU 365 > 300） | 〃 | 〃 |
| Pro・払う | 3 か月目に止まる（リクエスト 150 万が続く） | 8 か月目に止まる | 5 か月目に止まる |
| Pro Plus | 完走・$956 | 完走・$906 | 完走・$956 |
| （比べる）Vercel Pro + Supabase Pro | 完走・$1,299 | 完走・$1,088 | 完走・$1,800 |
| （比べる）Amplify Hosting | 完走・$1,142 | 完走・$1,339 | 載せられない |

- 見積モードの 30 万 PV・Next.js: Pro（払う）$28.83・Pro Plus $47.33（Amplify Hosting は $11.02。従量のほうが小さな規模では安い）。
- 受託は SPA の Pro が完走（$1,705）。Next.js の Pro はリクエストで 5 か月目までに終わる。棋譜解析は DB が 10 GiB を超えるので、込みのバックエンドではどのプランでも止まる（DSQL に出す）。
- 数字は BCU・リクエストの仮定しだいで動く。とくに Pro の成否は「配信の込みを超え続けると止まる」の読みで決まる。

### 27.6 確かめられなかったこと

稼働率の SLA・起きている間の BCU の下限・メモリの量り方と同時の処理・ビルドのマシン・Data API の要求が CDN のリクエストに入るか・定額のプランにかかる日本の消費税の扱い（AWS の他のサービスと同じとみなす）・Next.js の PPR / Cache Components と Astro の Server Islands が載るか（未確認の扱いで選ばせない）。

## 28. Lambda Web Functions（2026-12-12 取得・D-259）

2026-10-12 に発表された Lambda の新しい型。イベントを受ける関数（今までの Lambda。公式の呼び名は Event Functions）と違い、**普通の HTTP サーバーをそのまま動かす**。東京でも使える。
AWS の 3 つ目の構成（事業者の id は `aws-lambda-web`。従量・プランは 1 つ）として、CloudFront + Web Functions + S3 + DB を組む。

### 28.1 料金（東京）

| 項目 | 単価 | 数え方 |
|---|---|---|
| CPU | $0.0000322421 / vCPU 秒 | 使った分だけ（DB を待つ間はほとんどかからない） |
| メモリ | $0.0000042688 / GB 秒 | 使っている量 × 環境が残っている時間（**リクエストの合間も**） |
| リクエスト | $0.30 / 100 万 | — |
| 転送 | AWS の標準の転送料金 | CloudFront への転送は無料。外の事業者へは $0.114 / GB（§13 の Lambda と同じ項目） |

- 出典: [料金ページ](https://aws.amazon.com/lambda/pricing/)（Web Functions の節）・Price List API（AWSLambda・ap-northeast-1・2026-12-10 版）。
- 無料枠は入れない。100 万リクエスト・40 万 GB 秒は料金ページの Event Functions の節にだけあり、Web Functions に当たるとは書かれていない。

### 28.2 制限と性質

- 1 つの環境は 2 vCPU・2 GB（Arm64・Node.js 24）で、同時に 1〜128 件（既定 64）を処理する。アクセスが無ければ環境は 0 になる。最小の台数の設定は無い。
- 1 リクエストは既定 30 秒・最長 15 分。WebSocket は使えない。
- 口に独自ドメインを付けられないので、CloudFront を前に置く。
- VPC の中の DB（RDS・Aurora）へは egress network connector でつなぐ。DynamoDB・Aurora DSQL・外の事業者の DB は公開の口なので要らない。
- 出典: 公式の開発者ガイド（[スケール](https://docs.aws.amazon.com/lambda/latest/dg/web-functions-scaling.html)・[ネットワーク](https://docs.aws.amazon.com/lambda/latest/dg/web-functions-networking.html)・[設定](https://docs.aws.amazon.com/lambda/latest/dg/web-functions-configuration.html)・[環境の寿命](https://docs.aws.amazon.com/lambda/latest/dg/web-functions-env-lifecycle.html)）。

### 28.3 組み方

| フレームワーク | 形 |
|---|---|
| Next.js | standalone のサーバーを Web Functions で動かす。静的なファイルは S3。ISR のページは CloudFront が `s-maxage` の間だけ返す（On-demand revalidation は届かない） |
| Astro | `@astrojs/node` のサーバーを Web Functions で動かす。記事は CloudFront にキャッシュさせる |
| SPA・Next.js の静的書き出し | S3 + CloudFront で配り、同じ CloudFront が `/api` を Web Functions に渡す。**API Gateway は要らない** |

- 部品は AWS の構成と同じもの（DB 5 種・CloudFront の料金のプラン・縮めて置く画像）に、関数の中での画像の変換（next/image・sharp）を足した。既定は DynamoDB・縮めて置く画像（Amplify Hosting の既定と同じ）。
- 他の事業者の部品は Neon・Supabase・Cloudflare と Bunny の画像・Cloudflare Workers の API（Next.js）を開いた。つなぎ方は Amplify Hosting・OpenNext と同じ。
- 解析の置き場（棋譜解析）は、同じアカウントのイベントの Lambda で動かす。リアルタイムは API Gateway の WebSocket API を使う。
- ゲームの維持の工数は Cloud Run と同じ小さな値（CloudFront・S3 とつなぐ分。ゲーム上の仮定）。

### 28.4 仮定

| 事項 | 値 | 根拠・ほかの読み |
|---|---|---|
| 使うメモリ | SSR 0.5 GB・API 0.3 GB | 公式の料金の例の値。実際はアプリしだい |
| 仕事の無い環境が残る時間 | 15 分 | 公式に記載なし。Cloud Run と同じ値を置いた |
| 環境の数 | 重なりの平均から出す（§3.3.1 の式。[prd/04](./04-resource-simulation.md)） | 実際は需要より先に余裕分を増やすので、メモリは低めの側 |
| 画像の変換 | 1 回 150 ms | OpenNext・Cloud Run と同じ |

残る時間の仮定は小さな規模でだけ効く（記事コミュニティ・Next.js・既定の部品。月額の合計 USD）:

| PV | 1 分 | 5 分 | **15 分** | 30 分 |
|---|---|---|---|---|
| 3,000 | 2.65 | 4.53 | **6.35** | 7.05 |
| 3 万 | 5.80 | 7.40 | **7.62** | 7.63 |
| 30 万 | 8.38 | 8.44 | **8.44** | 8.44 |

### 28.5 効き方（記事コミュニティ・Next.js・既定の部品・月額 USD）

| PV | Amplify Hosting | Cloud Run | Lambda Web Functions |
|---|---|---|---|
| 3,000 | 2.02 | 1.60 | 6.35 |
| 3 万 | 2.79 | 2.42 | 7.62 |
| 30 万 | 10.41 | 23.64 | 8.44 |
| 100 万 | 29.77 | 79.82 | 10.45 |
| 300 万 | 153.11 | 247.26 | 147.55 |
| 1,000 万 | 804.99 | 829.49 | 773.71 |

- **ゼロになるのは本当にアクセスが無いときだけ。** 閲覧がぽつぽつ続くと環境が 1 つ残り、メモリだけで月 約 $5.6 になる。ごく小さな規模では Amplify・Cloud Run より高い。
- 30 万〜100 万 PV で差が開く。CPU を使った分だけで払い、1 つの環境が多くの件数をさばくため。300 万 PV からは CloudFront の無料の 1 TB を超えた転送が費用の大半になり、差が縮む。

### 28.6 確かめられなかったこと

無料枠が当たるか・仕事の無い環境が残る時間・先に増やす余裕分の量・VPC の connector を通る転送の量（同じリージョンの中の転送の料金がかかるが数えていない）・Compute Savings Plans が効くか（確約の部品には入れていない）。

## 29. 料金の再確認（AWS・2026-12-19・D-267）

> §24・§26 の続き。対象は AWS だけ（issue #229）。catalog の `providers/aws.ts`・`amplify-gen3.ts` の全サービスを、公式の料金表・料金ページ・文書で突き合わせ直した。
> **単価・無料枠・込みの量・確約の割引・制限の数値に差は無かった。** 直したのは説明の文と出典だけで、計算の結果は変わらない。

### 29.1 方法

- 単価は Price List API の東京の料金表（グローバルの CloudFront・Route 53・Amplify Gen 3 は全体の料金表）と Savings Plans の料金表（版 2026-12-18）を直接読んだ。
- 無料枠・定額のプラン・制限は、出典に挙げた公式のページを全部取り直して読んだ（どの URL も生きている）。
- 2026-11-22 以降の What's New（対象のサービスの分）と、Lambda・CloudFront・DynamoDB・Aurora DSQL の変更の記録を見た。対象の単価を変える発表は無かった。`scheduledChanges` は AWS には無く、足す予告も無い。

### 29.2 差あり（直したもの）

| 項目 | 前 | 今（2026-12-19 取得） | 計算への影響 | 出典 |
|---|---|---|---|---|
| Aurora DSQL の互換の注意 | 一時テーブル・トリガー・PL/pgSQL が無い | PL/pgSQL は 2026-11-19、トリガーは 2026-12-17 に対応。一時テーブルは今も無い。3,000 行・Repeatable Read・接続 1 時間は同じ | なし | [リリースノート](https://docs.aws.amazon.com/aurora-dsql/latest/userguide/release-notes.html)・[PostgreSQL からの移行](https://docs.aws.amazon.com/aurora-dsql/latest/userguide/working-with-postgresql-compatibility-migration-guide.html)（前の出典の URL はここへ転送される） |
| Amplify Gen 3 の起きている間の BCU | 最小の記載が無く、0.5 BCU は仮定 | 料金ページに「While your backend is awake, the minimum capacity is 0.5 BCUs」。値は同じで、仮定でなくなった（§27.4） | なし | [Amplify の料金](https://aws.amazon.com/amplify/pricing/) |
| Aurora の自動バックアップの保持の既定 | 1 日 | CLI・API で作ると 1 日、コンソールで作ると 7 日。モデルは 1 日のまま（29.4） | なし | [Aurora のバックアップ](https://docs.aws.amazon.com/AmazonRDS/latest/AuroraUserGuide/Aurora.Managing.Backups.html) |
| CloudFront の定額のログ | どのプランもログの取り込みが込み | アクセスログ・WAF のログは Pro 以上。Free には無い | なし（CloudFront のログは数えていない） | [定額のプラン](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/flat-rate-pricing-plan.html) |
| DynamoDB の料金ページの URL | `/dynamodb/pricing/on-demand/` | `/dynamodb/pricing/` へ転送される。受信が無料・月 100 GB の無料の転送の記述は同じ | なし | [DynamoDB の料金](https://aws.amazon.com/dynamodb/pricing/) |

### 29.3 確認できなかったもの（値・文は変えていない）

- Amplify Gen 3 の超過の課金の上限が「月 $300 まで」であること。今の料金ページ・文書には、上限を自分で決められることだけが書かれ、額が無い。
- 画像の最適化（Amplify Hosting）の料金。専用の行は今も無い（未取得のまま）。
- Amplify Gen 3 の配信の込みを超えたときの扱い。料金ページ（遅くなることがある）と文書（止まる）の食い違いは同じ（§27.4 の読みのまま）。
- §28.6 の残り: Lambda Web Functions に無料枠が当たるか・仕事の無い環境が残る時間。Compute Savings Plans は、東京の料金表に Web Functions の行が無い（今は当たらないと読める）。

### 29.4 人の判断が要るもの

- **Aurora の既定の保持を 7 日とみなすか。** RDS はコンソールの既定（7 日）で持っていて、Aurora だけ CLI・API の既定（1 日）になっている。7 日にすると、既定のままで受託の要件 `db-pitr`（7 日戻せる）を満たし、部品「DB のバックアップ」を選ぶ意味も無くなる。遊びの釣り合いが変わるので変えていない。

### 29.5 見つけた候補（足していない）

- Database Savings Plans（Aurora Serverless・Aurora DSQL・DynamoDB・RDS が対象。1 年・前払いなし）。
- Fargate の Compute Savings Plans（東京・1 年・前払いなし: x86 は vCPU $0.042976・メモリ $0.0047005、ARM は $0.03185・$0.00348 / 時間）。catalog の注記は「確かめていない」のまま。
- EC2 の T9g・C9g など新しい世代、Route 53 の Advanced Hosted Zones（月 $5.00 の上乗せ）。

## 30. 料金の再確認（Vercel・2026-12-19・D-268）

> §24.3・§25・§26 の続き。対象は Vercel だけ（issue #231）。catalog の `providers/vercel.ts` と、ほかのファイルの Vercel の説明の文・出典を、公式の料金ページ・文書・changelog で突き合わせ直した。
> **単価・込みの量・段・制限の数値に差は無かった。** 直したのは読み方の根拠・説明の文・出典だけで、計算の結果は変わらない。

### 30.1 方法

- 単価は地域の料金の文書（[iad1](https://vercel.com/docs/pricing/regional-pricing/iad1)・[hnd1](https://vercel.com/docs/pricing/regional-pricing/hnd1)。どちらも 2026-09-14 更新のまま）、kix1 の CPU・メモリは [関数の料金](https://vercel.com/docs/functions/usage-and-pricing) の表で確かめた。
- 込みの量・段・制限は、出典に挙げた Vercel のページを全部取り直して読んだ。どれも開けるが、4 本は別の URL へ転送される（30.2）。
- changelog は一覧（`/changelog/sitemap.md`）で 2026-11-20 以降の題名を全部見て、料金・制限に関わるものは本文を読んだ。catalog が数えている単価・込みの量を変える発表は無い。

### 30.2 差あり（直したもの）

| 項目 | 前 | 今（2026-12-19 取得） | 計算への影響 | 出典 |
|---|---|---|---|---|
| Pro の込みの量の読み方（D-48）の根拠 | 料金ページに「10M / 1TB included」の古い表記が残っている | 料金ページの Pro の欄が「Included in Flat Rate CDN」に替わり、文書との食い違いが無くなった。読み方は同じ | なし | [料金ページ](https://vercel.com/pricing) |
| Hobby の ISR の込みの量の出典 | 料金ページだけにある | 料金の文書の ISR の表にも「1M/month」「200K/month」が載った。出典を文書に替えた。値は同じ | なし | [料金の文書](https://vercel.com/docs/pricing)（2026-12-16 更新） |
| Observability Plus の event の数え方 | 書かれていない | 種類（CDN Requests・関数の呼び出し・外の API など）と、1 件の要求でできる数の例がある。ISR の書き込みの event は 2027-01-20 から Flat Rate CDN の対象外（$1.20 / 100 万） | なし（外した前提で数えていない） | [Observability](https://vercel.com/docs/observability)・[changelog](https://vercel.com/changelog/observability-plus-no-longer-counts-cache-writes-as-cdn-requests)（2026-12-18） |
| Vercel × Aurora の接続の説明 | Marketplace がセキュリティグループも設定する | 今の文書にあるのは IAM のロール・OIDC の信頼・接続の環境変数だけ。前の出典（KB の手順）はこの文書へ転送される | なし | [OIDC と AWS](https://vercel.com/docs/oidc/aws) |
| Observability（2 本）・Cron Jobs の URL | `/docs/observability/limits-and-pricing`・`/docs/pricing/observability`・`/docs/cron-jobs/usage-and-pricing` | 転送先の `/docs/observability/observability-plus`・`/docs/manage-and-optimize-observability`・`/docs/schedules/cron-jobs/usage-and-pricing` | なし | 左の転送先 |

`scheduledChanges` には足していない。2027-01-20 の変更は、数えていない Observability Plus だけに関わる。

### 30.3 一致したもの（抜粋）

- Pro $20（1 席とクレジット $20 込み）・追加の席 $20・Viewer は無料。クレジットは従量に最初の 1 単位から当たり、月末に消える。
- Flat Rate CDN の段（込み 1M・1 TB / $20 10M・50 TB / $100 50M・50 TB / $300 150M・50 TB）、覆う資源、対象外の使い方、超えたら次の請求の期間から上の段（2026-12-16 更新）。新しい Pro で既定なのは changelog（2026-09-08）の記述のまま。
- ビルド $0.0035 / CPU minute・分に切り上げ・新しい Pro の既定は Elastic（4〜30 vCPU）。2026-12-04 に 14 vCPU の大きさが増えたが、最小は 4 のまま。既存の Pro の Standard が 2026-11-25 から従量になった件は、新しい Pro を前提にするモデルに影響しない。
- 関数の最大の実行時間（Hobby 300 秒・Pro 800 秒・1,800 秒は今も Beta）、WebSocket、ログの保持（1 時間・1 日）、Hobby の 1 日 100 デプロイ。

### 30.4 確認できなかったもの（値・文は変えていない）

- Flat Rate CDN の段の月額に $20 のクレジットが当たるか（§25.4 のまま。記載なし）。
- Fast Origin Transfer と画像の最適化の単価が、どの地域で決まるか（§25.4 のまま）。CDN の文書は「varies by the region where requests originate」とだけ書く。
- Vercel の関数と AWS の DB が同じリージョンのときの転送・Marketplace の Aurora の公開の設定（どちらも記載なし）。

### 30.5 人の判断が要るもの

- **Observability Plus を数えるか。** 2026-04-03 以降の新しい Pro では既定で有効なので、外さなければ費用がかかる。event の数え方が文書で分かるようになり、概算はできる。ただし、今の「外した前提」を変えると Vercel Pro の費用が上がり、遊びの釣り合いも変わる。

### 30.6 見つけた候補（足していない）

- Pro の最初の 1 年のドメイン無料（対象の 16 の TLD に `.com` は無い。[文書](https://vercel.com/docs/domains/free-domain-with-pro)）。
- Vercel Schedules（Cron Jobs の後継。public beta。Pro は実行 100 万回 $5・作成 100 万回 $10 から。[changelog](https://vercel.com/changelog/vercel-schedules-is-now-in-public-beta)）。

## 31. 料金の再確認（残りの provider・2026-12-23・D-269）

> §29（AWS）・§30（Vercel）の続き。対象は Cloudflare・Supabase・Neon・Google Cloud・Netlify・さくらの VPS・Resend・Bunny・ドメインの登録（.com）と、日本の消費税。
> **計算に効く変更は 3 つ**: Neon の転送の値下げ、Workers Logs の新しい料金の施行、R2 の保存の値上げの予告。ほかの単価・込みの量・制限は公式と一致した。

### 31.1 方法

- 出典の URL を全部取り直して読んだ（SEC の 1 本だけ 403）。Google Cloud の東京の値は、料金ページに埋め込まれた region ごとの表で確かめた。
- Cloudflare・Neon・Supabase・Netlify・Resend・Cloud Run・Cloud SQL の changelog と、さくらのお知らせの 2026-11 以降の題名を見て、料金・制限に関わるものは本文を読んだ。
- AWS の What's New と Vercel の changelog の 2026-12-18 以降の題名も見た。料金を変える発表は無い。

### 31.2 差あり（直したもの）

| 項目 | 前 | 今（2026-12-23 取得） | 計算への影響 | 出典 |
|---|---|---|---|---|
| Neon の公開の転送（込みの 500 GB を超えた分） | $0.10 / GB | $0.09 / GB（2026-12-01 から） | あり（500 GB を超えたときだけ） | [Neon のプラン](https://neon.com/docs/introduction/plans)・[changelog](https://neon.com/docs/changelog) |
| Workers Logs（Workers Paid） | 月 2,000 万件まで込み・100 万件 $0.60 | 取り込み 50 GB・保存 10 GB 月まで込み、超えた分は $0.25 / GB・$0.10 / GB 月（2026-12-01 に施行） | あり（31.3） | [Observability の料金](https://developers.cloudflare.com/observability/pricing/) |
| R2 Standard の保存（予告） | $0.015 / GB 月 | $0.0185 / GB 月。新しい契約は 2027-01-01 から、前からの契約は 2027-03-15 から。操作の料金と転送の無料は同じ | あり（31.4） | [R2 の料金](https://developers.cloudflare.com/r2/pricing/) |
| Workers Logs（Free） | 1 日 20 万件・保持 3 日 | 1 日 0.5 GB・保持 7 日 | なし | [Workers Logs](https://developers.cloudflare.com/workers/observability/logs/workers-logs/) |
| Hyperdrive の接続先への接続（Paid） | 1 設定あたり約 100 | 1 設定あたり最大 1,500（2026-11-11 から） | なし | [Hyperdrive の制限](https://developers.cloudflare.com/hyperdrive/platform/limits/) |
| Neon の支出の上限 | 無い（知らせるだけ） | 組織ごとに決められ、達したら止める設定も選べる | なし | [Neon のプラン](https://neon.com/docs/introduction/plans) |
| Netlify Pro の 5,000〜20,000 クレジットの価格 | 公開されていない | 月 $33・$63・$95・$126 | なし（扱わない） | [Netlify の料金](https://www.netlify.com/pricing/) |
| 転送された出典の URL | Cloudflare・Google Cloud・Netlify・Neon の前の URL | 転送先の URL（`providers/` と `tax/japan.ts`） | なし | - |

### 31.3 Workers Logs の施行（D-94 の予告を基本の料金へ）

- 予告 `revision:cloudflare:2026-12-01` を外し、Workers Paid のメーター `observability-ingest`・`observability-storage` に単価を入れた。件数のメーター `workers-logs` と込みの分 `paid-workers-logs` は消した。
- 見積モードは予告を反映しないので、施行の後もここまで古い件数の料金で数えていた。
- 確かめたこと: 2 シナリオ × フレームワーク × 構成 × 部品の組（`route-strategies-equivalence.test.ts` の 2 つ目の記録）で、費用の合計と、ログの行を除いた使用量・前提の当たりは、前の main と全部同じ。基準プレイの規模では、前も後も込みの分に収まる。

### 31.4 R2 の保存の値上げ（予告として持つ）

- `scheduledChanges` に施行日 2027-01-01 で入れた。ゲームは、それより前に始めたプレイで、3 か月目以降の決まった月から $0.0185 で数える（D-21）。新しい契約の施行日を使うのは、2027-01-01 以降に始めるプレイは新しい契約に当たり、値上げの出来事が起きないため。
- 基準プレイの 12 か月の所持金は最大 $3.47（約 0.2%）減る。達成数は変わらない。
- **2027-01-01 を過ぎたら**、`r2-standard` の保存を $0.0185 にして予告を外す。外すまでは、見積と、その日以降に始めたゲームが $0.015 のまま数えてしまう。

### 31.5 確認できなかったもの（値・文は変えていない）

- .com の卸値 $10.97 の一次情報（SEC の原文は 403）。登録業者の記事で同じ値を見て、2027 年の .com の値上げの発表は見つからなかった（2027-03-01 に上がるのは .net）。
- Supabase・Netlify・Neon・Resend・Bunny が日本の消費税を足すか（今も書かれていない。国税庁の公表情報は引き直していない）。
- Bunny の changelog（ページが無い）。Bunny の料金ページの値は一致した。

### 31.6 これからの変更・見つけた候補（足していない）

- **Supabase Logs の従量課金**: 取り込み月 20 GB まで込み（Pro）、超えた分は $0.50 / GB。2027 年の初めまで猶予の期間で、始まる日は決まっていない。Pro の注記に書いた。日が決まったら予告として持つ。
- Netlify Server（常駐のサーバー。1 GB 時間 3 クレジット。2026-12-16 より前のアカウントは 2027-01-07 から課金）。
- Workers・Durable Objects の支出の上限（2026-11-13 から）。
- 接続の規則など（`stacks/connections.ts`・`parts.ts`・`frameworks/index.ts`）の出典にも、転送される URL が残っている。今も転送先が開けるので変えていない。
