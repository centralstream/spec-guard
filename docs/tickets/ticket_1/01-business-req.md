---
ticket_id: ticket_1
title: "workflow-skills-and-agents"
track: M
status: accepted
---

# 業務要件・規模トリアージ（`ticket_1`）

## 1. 背景・目的
`ticket_0` により正本仕様（`docs/specs/dev-flow.md`）、`ADR-0001`、Phase 1 最小 CI（`.github/workflows/ticket-guard.yml`）、および最小エージェント定義（`AGENTS.md`・`adversarial-reviewer.md`）を整備した。
しかし現時点では、`Lead` / `dev` エージェント定義がリポジトリへ永続化されておらず、ブランチ作成・PR 起票・ラベル検証・状態遷移・禁止ロール起動防止といった手順も LLM の推論および記憶に依存している。その結果、手順の逸脱・ルール乖離リスクや、毎ターンのコンテキスト消費増大という課題が残っている。

本チケット（`ticket_1`）では、後続の 3 極信頼境界／Phase 2 CI（`ticket_2`）および可視化 UI（`ticket_3`）に先立ち、まず **②群（エージェント定義・決定論的ワークフロー Skill / CLI・機械ガード・TypeScript 単一言語基盤・`ticket-guard.yml` 外部ファイル化）** を整備し、実施保証とコンテキスト削減を両立した開発運用基盤を確立する。

## 2. 業務要件
- [ ] **1. `Lead` / `dev` サブエージェント定義の永続化**: `.agents/plugins/spec-guard/agents/` 配下に `lead.md` および `dev.md` を新規作成し、既存の `adversarial-reviewer.md` と合わせて 3 サブエージェント体制を完備する。各ロールの責務・ツール権限境界・禁止事項（`Lead` の実装編集範囲、`dev` の公開 IF 無断変更禁止・Gate 1 領域改変禁止、`Reviewer` のリポジトリ変更禁止等）を明確化する。
- [ ] **2. `AGENTS.md` のスリム化と Progressive Disclosure 化**: `AGENTS.md` を中核ガバナンス（憲法）とディスパッチ表へ整理し、フェーズ別の詳細手順を `.agents/plugins/spec-guard/skills/*/SKILL.md` へ分離することで、常時読込コンテキスト量を削減する。ただし、AI 参照分離ルール・PL の実装コード直接作成禁止／自己承認禁止・レビュー 3 ラウンド上限と人間エスカレーションの中核憲法条項は `AGENTS.md` に必ず残置する。
- [ ] **3. TypeScript（Node.js）単一言語基盤と 2 領域テストの確立**: 将来の可視化 UI まで貫通する単一言語として TypeScript（Node.js）基盤を構築し、厳格な型チェック（`strict`）、リンタ／フォーマッタ、および 2 領域テスト（`tests/unit/` と `tests/integration/`）を必須化する。あわせてローカル環境と CI 環境のバージョン差異を防ぐため `engines` 等で Node LTS 互換性を明示宣言する。
- [ ] **4. `.github/workflows/ticket-guard.yml` の外部 TypeScript モジュール化とフェーズ別 CI ゲート統合**: `ticket-guard.yml` 内のインライン Python 検証コードを廃止し、依存を最小化した TypeScript モジュールとして外部ファイル化する。検証コアは CI 入力アダプタ（`GITHUB_EVENT_PATH` 等）とローカル `preflight` 入力アダプタ（ローカル Git 状態・引数）を切り離して正本（SSOT）共有し、既存 11 境界テスト同等の回帰保証に加えて、`dev-flow.md` 6.2 準拠のフェーズ／トラック別ゲートを強制する（`pull_request` トリガーへ `ready_for_review` / `converted_to_draft` も追加）：
  - `req` PR・`Track A` PR: 命名・ラベル・スコープ・パス・frontmatter 検証のみ（コード変更なしのためテスト実行は必須対象外。ただし `Track M/L/S` のコード／TS 設定変更時は型チェック・Lint 対象）。
  - `spec` PR（`Track M/L`）: Docs/命名検証＋ビルド・型チェック・Lint・既存 `tests/unit/` 全通（先行配置した `tests/integration/` は未実装スタブ `@spec-guard-stub:ticket_<id>` に対する Red 許容）。
  - `task_<n>` PR（Draft / Gate 1）: ビルド・型チェック通過の上、`tests/unit/` が異常終了せず収集され `total >= 1 && skipped == 0` を満たすこと（Red 許容、残課題 #4 のテスト収集条件）。
  - `task_<n>` PR（Ready / Gate 2）: ビルド・型チェック・Lint・`tests/unit/` 全通（`tests/integration/` は未結合のため実行強制しない）。
  - `finalize` PR および `int-* → stg` PR（`Track S/M/L`）: 型チェック・Lint・`tests/unit/` 全通・`tests/integration/` 全通（`Track M/L`）、かつ `@spec-guard-stub:ticket_<id>` 残存 0 件（残課題 #6）。
  - `stg → main` Release PR: 方向検証（`head=stg`）＋型チェック・Lint・`tests/unit/`・`tests/integration/` 全通＋スタブ残存 0 件。
  - なお、外部化した `ticket-guard` 検証モジュールおよび依存設定ファイルは、`task_*` PR でのレビュー重点監視対象とし、`ticket_2` の外部隔離改ざん検知保護パスにも組み込む前提で設計する。
