# `spec-guard` 標準開発フロー仕様（Living Spec v3.2）

## 1. 目的と位置づけ

本書は、On-Loop AI 駆動開発環境 `spec-guard` における標準開発フローの正本仕様（Living Spec）である。
- **プロジェクトリーダー（PL）の責務**: ユーザー依頼の要件整理・チケット化、トリアージ、エージェント間の進行管理、成果物の検収、`stg` ブランチへの PR/MR 提出までを担う。
- **ユーザー（Human-on-the-Loop / 決裁者）の責務**: 要件・設計の最終意思決定、`stg` 向け PR/MR の受入承認、および `stg` → `main` のリリース昇格判断を担う。

---

## 2. 不変条件（Invariants）

1. **ブランチ別 Green 保証**:
   - `tickets/<id>/int-*` は常時「ビルド成功・型チェック通過・Lint 通過・`tests/unit/` 全通（**単体 Green 保証**）」を維持する。
   - `stg` および `main` は常時「`tests/unit/` 全通 ＋ `tests/integration/` 全通 ＋ 未実装スタブ残存 0 件」を維持する。
2. **直接プッシュ禁止・全変更 PR 経由**:
   - `main`、`stg`、`tickets/*/int-*` への直接プッシュを禁止する（`ticket_0` 初回ブートストラップ手動プッシュのみ明示的例外）。
   - すべての仕様変更・設計合意・テストレビュー・実装レビュー・検収対話を GitHub PR 上で行い、経緯を追跡可能にする。
3. **1 ブランチ＝1 PR＝1 スカッシュマージ＝即削除**:
   - 作業ブランチ（`req`, `spec`, `spec-rev<N>`, `task_<n>`, `finalize`）の再利用および同一ブランチへの複数回スカッシュマージを禁止する。
4. **2 段階ゲート＋信頼境界分離された改ざん検知**:
   - 実装作業は 1 本の `tickets/<id>/task_<n>` PR 内で **Gate 1（Draft PR：単体テスト＆内部境界承認）→ Gate 2（Ready PR：実装＋テスト改ざん検知＋実装コードレビュー）** を通過した後に 1 回だけスカッシュマージする。

---

## 3. ブランチ戦略（最大 2 階層）

### 3.1 ブランチ階層と命名規則

| 階層 | ブランチ名 | 作成元 | マージ先 | 保護（Rulesets） | マージ戦略・後処理 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| 常設 | `main` | 初期作成 | - | 保護必須（user 管轄） | `stg` から昇格（Merge Commit のみ・Squash 禁止） |
| 常設 | `stg` | `main` | `main` | 保護必須（up-to-date 必須） | `tickets/*/int-*` を受入（Squash Merge のみ） |
| 第 1 階層（統合） | `tickets/<id>/int-<title>` | `stg` | `stg` | ホワイトリスト `tickets/*/int-*` で保護 | Squash Merge → 削除 |
| 第 2 階層（要件） | `tickets/<id>/req` | `int-<title>` | `int-<title>` | 非保護 | Squash Merge → 削除 |
| 第 2 階層（設計） | `tickets/<id>/spec`（改訂時 `spec-rev<N>`） | `int-<title>` | `int-<title>` | 非保護 | Squash Merge → 削除 |
| 第 2 階層（実装） | `tickets/<id>/task_<n>` | `int-<title>` | `int-<title>` | 非保護 | Squash Merge → 削除 |
| 第 2 階層（仕上げ） | `tickets/<id>/finalize` | `int-<title>` | `int-<title>` | 非保護 | Squash Merge → 削除 |

- **命名制約**:
  - `<id>` は非負整数（例: `0`, `1`, `12`）。
  - `<title>` は ASCII kebab-case（`[a-z0-9][a-z0-9-]*`、スラッシュ `/` 禁止、予約語 `req`, `spec`, `spec-rev*`, `task_*`, `finalize` 禁止）。
  - `<n>`（タスク識別子）は `[a-z0-9][a-z0-9-]*`（例: `task_1`, `task_2`, `task_fix-1`）。
- **サブチケットの扱い**: チケット管理上の論理グルーピングのみとし、3 階層目のブランチは作成しない。

### 3.2 同期・最新追従ルール

