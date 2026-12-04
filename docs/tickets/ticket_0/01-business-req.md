---
ticket_id: ticket_0
title: "bootstrap-dev-flow"
track: A
status: draft
---

# 業務要件・規模トリアージ（`ticket_0`）

## 1. 背景・目的
ポートフォリオ兼実運用環境 `spec-guard` において、On-Loop 型 AI 駆動開発を商用レベルで回すための標準開発フロー・ブランチ戦略・役割定義を確立する。
また、本チケット（`ticket_0`）の完了により、次の `ticket_1` から `stg` ブランチを起点として全体設計フェーズ（Track A）を正規フロー通りに回せる状態を作る。

## 2. 業務要件
- [x] On-Loop 開発体制における PL（要件チケット化・進行管理・検収・`stg` MR 提出まで）および敵対的レビュアー（`adversarial-reviewer`：技術的根拠・整合性・説明可能性最優先）の責務を明確化する。
- [x] ブランチ管理・PR レビュー・テスト分離・改ざん検知・例外エスカレーションを含む標準開発フロー仕様（`docs/specs/dev-flow.md`）を策定する。
- [x] 主要な意思決定と意図的トレードオフを ADR（`docs/specs/adr/0001-development-flow-and-branching.md`）に記録する。
- [x] `ticket_1`（Track A）を正規フローで開始できるよう、テンプレート・PR テンプレート・Phase 1 最小 CI（`ticket-guard`）・手動初期化手順を整備する。
- [x] 新しい会話でも PL ルールおよび敵対的レビュアーを維持できるよう、最小限の永続化セット（ルート `AGENTS.md` および `.agents/plugins/spec-guard/` の `adversarial-reviewer` 定義）をリポジトリへ同梱する。

## 3. スコープ外
- アプリケーション本体の技術スタック選定および実装（`ticket_1` 以降のスコープ）。
- フル構成のエージェント定義（`Lead` / `dev`）および現在推論に依存しているワークフロー手順を決定論的 Skill / スクリプトへ置き換える改修（`ticket_1` 以降の設計・実装対象）。
- Phase 2 CI（単体/結合テスト、Gate 1 外部マニフェスト保存・改ざん検知、公開 IF ロック）および自動化スクリプトの実装。
- 最終フェーズの On-Loop 可視化チケット管理ページ構築。

## 4. 受入基準（Definition of Done）
- [x] 開発フロー仕様に対して `adversarial-reviewer` から `PROCEED` を取得していること。
- [x] `AGENTS.md` および `.agents/plugins/spec-guard/agents/adversarial-reviewer.md` の最小ブートストラップ構成が整備されていること。
- [x] `ticket_0` の成果物一式について `adversarial-reviewer` による最終再監査を通過していること。
- [ ] ユーザーによる最終検収および初回手動プッシュ（`ticket_0` 限定例外）で `main == stg` ベースラインと Rulesets を構築可能な状態として受入承認されていること。

## 5. 規模トリアージ根拠
- **影響範囲**: ドキュメント・テンプレート・初期 CI 設定（アプリコード変更なし）
- **公開 IF・DB・インフラ変更**: アプリコード・DB 変更なし（初期リポジトリ設定のみ）
- **高リスク領域該当**: なし（ただしプロセス定義のため敵対的レビューを実施）
- **並行実装分割の必要性**: なし
- **選定トラック**: `Track A`（コード変更を伴わない開発フロー・ガバナンス基盤のブートストラップのため。なお初回リポジトリ初期化のためユーザー手動プッシュ例外を適用）

## 6. 承認記録
- ユーザー決裁①：結合テストはコード先行（案 A）とし、テストツールのディレクトリ／スイート分離により `ticket` ブランチは単体 Green 保証、`finalize` / `stg` PR で単体＋結合全通を保証する。
- ユーザー決裁②：業務要件・トリアージは `tickets/<id>/req` 軽量 PR（案 1）から開始し、全経緯を PR とスカッシュコミットに一貫して残す。
- ユーザー確認事項：`accept` は `finalize` へ改名し、ブランチ命名は Rulesets ホワイトリスト `tickets/*/int-*` で保護可能な `tickets/<id>/int-<title>` 形式を採用する。
- ユーザー決裁③：Phase 1（`ticket_0`）は GitHub App 0 個（Rulesets `Required approvals: 0`＋`ticket-guard` 必須）で段階開始し、AI レビュー／改ざん検知ゲートは最小権限かつ他 Git サービスへも移植可能な **Read-only Check Run / Commit Status 方式（信頼境界 3 極モデル）**（案 1）を採用する。
