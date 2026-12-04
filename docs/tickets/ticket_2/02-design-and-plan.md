---
ticket_id: ticket_2
track: A
revision: 1
---

# 機能要件・基本設計・実装計画（`ticket_2`）

## 1. 機能要件

### 1.1 振り返り・改善バックログ（`docs/specs/improvement-backlog.md`）の新設と継続運用
- **AI 参照分離ルールへの適合**: [AGENTS.md](../../../AGENTS.md) §2 により現行仕様・開発規約の正本は `docs/specs/` のみに限定されるため、前チケット `ticket_1` の振り返り課題および [workflow-automation.md](../../specs/workflow-automation.md) §1・§3 の後続引き継ぎ事項を [docs/specs/improvement-backlog.md](../../specs/improvement-backlog.md)（Living Backlog）として永続化し、[README.md](../../../README.md) からリンクする。
- **既存 Phase 定義との整合・未定義用語の排除**: [dev-flow.md](../../specs/dev-flow.md) §6.3・§6.5 および [bootstrap-setup.md](../../specs/bootstrap-setup.md) §5・§8 で定義済みの `Phase 1 / Phase 2` と衝突する用語や未定義の分類表記を一切使用せず、自己完結的な課題 ID `IMP-01`〜`IMP-07` として整理する。
- **全 7 項目（`IMP-01`〜`IMP-07`）の必須情報網羅**: 一覧サマリ表および詳細セクションを備え、全項目に「優先度・推奨トラック・対象領域・現状／背景・完了条件／次アクション・ステータス（初期値 `Open`）」を明記する。
  - `IMP-01`: 敵対的レビュー入力最小化（観点ヒント非提示）のワークフロー基盤強制（[AGENTS.md](../../../AGENTS.md)・`.agents/plugins/spec-guard/` 更新）
  - `IMP-02`: 3 極信頼境界（`spec-guard-worker` / 隔離 Read-only `spec-guard-gate` GitHub App、Check Run API、Rulesets `Required approvals: 1`、`stg -> main` PR 起票主体統一）・多 VCS `VcsPort`・`Phase 2` CI 自動ロック（外部隔離マニフェストによる Gate 1 改ざん検知照合、公開 IF 自動ロック、`spec-rev<N>` 時 `gate1:approved` 自動失効）
  - `IMP-03`: ライブ `PreToolUse` Hook 実機観測（`invoke_subagent` / `define_subagent` 発火・`modelName` 実測）および [src/hooks/pre-tool-use.ts](../../../src/hooks/pre-tool-use.ts) の `env -S` / `--split-string` 再帰検査強化（現行 `ENV_VALUE_FLAGS` による値読み飛ばし未対応の解消）
  - `IMP-04`: 機械的事前チェック拡充による Round 1 差し戻し率低減とサーキットブレーカー消費量自動連携
  - `IMP-05`: サンドボックス境界（オフライン検証 vs VCS/ネットワーク書込）の CLI/運用分離および `initTicket` リモート初期化・ブートストラップ自動化
  - `IMP-06`: `Track L` 並列タスク向けワークスペース分離（`workspace: "branch"` / `git worktree` と CLI 整合）
  - `IMP-07`: On-Loop 可視化チケット管理ページ（Git 蓄積情報と動的進行状態の統合 UI）
- **継続更新ルール**: 後続チケットの `finalize` フェーズにおいて当該 `IMP-*` 項目を進捗・完了させた場合、仕様整合担当（`Track A / M / L` は `Lead`、`Track S` は [dev-flow.md](../../specs/dev-flow.md) §8 Step 5 に従い `PL`）がステータス（`Open` / `In Progress` / `Done (ticket_<id>)` / `Deferred`）を更新する。

### 1.2 敵対的レビュー入力最小化原則（観点ヒント非提示）の先行明文化
- [dev-flow.md](../../specs/dev-flow.md)（§9・§10）に原則とロール責務の境界を追記し、詳細な仕様と過渡期運用ルールを [workflow-automation.md](../../specs/workflow-automation.md) §6.3 として新設する。
- **許可される客観入力**:
  - 変更差分・対象成果物
  - レビュー対象チケットの `docs/tickets/ticket_<id>/` 配下の文書（`01-business-req.md`, `02-design-and-plan.md`, `tasks/task_<n>.md`, `99-acceptance.md`）および正本仕様（`docs/specs/**`, `AGENTS.md`）
  - 機械的識別メタ情報（ゲート種別〔`req` / `spec` / `Gate 1` / `Gate 2` / `finalize`〕、トラック、PR 番号・比較範囲 `base...head`、コマンド実行事実ログ）
  - Round 2 以降／延長時の前回 `Reviewer` 指摘および `user` 裁定事実
- **禁止される誘導入力**:
  - `PL`／作成者が選別した注目観点・重点チェックヒント・要約バイアス（「安全・問題なし」等の自己評価を含む）。
  - `npm run workflow -- pr --summary` は PR 本文の概要欄生成用途であり、`Reviewer` へプロンプト観点ヒントとして強調指示してはならない。
