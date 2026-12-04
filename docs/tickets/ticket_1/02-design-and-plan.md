---
ticket_id: ticket_1
track: M
revision: 1
---

# 機能要件・基本設計・実装計画（`ticket_1`）

本設計書は [01-business-req.md](01-business-req.md) に基づき、`ticket_1`（`Track M`）の公開契約・モジュール構成・先行結合テスト・`spec` と `task_1` の作業境界・正本仕様更新計画を確定する。

---

## 1. 機能要件

1. **最小 TypeScript ツールチェーン（ランタイム依存ゼロ）**:
   - Node.js `>=24.0.0`（ローカル `v26.13.1` および GitHub Actions Node 24 LTS 対応）のネイティブ型剥離実行を前提とし、`dependencies: {}`、`devDependencies` は `typescript`・`@types/node`・`@biomejs/biome` の 3 点のみで構成する（[package.json](../../../package.json), [tsconfig.json](../../../tsconfig.json), [biome.json](../../../biome.json)）。
   - `node:test` を用いた `tests/unit/` と `tests/integration/` の 2 領域分離を実行スクリプト（`test:unit`, `test:integration`）で標準化する。
2. **外部 TypeScript 製 `ticket-guard` とフェーズ／トラック別 CI ゲート**:
   - 旧 `.github/workflows/ticket-guard.yml` の Python インラインロジック（11 境界ケース）を外部 TS モジュールへ移行し、CI 入力（`CiGuardInput`: `GITHUB_EVENT_PATH`）とローカル事前検証（`PreflightGuardInput`）を入力アダプタで正規化して検証コア（SSOT）を共有する。
   - `PHASE_GATE_MATRIX`（[dev-flow.md](../../specs/dev-flow.md) §6.2 および `Minor m-3` 準拠）により、フェーズ・トラック・Draft/Ready 状態ごとに `typecheck` / `lint` / `unit` / `integration` / スタブ残存 0 件 / Markdown リンク検証を切り替える。なお、`Track M / L` `task-ready` の `enforcePublicInterfaceLock: true` は Phase 2 予約フラグであり、`ticket_1` の `DefaultTicketGuardValidator` では no-op として扱い、公開 IF 変更監査は一時 `Lead` ＋ `adversarial-reviewer` の差分レビューで暫定担保し、`ticket_2` で機械ブロックを有効化する。
   - Gate 1（Draft PR）は `total >= 1 && skipped == 0` かつ構文/import ロードエラー 0 件で通過（Assertion Red 許容）、`Track S` `finalize` は既存 `tests/integration/` 回帰全通必須（`integrationTestMode: "pass"` は `forbidSkipped: true` を強制）、`stg → main` Release PR は `@spec-guard-stub:ticket_[0-9]+` 全般の 0 件を検証する。`runChecks: false`（`--no-checks`）指定時は外部サブプロセス検査のみ省略し、静的検証（`MarkdownLinkChecker`, `StubScanner`, frontmatter, diff パス）は継続実行する。
   - `src/guard/cli.ts`（`npm run guard`）は `--ci` / `--preflight`, `--repo`, `--head`, `--base`, `--event`, `--labels`, `--draft`, `--no-checks` を受け付け、未指定時は CI 環境変数（`HEAD_REF`, `BASE_REF`, `GITHUB_EVENT_PATH` 等）へフォールバックし、終了コード `0`（通過）・`1`（違反）・`2`（CLI 引数エラー）を返す。
3. **`VcsAdapter` 境界による `gh` CLI 隔離**:
   - `VcsAdapter`（[src/contracts/vcs-adapter.ts](../../../src/contracts/vcs-adapter.ts)）を介して PR 作成・マージ・取得・一覧・ラベル操作・Ready 化・コメント・ブランチ削除を抽象化し、`gh` 固有処理は `GhVcsAdapter` 内に隠蔽する（`ticket_2` の `VcsPort` 差し替え対応）。
4. **決定論的ワークフロー CLI ＆ 状態機械**:
   - チケット初期化、作業ブランチ作成、`int-*` への `rebase` 同期（公開 IF / `docs/specs/` 競合時の `Lead` エスカレーション検知）、テンプレート展開＋`track:*` 単一ラベル強制付き PR 作成、`squash` / `merge` 戦略制御、`preflight`、途中昇格（`S→M` / `M→L`）、`finalize` 失敗遷移（`task_fix-*` vs `spec-rev<N>` + `blocked:spec-issue`）、`dev` モデル決定論的選択（通常 `flash` / 高リスク `pro`）、レビュー 3+3 上限停止、サーキットブレーカー定量判定を提供する。
