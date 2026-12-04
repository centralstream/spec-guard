# ワークフロー自動化・機械ガード・エージェント運用仕様

## 1. 目的とスコープ

本書は、[dev-flow.md](dev-flow.md) で定義された On-Loop 開発ガバナンスを決定論的 CLI、Antigravity `Skill` / サブエージェント定義、外部 TypeScript 製 CI ゲート（`ticket-guard`）、および 2 層機械ガード（CLI + `PreToolUse` Hook）として実装・運用するための正本仕様である。

- **本仕様の実装基盤（`ticket_1` 範囲）**:
  - 凍結公開インターフェース契約（[src/contracts/](../../src/contracts/types.ts)）、外部 TypeScript 化 `ticket-guard`（[.github/workflows/ticket-guard.yml](../../.github/workflows/ticket-guard.yml)）、ワークフロー CLI（[src/workflow/cli.ts](../../src/workflow/cli.ts)）、`GhVcsAdapter`（[src/adapters/gh-vcs-adapter.ts](../../src/adapters/gh-vcs-adapter.ts)）、2 層機械ガード（[hooks.json](../../.agents/plugins/spec-guard/hooks.json) ＋ [src/hooks/pre-tool-use.ts](../../src/hooks/pre-tool-use.ts)）、サブエージェント定義（[lead.md](../../.agents/plugins/spec-guard/agents/lead.md) / [dev.md](../../.agents/plugins/spec-guard/agents/dev.md) / [adversarial-reviewer.md](../../.agents/plugins/spec-guard/agents/adversarial-reviewer.md)）、Progressive Disclosure 化（[AGENTS.md](../../AGENTS.md) スリム化＋`.agents/plugins/spec-guard/skills/*/SKILL.md`）。
- **後続スコープ（`Phase 2` 残課題および改善バックログへ引き継ぐ範囲）**:
  - `Phase 2` ガバナンス・CI 自動ロック拡張（[improvement-backlog.md](improvement-backlog.md) `IMP-02`）：信頼境界 3 極モデル（`spec-guard-worker` / 隔離 Read-only `spec-guard-gate` GitHub App）、Check Run API 強制ゲート、Rulesets `Required approvals: 1` および `stg -> main` PR 起票主体統一、多 VCS 対応 `VcsPort`（GitLab / Bitbucket / Forgejo）、外部隔離マニフェストによる Gate 1 テスト改ざん照合・公開 IF CI 自動ロック・`spec-rev<N>` 時の `gate1:approved` 自動失効。
  - On-Loop 可視化チケット管理ページ（[improvement-backlog.md](improvement-backlog.md) `IMP-07`）：Git 蓄積情報と動的進行状態の統合 UI。
  - 上記を含む全運用改善課題（`IMP-01`〜`IMP-07`）および進捗ステータスは [improvement-backlog.md](improvement-backlog.md) で一元管理する。

---

## 2. ワークフロー状態機械と例外遷移

通常フロー（`Track A / S / M / L`）、途中昇格、`finalize` 結合失敗、およびレビュー 3 ラウンド膠着停止の状態遷移を以下に示す。

