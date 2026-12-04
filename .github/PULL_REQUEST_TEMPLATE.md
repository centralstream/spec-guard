## チケット・PR 情報
- **Ticket ID**: `ticket_<id>`
- **PR 種別**: `req` / `spec` / `task` / `finalize` / `stg`
- **Track ラベル**: `track:A` / `track:S` / `track:M` / `track:L`（※ Release PR `stg -> main` を除き必須）

## 概要・変更内容
- 変更の目的と要点を簡潔に記載してください。

## 関連リンク
- 要件: `docs/tickets/ticket_<id>/01-business-req.md`
- 設計: `docs/tickets/ticket_<id>/02-design-and-plan.md`（該当時）
- 検収: `docs/tickets/ticket_<id>/99-acceptance.md`（`finalize` / `stg` 時）

## レビュー・品質チェックリスト
- [ ] ブランチ命名規則（`tickets/<id>/int-<title>` / `req` / `spec` / `task_<n>` / `finalize`）に準拠している
- [ ] PR コメント上の重要合意事項を該当 Markdown（`docs/specs/` または `docs/tickets/ticket_<id>/`）へ反映済みである
- [ ] （`track:A`）ドキュメント許可パス（`docs/**`, `README.md`）以外の変更を含んでいない
- [ ] （`task_*`）公開インターフェース契約への無断変更・Gate 1 テスト領域の無断改変がない
- [ ] （`finalize` / `stg`）`docs/specs/` と実装の整合性を確認し、`tests/unit/`・`tests/integration/` 全通およびスタブ残存 0 件を確認した

## 検収・ロールバック観点（`finalize` / `stg` PR 用）
- **子 PR 一覧**: `#...`
- **テスト結果サマリ**: `unit`: ... / `integration`: ...
- **ロールバック方針**: `git revert` 可能か（DB 等ステートフル変更がある場合は `99-acceptance.md` の復旧手順を参照）
