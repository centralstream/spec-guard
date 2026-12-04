# 振り返り・改善バックログ（Living Backlog）

本書は、[AGENTS.md](../../AGENTS.md) §2 の AI 参照分離ルール（現行仕様・ガバナンスの正本は `docs/specs/` のみとする原則）のもとで、通常セッションがデフォルト参照・継続更新できる運用改善および `Phase 2` 拡張項目の正本バックログ（Living Backlog）である。

- **位置づけ**: `ticket_1`（TypeScript ワークフロー基盤・Skill・2 層機械ガード導入）の完走振り返りで抽出された課題群、および [workflow-automation.md](workflow-automation.md) §1・§3 の後続引き継ぎ範囲を、既存の `Phase 1 / Phase 2` 定義（[dev-flow.md](dev-flow.md) §6.3・§6.5 および [bootstrap-setup.md](bootstrap-setup.md) §5・§8）と整合する形で一元管理する。
- **関連正本仕様**: [dev-flow.md](dev-flow.md) / [workflow-automation.md](workflow-automation.md) / [bootstrap-setup.md](bootstrap-setup.md) / [ADR-0002](adr/0002-typescript-workflow-skills-and-guards.md)

---

## 1. 改善項目サマリ

| ID | 件名 | 優先度 | 推奨トラック | 対象領域（概要） | ステータス |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **`IMP-01`** | 敵対的レビュー入力最小化（観点ヒント非提示）のワークフロー基盤強制 | **`P0`（最優先）** | `Track M` | `AGENTS.md`, `.agents/plugins/spec-guard/`（Agent / Skills）, Workflow CLI/Skill 連携 | `Open` |
| **`IMP-02`** | 3 極信頼境界・多 VCS `VcsPort`・`Phase 2` CI 自動ロックの完全実装 | **`P1`（高）** | `Track L`（または複数 `Track M` 分割） | GitHub App 3 極連携, `src/contracts/`, `src/adapters/`, `src/guard/`, `.github/workflows/` | `Open` |
| **`IMP-03`** | ライブ `PreToolUse` Hook 実機観測および `env -S` / `--split-string` 再帰検査強化 | **`P1`（高）** | `Track M` | `.agents/plugins/spec-guard/hooks.json`, `src/hooks/pre-tool-use.ts`, `tests/` | `Open` |
| **`IMP-04`** | 機械的事前チェック拡充による Round 1 差し戻し率低減とサーキットブレーカー消費量自動連携 | **`P2`（中）** | `Track M` | `src/guard/`, `src/workflow/`, `.agents/plugins/spec-guard/skills/` | `Open` |
| **`IMP-05`** | サンドボックス境界（オフライン検証 vs VCS/ネットワーク書込）の CLI/運用分離および `initTicket` リモート初期化・ブートストラップ自動化 | **`P2`（中）** | `Track M` | `src/workflow/engine.ts`, `.agents/plugins/spec-guard/skills/`, `docs/specs/bootstrap-setup.md` | `Open` |
| **`IMP-06`** | `Track L` 並列タスク向けワークスペース分離（`workspace: "branch"` / `git worktree` と CLI 整合） | **`P2`（中・`Track L` 実施前必須）** | `Track M` | `src/workflow/engine.ts`, `.agents/plugins/spec-guard/skills/spec-guard-task/SKILL.md` | `Open` |
| **`IMP-07`** | On-Loop 可視化チケット管理ページ（Git 蓄積情報と動的進行状態の統合 UI） | **`P3`（将来フェーズ）** | `Track L` | Web UI・読み取り専用状態集約基盤（`docs/specs/dev-flow.md` §7.3 準拠） | `Open` |

---

## 2. 改善項目詳細

### `IMP-01`: 敵対的レビュー入力最小化（観点ヒント非提示）のワークフロー基盤強制