```mermaid
stateDiagram-v2
    [*] --> TicketInit : "initTicket (stg -> tickets/id/int-title)"
    TicketInit --> ReqPR : "startBranch (req)"
    ReqPR --> ReqBlocked : "3 rounds unapproved"
    ReqBlocked --> ReqPR : "user decision (+3 rounds max once)"
    ReqPR --> TrackDispatch : "Squash Merge to int-*"

    TrackDispatch --> TaskDraft : "Track S (Lead launch forbidden)"
    TrackDispatch --> SpecPR : "Track A / M / L (spec)"

    SpecPR --> SpecBlocked : "3 rounds unapproved"
    SpecBlocked --> SpecPR : "user decision (+3 rounds max once)"
    SpecPR --> FinalizePR : "Track A (dev launch forbidden)"
    SpecPR --> TaskDraft : "Track M/L Squash Merge & contract lock"

    TaskDraft --> TaskReady : "Gate 1 (collect >=1, skip=0, Red OK)"
    TaskDraft --> SpecRevPR : "blocked:spec-issue (contract defect)"
    TaskDraft --> TrackPromote : "promoteTrack (S->M or M->L)"
    TrackPromote --> SpecPR : "if promoted S->M"

    TaskReady --> FinalizePR : "Gate 2 (typecheck+lint+unit Green)"
    TaskReady --> TaskStopped : "3 rounds / Circuit Breaker"
    TaskStopped --> TaskReady : "user decision (+3 rounds max once)"

    FinalizePR --> StgPR : "unit + integration Green & 0 stubs"
    FinalizePR --> TaskFixPR : "implementation-defect -> task_fix-N"
    FinalizePR --> SpecRevPR : "spec-or-contract-defect -> spec-revN"
    TaskFixPR --> FinalizePR : "Squash Merge to int-*"
    SpecRevPR --> FinalizePR : "Squash Merge & invalidate affected gate1"

    StgPR --> MainRelease : "user Native PR Approval (Squash to stg)"
    MainRelease --> [*] : "user Merge Commit (stg -> main)"
```

### 2.1 途中昇格（`promoteTrack`）
- 許可方向は **`S → M`**、**`M → L`**、**`S → L`** の上位方向のみとし、下位方向（`M → S` 等）およびコード変更を伴う `A` への降格・横断変更は拒否する。
- `S → M` 昇格時は PR ラベルを `track:S` から `track:M` へ置換し、`01-business-req.md` の frontmatter `track` を同期更新した上で、`spec` フェーズで公開 IF 契約と結合テストを確定してから `task_*` を継続する。

### 2.2 `finalize` 失敗時の分岐（`handleFinalizeFailure`）
- `finalize` で結合テスト失敗または未実装スタブ残存が検出された場合、`finalize` PR のマージを禁止（`mergeFinalizePr: false`）し、`Lead` が原因を切り分ける。
- **実装不備（`implementation-defect`）**: `tickets/<id>/task_fix-<n>` を起票し、通常の Gate 1 → Gate 2 を通過して `int-*` へ統合する。
- **仕様・契約不備（`spec-or-contract-defect`）**: `blocked:spec-issue` を付与し、`tickets/<id>/spec-rev<N>` で公開契約・設計・先行結合テストを修正する。関連する進行中タスクの `gate1:approved` は失効リストへ記録して再承認を必須化する。

---

## 3. フェーズ／トラック別 CI ゲートマトリクス

[src/contracts/guard.ts](../../src/contracts/guard.ts) の `PHASE_GATE_MATRIX` を正本とし、[dev-flow.md](dev-flow.md) §6.2 に基づいて強制する。

| フェーズ / PR 種別 | Track A | Track S | Track M / L |
| :--- | :--- | :--- | :--- |
| **`req` PR** | 命名・単一ラベル・`01-business-req.md` のみ変更・Docs Lint | 同左 | 同左 |
| **`spec` / `spec-rev<N>` PR** | `docs/**`・`README.md` のみ許可・Docs Lint（コード/テスト実行対象外） | **禁止（即拒否）** | Docs Lint＋`typecheck`＋`lint`＋`tests/unit/` 全通（`total >= 1 && skipped == 0`）。`tests/integration/` の `@spec-guard-stub:ticket_<id>` に対する Red は許容 |
| **`task_<n>` Draft（Gate 1）** | **禁止（即拒否）** | `typecheck` 通過＋`tests/unit/` 正常収集（`total >= 1 && skipped == 0`、構文/import ロードエラー拒否、Assertion Red 許容） | 同左 |
| **`task_<n>` Ready（Gate 2）** | **禁止（即拒否）** | `typecheck`＋`lint`＋`tests/unit/` 全通（`tests/integration/` 実行強制なし） | 同左＋公開 IF 契約（`src/contracts/**`）変更禁止（※`enforcePublicInterfaceLock: true` は Phase 2 予約フラグ） |
| **`finalize` / `int-* → stg`** | `docs/**`・`README.md` のみ許可・`99-acceptance.md` 整合（`stg` は `verdict: accepted` 必須） | `typecheck`＋`lint`＋`tests/unit/` 全通＋**既存 `tests/integration/` 回帰全通**＋`@spec-guard-stub:ticket_<id>` 0 件＋`99-acceptance.md` 整合 | `typecheck`＋`lint`＋`tests/unit/` 全通＋`tests/integration/` 全通＋`@spec-guard-stub:ticket_<id>` 0 件＋`99-acceptance.md` 整合 |
| **`stg → main`（Release PR）** | `head=stg` 方向検証＋`typecheck`＋`lint`＋`tests/unit/` 全通＋`tests/integration/` 全通＋**`@spec-guard-stub:ticket_[0-9]+` 全般 0 件** | 同左 | 同左 |

