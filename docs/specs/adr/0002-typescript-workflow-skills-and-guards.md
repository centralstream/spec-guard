# ADR-0002: TypeScript 単一言語ワークフロー基盤・ツールチェーン・機械ガードの設計決定

- **Status**: Accepted
- **Date**: 2026-12-04
- **Ticket**: `ticket_1` (`workflow-skills-and-agents`)
- **Reviewers**: `adversarial-reviewer` (`APPROVE`), `user` (Architect Decision Maker)

---

> [!NOTE]
> **読替注記（`ticket_2` 採番との整合）**: 本 ADR は `ticket_1` 時点の設計決定を記録した履歴ドキュメントであり、決定当時の本文は改変していない。その後、`ticket_2` が振り返り・原則整備用 `Track A` チケット（`retrospective-and-review-principle`）へ採番されたことに伴い、本文中の前方参照 `ticket_2` / `ticket_3`（旧 13 行目 §1 の可視化 UI、46 行目 §2 決定 3・70〜71 行目 §3 の 3 極信頼境界・多 VCS `VcsPort`・`Phase 2` CI 自動ロック等）は、それぞれ [improvement-backlog.md](../improvement-backlog.md) の **`IMP-02`**（および後続基盤拡張）と **`IMP-07`** に対応する。

## 1. コンテキストと目標

`ticket_0`（[ADR-0001](0001-development-flow-and-branching.md)）により開発フローと Phase 1 Python 製 `ticket-guard` を確立した。しかし、ブランチ・PR・ラベル操作やトラック違反防止が LLM の推論・記憶に依存しており、さらに CI ガードとローカル事前検証が分断されている課題があった。
本 ADR では、将来の可視化 UI（`ticket_3`）まで貫通する開発運用基盤として、言語・ランタイム・静的解析・VCS 抽象化・機械ガード・モデル運用・サーキットブレーカーに関する設計決定を記録する。

---

## 2. 決定事項と根拠

### 決定 1: TypeScript（Node.js >= 24 LTS ネイティブ型剥離実行）単一言語基盤＋ランタイム依存ゼロ
- **決定**:
  - ワークフロー CLI、`ticket-guard` 検証エンジン、`PreToolUse` Hook ハンドラの実装言語を **TypeScript** に統一する（`engines.node: ">=24.0.0"`）。
  - 実行系は Node.js 24 LTS 以降で標準有効な **Native Type Stripping** を採用し、トランスパイラ（`tsc` 出力生成、`ts-node`、`tsx` 等）を介さず `node src/.../*.ts` で直接実行する。
  - 型安全性は `tsconfig.json` の `strict: true`、`noUncheckedIndexedAccess: true`、`exactOptionalPropertyTypes: true`、`allowImportingTsExtensions: true`、`erasableSyntaxOnly: true`、`verbatimModuleSyntax: true`、`noEmit: true` で静的強制する（`enum` や parameter properties 等のランタイム変換構文を禁止）。
  - テストランナーは外部パッケージ不要の Node.js 標準 **`node:test`** ＋ `node:assert/strict` を採用し、`tests/unit/` と `tests/integration/` を物理分離する。
  - **`dependencies` は完全に空（`{}`）** とし、ランタイム外部依存ゼロを維持する。
- **却下した代替案**:
  - Python 継続案：将来の Web UI（TypeScript）と二重言語になり、フロントエンド〜CLI〜CI 間で型・バリデーションロジック（SSOT）を共有できないため却下。
  - `tsx` / `vitest` / `jest` 導入案：数十〜百以上の推移的依存（transitive dependencies）が `node_modules` に流入し、Hook や CI の起動遅延・サプライチェーン攻撃面積を増大させるため却下。Node 24 LTS の標準機能のみで型安全な開発と高速実行を両立できる。

### 決定 2: リンタ／フォーマッタ選定（Biome v2 vs ESLint + Prettier 等）
- **決定**: **`@biomejs/biome`（v2.x）** を単一のリンタ／フォーマッタとして採用し、[biome.json](../../../biome.json) で `src/**/*.ts`・`tests/**/*.ts`・`.agents/**/*.json`・ルート設定 JSON（[package.json](../../../package.json), [tsconfig.json](../../../tsconfig.json), [biome.json](../../../biome.json)）を管理する。
- **比較検討**:

| 評価軸 | Biome v2 (`@biomejs/biome`) 【採用】 | ESLint (Flat Config) + Prettier 【却下】 | oxlint + Prettier 【却下】 |
| :--- | :--- | :--- | :--- |
| **パッケージ数 / サプライチェーン** | **単一パッケージ**（Rust バイナリ中心・JS 依存極小） | **多数**（`eslint`, `typescript-eslint`, `prettier`, `eslint-config-prettier` 等数十個） | 2 系統（`oxlint` + `prettier`） |
| **設定ファイル** | **`biome.json` 1 ファイル**（Lint / Format / Import 整理統合） | 複数（`eslint.config.js`, `.prettierrc`, `.prettierignore`） | 複数（`.oxlintrc.json`, `.prettierrc`） |
| **対象言語カバレッジ** | TypeScript + JSON/JSONC を一括検証・整形 | JSON 整形は Prettier 併用、Lint は別プラグイン必要 | `oxlint` 単体はフォーマッタ非搭載 |
| **実行速度** | ミリ秒〜サブ秒（Hook / preflight / CI で高速） | 数秒〜十数秒（プロジェクト拡大に伴い増加） | 高速だが設定が 2 分割 |
| **トレードオフ（弱点）** | サードパーティカスタムプラグイン生態系は ESLint に劣る | プラグイン豊富だが依存管理・Prettier 競合回避コストが高い | 生態系が分断 |