- **優先度**: `P0`（最優先・ユーザー指摘事項）
- **推奨トラック**: `Track M`（[AGENTS.md](../../AGENTS.md) および `.agents/**` のガバナンス／実行制御ファイル変更を伴うため `Track M` 以上必須）
- **ステータス**: `Open`
- **対象領域**:
  - [AGENTS.md](../../AGENTS.md)
  - [adversarial-reviewer.md](../../.agents/plugins/spec-guard/agents/adversarial-reviewer.md)
  - [spec-guard-req](../../.agents/plugins/spec-guard/skills/spec-guard-req/SKILL.md) / [spec-guard-spec](../../.agents/plugins/spec-guard/skills/spec-guard-spec/SKILL.md) / [spec-guard-task](../../.agents/plugins/spec-guard/skills/spec-guard-task/SKILL.md) / [spec-guard-finalize](../../.agents/plugins/spec-guard/skills/spec-guard-finalize/SKILL.md)
  - 必要に応じ [src/workflow/engine.ts](../../src/workflow/engine.ts) / `tests/`
- **現状／背景**:
  - [dev-flow.md](dev-flow.md) §9・§10 および [workflow-automation.md](workflow-automation.md) §6.3 にて、「敵対的レビュアーへは変更内容と要件・仕様・機械メタ情報等の客観入力のみを渡し、PL／作成者からの注目観点ヒントや自己評価を渡さない」原則と過渡期手動遵守ルールを先行明文化済みである。
  - 一方、実行プロンプトやエージェント定義（[AGENTS.md](../../AGENTS.md)、[adversarial-reviewer.md](../../.agents/plugins/spec-guard/agents/adversarial-reviewer.md)、各 `SKILL.md`）には未反映であり、過渡期は `PL` の手動遵守と `Reviewer` の自律対応に依存している。また、`npm run workflow -- pr --summary` が `OpenPrInput.summaryLines` 経由で GitHub PR 本文の概要欄を生成する用途であるにもかかわらず、誤ってレビュー依頼ヒントへ転用されるリスクを構造的に抑止する必要がある。
- **完了条件／次アクション**:
  1. [AGENTS.md](../../AGENTS.md)、[adversarial-reviewer.md](../../.agents/plugins/spec-guard/agents/adversarial-reviewer.md)、および 4 つのワークフロー `SKILL.md` に、[workflow-automation.md](workflow-automation.md) §6.3 準拠の「許可される客観入力」「禁止される誘導入力」「禁止ヒント受領時の挙動（無視＋独立監査＋`Minor` 報告；必須の客観入力欠落による検証不能時のみ入力プロトコル起因で `REQUEST CHANGES` とし、成果物本体の技術的欠陥・仕様違反に対する `Blocker` / `Major` 差し戻しは通常通り行う）」を組み込む。
  2. レビュー依頼フォーマット（テンプレートまたは検証補助機能）において、`--summary`（PR 本文向け）と `Reviewer` 向け最小客観入力の責務分離を明確化するとともに、`npm run workflow -- pr --summary` および GitHub PR 本文の `## 概要・変更内容` 自体についても「客観的な変更要約のみを記載し、作成者の自己評価や注目観点ヒントを含めない運用・検証方針」を確定し、誘導文言の混入を防止する単体／結合テストまたは運用手順を整備する。

---

### `IMP-02`: 3 極信頼境界・多 VCS `VcsPort`・`Phase 2` CI 自動ロックの完全実装

- **優先度**: `P1`（高）
- **推奨トラック**: `Track L`（または機能単位で複数の `Track M` チケットへ分割実施）
- **ステータス**: `Open`
- **対象領域**:
  - [src/contracts/vcs-adapter.ts](../../src/contracts/vcs-adapter.ts)、[src/adapters/gh-vcs-adapter.ts](../../src/adapters/gh-vcs-adapter.ts)
  - [src/contracts/guard.ts](../../src/contracts/guard.ts)、[src/guard/validator.ts](../../src/guard/validator.ts)
  - [src/workflow/engine.ts](../../src/workflow/engine.ts)、[.github/workflows/ticket-guard.yml](../../.github/workflows/ticket-guard.yml)
  - GitHub Repository Rulesets / GitHub Apps（`spec-guard-worker` / `spec-guard-gate`）設定・[bootstrap-setup.md](bootstrap-setup.md)