- **公開 IF ロック（`enforcePublicInterfaceLock`）の段階適用境界（現行 `Phase 2` 暫定運用 vs `IMP-02` 機械強制）**: `PHASE_GATE_MATRIX` の `Track M / L` `task-ready` における `enforcePublicInterfaceLock: true` は `Phase 2` ポリシー宣言フラグとして保持する。`ticket_1` 導入時点および後続基盤完成前は `DefaultTicketGuardValidator` 上で no-op として扱い、公開 IF 無断変更の監査は一時 `Lead` ＋ `adversarial-reviewer` の差分レビューで暫定担保し、機械的 CI ブロックは [improvement-backlog.md](improvement-backlog.md) `IMP-02`（後続 `Track M / L` チケット）で有効化する（`src/contracts/guard.ts` 等の JSDoc 表記整合も同チケットで実施）。
- **`integrationTestMode: "pass"` の不変条件**: `forbidSkipped: true`（`skipped === 0`）、`total >= 1`、`failed === 0`、および `hasLoadError !== true` を必須とする（`Track S` の `finalize` 回帰実行でも同様）。
- **Gate 1 テスト収集とロードエラーの判別**: Node.js テストランナー（`node --test --test-reporter=tap`）は、ファイルに一致しない場合でも終了コード `0`・`# tests 0` を返し、モジュール読込エラー（`ERR_MODULE_NOT_FOUND` 等）ではファイル単位の `testCodeFailure`（`error: 'test failed'`）を出力する。`TestRunnerInspector` は `# tests >= 1`・`# skipped == 0`・`hasLoadError === false` を検証し、空スイートや壊れた import による偽 Gate 1 通過を防止する。
- **スタブ走査の誤検知防止**: `StubScanner` は既定で `docs/`、`tests/`、`node_modules/`、`.git/` を除外し、実装コード・設定ファイル中の未実装スタブのみを検出する（仕様書やテスト内の参照文字列で誤検知しない）。

---

## 4. CLI コマンド IF・入力アダプタ分離・`VcsAdapter` 境界

### 4.1 ワークフロー CLI（`npm run workflow` / `src/workflow/cli.ts`）
全サブコマンド共通の任意フラグとして `--repo <dir>`（省略時 `process.cwd()`）を受理し、終了コードは **`0`**（正常完了）、**`1`**（ガード／`preflight` 違反・`sync` の保護ファイル競合エスカレーション・実行時エラー）、**`2`**（サブコマンド／フラグ構文エラー）を返す。