- [ ] **5. 決定論的ワークフロー CLI ＆ Skill 群の構築**: チケット初期化、フェーズ別作業ブランチ作成・`int-*` への rebase 同期、PR 作成（`.github/PULL_REQUEST_TEMPLATE.md` 展開、`track:*` 単一ラベル強制、Draft/Ready 制御）、マージ・ブランチ削除、およびローカル事前検証 `preflight`（`ticket-guard` 契約・`@spec-guard-stub:ticket_<id>` 残存検査・Markdown リンク検査）を決定論的 CLI と対応 Skill として整備する。
- [ ] **6. `VcsAdapter` 境界による `gh` CLI 呼び出しの分離**: 業務ロジック（ブランチ命名・トラック検証・状態遷移・PR 本文生成）から `gh` CLI 呼び出しを薄い `VcsAdapter` インターフェース配下へ分離し、`ticket_2` で 3 極信頼境界（`worker` / `gate`）や多 VCS 対応 `VcsPort` へ拡張する際に Skill・ワークフロー本体を書き換えずに差し替え可能とする。
- [ ] **7. 2 層機械ガードの実装（Track 違反起動防止・保護ブランチ直接 push 防止）**:
  - `Track S` での誤 `Lead` 起動禁止（残課題 #1）
  - `Track A` での誤 `dev` 起動禁止（残課題 #2）
  - 保護ブランチ（`main`, `stg`, `tickets/*/int-*`）への直接 `git push` 禁止（`HEAD:stg`・upstream 暗黙指定・複合コマンド等の構文揺れを含め、解析不能な曖昧コマンドは Fail-Closed とする、または CLI ラッパー経由のみ許可する設計を `spec` で検討）
  これらを **CLI バリデーション** と **Antigravity `PreToolUse` Hook（`.agents/plugins/spec-guard/hooks.json`）** の 2 層でブロックする。なお、`spec` フェーズで `PreToolUse` Hook の実機ペイロード仕様を検証し、プラットフォーム制約が判明した場合は安全側に倒すフォールバック仕様（CLI 層での強制維持と検証結果の文書化）を明記する。
- [ ] **8. 例外状態遷移仕様およびサーキットブレーカー定量閾値の策定・実装**:
  - 途中昇格（`Track S → M` / `Track M → L`）および `finalize` 結合失敗時の遷移（`task_fix-*` / `spec-rev<N>`）（残課題 #7）
  - 3 ラウンドレビュー上限到達時の停止・`needs-human-decision` 付与、契約不備時の `blocked:spec-issue` 停止
  - 1 チケットあたり最大リトライ数および LLM コスト上限等のサーキットブレーカー定量閾値（残課題 #8）
  これらを正本仕様 `docs/specs/workflow-automation.md` および `docs/specs/adr/0002-*.md` に定義し、ワークフロー CLI の状態判定・遷移コマンドとして実装する。

