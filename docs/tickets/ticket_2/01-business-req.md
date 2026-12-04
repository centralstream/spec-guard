---
ticket_id: ticket_2
title: "retrospective-and-review-principle"
track: A
status: accepted
---

# 業務要件・規模トリアージ（`ticket_2`）

## 1. 背景・目的
- 前チケット `ticket_1`（`workflow-skills-and-agents`）の初回完走により、敵対的レビューと Gate 1/2 分離が品質担保に有効である一方、以下の課題群が明らかになった。
  1. **レビュー観点バイアスの排除（ユーザー指摘・最優先）**: 敵対的レビュアー（`adversarial-reviewer`）へレビュー依頼する際、PL／作成者から注目観点やヒントを渡してはならない（変更内容と要件・仕様のみで十分であり、観点提示は確証バイアスや盲点を生む）。
  2. **プロセス・推論運用の課題**: 各レビューゲートで Round 1 差し戻し（Round 2 往復）が多発した点（推論チェック依存から機械的事前検査への置換余地）、およびサーキットブレーカーのトークン／USD 消費量が呼び出し元申告ベースに留まり実測自動連携できていない点。
  3. **実行環境・ブートストラップの課題**: 標準サンドボックスと `.git/`・ネットワーク操作間の 2 段階フォールバック摩擦、`initTicket` におけるリモート統合ブランチ初期作成の手動手順、自己改変時の初回セットアップ摩擦（SHA-256 リポジトリ向け CI 対応ホットフィックスや永続サブエージェント定義統合前の暫定運用）、および新設 `.agents/plugins/spec-guard/hooks.json` のライブセッション実機発火・`modelName` 実測が未観測である点（加えて `src/hooks/pre-tool-use.ts` の `env -S` 再帰検査強化）。
  4. **並列作業・構造的ガバナンスの課題**: 単一ワークスペース共有に伴う並行タスク（`Track L`）の作業ツリー差分汚染リスク、および単一アカウント（1 極）権限制約下での自己マージ余地や手動 Gate 1 / 公開 IF 監査依存（[docs/specs/dev-flow.md](../../specs/dev-flow.md) §6.3・[docs/specs/workflow-automation.md](../../specs/workflow-automation.md) §1・§3 で定義済みの 3 極信頼境界モデル・Phase 2 CI 自動ロック未着手領域、および多 VCS `VcsPort`・On-Loop 可視化 UI）。
- [AGENTS.md](../../../AGENTS.md) §2 の AI 参照分離ルールにより、通常運用でデフォルト参照される正本は `docs/specs/` のみであり、`docs/tickets/` はアーカイブ扱いとなる。そのため、次回以降の開発セッションが自然にこれらの改善課題と新レビュー原則を参照・ブラッシュアップできるよう、正本領域（`docs/specs/`）に構造化して永続化する。
- あわせて、本チケット自体を `ticket_1` で構築した決定論的 CLI（`npm run workflow` / `npm run guard`）・`Track A` Skill フロー・永続化済み `lead` / `adversarial-reviewer` サブエージェントの軽量実戦検証として実施する。

## 2. 業務要件
- [ ] **改善バックログの新設と課題マッピング（`docs/specs/improvement-backlog.md`）**:
  - §1 の振り返り課題および [docs/specs/workflow-automation.md](../../specs/workflow-automation.md) §1・§3 の後続引き継ぎ事項を、既存の `Phase 1 / Phase 2` 定義（[dev-flow.md](../../specs/dev-flow.md) §6.3・§6.5）と衝突しない自己完結したバックログ項目 ID（以下の 7 項目：`IMP-01`〜`IMP-07`）へ漏れなくマッピングして整理し、[README.md](../../../README.md) からリンクする。
    - `IMP-01`: 敵対的レビュー入力最小化（観点ヒント非提示）のワークフロー基盤強制（`.agents/plugins/spec-guard/`・`AGENTS.md` 更新）
    - `IMP-02`: 3 極信頼境界（`spec-guard-worker` / 隔離 Read-only `spec-guard-gate` GitHub App、Check Run API 強制、Rulesets `Required approvals: 1`、`stg → main` PR 起票主体統一）・多 VCS `VcsPort`・Phase 2 CI 自動ロック（外部隔離マニフェストによる Gate 1 改ざん照合、公開 IF 自動ロック、`spec-rev<N>` 時 `gate1:approved` 自動失効）
    - `IMP-03`: ライブ Antigravity ハーネス上の `PreToolUse` Hook（`invoke_subagent` / `define_subagent` 発火・`modelName` 実測）確認および `env -S` 再帰検査強化
    - `IMP-04`: 機械的事前チェック拡充による Round 1 差し戻し率低減とサーキットブレーカーのトークン／USD 消費量自動連携
    - `IMP-05`: サンドボックス境界（オフライン検証 vs VCS/ネットワーク書込）の CLI/運用分離および `initTicket` リモート初期化・ブートストラップ自動化
    - `IMP-06`: `Track L` 並列タスク向けワークスペース分離（`workspace: "branch"` / `git worktree` と CLI 整合）
    - `IMP-07`: On-Loop 可視化チケット管理ページ（Git 蓄積情報と動的進行状態の統合 UI）
  - バックログには各項目の優先度・推奨トラック・現状・完了条件に加え、後続チケット（`Track S` 含む）によるステータス継続更新ルールを定義する。
