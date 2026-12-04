---
ticket_id: ticket_<id>
track: A # A | S | M | L
verdict: pending # pending | accepted
---

# 最終検収レポート（`ticket_<id>`）

## 1. 検収サマリ
- チケットの完了概要と、`stg` 提出に向けた PL 総合判定を記載する。

## 2. DoD 達成チェックリスト
- [ ] `01-business-req.md` の業務要件・DoD をすべて満たしている
- [ ] 全子 PR の議論・決定事項が対象 Markdown に反映済みである
- [ ] （M/L/A）`docs/specs/` が実装・設計結果と整合している
- [ ] （S/M/L）`tests/unit/` 全通（M/L は `tests/integration/` 全通・`@spec-guard-stub:ticket_<id>` 残存 0 件）

## 3. 検証エビデンス
- **関連 PR 一覧**:
  - `req`: #...
  - `spec`: #...（該当時）
  - `task_*`: #...（該当時）
  - `finalize`: #...
- **テスト・CI 実行結果**:
  - （実行コマンド・件数・結果を事実ベースで記載）

## 4. ロールバック手順
- **コードロールバック**: `stg` マージ後に障害が発覚した場合、1 チケット＝1 スカッシュコミットに対して `git revert` を実施する。
- **DB・ステートフル変更の有無**: （なし / あり ※ありの場合は Expand-and-Contract 方針またはダウンマイグレーション／復旧手順を必須記載）

## 5. 次スコープへの残課題・引き継ぎ
- （あれば記載、なければ「なし」）