5. **2 層機械ガード（CLI + Antigravity `PreToolUse` Hook）**:
   - `Track A` での `dev` 起動拒否、`Track S` での `lead` 起動拒否、保護ブランチ（`main`, `stg`, `tickets/*/int-*`）への直接 `git push` 拒否（`HEAD:stg`, 暗黙 upstream, 複合コマンド, 変数展開等の曖昧構文を Fail-Closed 拒否）を提供する。
   - Antigravity `hooks.json` の CWD 仕様（プラグインルートで実行、作業ディレクトリは `stdin` JSON の `cwd` フィールド）と `toolCall.args` の camelCase / PascalCase 両揺れを吸収する。
6. **サブエージェント定義・Progressive Disclosure 化（`task_1` 配備）**:
   - `AGENTS.md` を憲法＋ディスパッチ表へスリム化し、詳細手順を `.agents/plugins/spec-guard/skills/*/SKILL.md` へ分離、`.agents/plugins/spec-guard/agents/{lead,dev}.md` を永続化する。

---

## 2. アーキテクチャ・基本設計（責務とメソッド配置）

### 2.1 モジュール依存関係

```mermaid
flowchart TD
    CLI_WF["src/workflow/cli.ts"] --> ENG["src/workflow/engine.ts"]
    CLI_GD["src/guard/cli.ts"] --> VAL["src/guard/validator.ts"]
    HOOK["src/hooks/pre-tool-use.ts"] --> C_HOOK["src/contracts/hook.ts"]

    ENG --> C_WF["src/contracts/workflow.ts"]
    ENG --> C_VCS["src/contracts/vcs-adapter.ts"]
    ENG --> VAL
    GH["src/adapters/gh-vcs-adapter.ts"] --> C_VCS

    VAL --> C_GD["src/contracts/guard.ts"]
    C_WF --> C_TYPES["src/contracts/types.ts"]
    C_GD --> C_TYPES
    C_HOOK --> C_TYPES
    C_WF --> C_VCS
    C_WF --> C_GD
```

### 2.2 コンポーネント／メソッド配置一覧

| モジュール | 公開クラス / ファクトリ / 関数 | 主な責務・メソッド配置 |
| :--- | :--- | :--- |
| [src/contracts/types.ts](../../../src/contracts/types.ts) | `TRACKS`, `TRACK_LABELS`, `STANDARD_LABELS`, `STUB_MARKER_PREFIX`, `HIGH_RISK_*`, 各種ドメイン型 | 全モジュール共通の不変型・定数定義（`erasableSyntaxOnly` 準拠） |
| [src/contracts/vcs-adapter.ts](../../../src/contracts/vcs-adapter.ts) | `VcsAdapter`, `CommandRunner`, `GhVcsAdapterOptions`, PR/Merge DTO | VCS プロバイダ中立ポート定義 |
| [src/contracts/guard.ts](../../../src/contracts/guard.ts) | `PHASE_GATE_MATRIX`, `GuardInput`, `TicketGuardValidator`, `StubScanner`, `TestRunnerInspector`, `MarkdownLinkChecker` | 入力アダプタ分離型・ゲートマトリクス・検査器インターフェース |
| [src/contracts/workflow.ts](../../../src/contracts/workflow.ts) | `DEFAULT_CIRCUIT_BREAKER_CONFIG`, `WorkflowEngine`, 各入力/出力 DTO | ワークフロー状態遷移・モデル選択・レビュー/ブレーカー契約 |
| [src/contracts/hook.ts](../../../src/contracts/hook.ts) | `PreToolUseHookInput`, `PreToolUseDecision`, `PreToolUseHookEvaluator` | `hooks.md` 準拠の `PreToolUse` 入出力・判定器契約 |
| [src/guard/validator.ts](../../../src/guard/validator.ts) | `DefaultGuardInputAdapter`, `DefaultStubScanner`, `DefaultTestRunnerInspector`, `DefaultMarkdownLinkChecker`, `DefaultTicketGuardValidator`, 各 `create*` ファクトリ | `normalize()`, `scan()`, `inspectOutput()`, `runSuite()`, `check()`, `validate()`, `getPolicy()` |
| [src/guard/cli.ts](../../../src/guard/cli.ts) | `parseGuardCliArgs()`, `runGuardCli()` | `--ci`/`--preflight`, `--repo`, `--head`, `--base`, `--event`, `--labels`, `--draft`, `--no-checks` 解析（CLI 優先→環境変数フォールバック）、終了コード `0/1/2` 返却 |
| [src/adapters/gh-vcs-adapter.ts](../../../src/adapters/gh-vcs-adapter.ts) | `GhVcsAdapter`, `createGhVcsAdapter()` | `gh` CLI（`CommandRunner` 経由）による `VcsAdapter` 実装 |
| [src/workflow/engine.ts](../../../src/workflow/engine.ts) | `DefaultWorkflowEngine`, `createWorkflowEngine()` | `initTicket()`, `startBranch()`, `syncBranch()`, `openPr()`, `mergePr()`, `preflight()`, `selectDevModel()`, `validateAgentLaunch()`, `promoteTrack()`, `handleFinalizeFailure()`, `recordReviewRound()`, `evaluateCircuitBreaker()` |
| [src/workflow/cli.ts](../../../src/workflow/cli.ts) | `runWorkflowCli()` | サブコマンド（`init`, `branch`, `sync`, `pr`, `merge`, `preflight`, `promote`, `finalize-fail`, `check-model`, `check-breaker`）の CLI 制御 |
| [src/hooks/pre-tool-use.ts](../../../src/hooks/pre-tool-use.ts) | `DefaultPreToolUseHookEvaluator`, `createPreToolUseHookEvaluator()`, `handlePreToolUseStdin()` | `evaluate()` および stdin JSON 読込・stdout JSON 返却制御 |

