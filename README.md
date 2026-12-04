# spec-guard

ポートフォリオ兼実運用の **On-Loop 型 AI 駆動開発環境** です。
仕様（Spec-as-Code）、ブランチ戦略、2 段階レビューゲート、テスト領域分離、敵対的レビュー、および TypeScript（Node.js `>=24.0.0`）製ワークフロー CLI・CI・`PreToolUse` Hook 機械ガードを組み合わせ、品質と説明可能性を担保しながら開発を回す基盤を構築しています。

## ガバナンス・仕様ドキュメント

- [標準開発フロー仕様（Living Spec）](docs/specs/dev-flow.md)
- [ワークフロー自動化・機械ガード・エージェント運用仕様（Living Spec）](docs/specs/workflow-automation.md)
- [振り返り・改善バックログ（Living Backlog）](docs/specs/improvement-backlog.md)
- [ADR-0001: 開発フローおよびブランチ戦略の設計決定](docs/specs/adr/0001-development-flow-and-branching.md)
- [ADR-0002: TypeScript 単一言語ワークフロー基盤・ツールチェーン・機械ガードの設計決定](docs/specs/adr/0002-typescript-workflow-skills-and-guards.md)
- [`ticket_0` 手動ブートストラップ手順](docs/specs/bootstrap-setup.md)
- [初期チケット `ticket_0` の経緯・要件記録](docs/tickets/ticket_0/01-business-req.md)

## エージェント・Skill・機械ガード構成

- [プロジェクトガバナンス / 中核憲法（`AGENTS.md`）](AGENTS.md)
- [ワークスペースプラグイン（`.agents/plugins/spec-guard/plugin.json`）](.agents/plugins/spec-guard/plugin.json)
  - **サブエージェント定義**: [lead.md](.agents/plugins/spec-guard/agents/lead.md) / [dev.md](.agents/plugins/spec-guard/agents/dev.md) / [adversarial-reviewer.md](.agents/plugins/spec-guard/agents/adversarial-reviewer.md)
  - **ワークフロー Skill 群**: [spec-guard-req](.agents/plugins/spec-guard/skills/spec-guard-req/SKILL.md) / [spec-guard-spec](.agents/plugins/spec-guard/skills/spec-guard-spec/SKILL.md) / [spec-guard-task](.agents/plugins/spec-guard/skills/spec-guard-task/SKILL.md) / [spec-guard-finalize](.agents/plugins/spec-guard/skills/spec-guard-finalize/SKILL.md)
  - **2 層機械ガード**: [Antigravity `PreToolUse` Hook（`hooks.json`）](.agents/plugins/spec-guard/hooks.json) ＋ [外部 TypeScript 製 CI（`ticket-guard.yml`）](.github/workflows/ticket-guard.yml)

## 基本ブランチ・トラック構造

- リリースライン: `main` ← `stg` ← `tickets/<id>/int-<title>`
- 作業ブランチ（Squash Merge 後削除）: `req` / `spec`（`spec-rev<N>`） / `task_<n>` / `finalize`
- 規模別 4 トラック: `Track A`（設計専用） / `Track S`（小修正） / `Track M`（標準） / `Track L`（大規模並行）

## 開発コマンド（Node.js `>=24.0.0`・ランタイム依存ゼロ）

```bash
npm run typecheck          # TypeScript 厳格型チェック (tsc --noEmit)
npm run lint               # Biome Lint / Format チェック
npm run test:unit          # 単体テスト (tests/unit/**/*.test.ts)
npm run test:integration   # 結合テスト (tests/integration/**/*.test.ts)
npm run workflow -- <cmd>  # 決定論的ワークフロー CLI (src/workflow/cli.ts)
npm run guard -- <flags>   # ticket-guard 検証 CLI (src/guard/cli.ts)
```