| サブコマンド | 主な引数（`[...]` は任意） | 委譲先メソッド（`WorkflowEngine`） |
| :--- | :--- | :--- |
| `init` | `--ticket <id> --title <slug> --track <A\|S\|M\|L> [--base <branch>] [--risk <cat,...>] [--paths <p1,p2>]` | `initTicket` |
| `branch` | `--ticket <id> --title <slug> --track <A\|S\|M\|L> --kind <workKind> [--task <n>\|--rev <N>] [--role <role>]` | `startBranch` / `validateAgentLaunch` |
| `sync` | `--ticket <id> --title <slug> --branch <name> [--remote <name>]` | `syncBranch` |
| `pr` | `--kind <prKind> --head <branch> --base <branch> --title <title> [--track <track>] [--ticket <id>] [--draft] [--summary <s1;s2>] [--children <pr1,pr2>] [--test-summary <text>]` | `openPr` |
| `merge` | `--pr <number> --head <branch> --base <branch> [--method <squash\|merge>] [--no-delete-branch]` | `mergePr` |
| `preflight` | `--head <branch> --base <branch> [--labels <l1,l2>] [--draft] [--no-checks]` | `preflight` |
| `promote` | `--ticket <id> --from <S\|M> --to <M\|L> --reason <text> [--pr <number>]` | `promoteTrack` |
| `finalize-fail` | `--ticket <id> --cause <implementation-defect\|spec-or-contract-defect> --fix <id\|N> [--affected-prs <pr1,pr2>]` | `handleFinalizeFailure` |
| `check-model` | `--track <track> [--risk <cat,...>] [--paths <p1,p2>]` | `selectDevModel` |
| `check-breaker` | `--ticket <id> --track <track> --retries <n> --gate <gate> --rounds <n> [--extended] --tokens <n> --cost <usd>` | `evaluateCircuitBreaker` |

- **`pr` サブコマンドの `--ticket` 省略時補完**: `--ticket` 未指定時は `--head` または `--base` のブランチ名（`tickets/<id>/...`）からチケット番号を自動推定する。

### 4.2 `ticket-guard` CLI と入力アダプタ分離（`npm run guard` / `src/guard/cli.ts`）
- **CI ワークフロー連携（[.github/workflows/ticket-guard.yml](../../.github/workflows/ticket-guard.yml)）**: `pull_request` トリガー（`ready_for_review`・`converted_to_draft` 含む）にて Node.js 24 上で `npm ci` ののち `npm run guard -- --ci` を実行する。
- **CLI フラグ仕様**:
  - モード切替：`--ci`（CI 入力モード）または `--preflight`（ローカル事前検証モード、両者の同時指定は構文エラー）
  - 共通／任意オプション：`--repo <path>`、`--head <ref>`、`--base <ref>`、`--event <path>`（CI モード）、`--labels <csv>`（Preflight モード）、`--draft`、`--no-checks`
- **環境変数フォールバック優先順位**: CLI 引数が最優先。CI モードで未指定の項目に限り環境変数 `HEAD_REF`（次点 `GITHUB_HEAD_REF`）、`BASE_REF`（次点 `GITHUB_BASE_REF`）、`GITHUB_EVENT_PATH`（次点 `EVENT_PATH`）、`GITHUB_WORKSPACE`（既定 `process.cwd()`）へフォールバックする。
- **終了コード**: `0` = 検証通過、`1` = ガード違反（`GuardResult.ok === false`）、`2` = CLI 引数／構文エラー（未知フラグ、必須引数欠落、モード競合等）。
- **`runChecks: false`（`--no-checks`）の意味論**: 外部サブプロセス検査（`npm run typecheck`・`npm run lint`・`node --test`）のみを省略し、静的検証（Git 差分抽出・ブランチ命名・PR 方向・ラベル整合・frontmatter・`MarkdownLinkChecker`・該当フェーズの `StubScanner`）は引き続き実行する。
- **CI 入力アダプタ（`CiGuardInput`）**: GitHub Actions 環境変数 `HEAD_REF`・`BASE_REF`・`GITHUB_EVENT_PATH`（PR ラベル・`draft` フラグ）を受け取り、ローカル git の `git fetch`＋`git -c core.quotepath=false diff --name-only -z FETCH_HEAD...HEAD` から差分ファイル一覧を取得する。
- **ローカル事前検証入力アダプタ（`PreflightGuardInput`）**: ローカル作業状態・引数から同一の `NormalizedGuardContext` を構築し、同一の `DefaultTicketGuardValidator` コア（SSOT）へ渡す。これにより、CI 実行前にローカル `preflight` で同じ境界チェック・スタブ検査・Markdown リンク検査を再現できる。