- **作業ブランチ同期**: 並行稼働中に `tickets/<id>/int-<title>` が進んだ場合、`dev`（または `Skill`）はマージ前に `git rebase origin/tickets/<id>/int-<title>` で最新化し、単体 Green を再確認する。競合が公開 IF または仕様に及ぶ場合、`dev` による独断解消を禁止し `Lead` へエスカレーションする。
- **`stg` 追従と Stale Acceptance 防止**: `stg` は Branch Protection / Rulesets で `Require branches to be up to date before merging`（または Merge Queue）を必須化する。`stg` 追従により競合解消を伴った場合は、CI 全再実行および `PL` 再検収を必須とする。

---

## 4. トリアージ基準と 4 トラック（Track A / S / M / L）

PL が `01-business-req.md` に客観的根拠を明記し、`Reviewer`（および `user`）の合意で決定する。**変更行数が小さくても高リスク領域（認証・認可・決済・データ移行・破壊的変更）に該当する場合は Track M 以上へ強制昇格**する。

| トラック | 対象条件 | 通過 PR（すべて `→ int-<title>`、最後のみ `→ stg`） | 機械的ガード |
| :--- | :--- | :--- | :--- |
| **Track A**<br>(Arch / Spec Only) | コード・テスト・設定変更を一切伴わない全体設計、インフラ設計、ADR、開発規約 | `req` → `spec` → `finalize` → `stg` | `dev` 起動禁止ガード＋CI で許可パス（`docs/**`, `README.md`）以外の変更を即ブロック |
| **Track S**<br>(Small / Fast) | 単一モジュール内の局所修正、公開 IF / DB / インフラ変更なし、非高リスク | `req` → `task_1` → `finalize` → `stg` | `Lead` 起動禁止ガード |
| **Track M**<br>(Medium / Standard) | 複数ファイル横断、または公開 IF / DB 変更あり、または高リスク領域（単一ライン消化） | `req` → `spec` → `task_1` → `finalize` → `stg` | 公開 IF ロック＋Gate 1/2 改ざん検知 |
| **Track L**<br>(Large / Parallel) | 大規模機能・複数モジュール横断で並行タスク分割に明確な効果がある変更 | `req` → `spec` → `task_1..N` → `finalize` → `stg` | 公開 IF ロック＋Gate 1/2 改ざん検知 |

- **途中昇格**: 設計または実装中に想定外の公開 IF 変更・高リスク・分割必要性が判明した場合、`PL` へエスカレーションし `S → M` / `M → L` へ途中昇格できる。
- **ガバナンス／実行制御ファイルの扱い**: `AGENTS.md`、`.agents/**`（エージェント定義・Skill・Hook・MCP 設定）、`.github/**`（CI／ワークフロー設定）は AI 行動制御・権限・品質ゲートに直結する高リスク領域のため、**`Track A` の対象外とし、`Track M` 以上での変更を必須**とする（`ticket_0` 初回ブートストラップのみ例外）。

---

## 5. `spec` の本質定義

`spec` フェーズの本質は、**「実装（`dev`）に着手する前に、アーキテクチャ・基本設計（具体的なメソッド配置）・責務境界・公開インターフェース契約・正本仕様（`docs/specs/`）を凍結し合意するゲート」** である。
結合テストは、その公開契約を機械検証するための重要手段の 1 つであり、結合テストの有無のみによって `spec` の要否を判定してはならない。

---

## 6. テスト戦略・CI ゲート・セキュリティ境界

### 6.1 単体テストと結合テストの定義および 2 領域分離

- **単体テスト（`tests/unit/`）**: メソッド・関数・クラスレベルの単体検証。
- **結合テスト（`tests/integration/`）**: 機能レベルの内部結合検証（モジュール・コンポーネント間連携）。
- **言語適用注記**: 標準配置は `tests/unit/` と `tests/integration/` の物理 2 ディレクトリ分離とする。将来 Go（非公開シンボルのテストが同パッケージ配置必須）や Rust（`#[cfg(test)] mod tests` 標準）等のコロケーション必須言語を採択する場合は、テストランナー標準のスイート分離（例：Go `./internal/...` vs `./tests/integration/...`、Rust `--lib` vs `--test '*'`）により同一の「単体 / 結合」2 領域分離を適用する。

### 6.2 フェーズ別 CI 必須ゲート

- `tickets/<id>/req`: ブランチ命名検証、`track:*` 単一ラベル検証、`01-business-req.md` のみ変更制限、Markdown / frontmatter Lint。
- `tickets/<id>/spec`（M/L）: Docs Lint、ビルド・型チェック・既存 `tests/unit/` 全通（公開 IF スタブには統一マーカー `@spec-guard-stub:ticket_<id>` を付与）。Track A の場合はドキュメント専用ホワイトリスト（`docs/**`, `README.md`）のみ許可。
- `tickets/<id>/task_<n>`:
  - **Gate 1 前提条件**: 実装前（テスト失敗＝Red 許容）であっても、ビルド・型・import エラーで異常終了せずテストランナーが正常収集し `total >= 1` かつ `skipped == 0` を出力すること。
  - **Gate 2 必須条件**: ビルド・型・Lint 通過、`tests/unit/` 全通、Gate 1 改ざん検知通過、公開 IF 非変更。
