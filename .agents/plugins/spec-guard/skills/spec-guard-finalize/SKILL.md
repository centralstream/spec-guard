---
name: spec-guard-finalize
description: 最終結合テスト・スタブ 0 件確認・仕様最終整合・検収書作成（finalize PR）から stg 向け PR 提出までを実行するスキル。
---

# `spec-guard-finalize`（Step 5〜6: 最終結合・検収・`stg` PR 提出）

## 1. `finalize` ブランチ作成と全数検査
1. `finalize` ブランチを作成（`Track A` は `pl` / `lead` のみ、`Track S/M/L` は結合・スタブ検査対象）:
   ```bash
   npm run workflow -- branch --ticket <id> --title <slug> --track <A|S|M|L> --kind finalize --role pl
   ```
2. **Track S / M / L の全通確認**:
   - `npm run typecheck && npm run lint && npm run test:unit && npm run test:integration`（`Track S` でも既存結合テストの回帰全通必須）
   - `docs/specs/` と実装の整合確認（必要時は `Lead` が `docs/specs/**` を更新）
   - `@spec-guard-stub:ticket_<id>` 残存 0 件・Markdown リンク切れ 0 件確認:
   ```bash
   npm run guard -- --preflight --head tickets/<id>/finalize --base tickets/<id>/int-<slug> --labels track:<A|S|M|L>
   ```
3. **結合失敗・スタブ残存時の分岐**:
   - `finalize` PR はマージ禁止とし、`Lead` が原因を切り分けた上で分岐コマンドを実行する:
   ```bash
   npm run workflow -- finalize-fail --ticket <id> --cause <implementation-defect|spec-or-contract-defect> --fix <id|N>
   ```

## 2. 検収書（`99-acceptance.md`）作成と `finalize` PR マージ
1. `docs/specs/templates/99-acceptance.md` を雛形として `docs/tickets/ticket_<id>/99-acceptance.md` を作成する（frontmatter `ticket_id: ticket_<id>`, `track: <track>`, `verdict: pending` → レビュー承認後に `accepted` へ更新、`git revert` を含むロールバック手順を明記）。
2. `finalize` ブランチをリモートへ push し、`finalize` PR を作成・`adversarial-reviewer` 承認取得・Squash Merge する:
   ```bash
   git push -u origin tickets/<id>/finalize
   npm run workflow -- pr --kind finalize --head tickets/<id>/finalize --base tickets/<id>/int-<slug> --title "chore(ticket_<id>): finalize and acceptance" --track <A|S|M|L> --test-summary "<summary>"
   npm run workflow -- merge --pr <prNumber> --head tickets/<id>/finalize --base tickets/<id>/int-<slug>
   ```

## 3. `stg` 向け PR 提出（PL 責務完了）
1. `int-<slug>` を最新化（`git checkout tickets/<id>/int-<slug> && git pull --ff-only origin tickets/<id>/int-<slug>`）し、`99-acceptance.md` の `verdict: accepted` を確認した上で、`preflight` 通過後に `stg` 向け PR を提出する:
   ```bash
   git checkout tickets/<id>/int-<slug> && git pull --ff-only origin tickets/<id>/int-<slug>
   npm run guard -- --preflight --head tickets/<id>/int-<slug> --base stg --labels track:<A|S|M|L>
   npm run workflow -- pr --kind stg --head tickets/<id>/int-<slug> --base stg --title "feat(ticket_<id>): <summary>" --track <A|S|M|L> --children <pr1,pr2> --test-summary "<summary>"
   ```
2. `stg` 受入マージおよび `stg → main` Release PR の最終昇格（`--kind release`、Merge commit）は **ユーザー決裁** を仰ぐ。