### 4.3 `VcsAdapter` 境界（`src/contracts/vcs-adapter.ts`）
- `DefaultWorkflowEngine` は [VcsAdapter](../../src/contracts/vcs-adapter.ts) インターフェースのみに依存し、`gh` CLI のコマンド体系・JSON フォーマット・終了コード解析は [src/adapters/gh-vcs-adapter.ts](../../src/adapters/gh-vcs-adapter.ts) 内に完全に隔離する。
- `GhVcsAdapter` は `CommandRunner` を注入可能とし、ユニットテスト・結合テストではインメモリ `MockVcsAdapter` により完全オフラインで検証できる。

---

## 5. Progressive Disclosure とサブエージェント定義仕様

### 5.1 `AGENTS.md` と `skills/*/SKILL.md` の責務分離
Antigravity のルール予算（単一ルールファイル上限 24,000 bytes、常時読込ルール合計 20,000 tokens）を圧迫しないため、以下のように分離する。
- **`AGENTS.md` に残置する中核憲法条項**:
  1. On-Loop ロール境界（PL の実装コード直接作成禁止・自己承認禁止、user の最終決裁責務）
  2. AI 参照分離ルール（現行仕様の正本は `docs/specs/` のみ、`docs/tickets/` は原則参照禁止）
  3. 標準ブランチ／4 トラック／テスト 2 領域／PR 対話書き戻し義務の要約
  4. 敵対的レビュー必須・3 ラウンド上限と `needs-human-decision` エスカレーション
  5. フェーズ別ディスパッチ表（Skill 名と起動条件）
- **`.agents/plugins/spec-guard/skills/*/SKILL.md` へ分離する詳細手順**:
  - `spec-guard-req`: チケット初期化・`01-business-req.md` 作成・`req` PR 提出〜マージ
  - `spec-guard-spec`: `Lead` 協調設計・`src/contracts/` 凍結・先行結合テスト・`spec` PR〜マージ
  - `spec-guard-task`: `dev` Gate 1（Draft）→ 実装・rebase 同期・Gate 2（Ready）
  - `spec-guard-finalize`: `finalize` 全通＋スタブ 0 件確認＋`99-acceptance.md`＋`stg` PR 提出
  - 各 `SKILL.md` は `npm run workflow` / `npm run guard` の決定論的コマンド呼び出しを主に記述し、手動 git/gh 手順の暗記を排除する。

### 5.2 サブエージェント定義仕様（`.agents/plugins/spec-guard/agents/`）
| ロール | 想定ファイル | ツール許可 | 書込許可範囲・禁止事項 |
| :--- | :--- | :--- | :--- |
| **`Lead`** | `lead.md` | `read_file`, `write_file`, `edit_file`, `run_command`（検証用）, `manage_task`, `search_web`, `send_message` | **書込許可**: `spec` / `spec-rev<N>` における `docs/specs/**`、`docs/tickets/ticket_<id>/02-design-and-plan.md`、`src/contracts/**`、スタブ、`tests/integration/**`、最小プロジェクト設定；および `finalize` における `docs/specs/**` 最終整合。<br>**原則禁止**: 本番実装ロジックの作成、および `git commit` / `git push` / `git merge` / `gh pr *` 等の Git/PR 状態変更コマンド実行（PL 専任）。 |
| **`dev`** | `dev.md` | `read_file`, `write_file`, `edit_file`, `run_command`, `manage_task`, `send_message` | **書込許可**: `src/**`（`src/contracts/**` 除く）、`tests/unit/**`、`docs/tickets/ticket_<id>/tasks/task_<n>.md`（および本チケット固有の `.agents/**` / `.github/**` 等、`02-design-and-plan.md` で割当済みの対象）。<br>**禁止**: `Track A` での起動、`src/contracts/**` 無断変更、Gate 1 承認後の `tests/**` 改ざん、保護ブランチ直接 `git push`。 |
| **`adversarial-reviewer`** | `adversarial-reviewer.md` | `read_file`, `run_command`（読取・検証のみ）, `manage_task`, `search_web`, `send_message` | **完全読取専任**: ファイル作成・編集・削除禁止。`Blocker` / `Major` / `Minor` 判定と検証エビデンス返却。 |

---

## 6. Gemini モデル運用ポリシー・レビュー上限・入力最小化原則

