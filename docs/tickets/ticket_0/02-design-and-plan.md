---
ticket_id: ticket_0
track: A
revision: 1
---

# 機能要件・基本設計・実装計画（`ticket_0`）

## 1. 設計の変遷（v1 → v3.2）

1. **v1（28 ステップ原案）→ `adversarial-reviewer`: `RETHINK`**
   - 課題：3 階層ブランチの rebase 地獄、同ブランチ 2 回スカッシュによるコンフリクト、Red テスト共有マージによる並行デッドロック、実装コードレビュー欠落、設計と IF 作成の順序逆転、例外ループ欠落。
2. **v2（2 階層・1PR 2 段階ゲート・S/M/L 分岐・Spec-as-Code）→ `adversarial-reviewer`: `NEEDS CLARIFICATION`**
   - 解消：基本骨格・改ざん検知・3 ラウンドエスカレーションが成立。
   - 残論点：Track S の直接 `stg` PR 衝突、未実装結合テストの混在、改ざん検知信頼境界、`req` / `accept` のコミット先。
3. **ステークホルダーレビュー決裁 → v3 → `adversarial-reviewer`: `PROCEED`**
   - 決裁：結合テストコード先行＋分離（案 A）、`req` 軽量 PR（案 1）、全トラック統一ブランチ構造。
4. **v3.1（Track A 新設・ブランチ命名変更・`accept` 廃止検討）→ `adversarial-reviewer`: `NEEDS CLARIFICATION`**
   - 指摘：同階層命名による Rulesets 除外リスト破綻、`--diff-filter=A` 分離の技術的破綻、`docs/specs/` 乖離、PR 本文のみによる監査性低下、`ticket_0` 初期化不足。
5. **v3.2（確定版）→ `adversarial-reviewer`: `PROCEED`（Blocker 0 / Major 0）**
   - 確定：`tickets/<id>/int-<title>`（`tickets/*/int-*` 保護）、`tests/unit/`（メソッドレベル単体）× `tests/integration/`（機能レベル内部結合）の 2 ディレクトリ分離、`finalize` 改名による整合・検収永続化、`ticket_0` Phase 1 CI・PR テンプレート・初期化手順の同梱。
6. **最小エージェント定義の追加永続化（ブートストラップ補遺）**
   - 新規会話・コンテキスト圧縮後も PL ルールと `adversarial-reviewer` が即座に機能するよう、ルート [AGENTS.md](../../../AGENTS.md) および [.agents/plugins/spec-guard/](../../../.agents/plugins/spec-guard/plugin.json) を `ticket_0` 範囲へ追加（`Lead` / `dev` および推論依存手順の Skill 化は `ticket_1` 以降へ明示送付）。

## 2. 成果物一覧（`ticket_0`）

- [README.md](../../../README.md)
- [AGENTS.md](../../../AGENTS.md)
- [.agents/plugins/spec-guard/plugin.json](../../../.agents/plugins/spec-guard/plugin.json)
- [.agents/plugins/spec-guard/agents/adversarial-reviewer.md](../../../.agents/plugins/spec-guard/agents/adversarial-reviewer.md)
- [docs/specs/dev-flow.md](../../specs/dev-flow.md)
- [docs/specs/adr/0001-development-flow-and-branching.md](../../specs/adr/0001-development-flow-and-branching.md)
- [docs/specs/bootstrap-setup.md](../../specs/bootstrap-setup.md)
- [docs/specs/templates/01-business-req.md](../../specs/templates/01-business-req.md)
- [docs/specs/templates/02-design-and-plan.md](../../specs/templates/02-design-and-plan.md)
- [docs/specs/templates/99-acceptance.md](../../specs/templates/99-acceptance.md)
- [docs/tickets/ticket_0/01-business-req.md](./01-business-req.md)
- [docs/tickets/ticket_0/02-design-and-plan.md](./02-design-and-plan.md)
- [docs/tickets/ticket_0/99-acceptance.md](./99-acceptance.md)
- [.github/PULL_REQUEST_TEMPLATE.md](../../../.github/PULL_REQUEST_TEMPLATE.md)
- [.github/workflows/ticket-guard.yml](../../../.github/workflows/ticket-guard.yml)