- **現状／背景**:
  - 現行の [GhVcsAdapter](../../src/adapters/gh-vcs-adapter.ts) は単一アカウント（1 極）の `gh` CLI 権限に依存しており、GitHub Rulesets 上も `Required approvals: 0`（暫定運用）である。また、[dev-flow.md](dev-flow.md) §6.3・[bootstrap-setup.md](bootstrap-setup.md) §5・§7 で設計された 3 極信頼境界（作業側 `worker`・隔離監査側 `gate`・決裁者 `user`）と `stg -> main` PR 起票主体統一が未導入のため、自己マージ抑止・Native Approval `1 以上` の機械的強制が未完成である。
  - [src/contracts/guard.ts](../../src/contracts/guard.ts) の `PHASE_GATE_MATRIX` には `Track M / L` `task-ready` 向けに `enforcePublicInterfaceLock: true` が定義されているが、[DefaultTicketGuardValidator](../../src/guard/validator.ts) 上では意図的に no-op となっており、公開 IF 無断変更監査および Gate 1 テスト改ざん検知照合は一時的に `Lead` ＋ `adversarial-reviewer` の差分レビューに依存している。さらに、`spec-rev<N>` マージ時の進行中タスク `gate1:approved` 自動失効も CI／自動化層での強制が未実装である。
  - 加えて、[src/contracts/guard.ts](../../src/contracts/guard.ts)（102 行目）および [src/contracts/vcs-adapter.ts](../../src/contracts/vcs-adapter.ts)（2 行目）内の JSDoc に残る旧 `ticket_2` 前方参照表記と、[src/guard/validator.ts](../../src/guard/validator.ts)（1083 行目）に残る `ticket_1` 暫定 no-op コメントも、実装と同時に整合・更新する必要がある。
- **完了条件／次アクション**:
  1. **3 極信頼境界と Read-only Check Run ゲート**: `spec-guard-worker` App（PR 起票・作業 push・コメント）と、ローカルに秘密鍵を配置しない隔離 Read-only `spec-guard-gate` App（`Contents: Read`＋`Checks: Read & write`）を導入し、AI レビューおよび Gate 1/2 改ざん検知結果を Check Run API（Required Status Check）で強制する。あわせて、`spec-guard-gate` App における `Pull requests` 権限要否を確定し、[bootstrap-setup.md](bootstrap-setup.md) §5（現行記載 `Pull requests: Read & write`）との整合を取る。
  2. **Rulesets 引き上げと `stg -> main` PR 起票主体統一**: `worker` App（または非 `user` 主体）による `stg` / `stg -> main` PR 起票フローへ統一し、`protect-stg` / `protect-main` Rulesets の `Required approvals` を **`1 以上`** へ引き上げて `user` の Native PR Approval を自己承認制約と衝突させず機械強制する。
  3. **多 VCS 対応 `VcsPort`**: [VcsAdapter](../../src/contracts/vcs-adapter.ts) を多 VCS（GitHub App / GitLab / Bitbucket / Forgejo）対応の `VcsPort` 契約へ発展させ、テスト用モックを含め `WorkflowEngine` から VCS 固有仕様を完全に隔離する。
  4. **`Phase 2` CI 自動ロック群の有効化**:
     - 外部隔離ストア／ブランチ保護領域に保存された Gate 1 マニフェスト（`tests/**`・ランナー設定・`.github/workflows/**` の SHA-256 と実行件数 `total >= 1 && skipped == 0`）による Gate 2 改ざん検知照合の CI 自動検証。
     - `DefaultTicketGuardValidator` における `enforcePublicInterfaceLock: true` 有効化（`task_*` PR での `src/contracts/**` 変更自動ブロック）。
     - `spec-rev<N>` マージ時における影響中タスク PR の `gate1:approved` 自動失効および再承認強制。
     - `src/contracts/guard.ts` / `src/contracts/vcs-adapter.ts` 内の歴史的 `ticket_2` JSDoc 表記および `src/guard/validator.ts` の暫定 no-op コメントの整合更新。

---

### `IMP-03`: ライブ `PreToolUse` Hook 実機観測および `env -S` / `--split-string` 再帰検査強化

- **優先度**: `P1`（高）
- **推奨トラック**: `Track M`（`.agents/**` Hook 設定の検証および `src/hooks/pre-tool-use.ts` のセキュリティ／ガード変更を伴うため `Track M`）
- **ステータス**: `Open`
- **対象領域**:
  - [.agents/plugins/spec-guard/hooks.json](../../.agents/plugins/spec-guard/hooks.json)
  - [src/hooks/pre-tool-use.ts](../../src/hooks/pre-tool-use.ts)
  - `tests/unit/pre-tool-use-hook.unit.test.ts`、`tests/integration/pre-tool-use-hook.integration.test.ts`
  - [workflow-automation.md](workflow-automation.md) §6.1 / §7.2（観測結果の反映）