### 6.1 ロール別モデル配分（決定論的・動的昇格なし）
| ロール | モデルティア | 決定根拠・切替ルール |
| :--- | :--- | :--- |
| **`PL`** | `pro` | 要件整理・トリアージ・例外切り分け・検収判断を担うため常に `pro` |
| **`Lead`** | `pro` | アーキテクチャ設計・契約凍結・`docs/specs/` 整合を担うため常に `pro` |
| **`adversarial-reviewer`** | `pro` | 反証レビュー・品質監査の精度維持のため常に `pro` |
| **`dev`** | 通常 `flash` / 高リスク `pro` | `WorkflowEngine.selectDevModel` によりタスク開始前に決定論的に選定する（実装中の動的昇格は行わない）。`dev-flow.md` §4 の客観的高リスク基準（`auth`, `payment`, `data-migration`, `breaking-change`, `governance-control`、または `AGENTS.md`・`.agents/**`・`.github/**` への変更）に該当する場合のみ `pro` とする。 |

- **Antigravity 実機解決に関するフォールバック条件**: `PreToolUse` Hook の共通入力フィールド `modelName`（`hooks.md` 参照）等を用いた実機観測において、サブエージェント側の明示的 `"pro"` 指定が親セッションの選択モデルより下位モデルへ解決される事象が確認された場合に限り、該当サブエージェント定義の `model` 指定を `"inherit"` へ切り替えることを検討・記録する。

### 6.2 レビュー 3 ラウンド上限と +3 ラウンド延長ルール
- 各レビューゲート（`req` / `spec` / `gate1` / `gate2` / `finalize`）の往復上限は既定 **`3` ラウンド**とする（`DEFAULT_CIRCUIT_BREAKER_CONFIG.maxReviewRoundsPerGate = 3`）。
- 3 ラウンド終了時点で `APPROVE` / `PROCEED`（かつ `Blocker: 0`, `Major: 0`）に至らない場合、`WorkflowEngine.recordReviewRound` はステータスを `needs-human-decision` へ遷移させて自動停止する。
- 人間決裁者（`user`）が争点を裁定した上で継続を許可した場合に限り、1 ゲートにつき **1 回のみ最大 `+3` ラウンド（合計上限 `6` ラウンド）** の延長を許可する（`humanExtensionCount` で二重延長を禁止）。

### 6.3 敵対的レビュー入力最小化原則（観点ヒント非提示）
確証バイアスや検証盲点の発生を防ぐため、`PL`／作成者から `adversarial-reviewer` へレビューを依頼する際は、以下の客観入力と誘導入力の境界を厳守する。

- **許可される客観入力**:
  - 変更差分（diff／変更ファイル一覧）・レビュー対象成果物
  - レビュー対象チケットの `docs/tickets/ticket_<id>/` 配下（`01-business-req.md`, `02-design-and-plan.md`, `tasks/task_<n>.md`, `99-acceptance.md`）および正本仕様（`docs/specs/**`, `AGENTS.md`）※`AGENTS.md` §2 のアーカイブ隔離規則により、他チケットの `docs/tickets/` は参照対象外
  - 機械的識別メタ情報（ゲート種別〔`req` / `spec` / `Gate 1` / `Gate 2` / `finalize`〕、トラック、PR 番号・比較範囲 `base...head`、コマンド実行事実ログ）
  - Round 2 以降／延長時の前回 `Reviewer` 指摘および `user` 裁定事実
- **禁止される誘導入力**:
  - `PL`／作成者が任意に選別した注目観点・重点チェックヒント・要約バイアス（「安全・問題なし」等の自己評価、特定箇所のみに注意を向けさせる事前誘導文言を含む）。
  - ※`npm run workflow -- pr --summary`（`OpenPrInput.summaryLines`）は GitHub PR 本文の概要欄を生成するためのオプションであり、`Reviewer` への依頼プロンプト上で観点ヒントとして強調指示してはならない。
