---
name: spec-guard-task
description: Track S / M / L の 2 段階実装ゲート（Gate 1 Draft PR → 実装・rebase 同期 → Gate 2 Ready PR）を決定論的 CLI で運用するスキル。Track A では使用禁止。
---

# `spec-guard-task`（Step 4: 2 段階実装ゲート Gate 1 → Gate 2）

> [!CAUTION]
> **Track A 起動禁止**: `task_<n>` ブランチおよび `dev` サブエージェントの起動は `Track A` で禁止されている。

## 1. モデル選定とブランチ開始
1. `dev` 起動前にモデルを決定論的に選定する（実装中の動的昇格なし）:
   ```bash
   npm run workflow -- check-model --track <S|M|L> [--risk <cat,...>] [--paths <p1,p2>]
   ```
2. タスクブランチを作成（`dev` が高リスク時は `pro`、通常は `flash`）:
   ```bash
   npm run workflow -- branch --ticket <id> --title <slug> --track <S|M|L> --kind task --task <n> --role dev
   ```

## 2. Gate 1（Draft PR：単体テスト作成と承認）
1. `dev` サブエージェントに `tests/unit/*.unit.test.ts`（および内部境界）のみを作成させる（スタブ例外を期待するテストは禁止）。
2. 型チェック通過およびテスト収集（`total >= 1 && skipped == 0`、ロードエラー 0 件）を確認する:
   ```bash
   npm run typecheck
   node --test --test-reporter=tap 'tests/unit/**/*.test.ts'
   npm run guard -- --preflight --head tickets/<id>/task_<n> --base tickets/<id>/int-<slug> --labels track:<S|M|L> --draft
   ```
3. Draft PR を作成し、`adversarial-reviewer`（M/L は `Lead` も）承認後に `gate1:approved` を付与し、Gate 1 テストファイルの SHA-256 ハッシュを記録する（`workflow pr` 前に `git push -u origin tickets/<id>/task_<n>` を実施する）:
   ```bash
   git push -u origin tickets/<id>/task_<n>
   npm run workflow -- pr --kind task --head tickets/<id>/task_<n> --base tickets/<id>/int-<slug> --title "feat(ticket_<id>): task_<n>" --track <S|M|L> --draft
   ```

## 3. 実装・同期・Gate 2（Ready PR）
1. `dev` が本実装を完了し、Gate 1 テストファイル（SHA-256 一致）および `src/contracts/*.ts` を変更していないことを確認する。契約不備発見時は `blocked:spec-issue` で停止する。
2. 必要に応じ `int-<slug>` へ rebase 同期する（`src/contracts/` / `docs/specs/` 競合時は `Lead` へエスカレーション）:
   ```bash
   npm run workflow -- sync --ticket <id> --title <slug> --branch tickets/<id>/task_<n>
   ```
3. 全単体・Lint・型チェック通過を確認し、`preflight` 実行・リモート更新（rebase 後は `--force-with-lease`）後に PR を Ready 化・レビュー承認・Squash Merge する:
   ```bash
   npm run typecheck && npm run lint && npm run test:unit
   npm run guard -- --preflight --head tickets/<id>/task_<n> --base tickets/<id>/int-<slug> --labels track:<S|M|L>
   git push --force-with-lease origin tickets/<id>/task_<n>
   gh pr ready <prNumber>
   npm run workflow -- merge --pr <prNumber> --head tickets/<id>/task_<n> --base tickets/<id>/int-<slug>
   ```

## 4. 途中昇格・サーキットブレーカー
- 想定外の公開 IF 変更・分割要時は `npm run workflow -- promote --ticket <id> --from <S|M> --to <M|L> --reason "<text>" [--pr <prNumber>]` を実行する。
- リトライ／レビュー往復上限監視には `npm run workflow -- check-breaker ...` を使用する。