- **現状／背景**:
  - **ライブ実機観測の未完了**: `ticket_1` 完了後に配備された [.agents/plugins/spec-guard/hooks.json](../../.agents/plugins/spec-guard/hooks.json) について、ライブの Antigravity セッション上で `PreToolUse` Hook が `invoke_subagent` / `define_subagent` ツール呼び出しに対して実際に発火するか、および共通入力フィールド `modelName` が意図通りのモデルティア（`pro` / `flash`）へ解決されているかの実機観測がまだ完了していない。
  - **`env -S` / `--split-string` 再帰検査の欠落**: 現行の [src/hooks/pre-tool-use.ts](../../src/hooks/pre-tool-use.ts) では、`-S` および `--split-string` が単純な値スキップ用フラグ集合 `ENV_VALUE_FLAGS` に含まれており、`skipCommandWrappers` が次の 1 トークン（例：`env -S "git push origin main"` の `"git push origin main"`）を引数値としてそのまま読み飛ばす構造になっている（また `-S<arg>` や `--split-string=<arg>` の結合形式、および `collectAllCommandSegments` における `env -S` 文字列の再帰分解も未実装である）。その結果、`sh -c` / `eval` と同等のラップ呼び出しである `env -S` 経由で保護ブランチ `git push` 検知をすり抜ける余地が残っている。
- **完了条件／次アクション**:
  1. ライブ Antigravity 環境で `PreToolUse` Hook（`run_command` / `invoke_subagent` / `define_subagent`）の発火有無と `modelName` 実測値を記録する。もし `"pro"` 明示指定が親モデルより下位へ解決される事象が観測された場合は、[workflow-automation.md](workflow-automation.md) §6.1 に従い該当エージェント定義の `"inherit"` フォールバック適用有無を決定・記録する。
  2. [src/hooks/pre-tool-use.ts](../../src/hooks/pre-tool-use.ts) の `ENV_VALUE_FLAGS` から `-S` / `--split-string` を分離し、スペース区切り形式（`-S "..."` / `--split-string "..."`）および結合形式（`-S...` / `--split-string=...`）の引数を文字列分解して `collectAllCommandSegments` で再帰検査する（変数展開を含む解析不能ケースは Fail-Closed `"deny"`）。
  3. `env -S` / `env --split-string` バイパス抑止の単体テストおよび結合テストを追加し、全通を確認する。

---

### `IMP-04`: 機械的事前チェック拡充による Round 1 差し戻し率低減とサーキットブレーカー消費量自動連携

- **優先度**: `P2`（中）
- **推奨トラック**: `Track M`
- **ステータス**: `Open`
- **対象領域**:
  - [src/guard/validator.ts](../../src/guard/validator.ts)、[src/workflow/engine.ts](../../src/workflow/engine.ts)
  - [src/contracts/guard.ts](../../src/contracts/guard.ts)、[src/contracts/workflow.ts](../../src/contracts/workflow.ts)
  - `.agents/plugins/spec-guard/skills/*/SKILL.md`
- **現状／背景**:
  - `ticket_1` の各レビューゲート（`req` / `spec` / `Gate 1` / `Gate 2` / `finalize`）において、Round 1 での差し戻し（Round 2 以降への往復）が多発した。これは、テンプレート必須項目・ドキュメント間参照・規約整合等の機械的に判定可能な検証が `Reviewer` の推論レビューに委ねられていた面が大きい。
  - また、[workflow-automation.md](workflow-automation.md) §8 のサーキットブレーカー（`evaluateCircuitBreaker`）は単一チケット上限として `2,000,000` tokens / `$15.00` USD を規定しているが、現行は CLI フラグ（`--tokens` / `--cost`）による呼び出し元自己申告モデルに留まり、実測消費量の自動収集・累計連携ができていない。