- **禁止入力受領時の `Reviewer` 挙動（過渡期・通常期共通）**:
  - `Reviewer` は作成者／`PL` 由来の観点ヒントや自己評価を受領した場合でもそれを無視し、変更差分・要件・正本仕様のみに基づき独立した事実ベースの敵対的レビューを実施した上で、禁止ヒント混入自体は `Minor` のプロセス指摘として報告する（入力プロトコル違反を理由とする `REQUEST CHANGES` は、必須の客観入力〔差分・要件・ゲート種別等〕が欠落して独立検証が不能な場合に限る。成果物本体の技術的欠陥・仕様違反に対する `Blocker` / `Major` による `REQUEST CHANGES` 判定は通常通り行う）。
- **過渡期運用**:
  - `.agents/plugins/spec-guard/`（Skills・`adversarial-reviewer.md`）および `AGENTS.md` への強制反映は [improvement-backlog.md](improvement-backlog.md) `IMP-01`（次期 `Track M` チケット）で実施し、それまでは `PL` が本節を手動遵守する。

---

## 7. 2 層機械ガード仕様（CLI + `PreToolUse` Hook）

### 7.1 3 つの強制ガード
1. **`Track A` での `dev` 起動拒否**（`ruleId: "track-a-forbids-dev"`）
2. **`Track S` での `lead` 起動拒否**（`ruleId: "track-s-forbids-lead"`）
3. **保護ブランチ（`main`, `stg`, `tickets/*/int-*`）への直接 `git push` 拒否**（`ruleId: "protected-branch-push-denied"` / `"ambiguous-git-push-fail-closed"`）

### 7.2 Antigravity `PreToolUse` Hook 契約（`hooks.md` 準拠）
- **配置と起動設定**: [.agents/plugins/spec-guard/hooks.json](../../.agents/plugins/spec-guard/hooks.json) に配備済み（`matcher: "run_command|invoke_subagent|define_subagent"`、コマンド `"node ../../../src/hooks/pre-tool-use.ts"`、`timeout: 10`）。プラグインディレクトリ `.agents/plugins/spec-guard/` が Hook プロセスの CWD となるため、相対パスで [src/hooks/pre-tool-use.ts](../../src/hooks/pre-tool-use.ts) を起動する。
- **`stdout` JSON スキーマと終了コード（protojson 厳格準拠）**:
  - `hooks.md` の Antigravity protojson デコーダによる未知フィールド拒否を防ぐため、`stdout` へ出力する JSON は **`{"decision":"allow"}`** または **`{"decision":"deny","reason":"..."}`** のみに限定する（TypeScript 内部判定用の `ruleId` 等は `stdout` JSON から必ず除去する）。
  - 正常な `allow` / `deny` 出力時の終了コードは **`0`** とする。
  - `stdin` が空文字または不正な JSON・オブジェクト欠損、あるいは Hook 実行時例外が発生した場合も、Fail-Closed として `{"decision":"deny","reason":"..."}` を `stdout` へ出力し、終了コード **`0`** で終了する。
- **CWD 差分の吸収**: Antigravity は Hook コマンドを `hooks.json` が存在するプラグインディレクトリ（`.agents/plugins/spec-guard/`）をカレントディレクトリとして起動し、エージェント側の作業ディレクトリは `stdin` JSON の `cwd` フィールドで渡す。したがって Hook ハンドラは `process.cwd()` ではなく **`input.cwd`（および `options.repoRoot`）を基準** に `git rev-parse` および `docs/tickets/ticket_<id>/01-business-req.md` を解決する。
- **監視対象ツール名とキー名大文字小文字両揺れの吸収**:
  - `run_command`: `CommandLine` / `commandLine` / `command`
  - `invoke_subagent`: `AgentName` / `agentName` / `TypeName` / `typeName` / `name` / `subagent` / `role`
  - `define_subagent`: `Name` / `name` / `AgentName` / `agentName`
- **非チケットブランチチェックアウト時（`main`, `stg` 等）の挙動**:
  - 現在のブランチが `tickets/<id>/...` に該当せずチケット文脈を特定できない場合、Track-ロール起動判定は `"allow"`（誤ブロック回避）とする一方、保護ブランチへの直接 `git push` 防止判定は引き続き Fail-Closed で `"deny"` とする。