---

## 3. 公開インターフェース契約（CI ロック対象）

`tickets/1/spec` マージ後、以下の 5 ファイルをロック対象公開インターフェース契約として固定する（`task_1` での変更禁止。変更が必要となった場合は `blocked:spec-issue` で停止し `spec-rev<N>` 経由で改訂する）。

- [src/contracts/types.ts](../../../src/contracts/types.ts)
- [src/contracts/vcs-adapter.ts](../../../src/contracts/vcs-adapter.ts)
- [src/contracts/guard.ts](../../../src/contracts/guard.ts)
- [src/contracts/workflow.ts](../../../src/contracts/workflow.ts)
- [src/contracts/hook.ts](../../../src/contracts/hook.ts)

---

## 4. 結合テスト観点（機能レベル内部結合テスト）

### 4.1 契約スモーク単体テスト（`spec` から常時 Green 維持・保護対象）
- [tests/unit/contracts.test.ts](../../../tests/unit/contracts.test.ts): 凍結定数・`PHASE_GATE_MATRIX`（`Minor m-3` 含む）・`DEFAULT_CIRCUIT_BREAKER_CONFIG`・全 6 エントリポイントのロード無副作用性および `@spec-guard-stub:ticket_1` スタブ契約スモークを検証する（`task_1` での削除・弱体化禁止）。

### 4.2 先行結合テスト（`spec` 時点ではスタブに対し Red 正常、`task_1` 完了および `finalize` で全通必須）
1. [tests/integration/ticket-guard.integration.test.ts](../../../tests/integration/ticket-guard.integration.test.ts):
   - `/tmp` 一時 Git リポジトリ＋bare リモートによる旧 Python `ticket-guard.yml` 11 境界ケース同等検証（`req` 作成/変更/削除、Track 偽装・複数/欠落〔0個〕ラベル、テンプレート編集と空 MD 拒否、日本語 UTF-8 パス `core.quotepath=false -z`、`Track A` パス/タスク禁止、`Track S` `spec` 禁止、`finalize` / `int-* → stg` 検収 frontmatter〔`pending` 拒否・`accepted` 通過〕、`stg → main` 正常通過＋不正方向・クロスチケット・予約スラッグ拒否）。
   - `PHASE_GATE_MATRIX` 各ゲート検証：Gate 1（Draft）`total >= 1 && skipped == 0`＋ロード/構文エラー拒否・`typecheck` 失敗拒否（`lint` 未強制） vs Gate 2（Ready）`typecheck`/`lint`/単体全通、`Track M` `spec` での単体全通＋スタブ Red 許容、`Track S` `finalize` 既存結合テスト回帰、`stg → main` 汎用 `@spec-guard-stub:ticket_[0-9]+` 走査、`StubScanner` の `docs/`・`tests/` 除外、`CiGuardInput` vs `PreflightGuardInput` の SSOT 一致、`runChecks: false` 時も継続実行される `MarkdownLinkChecker` リンク切れ拒否、`parseGuardCliArgs` / `runGuardCli`（CI/Preflight/構文エラー exit 2）。