## 3. スコープ外
- 信頼境界 3 極モデルの実インフラ導入（`spec-guard-worker` / 隔離 Read-only `spec-guard-gate` GitHub App 構築、Check Run API による強制ゲート、`stg → main` PR 起票主体の `worker` 統一〔引き継ぎ `m-1`〕、Rulesets の `Required approvals: 1` への引き上げ）→ `ticket_2` 対象。
- `gh` 以外の多 VCS プロバイダ（GitLab / Bitbucket / Forgejo）向け `VcsPort` 実装 → `ticket_2` 対象。
- Phase 2 CI の外部隔離マニフェストストアによる Gate 1 テスト改ざん検知照合（残課題 #4 のうち外部隔離・改ざん照合部）、公開 IF ファイルの CI 自動ロック、および `spec-rev<N>` マージ時の進行中タスク `gate1:approved` 自動失効（残課題 #5）→ `ticket_2` 対象（※テスト収集条件 `total >= 1 && skipped == 0` および残課題 #6 スタブ残存 0 件チェックは `ticket_1` の `ticket-guard` 外部 TS 化に含める）。
- On-Loop 可視化チケット管理ページの設計・実装（残課題 #10）→ `ticket_3` 対象。
- アーカイブ済み `docs/tickets/ticket_0/` 配下ファイルの変更。

## 4. 受入基準（Definition of Done）
- [ ] 全フェーズ PR（`req`, `spec`, `task_1` Gate 1 → Gate 2, `finalize`, `stg`）が CI 通過および `adversarial-reviewer` 承認（Blocker 0 / Major 0）を取得し、`req`・`spec`・`stg` についてユーザー承認を得ている
- [ ] `.agents/plugins/spec-guard/agents/` 配下に `lead.md`・`dev.md`・`adversarial-reviewer.md` の 3 サブエージェント定義が整備され、権限境界と禁止事項が明記されている
- [ ] `AGENTS.md` がスリム化され、フェーズ別詳細手順が `.agents/plugins/spec-guard/skills/*/SKILL.md` へ分離されている
- [ ] `.github/workflows/ticket-guard.yml` のインライン Python が外部 TypeScript モジュールへ置換され、厳格な型チェック・Lint・`tests/unit/`・`tests/integration/`（既存 11 境界テスト相当の回帰検証を含む）が `dev-flow.md` 6.2 準拠のフェーズ／トラック別条件（Gate 1 収集 `total >= 1 && skipped == 0`、Gate 2 単体全通、`finalize`/`stg` 単体＋結合全通＋`@spec-guard-stub:ticket_<id>` 残存 0 件）に従ってすべて正常動作・通過する
- [ ] `Track S` の `Lead` 起動ブロック、`Track A` の `dev` 起動ブロック、および保護ブランチ直接 push ブロックが自動テスト（CLI ＋ Hook または検証済みフォールバック）により証明されている
- [ ] `VcsAdapter` により `gh` CLI 呼び出しが分離され、`tests/unit/` および `tests/integration/` がモックアダプタを用いてオフラインで実行・全通する
- [ ] `@spec-guard-stub:ticket_1` の残存件数が 0 件である
- [ ] `docs/specs/workflow-automation.md`、`docs/specs/adr/0002-*.md`、`docs/specs/dev-flow.md`（9 節サーキットブレーカー参照等の整合更新）、および `docs/tickets/ticket_1/99-acceptance.md` が整合し、Markdown 相対リンク切れが 0 件である