- **禁止入力受領時の `Reviewer` 挙動（過渡期・通常期共通）**:
  - `Reviewer` は作成者／`PL` 由来の観点ヒントを受領した場合でもそれを無視し、差分・要件・正本仕様のみに基づき独立した事実ベースの敵対的レビューを実施した上で、禁止ヒント混入自体は `Minor` のプロセス指摘として報告する（入力プロトコル違反を理由とする `REQUEST CHANGES` は、必須の客観入力〔差分・要件・ゲート種別等〕が欠落して独立検証が不能な場合に限る。成果物本体の技術的欠陥・仕様違反に対する `Blocker` / `Major` による `REQUEST CHANGES` 判定は通常通り行う）。
- **過渡期運用ルール**:
  - `.agents/plugins/spec-guard/`（Skills・`adversarial-reviewer.md`）および `AGENTS.md` への強制反映は [improvement-backlog.md](../../specs/improvement-backlog.md) `IMP-01`（次期 `Track M` チケット）で実施し、それまでは `PL` が `workflow-automation.md` §6.3 を手動遵守する。

### 1.3 後続チケット番号参照の整合
- 本チケットへの `ticket_2`（`Track A`）採番に伴い、[workflow-automation.md](../../specs/workflow-automation.md) §1（`後続スコープ`）および §3（`enforcePublicInterfaceLock` 段階適用境界）の旧 `ticket_2` / `ticket_3` 固定番号参照を、既存 `Phase 2` 定義および [improvement-backlog.md](../../specs/improvement-backlog.md)（`IMP-02` / `IMP-07`）参照へ更新して番号衝突を解消する。
- 確定済み履歴記録である [ADR-0002](../../specs/adr/0002-typescript-workflow-skills-and-guards.md) は決定当時の本文を一切改変せず、冒頭メタデータ直下に `> [!NOTE]` の読替注記 1 ブロックのみを挿入し、本文中の前方参照 `ticket_2` / `ticket_3`（旧 13, 46, 70, 71 行目）が `IMP-02` / `IMP-07` に対応する旨を明記する。

---

## 2. アーキテクチャ・基本設計（責務とメソッド配置）

本チケットは `Track A` であり、アプリケーションコード・メソッド実装および実行制御ファイル（`AGENTS.md`, `.agents/**`, `.github/**`, `src/**`, `tests/**`）の変更は行わない。正本仕様群（`docs/specs/`）と導線（`README.md`）間の責務配置・依存方向は以下の通りとする。

| 対象ファイル | 操作 | 配置・責務設計 | 境界・参照方向 |
| :--- | :--- | :--- | :--- |
| `docs/specs/improvement-backlog.md` | 新規作成 | §1 サマリ表、§2 `IMP-01`〜`IMP-07` 詳細、§3 継続更新ルール（`finalize` 時の `Lead` / `PL` 更新責務） | `docs/specs/` 内で自己完結（`docs/tickets/` へ依存しない） |
| `docs/specs/dev-flow.md` | 更新 | §9 に敵対的レビュー依頼原則（客観入力 vs 禁止誘導入力の要約境界）を追記し、§10（`Reviewer` / `PL` 行）の主責務・禁止事項を更新 | 詳細規定・過渡期ルールは `workflow-automation.md` §6.3 を参照 |
| `docs/specs/workflow-automation.md` | 更新 | §1 後続スコープと §3 `enforcePublicInterfaceLock` 境界を `Phase 2`＋`IMP-02` / `IMP-07` 参照へ整合、§6.3（入力最小化原則・Reviewer 挙動・過渡期ルール）を新設 | `dev-flow.md` §9・§10 および後続 `IMP-01` の設計正本 |
| `docs/specs/adr/0002-typescript-workflow-skills-and-guards.md` | 最小追記 | 冒頭メタデータ直下（`---` 直後）に `> [!NOTE]` 読替注記 1 ブロックのみ挿入（決定当時本文は不変） | 歴史的 `ticket_2` / `ticket_3` 表記を `improvement-backlog.md` `IMP-02` / `IMP-07` へ橋渡し |
| `README.md` | 更新 | `## ガバナンス・仕様ドキュメント` に `docs/specs/improvement-backlog.md` リンクを追加 | リポジトリ入口からバックログへの導線提供 |

---

## 3. 公開インターフェース契約（CI ロック対象）
- `Track A`（コード・テスト・公開インターフェース変更なし）のため該当なし。
- なお、[src/contracts/guard.ts](../../../src/contracts/guard.ts) および [src/contracts/vcs-adapter.ts](../../../src/contracts/vcs-adapter.ts) 内の JSDoc における旧 `ticket_2` 表記の整合は、`Track A` のスコープ外であるため後続 `Track M` 以上チケット（`IMP-02`）にて実施する。