2. [tests/integration/workflow-cli.integration.test.ts](../../../tests/integration/workflow-cli.integration.test.ts):
   - `/tmp` 一時 Git リポジトリ＋インメモリ `MockVcsAdapter` を用い、`initTicket`（高リスク時 `Track S` 拒否含む）、`startBranch`、`syncBranch`（`src/contracts/` 競合時の `needsLeadEscalation` 検出）、`openPr` / `mergePr`（`.github/PULL_REQUEST_TEMPLATE.md` 展開〔`ticket_<id>`・`summaryLines`・`childPrNumbers`・`testSummary`〕・Draft・単一 `track:*` ラベル・`squash` vs `stg → main` `merge`）、`validateAgentLaunch`、`promoteTrack`（`S→M` ラベル置換＋`01-business-req.md` frontmatter `track` 同期更新・`01-business-req.md` 不在拒否・降格拒否）、`handleFinalizeFailure`（`task_fix-*` vs `spec-rev<N>`＋`blocked:spec-issue`）、`selectDevModel`（通常 `flash` vs 高リスク `pro`）、`recordReviewRound`（3 回停止＋+3 回延長 1 回限り）、`evaluateCircuitBreaker` 定量閾値停止（`>=`）、`runWorkflowCli` を検証。
3. [tests/integration/pre-tool-use-hook.integration.test.ts](../../../tests/integration/pre-tool-use-hook.integration.test.ts):
   - `Track A` `dev` 拒否、`Track S` `lead` 拒否、`Track M` 許可、`invoke_subagent`（`AgentName`/`agentName`/`TypeName`/`typeName`）および `define_subagent`（`Name`/`name`）監視、`toolCall.args` の camelCase / PascalCase 両揺れ、非チケットブランチ（`stg`）での subagent 許可＋保護ブランチ push 拒否、保護ブランチ `git push` バリエーションの Fail-Closed 拒否、作業ブランチ push 許可、不正/空 JSON 入力時の Fail-Closed 拒否（exit 0）、`hooks.md` 準拠の `stdin` `cwd` 基準解決および実 CLI サブプロセス実行（`stdout` JSON から `ruleId` 除去）を検証。

---

## 5. 並行タスク分割（Track L のみ）と `task_1` 実行モデル方針

- 本チケットは **`Track M`**（単一実装ライン）のため並行タスク分割は行わず、単一の `tickets/1/task_1` ブランチにて全実装・単体テスト・エージェント／Skill 定義・CI 切替を消化する。
- **`ticket_1` `task_1` の `dev` モデル選定**: `task_1` は `HIGH_RISK_PATH_PREFIXES`（`AGENTS.md`・`.agents/**`・`.github/**`）の変更を伴うため、`WorkflowEngine.selectDevModel` および [01-business-req.md](01-business-req.md) の承認記録に従い、開始前に決定論的に **`dev: pro`** へ割り当てる（実装中の動的昇格なし）。

---

## 6. 検討した代替案とトレードオフ

### 6.1 `spec` vs `task_1` 成果物担当境界と安全な段階配備（`Minor m-2` 対応）