- [ ] **敵対的レビュー入力最小化原則の先行明文化**:
  - [docs/specs/dev-flow.md](../../specs/dev-flow.md) および [docs/specs/workflow-automation.md](../../specs/workflow-automation.md) に、敵対的レビュアーへ渡してよい**許可される客観入力**と、渡してはならない**禁止される誘導入力**の境界を明確化する。
    - **許可される客観入力**: 変更差分（diff／変更ファイル一覧）・対象成果物、要件・設計・タスク・検収ドキュメント（`01-business-req.md`, `02-design-and-plan.md`, `tasks/task_<n>.md`, `99-acceptance.md`）および正本仕様（`docs/specs/**`, `AGENTS.md`）、機械的識別メタ情報（対象ゲート種別〔`req` / `spec` / `Gate 1` / `Gate 2` / `finalize`〕、トラック、PR 番号・比較範囲 `base...head`、コマンド実行事実ログ）、ならびに Round 2 以降・延長時の前回 `Reviewer` 指摘／`user` 裁定事実。
    - **禁止される誘導入力**: 作成者・PL が任意に選別した注目観点・重点チェックヒント・要約バイアス、および「問題なし・安全である」等の自己評価。
  - `.agents/plugins/spec-guard/` 側への強制反映が完了するまでの過渡期運用ルール（PL による手動遵守および観点ヒント受領時の Reviewer の扱い）を [docs/specs/workflow-automation.md](../../specs/workflow-automation.md) に明記する。
- [ ] **後続チケット番号参照の整合**:
  - 本チケットに `ticket_2`（`Track A`）を割り当てたことに伴い、[docs/specs/workflow-automation.md](../../specs/workflow-automation.md) §1・§3 の将来スコープ参照（旧 `ticket_2` / `ticket_3` 固定番号）を、既存 `Phase 2` 定義および `docs/specs/improvement-backlog.md`（`IMP-02` / `IMP-07`）参照へ更新する。
  - 確定済み履歴記録である [docs/specs/adr/0002-typescript-workflow-skills-and-guards.md](../../specs/adr/0002-typescript-workflow-skills-and-guards.md) については、決定当時の本文を改変せず読替注記（歴史的 `ticket_2` / `ticket_3` 参照と `improvement-backlog.md` `IMP-02` / `IMP-07` との対応）を付記する。

## 3. スコープ外
- `AGENTS.md`、`.agents/plugins/spec-guard/**`（Skill・サブエージェント定義・Hook）、`.github/**`、`src/**`、`tests/**` の変更（`Track A` 規約により変更禁止。新レビュー原則のプロンプト／Skill 反映や `src/contracts/guard.ts` / `src/contracts/vcs-adapter.ts` 内 JSDoc の `ticket_2` 表記整合は後続 `Track M` チケット〔`IMP-01` / `IMP-02`〕で実施する）。
- 3 極 GitHub App・多 VCS `VcsPort`・Phase 2 CI ロックの実装および On-Loop 可視化 UI の実装。

## 4. 受入基準（Definition of Done）
- [ ] `req` / `spec` PR において `user` の要件合意・設計決裁（本チケット起票時の事前決裁含む）を取得し、`req` / `spec` / `finalize` の全 PR が `ticket-guard` CI および `adversarial-reviewer` 承認（`Blocker: 0 / Major: 0`）を通過している
- [ ] 全 PR レビューの重要合意事項が対象 Markdown へ書き戻され、`01-business-req.md` の `status: accepted` 反映および `99-acceptance.md` の `verdict: accepted` 反映が完了している
- [ ] 全変更ファイルが `docs/**` および `README.md` のみに限定されている（`dev` サブエージェント未起動）
- [ ] `finalize` および `stg` PR 時点で `npm run guard -- --preflight --head ... --base ... --labels track:A`（または `npm run workflow -- preflight`）を実行し、全リポジトリ Markdown 相対リンク切れ 0 件を確認した上で `stg` 向け PR を提出完了している（`stg` マージ承認は `user` 専任）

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
  - `adversarial-reviewer` Round 1/2 監査（PR #6）に基づき、①未定義用語の排除と `IMP-01`〜`IMP-07` マッピング明確化（`Phase 1 / Phase 2` 定義および `ADR-0002` 読替注記方針との整合）、②敵対的レビューにおける「許可される客観入力」と「禁止される誘導入力」の境界定義および過渡期運用ルール明記、③DoD における `user` 決裁・Markdown 書き戻し・全リポジトリリンク監査要件を反映済み。`spec` フェーズでは観点ヒント受領時の `Reviewer` 挙動も確定する。