---

## 4. 結合テスト観点（機能レベル内部結合テスト）
- コード変更なしのため該当なし。
- 静的検証として、`npm run guard -- --preflight --head tickets/2/spec --base tickets/2/int-retrospective-and-review-principle --labels track:A` により `Track A` 変更パスホワイトリスト（`docs/**` および `README.md` のみ）、`01-business-req.md` frontmatter 整合、Markdown 空ファイル禁止、および相対 Markdown リンク切れ 0 件を検証する。

---

## 5. 並行タスク分割（Track L のみ）
- `Track A`（並行タスク分割なし・`dev` サブエージェント起動禁止）のため該当なし。

---

## 6. 検討した代替案とトレードオフ

1. **改善課題の格納場所（`docs/tickets/` 内保持 vs `docs/specs/improvement-backlog.md` 新設）**:
   - **採用案**: `docs/specs/improvement-backlog.md` を Living Spec として新設し、[README.md](../../../README.md) から直接リンクする。
   - **却下案**: `docs/tickets/ticket_1/` や `ticket_2/` に課題一覧を閉じ込める案（[AGENTS.md](../../../AGENTS.md) §2 の AI 参照分離ルールにより通常セッションでデフォルト参照されず改善循環が途絶えるため却下）。
   - **トレードオフ・緩和策**: バックログの陳腐化リスクに対し、`finalize` フェーズでの仕様整合担当（`Lead` / `PL`）によるステータス更新義務をルール化して鮮度を担保する。
2. **プロンプト／Skill 強制のタイミング（同時更新案 vs `Track A` 仕様先行＋`IMP-01` `Track M` 分離案）**:
   - **採用案**: 本 `Track A` チケットでは `docs/specs/` への原則・過渡期ルール先行明文化に留め、`.agents/plugins/spec-guard/` と `AGENTS.md` の変更は次期 `Track M` チケット（`IMP-01`）へ委ねる。
   - **却下案**: 今回同時に `.agents/**` と `AGENTS.md` を変更する案（[dev-flow.md](../../specs/dev-flow.md) §4 の高リスク領域規則により `Track A` で禁止されており、要件合意範囲も超過するため却下）。
   - **トレードオフ・緩和策**: 過渡期は機械強制が未完のため、[workflow-automation.md](../../specs/workflow-automation.md) §6.3 に `PL` の手動遵守と `Reviewer` のヒント無視＋`Minor` 報告義務を明文化し、運用上の抜け漏れを抑止する。
3. **`ADR-0002` の号数衝突対処（本文直接編集案 vs 冒頭 `> [!NOTE]` 読替注記案）**:
   - **採用案**: 決定当時本文を一切改変せず、冒頭メタデータ直下に `> [!NOTE]` 読替注記を 1 ブロックのみ挿入する。
   - **却下案**: 本文中の `ticket_2` / `ticket_3` 表記を直接書き換える案（ADR の歴史的記録不変性を損なうため却下）。
4. **禁止入力受領時の `Reviewer` 判定（即時 `REQUEST CHANGES` 案 vs 独立審査＋`Minor` 報告案）**:
   - **採用案**: 禁止された観点ヒントや自己評価を受領しても無視し、客観入力のみで独立レビューを実施した上でヒント混入を `Minor` のプロセス指摘として報告する（入力プロトコル違反を理由とする `REQUEST CHANGES` は必須の客観入力欠落による検証不能時のみとし、成果物本体の技術的欠陥・仕様違反に対する `Blocker` / `Major` による `REQUEST CHANGES` 判定は通常通り行う）。
   - **却下案**: ヒント混入のみで全審査を差し戻す案（軽微な文面揺れで不要な往復を浪費し本質的欠陥の検出が遅れるため却下）。

---

## 7. `docs/specs/` 更新対象
- [docs/specs/improvement-backlog.md](../../specs/improvement-backlog.md)（新規作成：`IMP-01`〜`IMP-07` の定義および `finalize` 継続更新ルール）
- [docs/specs/dev-flow.md](../../specs/dev-flow.md)（更新：§9 敵対的レビュー依頼原則、§10 `Reviewer` / `PL` 行の更新）
- [docs/specs/workflow-automation.md](../../specs/workflow-automation.md)（更新：§1 後続スコープ整合、§3 段階適用境界整合、§6.3 敵対的レビュー入力最小化原則・過渡期ルール新設）
- [docs/specs/adr/0002-typescript-workflow-skills-and-guards.md](../../specs/adr/0002-typescript-workflow-skills-and-guards.md)（更新：冒頭メタデータ直下に `> [!NOTE]` 読替注記のみ最小追記）
- （参考：仕様外ルート導線）[README.md](../../../README.md)（更新：`## ガバナンス・仕様ドキュメント` に [improvement-backlog.md](../../specs/improvement-backlog.md) リンク追加）
