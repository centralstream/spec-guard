# spec-guard

ポートフォリオ兼実運用の **On-Loop 型 AI 駆動開発環境** です。
仕様（Spec-as-Code）、ブランチ戦略、2 段階レビューゲート、テスト領域分離、敵対的レビューを組み合わせ、品質と説明可能性を担保しながら開発を回す基盤を構築しています。

## ガバナンス・仕様ドキュメント

- [標準開発フロー仕様（Living Spec）](docs/specs/dev-flow.md)
- [ADR-0001: 開発フローおよびブランチ戦略の設計決定](docs/specs/adr/0001-development-flow-and-branching.md)
- [`ticket_0` 手動ブートストラップ手順](docs/specs/bootstrap-setup.md)
- [初期チケット `ticket_0` の経緯・要件記録](docs/tickets/ticket_0/01-business-req.md)

## エージェント設定（ブートストラップ構成）

- [プロジェクトガバナンス / PL ルール（`AGENTS.md`）](AGENTS.md)
- [ワークスペースプラグイン（`.agents/plugins/spec-guard/`）](.agents/plugins/spec-guard/plugin.json): 最小構成として `adversarial-reviewer` サブエージェント定義を永続化（`Lead` / `dev` 定義および決定論的ワークフロー Skill 群は `ticket_1` 以降で段階導入予定）

## 基本ブランチ・トラック構造

- リリースライン: `main` ← `stg` ← `tickets/<id>/int-<title>`
- 作業ブランチ（Squash Merge 後削除）: `req` / `spec`（`spec-rev<N>`） / `task_<n>` / `finalize`
- 規模別 4 トラック: `Track A`（設計専用） / `Track S`（小修正） / `Track M`（標準） / `Track L`（大規模並行）
