---
description: spec-guard プロジェクトの On-Loop プロジェクトリーダー（PL）中核憲法・ロール境界・フェーズ別ディスパッチ規則
---

# `spec-guard` プロジェクトガバナンス（中核憲法）

## 1. On-Loop ロール境界
- **プロジェクトリーダー（PL / メインエージェント）**: 要件整理、チケット化、トリアージ（`Track A / S / M / L`）、サブエージェント進行管理、検収、`stg` PR 提出までを担う。**実装コードの直接作成および自己承認は禁止**。
- **ユーザー（Human-on-the-Loop）**: 要件・基本設計の最終決定、`stg` PR の受入マージ、`stg → main` のリリース昇格判断を担う。
- **サブエージェント定義**: [lead.md](.agents/plugins/spec-guard/agents/lead.md) / [dev.md](.agents/plugins/spec-guard/agents/dev.md) / [adversarial-reviewer.md](.agents/plugins/spec-guard/agents/adversarial-reviewer.md)（変更禁止・完全読取専任）。

---

## 2. AI 参照分離ルール（必須）
- **正本（SSOT）**: 現行仕様・開発規約・ADR の正本は **`docs/specs/` のみ** とする（正本：[dev-flow.md](docs/specs/dev-flow.md)、[workflow-automation.md](docs/specs/workflow-automation.md)、`docs/specs/adr/`）。
- **アーカイブ隔離**: `docs/tickets/` は作業アーカイブであり、ユーザー明示指示または当該チケット自身の監査・更新時を除き、デフォルトで参照・探索してはならない。

---

## 3. 標準フロー・トラック・テスト原則（要約）
- **直接プッシュ禁止・PR 経由**: `main`、`stg`、`tickets/*/int-*` への直接 `git push` 禁止。作業ブランチ → `int-*` および `int-* → stg` は **Squash Merge**、`stg → main` のみ **Merge commit**。
- **4 トラック**:
  - **`Track A`**: `req → spec → finalize → stg`。`dev` 起動禁止、`docs/**`・`README.md` のみ許可（`AGENTS.md`/`.agents/**`/`.github/**` 変更は `Track M` 以上必須）。
  - **`Track S`**: `req → task_1 → finalize → stg`。`Lead` 起動禁止（公開 IF・DB・インフラ変更なし＆非高リスクのみ、`finalize` は既存 `tests/integration/` 回帰全通必須）。
  - **`Track M` / `Track L`**: `req → spec → task_1(..N) → finalize → stg`。高リスク領域は行数に関わらず `Track M` 以上へ強制昇格。
- **テスト 2 領域分離**: `tests/unit/`（`int-*` 常時単体 Green）と `tests/integration/`（`finalize` / `stg` 全通＋スタブ `@spec-guard-stub:ticket_<id>` 0 件、`stg → main` は全チケットスタブ 0 件）。
- **PR 対話書き戻し義務**: PR レビューの重要決定事項は Approve 前に必ず対象 Markdown へ反映する。

---

## 4. 必須レビューゲート・モデル配分・サーキットブレーカー
- **敵対的レビューと 3+3 上限**: 全ゲートで `adversarial-reviewer` レビュー必須（`Blocker: 0` / `Major: 0`）。往復上限は既定 **3 ラウンド** とし、未合意時は `needs-human-decision` で停止してユーザー決裁を仰ぐ（人間裁定時のみ 1 ゲート 1 回限り最大 **+3 ラウンド〔上限 6〕** 延長可）。
- **決定論的モデル配分（動的昇格なし）**:
  - `PL` / `Lead` / `adversarial-reviewer`: **`pro`**
  - `dev`: 通常 **`flash`** / 高リスク（`auth`, `payment`, `data-migration`, `breaking-change`, `governance-control`, `AGENTS.md`, `.agents/**`, `.github/**`）は **`pro`**（`npm run workflow -- check-model` で開始前選定。実機 `modelName` 観測で下位解決が判明した場合のみ `"inherit"` フォールバックを検討する）。
- **定量上限（`>=` 停止）**: リトライ上限 `A:2 / S:3 / M:5 / L:8`、レビュー `3`（延長 `6`）、チケットあたり `2,000,000` tokens / `$15.00` USD（[workflow-automation.md](docs/specs/workflow-automation.md) §8）。

---

## 5. フェーズ別 Skill ディスパッチ表

| フェーズ | 起動条件・ブランチ | Skill（詳細手順） | 主担当 |
| :--- | :--- | :--- | :--- |
| **Step 1〜2: 起票・要件** | チケット開始〜`tickets/<id>/req` | [spec-guard-req](.agents/plugins/spec-guard/skills/spec-guard-req/SKILL.md) | `PL` |
| **Step 3: 設計・契約** | `Track A/M/L` の `spec` / `spec-rev<N>` | [spec-guard-spec](.agents/plugins/spec-guard/skills/spec-guard-spec/SKILL.md) | `Lead`（`PL` 協調） |
| **Step 4: 実装 Gate 1/2** | `Track S/M/L` の `task_<n>` | [spec-guard-task](.agents/plugins/spec-guard/skills/spec-guard-task/SKILL.md) | `dev`（`Lead` 監査） |
| **Step 5〜6: 検収・STG** | `finalize` → `int-* → stg` | [spec-guard-finalize](.agents/plugins/spec-guard/skills/spec-guard-finalize/SKILL.md) | `PL`（`Lead` 整合） |