| 成果物群 | `spec`（本フェーズ） | `task_1`（Gate 1 → Gate 2） | 境界設定の理由 |
| :--- | :--- | :--- | :--- |
| `package.json`, `package-lock.json`, `tsconfig.json`, `biome.json`, `.gitignore` | **作成**（`package-lock.json` は PL の `npm install` により生成） | 変更最小限（**`task_*` レビュー重点監査＋`ticket_2` 改ざん保護対象パス**） | `spec` 上の型・Lint・単体スモーク検証基盤を確定し、`task_*` でのツールチェーン改変を防ぐため |
| `src/contracts/*.ts` | **作成・凍結** | **変更禁止（ロック対象）** | 実装前に契約を合意・固定するため |
| `src/guard/**` | `cli.ts` / `validator.ts` スタブ作成 | **本実装を作成（`task_*` レビュー重点監査＋`ticket_2` 改ざん保護対象パス）** | `ticket-guard` 検証ロジック自体の自己緩和を防ぐため |
| `src/{adapters,workflow,hooks}/*.ts` | **`@spec-guard-stub:ticket_1` スタブのみ作成** | **本実装を作成（スタブ 0 件化）** | `spec` での本番ロジック混入防止と先行結合テストの型整合確保 |
| `tests/unit/contracts.test.ts` | **作成（Green 維持）** | **削除・弱体化禁止（保護テスト）** | `spec` の単体 Green 維持と契約回帰保護 |
| `tests/unit/` 本単体テスト | 作成しない | **Gate 1（Draft）で作成・承認 → Gate 2 で全通** | `dev` による 2 段階ゲート（改ざん検知起点）を成立させるため |
| `tests/integration/*.test.ts` | **先行作成（スタブに対し Red）** | 凍結（修正要時は `spec-rev`）＋**`finalize` で全通** | 後出し甘やかし防止（`ADR-0001` 決定 4） |
| `AGENTS.md`, `agents/{lead,dev}.md`, `skills/*/SKILL.md` | **作成しない**（仕様のみ `docs/specs/` に確定） | **作成・更新** | 未実装 CLI を参照する Skill/Rule の先行配備による混乱防止 |
| `.agents/plugins/spec-guard/hooks.json` | **配置禁止（作成しない）** | **Gate 2 で実装と同時配備** | **自己破壊防止**: Antigravity がライブ読込するため、未実装スタブを指す `hooks.json` を `spec` で置くとセッションのツール実行自体が壊れるため |
| `.github/workflows/ticket-guard.yml` | **変更禁止（Phase 1 Python 維持）** | **Gate 1 は Phase 1 維持、Gate 2 で TS 版へ計画的切替** | **Gate 1 CI 自己破壊回避のための特例**: 下記注記の通り |

> [!IMPORTANT]
> **`.github/workflows/ticket-guard.yml` の `task_1` Gate 2 における計画的切替特例（`Minor m-2`）**:
> 本来 `.github/workflows/**` は Gate 1 監視対象だが、`task_1` Gate 1 時点では `src/guard/cli.ts` 等が未実装スタブであるため、Gate 1 以前から `ticket-guard.yml` を外部 TS 版へ切り替えると CI 自身がスタブ例外で自己破壊する。したがって、`spec` および `task_1` Gate 1 では現行 Phase 1 Python CI を維持し、**Gate 1 承認時に「Gate 2 での `ticket-guard.yml` 切替方針」を `adversarial-reviewer` と事前合意した上で、Gate 2 で新 `ticket-guard.yml` へ切り替え、`adversarial-reviewer` による重点監査（旧 11 境界テスト＋新ゲートマトリクス全項目検証）を実施する**特例手順を採る。

### 6.2 その他の技術選定とトレードオフ
- ランタイム依存ゼロ＋Node 24+ ネイティブ型剥離実行・Biome v2 選定・`VcsAdapter` 分離・2 層 `PreToolUse` Hook・非対称モデル配分・サーキットブレーカー閾値の比較と根拠は [ADR-0002](../../specs/adr/0002-typescript-workflow-skills-and-guards.md) を参照。

---

## 7. `docs/specs/` 更新対象

- **新規作成**:
  - [docs/specs/workflow-automation.md](../../specs/workflow-automation.md)（状態機械、フェーズ別ゲートマトリクス、CLI/アダプタ契約、Progressive Disclosure 設計、エージェント定義仕様、Gemini モデル運用ポリシー、2 層機械ガード仕様、サーキットブレーカー定量閾値）
  - [docs/specs/adr/0002-typescript-workflow-skills-and-guards.md](../../specs/adr/0002-typescript-workflow-skills-and-guards.md)（TypeScript / Biome / 依存ゼロ / `VcsAdapter` / `ticket-guard` 外部化 / 2 層ガード / モデル・ブレーカー決定記録）
- **更新**:
  - [docs/specs/dev-flow.md](../../specs/dev-flow.md)（§6.2 `Track S` `finalize` 回帰および `stg → main` 汎用スタブ検査の明確化、§9 サーキットブレーカー定量閾値参照更新〔`m-1` 解消〕、§10 Antigravity モデル割当補注の追記）