- **完了条件／次アクション**:
  1. 過去差し戻し原因のうち決定論的に検査可能な項目（必須セクション見出し検証、テンプレート準拠チェック、設計記載ファイルパス存在確認等）を `preflight` / `ticket-guard` へ段階追加し、Round 1 差し戻し率を低減する。
  2. エージェント実行／CLI セッションのトークン・USD 消費量を記録・集計（ローカル状態ファイルまたは CI/VCS メタデータ連携）し、`check-breaker` が実測累計値を自動評価できる連携機構を整備する。

---

### `IMP-05`: サンドボックス境界（オフライン検証 vs VCS/ネットワーク書込）の CLI/運用分離および `initTicket` リモート初期化・ブートストラップ自動化

- **優先度**: `P2`（中）
- **推奨トラック**: `Track M`
- **ステータス**: `Open`
- **対象領域**:
  - [src/workflow/engine.ts](../../src/workflow/engine.ts)（`initTicket`, `openPr`, `syncBranch` 等）、[src/adapters/gh-vcs-adapter.ts](../../src/adapters/gh-vcs-adapter.ts)
  - [src/workflow/cli.ts](../../src/workflow/cli.ts)、[src/guard/validator.ts](../../src/guard/validator.ts)（`CiGuardInput`）、[.github/workflows/ticket-guard.yml](../../.github/workflows/ticket-guard.yml)
  - [.agents/plugins/spec-guard/skills/](../../.agents/plugins/spec-guard/skills/spec-guard-req/SKILL.md)
  - [bootstrap-setup.md](bootstrap-setup.md)
- **現状／背景**:
  - 標準サンドボックス環境ではローカルファイル読み書き・オフラインテスト実行と、`.git/` 更新・リモートネットワーク（`git push` / `git fetch` / `gh` CLI）との間で権限・承認境界が分かれるため、CLI や Skill 実行時に 2 段階フォールバックによる運用摩擦が生じやすい。
  - 現行の `DefaultWorkflowEngine.initTicket`（[src/workflow/engine.ts](../../src/workflow/engine.ts)）はローカル上で `git checkout -b tickets/<id>/int-<title> <baseBranch>` を作成するのみであり、リモート統合ブランチ（`origin/tickets/<id>/int-<title>`）の初期作成・追跡設定や、自己改変・初回導入時のベースライン／CI 互換整備（`ticket_1` における初回ブートストラップ摩擦）が手動手順に残っている。
  - また、[src/adapters/gh-vcs-adapter.ts](../../src/adapters/gh-vcs-adapter.ts) の `createPullRequest` は既に `gh pr create` へ `--label` を渡して PR を作成しているが、GitHub の PR 作成 API 仕様上、`pull_request: opened`（ラベル未付与状態）が発火した直後に `pull_request: labeled` が順次発火する非原子性により、初回 `opened` の `ticket-guard` CI が一時的に `FAILURE` となる事象が観測されている。
- **完了条件／次アクション**:
  1. オフラインで完結する検証・生成系コマンドと、`.git/`・ネットワーク書込を伴う VCS 連携コマンドの境界を CLI / Skill 手順上で明確に分離し、不要な権限再試行・手戻りを解消する。
  2. `initTicket` におけるリモート統合ブランチの安全な初期化・追跡設定オプション（既存チェック、ルール違反なしの初期 push 整合）およびリポジトリ初回導入時ブートストラップ支援の自動化手順を確立する。
  3. **（任意評価項目）** GitHub PR 作成直後の `opened` → `labeled` 非原子性に伴う初回 `ticket-guard` 一時 `FAILURE` の緩和策（[.github/workflows/ticket-guard.yml](../../.github/workflows/ticket-guard.yml) での `concurrency` 制御等、または `CiGuardInput` 側での緩和策）の採否を検討・評価する。

---

### `IMP-06`: `Track L` 並列タスク向けワークスペース分離（`workspace: "branch"` / `git worktree` と CLI 整合）

- **優先度**: `P2`（中・`Track L` 並列運用着手前の必須前提）
- **推奨トラック**: `Track M`
- **ステータス**: `Open`
- **対象領域**:
  - [src/workflow/engine.ts](../../src/workflow/engine.ts)、[src/workflow/cli.ts](../../src/workflow/cli.ts)
  - [src/hooks/pre-tool-use.ts](../../src/hooks/pre-tool-use.ts)
  - [spec-guard-task](../../.agents/plugins/spec-guard/skills/spec-guard-task/SKILL.md)
