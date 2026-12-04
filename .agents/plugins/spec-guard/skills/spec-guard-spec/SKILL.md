---
name: spec-guard-spec
description: Track A / M / L の設計・公開 IF 契約凍結・先行結合テスト作成（spec / spec-rev<N> PR）を実行する手順スキル。Track S では使用禁止。
---

# `spec-guard-spec`（Step 3: 設計・契約凍結・先行結合テスト）

> [!CAUTION]
> **Track S 起動禁止**: 本フェーズ（`spec` / `spec-rev<N>`）および `Lead` サブエージェントの起動は `Track S` で禁止されている（`Track A / M / L` のみ）。

## 1. 決定論的コマンド手順
1. **`spec`（または `spec-rev<N>`）ブランチ作成**:
   ```bash
   npm run workflow -- branch --ticket <id> --title <slug> --track <A|M|L> --kind spec --role lead
   # 契約改訂時: --kind spec-rev --rev <N> --role lead
   ```
2. **設計・契約・先行テスト作成（`Lead` サブエージェントへ委譲）**:
   - **Track A**: `docs/specs/**`, `docs/tickets/ticket_<id>/02-design-and-plan.md`, `README.md` のみ編集可（コード/設定変更禁止）。
   - **Track M / L**: `02-design-and-plan.md` に加え、`src/contracts/*.ts`（公開 IF 契約）、`@spec-guard-stub:ticket_<id>` スタブ、`tests/integration/*.test.ts`（先行結合テスト）、`tests/unit/contracts.test.ts`（保護スモーク単体テスト）、`docs/specs/` 更新を作成・合意する。
   - **自己破壊防止**: 未実装スタブを指す `.agents/plugins/spec-guard/hooks.json` は `spec` で配置しない。
3. **検証とローカル事前検査（`preflight`）**:
   - Track M / L は `npm run typecheck && npm run lint && npm run test:unit`（全通、`skipped == 0`）を確認する。`tests/integration/` はスタブに対し Red で正常。
   ```bash
   npm run guard -- --preflight --head tickets/<id>/spec --base tickets/<id>/int-<slug> --labels track:<A|M|L>
   ```
4. **`spec` PR 提出・レビュー・Squash Merge**:
   - `workflow pr` 実行前に作業ブランチ（`git push -u origin tickets/<id>/spec` または `spec-rev<N>`）をリモートへ push する。
   ```bash
   git push -u origin tickets/<id>/spec
   npm run workflow -- pr --kind spec --head tickets/<id>/spec --base tickets/<id>/int-<slug> --title "spec(ticket_<id>): architecture, frozen contracts, and integration tests" --track <A|M|L>
   npm run workflow -- merge --pr <prNumber> --head tickets/<id>/spec --base tickets/<id>/int-<slug>
   ```
5. マージ後は `src/contracts/*.ts` をロック対象公開契約として扱い、無断変更を禁止する（変更要時は `spec-rev<N>` を起票し、影響タスクの `gate1:approved` を再承認化する）。