- **保護ブランチ `git push` Fail-Closed 解析仕様**:
  - コマンドラッパー（`env`, `command`, `nohup`, `time`, `sudo`）・複合シェル文（`&&`, `;`, `||`, `|`, `$()`, バッククォート、`sh/bash/zsh/dash -c ...`）・`eval`・`git -C <dir>`（`-C` 相対パス解決含む）を分解・再帰走査し、任意のサブコマンドに含まれる `git ... push` を検出する。
  - `--all`、`--mirror`、`--git-dir` / `--work-tree` 上書き、`--delete <protected>`、`:<protected>`、`HEAD:<protected>`、`git push ... HEAD`（非 Git・detached HEAD 時）、およびシェル変数展開（`$BRANCH`, `${...}`）を含む解析不能な `git push` はすべて Fail-Closed で `"deny"` とする。
  - Refspec を省略した暗黙 `git push` / `git push origin` は、`input.cwd` リポジトリの現在ブランチ（`HEAD`）および設定済み upstream 先（`@{u}`）を照合し、保護ブランチに該当する場合または判定不能な場合（非 Git / detached HEAD）に `"deny"` とする。
- **サブエージェント起動 Hook 発火と CLI フォールバック**:
  - Antigravity 上で `invoke_subagent` / `define_subagent` に対して `PreToolUse` Hook が実機発火するか未観測の環境、またはプラットフォーム仕様上発火しない場合においても、**CLI 層（`WorkflowEngine.validateAgentLaunch` / `startBranch`）および `AGENTS.md` / Skill ディスパッチによる決定論的ブロック**を主強制層（フォールバック）として維持する。

---

## 8. サーキットブレーカー定量閾値

[dev-flow.md](dev-flow.md) §9 の定量閾値を以下の通り確定する（[src/contracts/workflow.ts](../../src/contracts/workflow.ts) `DEFAULT_CIRCUIT_BREAKER_CONFIG` と 1 対 1 で一致）。いずれの項目も **「閾値到達時（`>=`）」** を自動停止トリガーとし、`retryCount` および `reviewRoundsAtGate` を一次的な決定論的トリガーとして強制する。`tokensUsed` / `estimatedCostUsd` は呼び出し元（CLI／Skill／将来 UI）が消費メタデータを申告した場合に評価し、未取得環境（`0` 入力時）はリトライ数およびレビュー往復数上限によって安全側に自動停止する。

| 制御項目 | 定量閾値（`>=` で発動） | 根拠・目的 | 閾値到達時の自動停止アクション |
| :--- | :--- | :--- | :--- |
| **トラック別最大リトライ回数**（`maxTaskRetriesByTrack`） | `Track A`: **`2` 回**<br>`Track S`: **`3` 回**<br>`Track M`: **`5` 回**<br>`Track L`: **`8` 回** | 同一チケット内でのビルド/テスト修正ループの無限反復を抑止し、作業規模に応じた適切な探索余地のみを許容（一次トリガー） | `needs-human-decision` ラベル付与・停止・失敗ログ要約を `user` へエスカレーション |
| **ゲート別最大レビュー往復数** | 通常 **`3` 回** / 人間裁定延長時最大 **`6` 回** | 敵対的レビューと修正の膠着・堂々巡りを防止（一次トリガー） | `needs-human-decision` ラベル付与・停止・争点と根拠要約を `user` へエスカレーション |
| **単一チケットあたりトークン上限**（`maxTokenBudgetPerTicket`） | **`2,000,000` tokens** | コンテキスト肥大化・長大エラーログ反復によるトークン暴走のハードキャップ（申告メタデータ存在時評価） | `needs-human-decision` ラベル付与・停止・消費量レポート通知 |
| **単一チケットあたりコスト目安上限**（`maxCostUsdPerTicket`） | **`$15.00` USD** | `pro` / `flash` 混在運用における想定外課金の抑止ガードレール（申告メタデータ存在時評価） | `needs-human-decision` ラベル付与・停止・継続可否の人間確認 |