## 5. 規模トリアージ根拠
- **影響範囲**: 複数領域横断（`.agents/**`、`AGENTS.md`、`.github/workflows/ticket-guard.yml`、新規 TypeScript ソースコードおよび `tests/unit/`・`tests/integration/`、`docs/specs/`）。
- **公開 IF・DB・インフラ変更**: あり（ワークフロー CLI IF、`VcsAdapter` 契約、Hook 入出力契約、CI ワークフロー変更。DB 変更はなし）。
- **高リスク領域該当（認証・認可・決済・データ移行・破壊的変更）**: あり（`docs/specs/dev-flow.md` 第 4 章に基づき、`AGENTS.md`・`.agents/**`・`.github/**` は AI 行動制御・権限・品質ゲートに直結するため `Track M` 以上が必須）。
- **並行実装分割の必要性**: なし（初期の TypeScript 基盤・テスト基盤・Skill/CLI 構造を立ち上げるフェーズであり、`dev` や Skill 未整備の段階で並行分割すると rebase 負荷のみ増大するため、単一ライン `task_1` で消化する）。
- **選定トラック**: `Track M`（標準・単一実装ライン。ガバナンス／CI 制御ファイル変更および複数公開 IF 契約を伴うため `Track M` を選定）。
- **暫定ロール運用注記（`ticket_1` 限定）**: `ticket_1` 開始時点では `Lead` および `dev` の永続定義がまだ存在しないため、`PL` の実装コード直接作成禁止およびロール分離原則を遵守する目的で、`spec` フェーズでは `define_subagent` により一時 `Lead` を、`task_1` フェーズでは一時 `dev` を起動して作業を担当させる。実行ハーネス上で `define_subagent` は `EnableWriteTools: true` を指定してファイル作成・編集・コマンド実行ツールを付与可能であることを確認済みである。万一、実行時制約により一時サブエージェントのファイル編集が動作しない場合は、無断で PL が実装せず直ちに `needs-human-decision` で停止しユーザーへエスカレーションする。
- **`ticket_1` 自身の Gate 1 / Gate 2 暫定監査注記**: 外部隔離マニフェストによる改ざん検知および公開 IF 自動ロック（残課題 #4 一部・#5）は `ticket_2` スコープであるため、`ticket_1` 自身の `task_1`（Gate 1 → Gate 2）では、一時 `Lead` および `adversarial-reviewer` による Gate 1 テストファイル差分照合・公開 IF 差分監査・テスト実行結果検証をもって暫定代替する。

## 6. 承認記録
- **事前壁打ち合意事項（ユーザー確認済み）**:
  - ②群（`Lead`/`dev` 定義・推論依存の Skill 化・機械ガード）を ③群（3 極信頼境界／Phase 2 CI）より優先して `ticket_1` で整備する。
  - `.github/workflows/ticket-guard.yml` の Python ロジックは外部ファイル化し、型チェック・リンタ必須の前提で **TypeScript（Node.js）単一言語構成** を採用する。
  - Antigravity `PreToolUse` Hook（`.agents/plugins/spec-guard/hooks.json`）による 3 ガード（Track S 誤 `Lead`・Track A 誤 `dev`・保護ブランチ直接 push 防止）を `ticket_1` スコープに含める。
- **PR レビュー合意事項（書き戻し）**:
  - `adversarial-reviewer` Round 2 `APPROVE`（Blocker 0 / Major 0、`Minor m-3` の `Track S` `finalize` 回帰および `stg → main` 汎用スタブ正規表現は `spec` 設計へ引き継ぎ）。
  - ユーザー決裁：要件・`Track M` トリアージ承認済み。以降のチケットブランチ工程（`spec` / `task_1` / `finalize` / `stg` PR 提出まで）は PL 自走許可、設計上の判断・確認事項発生時は停止して確認する。
  - モデル配分決裁：`PL / Lead / adversarial-reviewer` は `pro`、`dev` は通常 `flash`・`dev-flow.md` §4 高リスク領域のみ決定論的に `pro`（動的昇格なし、3 ラウンド上限到達時は人間裁定で最大 +3 ラウンド延長可）。`ticket_1` `task_1` は高リスク該当のため `dev: pro` で承認済み。