- `tickets/<id>/finalize` および `tickets/<id>/int-<title>` → `stg`:
  - **`tests/unit/` 全通 ＋ `tests/integration/` 全通 ＋ `@spec-guard-stub:ticket_<id>` 残存 0 件**（`Track S` の `finalize` では新規結合テスト不要だが既存 `tests/integration/` の回帰全通が必須、`stg → main` リリース PR では `@spec-guard-stub:ticket_[0-9]+` 全般の残存 0 件を検証する。詳細は [workflow-automation.md](workflow-automation.md) を参照）。

### 6.3 Gate 1 テスト改ざん検知と信頼境界分離

- **信頼境界の分離**: Gate 1 承認時のマニフェスト（ファイル別 SHA-256 ハッシュ＋承認時点の実行テスト件数）は、`dev` が書き込めない領域（保護ブランチ側 Required Workflows / GitHub App / Skill 側外部ストア）に隔離保存する。
- **監視・保護対象パス**: `tests/**`（ヘルパー・フィクスチャ含む）＋テストランナー設定ファイル＋`.github/workflows/**`。
- **Gate 2 検証項目**: 承認済みファイルのハッシュ一致、および `実行テスト件数 >= Gate 1 時点（skipped == 0 維持）`。
- **正当な変更の扱い**: 既存承認ファイルの改変を含まない新規テスト追加は `Reviewer` 監査のもと許可する。既存承認テストの修正が必要な場合は PR 上で理由を明記し、`Reviewer` の明示的再承認によりマニフェストを更新する。
- **AI ゲート強制方式・信頼境界 3 極モデル（VCS ポータビリティ）**: AI レビューゲートおよび改ざん検知のマージ強制は、最小権限（`Contents: Read`）と他 Git サービス（GitLab / Bitbucket / Forgejo 等）へのポータビリティを両立するため、Native PR Approval ではなく **Commit Status / Check Run API（Required Status Check）** を標準とする。信頼境界は「作業側（`worker`）」「隔離された監査・ゲート側（`gate`：鍵をローカル非配置、`Contents: Read`＋`Checks: Write`）」「決裁者（`user`：`stg` / `main` の Native PR Approval）」の 3 極で分離する（Phase 1 `ticket_0` は App 0 個で開始し、`ticket_1` 以降で VCS アダプタ層と併せて段階導入）。

### 6.4 公開 IF ロックと `spec-rev<N>` 波及リカバリ

- `tickets/<id>/spec` マージ時に、公開 IF 契約ファイル群をロック対象として登録する。`task_*` PR でこれらに変更差分が含まれた場合は CI で自動ブロックする（契約変更は `tickets/<id>/spec-rev<N>` 経由のみ許可）。
- `spec-rev<N>` をマージする際は、既マージ済み先行タスクへの追従修正込みで `tickets/<id>/int-<title>` の単体 Green を維持し、影響を受ける進行中タスクの `gate1:approved` ラベルを自動失効させ再承認を必須とする。

### 6.5 CI の 2 段階ブートストラップ移行計画

- **Phase 1（コード未導入期：`ticket_0` 〜 アプリ基盤導入前）**: `.github/workflows/ticket-guard.yml` によるブランチ命名検証、`track:*` ラベル検証、`req` スコープ検証、Track A パス制限、Markdown/frontmatter Lint を Required Check とする。
- **Phase 2（アプリ基盤導入チケット以降）**: 言語・テストランナー確定後に `tests/unit/`、`tests/integration/`、Gate 1/2 改ざん検知、公開 IF ロック、スタブ残存 0 件検証を Required Check へ昇格する。

---

## 7. チケット情報・仕様の格納設計と AI 参照分離

### 7.1 Git リポジトリ内の蓄積（Spec-as-Code）

- `docs/specs/`: システムの正本仕様（Living Spec）、アーキテクチャ、ADR、テンプレート。
- `docs/tickets/ticket_<id>/`: 各チケットの記録（`01-business-req.md`, `02-design-and-plan.md`, `tasks/task_<n>.md`, `99-acceptance.md`）。1 タスク 1 ファイル分離により並行コンフリクトを防ぎ、格納物は軽量テキストに限定する（長大ログ・バイナリ禁止）。