- **根拠**: 本プロジェクトはフレームワーク固有プラグイン（React/Vue 等）を必要としない TypeScript CLI／ガード基盤であり、**最小 `devDependencies`（`typescript`, `@types/node`, `@biomejs/biome` の 3 点のみ）** とサプライチェーンリスク極小化・設定単純化・CI 高速性を優先して Biome v2 を選定した。将来フレームワーク特化ルールが不可避になった場合のみ再評価する。

### 決定 3: 薄い `VcsAdapter` 境界による `gh` CLI 隔離
- **決定**: ワークフロー業務ロジック（ブランチ命名・ラベル検証・状態遷移・PR 本文整形）から `gh` CLI 呼び出しを [VcsAdapter](../../../src/contracts/vcs-adapter.ts) インターフェース配下へ分離し、`GhVcsAdapter` に閉じ込める。
- **根拠**: `ticket_2` で 3 極信頼境界（`worker` / `gate`）および多 VCS 対応 `VcsPort`（GitHub App / GitLab / Bitbucket / Forgejo）へ拡張する際、ワークフローエンジン本体やテストの大規模書き換えを防ぎ、かつオフラインのモックテストを容易にするため。

### 決定 4: `ticket-guard` 外部 TypeScript モジュール化＋入力アダプタ分離＋`Minor m-3` 反映
- **決定**:
  - 旧 `.github/workflows/ticket-guard.yml` のインライン Python を廃止し、外部 TypeScript モジュールへ置き換える（切替タイミングは Gate 1 CI 自己破壊を防ぐため `task_1` Gate 2 に限定する）。
  - CI 入力（`CiGuardInput`: `GITHUB_EVENT_PATH`）とローカル事前検証入力（`PreflightGuardInput`）を入力アダプタで正規化し、同一の `TicketGuardValidator`（SSOT）で検証する。
  - [PHASE_GATE_MATRIX](../../../src/contracts/guard.ts) にて、`Track S` `finalize` でも既存 `tests/integration/` 回帰実行・全通を必須化し、`stg → main` Release PR では特定チケット番号に依らず `@spec-guard-stub:ticket_[0-9]+` 全般の残存 0 件を検証する（`Minor m-3` 解消）。

### 決定 5: 2 層機械ガードと Fail-Closed `git push` 解析
- **決定**: `Track A` での `dev` 起動禁止、`Track S` での `lead` 起動禁止、保護ブランチ（`main`, `stg`, `tickets/*/int-*`）への直接 `git push` 禁止を、**CLI バリデーション層**と **Antigravity `PreToolUse` Hook 層**の 2 層で防御する。
- **意図的トレードオフ**: Hook 層での `git push` 解析において、シェル変数展開（`"$TARGET"`）・`--all`・`--mirror`・複合シェル構文で宛先ブランチが静的に確定できない場合は Fail-Closed で拒否する。誤拒否の余地がある特殊な手動 push は `user` または正規 CLI 経由でのみ実施し、保護ブランチ汚染リスクのゼロ化を優先する。なお、Antigravity `invoke_subagent` に対する `PreToolUse` 発火が実機検証で未対応と判明した場合は CLI 層による強制をフォールバックとする。

### 決定 6: 非対称決定論的モデル配分と 3+3 レビュー延長ルール
- **決定**: `PL / Lead / adversarial-reviewer` は `pro`、`dev` は通常 `flash` とし、`dev-flow.md` §4 の客観的高リスク領域該当時に限り開始前に決定論的に `pro` を割り当てる（動的昇格なし）。レビュー往復は 3 ラウンドで `needs-human-decision` 停止し、人間裁定時のみ最大 +3 ラウンド（上限 6）を 1 回限り延長許可する。
- **却下した代替案**:
  - 失敗回数に応じた `flash → pro` 動的自動昇格案：失敗の切り分け前にコストだけが増大し、設計不備（`spec-rev` 対象）を上位モデルで強引に突破する悪手（報酬ハッキング）を助長するため却下。

### 決定 7: サーキットブレーカー定量閾値の確定
- **決定**: [workflow-automation.md](../workflow-automation.md) §8 および `DEFAULT_CIRCUIT_BREAKER_CONFIG` の通り、トラック別最大リトライ数（`A:2 / S:3 / M:5 / L:8`）、レビュー往復上限（`3`＋延長時 `6`）、単一チケットあたりトークン上限（`2,000,000` tokens）、コスト上限（`$15.00 USD`）を設定する。

---

## 3. 結果と影響

- [package.json](../../../package.json)、[tsconfig.json](../../../tsconfig.json)、[biome.json](../../../biome.json)、および凍結契約 `src/contracts/*.ts` により、以降の実装（`task_1`）および次チケット（`ticket_2`）が共通の型契約・ゲート基準のもとで進行可能となる。
- `ticket_1` 完了後、`.github/workflows/ticket-guard.yml` は外部 TS モジュールを参照する Phase 2 準拠ゲートへ移行（うち外部隔離マニフェスト改ざん検知・公開 IF CI 自動ロック・3 極信頼境界は `ticket_2` で段階完成）し、2 層機械ガードと Progressive Disclosure スキル群が有効化される。
