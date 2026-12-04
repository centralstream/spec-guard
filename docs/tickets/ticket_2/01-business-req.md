---
ticket_id: ticket_2
title: "retrospective-and-review-principle"
track: A
status: draft
---

# 業務要件・規模トリアージ（`ticket_2`）

## 1. 背景・目的
- `ticket_1`（`workflow-skills-and-agents`）の初回完走により、敵対的レビューと Gate 1/2 分離が品質担保に有効である一方、以下の課題が明らかになった。
  1. プロセス・推論運用面（全 5 ゲートでの Round 2 往復、サーキットブレーカーのトークン／コスト実測連携未完了、単一ワークスペース共有における並列化課題）
  2. ハーネス・実行環境面（サンドボックス × git/gh 操作の 2 段階フォールバック、ライブ環境での `PreToolUse` Hook・`modelName` 未観測、ブートストラップ摩擦）
  3. ガバナンス・信頼境界の構造課題（1 極アカウント分離の限界、Gate 1 改ざん・公開 IF ロックの将来 Phase 2 自動化対象）
  4. ユーザー追加指摘：**敵対的レビュアー（`adversarial-reviewer`）へレビュー依頼する際、PL／作成者から注目観点やヒントを渡してはならない（変更内容と要件・仕様のみで十分であり、観点提示は確証バイアス・見落としを生む）**。
- [AGENTS.md](../../../AGENTS.md) §2 の AI 参照分離ルールにより、通常運用でデフォルト参照される正本は `docs/specs/` のみであり、`docs/tickets/` はアーカイブ扱いとなる。そのため、次回以降の開発セッションが自然にこれらの改善課題と新レビュー原則を参照・ブラッシュアップできるよう、正本領域（`docs/specs/`）に構造化して永続化する。
- あわせて、本チケット自体を `ticket_1` で構築した決定論的 CLI（`npm run workflow` / `npm run guard`）・`Track A` Skill フロー・永続化済み `lead` / `adversarial-reviewer` サブエージェントの軽量実戦検証として実施する。

## 2. 業務要件
- [ ] **改善バックログの新設**: `docs/specs/improvement-backlog.md` を新設し、`ticket_1` の振り返り課題およびユーザー指摘のレビュー原則課題を一元整理（優先度・担当領域・対象トラック・現状・次のアクション `IMP-01`〜`IMP-07`）し、[README.md](../../../README.md) からリンクする。
- [ ] **敵対的レビュー入力最小化原則の先行明文化**: [docs/specs/dev-flow.md](../../specs/dev-flow.md) および [docs/specs/workflow-automation.md](../../specs/workflow-automation.md) へ、「`Reviewer` へレビュー依頼する際は『変更差分・対象成果物』と『要件（`01-business-req.md`）・正本仕様（`docs/specs/`）』のみを渡し、PL／作成者由来の注目観点・レビューチェックヒントを渡してはならない」原則を追記する。
- [ ] **後続チケット番号参照の整合**: 本チケットを `ticket_2`（`Track A`）として採番することに伴い、[docs/specs/workflow-automation.md](../../specs/workflow-automation.md) §1・§3 内の将来スコープ記述（旧 `ticket_2` / `ticket_3` 表記）を `Phase 2（旧 ③群）` / `Phase 3（旧 ④群）` および `docs/specs/improvement-backlog.md` 参照へ整合させる。

## 3. スコープ外
- `AGENTS.md`、`.agents/plugins/spec-guard/**`（Skill・サブエージェント定義・Hook）、`.github/**`、`src/**`、`tests/**` の変更（`Track A` 規約により変更禁止。新レビュー原則のプロンプト／Skill 強制反映や CLI・Hook 改修は後続 `Track M` チケットで実施する）。
- 3 極 GitHub App・多 VCS `VcsPort`・Phase 2 CI ロックの実装および On-Loop 可視化 UI の実装。

## 4. 受入基準（Definition of Done）
- [ ] `req` / `spec` / `finalize` の全 PR が `ticket-guard` CI および `adversarial-reviewer` 承認（`Blocker: 0 / Major: 0`）を通過している
- [ ] 全変更ファイルが `docs/**` および `README.md` のみに限定されている（`dev` サブエージェント未起動）
- [ ] 全 Markdown ファイル間の相対リンク切れが 0 件である（`npm run guard -- --preflight` 通過）
- [ ] `docs/tickets/ticket_2/99-acceptance.md` が `verdict: accepted` で作成され、`stg` 向け PR の `ticket-guard` CI が `SUCCESS` である

## 5. 規模トリアージ根拠
- **影響範囲**: `docs/specs/**`, `docs/tickets/ticket_2/**`, `README.md` のみのドキュメント追加・改訂（コード・テスト・設定変更なし）
- **公開 IF・DB・インフラ変更**: なし
- **高リスク領域該当（認証・認可・決済・データ移行・破壊的変更・実行制御ファイル）**: なし（`AGENTS.md` / `.agents/**` / `.github/**` は今回変更しない）
- **並行実装分割の必要性**: なし
- **選定トラック**: `Track A`（コード・テスト・ガバナンス実行制御ファイルの変更を一切含まないドキュメント／仕様改訂のみであるため）

## 6. 承認記録
- **事前決裁（ユーザー合意済み事項）**:
  - `ticket_1` 振り返り観点および新レビュー原則の整理先として、`Track A` チケット（`ticket_2`）により `docs/specs/` へ改善バックログを新設し、PR 経由で `stg` に残す方針を承認済み。
  - 改善バックログの記録に加え、`docs/specs/`（`dev-flow.md` / `workflow-automation.md`）へ「レビュアーへは変更内容と要件・仕様のみ渡し、観点ヒントを渡さない」原則を先行追記する範囲を承認済み（`.agents/plugins/spec-guard/` 更新は次チケット送り）。
- **PR レビュー合意事項（書き戻し）**:
  - （PR レビュー確定後に反映する）