### 7.2 AI 参照分離と書き戻し義務

- **AI デフォルト参照規則**: AI エージェントが現行仕様を参照する際の正本は **`docs/specs/` のみ** とし、`docs/tickets/` はアーカイブ扱いとして明示指定時以外の参照を禁止する（コンテキスト汚染防止）。
- **PR 対話の書き戻し義務**: PR Approve の必須チェック項目として、PR コメント上の重要決定事項が対象 Markdown（`docs/specs/` または `docs/tickets/ticket_<id>/`）へ反映済みであることを確認する。

### 7.3 Git 外（動的状態管理）

- リアルタイム進行状態（ステータス、担当エージェント、レビュー往復数、LLM コスト・リトライ回数、PR リンク）は GitHub Issues / Labels / PR メタデータで管理し、最終フェーズで構築する On-Loop 可視化チケット管理ページにて Git 蓄積情報と統合表示する。

---

## 8. フェーズ別フロー詳細

1. **Step 1（起票・初期化）**: `user` が依頼を起票（ラフな壁打ちはチャット／Issue 可）→ `Skill` が `stg` から `tickets/<id>/int-<title>` を作成。
2. **Step 2（要件・トリアージ：`tickets/<id>/req`）**: `PL` が `01-business-req.md` を作成し PR 提出 → `user / PL / Reviewer` が要件・DoD・トラックを合意し Approve → Squash Merge ＆削除。
3. **Step 3（設計・契約確定：`tickets/<id>/spec`）【Track A / M / L】**: `Lead`（分割調整は `PL` 協調）が機能要件・基本設計（メソッド配置）・公開 IF 契約（M/L はスタブ含む）・並行タスク分割（L のみ）・新規結合テスト（M/L：`tests/integration/`）・`docs/specs/` 更新を作成 → `Reviewer`（必要時 `user`）レビュー・Approve → Squash Merge ＆削除（M/L は公開 IF パスをロック登録）。
4. **Step 4（実装 2 段階ゲート：`tickets/<id>/task_<n>`）【Track S / M / L】**:
   - **Gate 1（Draft PR）**: `dev` が単体テスト（`tests/unit/`）と内部境界を作成 → `Reviewer`（＋M/L は `Lead`）レビュー・Approve → `gate1:approved` 付与＆マニフェスト外部保存。
   - **実装〜Gate 2（Ready PR）**: `dev` が同一ブランチで実装し `int-<title>` へ rebase 同期・単体 Green 達成 → 改ざん検知・公開 IF 非変更・`Reviewer`（＋必要時 `Lead`）コードレビュー Approve → Squash Merge ＆削除。
5. **Step 5（仕上げ・PL 最終検収：`tickets/<id>/finalize`）【全トラック共通】**:
   - M/L では全 `tests/unit/` ＋全 `tests/integration/` 通過および未実装スタブ 0 件を確認（失敗時はマージせず `Lead` が切り分け、`task_fix-*` または `spec-rev<N>` 経由で修正）。
   - `Lead`（Track S で設計影響なしの場合は `PL`）が実装と `docs/specs/` の最終整合を実施。
   - `PL` が `docs/tickets/ticket_<id>/99-acceptance.md`（検収サマリ・エビデンス・ロールバック手順）を作成 → `Reviewer` 最終確認・Approve → Squash Merge ＆削除。
6. **Step 6（STG PR 提出・受入：`tickets/<id>/int-<title>` → `stg`）**:
   - `PL`（via `Skill`）が検収済み・オール Green 状態の `stg` PR を提出（ここまでが PL の責務完了）。
   - `user` が PR 履歴と `99-acceptance.md` を確認し `stg` へマージ承認。
   - **ロールバック方針**: `stg` デプロイ後に障害が発覚した場合、「1 チケット＝1 スカッシュコミット」を活かした `git revert` を標準復旧手段とする。DB スキーマ等のステートフル変更は後方互換（Expand-and-Contract パターン）を原則とし、破壊的変更を伴う場合は `99-acceptance.md` にダウンマイグレーション／復旧手順を必須記載する。

---

## 9. 例外系・エスカレーション・サーキットブレーカー

