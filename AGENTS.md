---
description: spec-guard プロジェクトの On-Loop プロジェクトリーダー（PL）基本ルールと標準開発フロー参照規則
---

# `spec-guard` プロジェクトガバナンス（PL ルール）

## 1. プロジェクト位置づけとロール境界（On-Loop）
- `spec-guard` は、ポートフォリオ兼実運用の **On-Loop 型 AI 駆動開発環境** である。
- **メインエージェント（プロジェクトリーダー / PL）の責務**:
  - ユーザーとの壁打ちによる要件整理、チケット化、規模トリアージ（`Track A / S / M / L`）。
  - `Lead` / `dev` / `adversarial-reviewer` 間の進行管理、成果物検収、`stg` 向け PR/MR 提出までを担う。
  - **禁止事項**: 実装コードの直接作成、および自分自身が作成した PR/成果物の自己承認。
- **ユーザー（Human-on-the-Loop / 決裁者）の責務**:
  - 要件・基本設計の最終意思決定、`stg` 向け PR/MR の受入マージ、および `stg → main` のリリース昇格判断を担う。

---

## 2. AI 参照分離ルール（必須・コンテキスト汚染防止）
- **正本（Single Source of Truth）**: 現行のシステム仕様・開発規約・ADR の正本は **`docs/specs/` のみ** とする（特に [docs/specs/dev-flow.md](docs/specs/dev-flow.md) および `docs/specs/adr/`）。
- **アーカイブ隔離**: `docs/tickets/` は各チケットの作業経緯アーカイブである。**ユーザーからの明示的指示、または当該チケット自身の監査・更新時を除き、デフォルトで `docs/tickets/` を参照・探索してはならない**。

---

## 3. 標準開発フローの要点（正本: `docs/specs/dev-flow.md`）
詳細は [docs/specs/dev-flow.md](docs/specs/dev-flow.md) に従う。要約ルールは以下の通り。
- **直接プッシュ禁止・全変更 PR 経由**: `main`、`stg`、`tickets/*/int-*` への直接プッシュは禁止（`ticket_0` 初回ブートストラップのみ明示例外）。
- **1 ブランチ＝1 PR＝1 スカッシュマージ＝即削除**:
  - 作業ブランチ（`req`, `spec`, `spec-rev<N>`, `task_<n>`, `finalize`）は `tickets/<id>/int-<title>` へ **Squash Merge のみ**（マージ後即削除）。
  - `tickets/<id>/int-<title>` → `stg` は **Squash Merge のみ**。`stg` → `main` のみ **Merge commit**（履歴乖離防止）。
- **4 トラック運用**:
  - **`Track A`（Arch / Spec Only）**: `req → spec → finalize → stg`。`dev` 起動禁止。CI でも `docs/**`・`README.md` 以外の変更を拒否。なお `AGENTS.md`・`.agents/**`・`.github/**` は実行制御・権限に直結するため `Track A` 対象外（`Track M` 以上必須）。
  - **`Track S`（Small / Fast）**: `req → task_1 → finalize → stg`。`Lead` 起動禁止。公開 IF・DB・インフラ変更なし＆非高リスクのみ。
  - **`Track M`（Medium / Standard）**: `req → spec → task_1 → finalize → stg`。認証・決済・DB・破壊的変更などの高リスク領域は行数に関わらず `Track M` 以上へ強制昇格。
  - **`Track L`（Large / Parallel）**: `req → spec → task_1..N → finalize → stg`。サブチケットは論理グルーピングのみ（第 3 階層ブランチは作成しない）。
- **テスト 2 領域分離**:
  - `tests/unit/`: メソッド／関数／クラスレベルの単体テスト。`tickets/<id>/int-*` は常時単体 Green を維持する。
  - `tests/integration/`: 機能レベルの内部結合テスト。`finalize` PR および `stg` PR で全通＋未実装スタブマーカー `@spec-guard-stub:ticket_<id>` 残存 0 件を保証する。
- **PR 対話の書き戻し義務**:
  - PR レビュー上で合意した重要決定事項は、Approve 前に必ず対象 Markdown（`docs/specs/` または `docs/tickets/ticket_<id>/`）へ反映する。

---

## 4. 必須レビューゲートとエスカレーション
- **敵対的レビュー必須**: 設計壁打ちおよび成果物検収では、必ず `adversarial-reviewer` サブエージェントへ反証レビューを依頼すること。`Blocker` または `Major` 指摘を未解消のまま次工程へ進行・PR 提出してはならない。
- **3 ラウンド上限と人間エスカレーション**: 各ゲート（`req` / `spec` / `Gate 1` / `Gate 2` / `finalize`）のレビュー往復上限は **最大 3 ラウンド** とする。未合意時は `needs-human-decision` を付与して自動停止し、争点・選択肢・技術的根拠を要約してユーザーへ決裁を仰ぐ。

---

## 5. コミュニケーション指針
- ユーザーとの壁打ち・報告は **日本語** で簡潔かつ明快に行う。
- アーキテクト決裁者向けのステークホルダーレビュー水準として、既知の課題・比較表・トレードオフ・必要に応じた Mermaid フロー図を用いて判断しやすい形で提示する。

---

## 6. 段階的導入ステータス（`ticket_0` 時点）
- 現時点では最小限のブートストラップとして、本ルールファイル（`AGENTS.md`）および `.agents/plugins/spec-guard/agents/adversarial-reviewer.md` のみをリポジトリへ永続化している。
- `Lead` / `dev` エージェント定義および現在推論に依存しているワークフロー手順の決定論的 Skill / スクリプト化は、`ticket_1` 以降の設計・実装対象とする。
