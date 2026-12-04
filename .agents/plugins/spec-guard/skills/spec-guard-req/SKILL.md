---
name: spec-guard-req
description: チケット初期化（tickets/<id>/int-<title>）と要件・トリアージ（req PR）を決定論的ワークフロー CLI で実行する手順スキル。
---

# `spec-guard-req`（Step 1〜2: 起票・要件・トリアージ）

## 1. 事前確認
1. `docs/specs/dev-flow.md` §4 に基づき、変更規模・公開 IF・DB・インフラ変更・高リスク基準（`auth`, `payment`, `data-migration`, `breaking-change`, `governance-control`, `AGENTS.md`/`.agents/**`/`.github/**`）を確認してトラック（`A / S / M / L`）を判定する（高リスク該当時は `Track M` 以上必須）。
2. `npm run workflow -- check-model --track <A|S|M|L> [--risk <cat,...>] [--paths <p1,p2>]` で割り当て予定モデルを確認する。

## 2. 決定論的コマンド手順
1. **統合ブランチ初期化（`stg` 起点）**:
   ```bash
   npm run workflow -- init --ticket <id> --title <slug> --track <A|S|M|L> [--risk <cat,...>]
   ```
2. **`req` 作業ブランチ作成**:
   ```bash
   npm run workflow -- branch --ticket <id> --title <slug> --track <A|S|M|L> --kind req --role pl
   ```
3. **`docs/tickets/ticket_<id>/01-business-req.md` 作成**:
   - `docs/specs/templates/01-business-req.md` を雛形とし、frontmatter（`ticket_id: ticket_<id>`, `title: "<slug>"`, `track: <A|S|M|L>`, `status: draft|accepted`）、背景、業務要件、DoD、トリアージ根拠を記述する（`req` PR では本ファイルのみ変更可）。
4. **ローカル事前検証（`preflight`）**:
   ```bash
   npm run guard -- --preflight --head tickets/<id>/req --base tickets/<id>/int-<slug> --labels track:<A|S|M|L> --no-checks
   ```
5. **`req` PR 作成・敵対的レビュー・マージ**:
   - `git push -u origin tickets/<id>/req` の後、以下で PR を作成し、`adversarial-reviewer` とユーザーの合意・承認（`status: accepted` 反映含む）後に Squash Merge する。
   ```bash
   npm run workflow -- pr --kind req --head tickets/<id>/req --base tickets/<id>/int-<slug> --title "docs(ticket_<id>): business requirements and triage" --track <A|S|M|L>
   npm run workflow -- merge --pr <prNumber> --head tickets/<id>/req --base tickets/<id>/int-<slug>
   ```
6. 3 ラウンド未合意時は `needs-human-decision` で停止し、ユーザーへ裁定を仰ぐ。