- **現状／背景**:
  - 現行フローは単一作業ディレクトリを前提として `git checkout` / `git rebase` を行うため、`Track L` で複数の `dev` サブエージェントを並列起動すると、共有ワークツリー上の未コミット差分汚染・ブランチ切り替え競合・ビルド／テスト結果の混線が発生するリスクがある。
- **完了条件／次アクション**:
  1. `git worktree`（または Antigravity `workspace: "branch"` 相当の隔離ワークスペース）を前提とした `startBranch` / `syncBranch` / `preflight` のディレクトリ解決および後片付け手順を設計・実装する。
  2. [src/hooks/pre-tool-use.ts](../../src/hooks/pre-tool-use.ts) の `input.cwd` ベースブランチ解決が複数 worktree 並行稼働時にも正しく機能することを結合テストで検証する。

---

### `IMP-07`: On-Loop 可視化チケット管理ページ（Git 蓄積情報と動的進行状態の統合 UI）

- **優先度**: `P3`（将来フェーズ・基盤安定後）
- **推奨トラック**: `Track L`
- **ステータス**: `Open`
- **対象領域**:
  - 新設 Web UI・状態集約バックエンド／アダプタ層（[dev-flow.md](dev-flow.md) §7.3・[ADR-0002](adr/0002-typescript-workflow-skills-and-guards.md) §1 準拠の TypeScript 基盤統合）
- **現状／背景**:
  - [dev-flow.md](dev-flow.md) §7.3 および [workflow-automation.md](workflow-automation.md) §1 にて計画されている通り、現在は Git 内の Spec-as-Code（`docs/tickets/ticket_<id>/`）と Git 外の動的状態（GitHub Issues / Labels / PR メタデータ / レビュー往復数 / サーキットブレーカー消費値）が CLI と GitHub Web UI 上に分散している。
  - 非専門の決裁者（`user`）が 1 画面でチケット全体の進捗・ゲート通過根拠・コスト／リスク状況を把握し、`stg` 受入や `needs-human-decision` 裁定を行える統合ビューが未実装である。
- **完了条件／次アクション**:
  1. Git リポジトリ内の仕様・検収情報（`01-business-req.md`, `02-design-and-plan.md`, `tasks/`, `99-acceptance.md`）と GitHub PR/Labels/Check Run/サーキットブレーカー集計値を読み取り専用で統合表示するチケット管理ページを設計・実装する。
  2. ワークフロー CLI／契約型定義（[src/contracts/](../../src/contracts/types.ts)）と型・バリデーションを共有し、単体テスト・結合テスト全通のもとで運用可能にする。

---

## 3. 継続更新ルール（運用規約）

### 3.1 ステータス定義
- **`Open`**: 未着手（起票・整理済み）。
- **`In Progress`**（推奨表記：`In Progress (ticket_<id>)`）: 後続チケットにて設計・実装を進行中。
- **`Done (ticket_<id>)`**: 完了条件を満たし、当該チケットの `finalize`（`stg` 提出）水準で完遂済み。
- **`Deferred`**: 優先度再編・前提条件変更等により明示的に延期（理由と再評価契機を詳細節へ追記）。

### 3.2 後続チケット `finalize` フェーズでの更新義務
1. 後続チケット（`Track A / S / M / L` すべて対象）の `finalize` フェーズにおいて、当該チケットが本バックログの **`IMP-*`** 項目の全部または一部を進捗・完了・延期させた場合、仕様整合担当（**`Track A / M / L` は `Lead`**、**`Track S` は [dev-flow.md](dev-flow.md) §8 Step 5 に従い `PL`**）が本書の **§1 一覧サマリ表** および **§2 該当項目詳細** のステータスを更新し、必要に応じ残課題や達成証跡を補記する。
2. 後続チケットで新たな構造的課題・振り返り改善事項が抽出された場合は、原則として振り返り／仕様改善チケットまたは当該チケットの `finalize`（スコープ内整合の範囲）において、連番 `IMP-08` 以降として追記する。その際も既存の `Phase 1 / Phase 2` 定義（[dev-flow.md](dev-flow.md) §6.3・§6.5）と矛盾する独自フェーズ番号・未定義略称を導入してはならない。