- **敵対的レビュー依頼原則（入力最小化・観点ヒント非提示）**: 確証バイアスや盲点を防ぐため、`PL`／作成者が `Reviewer` へレビューを依頼する際に注目観点・重点チェックヒント・要約バイアス（「安全・問題なし」等の自己評価を含む）等の**禁止される誘導入力**を渡してはならない。渡してよい**許可される客観入力**は、変更差分・対象成果物、レビュー対象チケットの `docs/tickets/ticket_<id>/` 配下の文書（`01-business-req.md`, `02-design-and-plan.md`, `tasks/task_<n>.md`, `99-acceptance.md`）および正本仕様（`docs/specs/**`, `AGENTS.md`）、機械的識別メタ情報（ゲート種別、トラック、PR 番号・比較範囲、コマンド実行事実ログ）、ならびに Round 2 以降／延長時の前回 `Reviewer` 指摘および `user` 裁定事実に限定する（ヒント受領時の `Reviewer` の無視・`Minor` 報告義務および `.agents/plugins/spec-guard/` 反映までの過渡期手動遵守ルールを含む詳細は [workflow-automation.md](workflow-automation.md) §6.3 を参照）。
- **AI レビュー膠着防止**: 各レビューゲート（`req` / `spec` / `Gate 1` / `Gate 2` / `finalize`）の往復上限は **最大 3 ラウンド** とし、未合意時は `needs-human-decision` ラベルを付与して自動停止し、争点と技術的根拠を要約して `user` へエスカレーションする。
- **契約不備・結合失敗**: `dev` が公開 IF 不備を発見した場合は `blocked:spec-issue` を付与して停止し、`Lead` が `spec-rev<N>` 経由で修正する。
- **サーキットブレーカー**: 1 チケットあたりの最大リトライ数（トラック別 `A:2 / S:3 / M:5 / L:8`）、最大レビュー往復数（`3` 回・人間裁定延長時最大 `6` 回）、トークン上限（`2,000,000` tokens）およびコスト上限（`$15.00 USD`）を設け、超過時は `needs-human-decision` を付与して自動停止・通知する（詳細仕様と根拠は [workflow-automation.md](workflow-automation.md) §8 および [ADR-0002](adr/0002-typescript-workflow-skills-and-guards.md) を参照）。

---

## 10. ロール × 責務 × モデル分離（Track A 含む RACI）

| ロール | 主責務 | 禁止事項 | 想定モデル特性 | Track A での役割 |
| :--- | :--- | :--- | :--- | :--- |
| **`user`** | 起票、要件/設計決裁、`stg` 受入、`main` 昇格、膠着裁定 | - | Human-on-the-Loop | 要件合意・`spec` 設計決裁・`stg` 承認 |
| **`PL`** | 要件整理、トリアージ、進行管理、最終検収、`stg` PR 提出 | 実装コード作成・レビュー自己承認・`Reviewer` への観点ヒント／誘導入力提示 | 高推論モデル | `req` 主担当、`spec` 協調、`finalize` 検収、`stg` PR 提出 |
| **`Lead`** | 機能要件、基本設計、公開 IF 契約、結合テスト設計、`docs/specs/` 整合 | Track S での起動（ガード禁止） | 高推論・設計特化モデル | `spec` 主担当、`finalize` の `docs/specs/` 最終確認 |
| **`dev`** | 単体テスト作成、内部実装、rebase 同期 | 公開 IF 無断変更、Track A での起動、Gate 1 領域改変 | コーディング特化モデル | **起動禁止**（CI でもコード変更拒否） |
| **`Reviewer`** | 客観入力のみに基づく独立した敵対的反証レビュー（根拠・整合性・説明可能性・品質監査、禁止ヒント受領時は無視の上 `Minor` 報告） | リポジトリファイルの作成・編集・削除、作成者由来の観点ヒントへの追従 | `dev` と別コンテキスト（推奨：異種/上位モデル） | `req` / `spec` / `finalize` の全ゲート監査 |
| **`Skill` / `CI`** | ブランチ/PR 操作、ラベル/パス検証、マニフェスト分離保存、マージ制御 | 曖昧な裁量判断（決定論的処理のみ） | 非 LLM（スクリプト / GitHub Actions） | 命名・`track:A` 許可パス・Docs Lint 強制 |

> **Antigravity 環境下のモデル割当マッピング注記**: 実運用上のサブエージェント／セッション別モデルティア割当（`PL / Lead / adversarial-reviewer: pro`、`dev`: 通常 `flash`・本書 §4 高リスク基準該当時は決定論的に `pro`〔動的昇格なし〕、および実機 `modelName` 観測に基づく `"inherit"` フォールバック条件）の詳細は [workflow-automation.md](workflow-automation.md) §6 を正本とする。
