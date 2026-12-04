# ADR-0001: 開発フローおよびブランチ戦略の設計決定

- **Status**: Accepted
- **Date**: 2026-12-04
- **Ticket**: `ticket_0` (`bootstrap-dev-flow`)
- **Reviewers**: `adversarial-reviewer` (`PROCEED`), `user` (Architect Decision Maker)

---

## 1. コンテキストと目標

`spec-guard` は、ポートフォリオ兼実運用環境として「On-Loop 型 AI 駆動開発」を商用レベルで回すための基盤である。
初期壁打ち（v1 28ステップ案）に対する敵対的レビュー（`RETHINK`）を起点に、AI エージェント特有の破綻モード（Red テスト共有による並行デッドロック、実装後の報酬ハッキング／テスト改ざん、同一ブランチ再スカッシュによるコンフリクト、コンテキスト汚染、非専門決裁者にとっての不透明性）を構造的に排除する開発フローとブランチ戦略を確立する必要がある。

---

## 2. 決定事項と根拠

### 決定 1: 最大 2 階層ブランチと `tickets/<id>/int-<title>` 命名規則
- **決定**: ブランチ階層を最大 2 階層（統合 `tickets/<id>/int-<title>` ← 作業 `tickets/<id>/{req,spec,spec-rev<N>,task_<n>,finalize}`）に固定し、統合ブランチを GitHub Repository Rulesets のホワイトリスト `tickets/*/int-*` の 1 行で保護する。なお、常設ブランチ間の昇格（`stg → main`）には Merge Commit のみを使用し（Rulesets の `Allowed merge methods` でブランチ別に分離）、常設ブランチ同士の Squash による履歴乖離コンフリクトを防ぐ。
- **却下した代替案**:
  - `ticket` ← `sub-ticket` ← `atomic` の 3 階層構造：親ブランチ更新時の rebase 連鎖とコンフリクト解消コストが指数関数的に増大するため却下。サブチケットは論理グルーピングのみとする。
  - `ticket_<id>/<ticket-title>` と作業ブランチの同階層混在案：統合ブランチのみを肯定パターン 1 行で保護できず、除外リスト方式による Fail-Open 保護漏れリスクと CI/Skill での多重管理を招くため却下。

### 決定 2: 1 作業ブランチ＝1 PR の 2 段階ゲートと信頼境界分離マニフェスト
- **決定**: 実装は 1 本の `task_<n>` PR 内で `Gate 1（Draft PR：単体テスト＆内部境界承認）→ Gate 2（Ready PR：実装＋改ざん検知＋コードレビュー承認）` を通過後に 1 回だけスカッシュマージして即削除する。Gate 1 マニフェスト（ハッシュ＋件数）は `dev` 書き込み不可領域に隔離保存し、`tests/**`・テストランナー設定・`.github/workflows/**` を監視対象とする。
- **却下した代替案**:
  - 単体テスト PR と実装 PR を分けて同一ブランチから 2 回スカッシュマージする案：スカッシュ後の再 PR で確実にコンフリクトし、さらに Red テストが共有ブランチへ入ると並行タスク間で相互デッドロックを起こすため却下。

### 決定 3: 4 トラック制（`Track A / S / M / L`）と全トラック統一 PR 構造【意図的トレードオフ①】
- **決定**: コード変更のない設計専用 `Track A` を含む 4 トラック制を採用し、すべてのトラックで「作業は `tickets/<id>/*` → `tickets/<id>/int-<title>`、最終受入は `tickets/<id>/int-<title>` → `stg`」に完全統一する（Track S でも `req` → `task_1` → `finalize` → `stg` を通す）。
- **意図的トレードオフ**:
  - **犠牲にしたもの**: Track S（小規模修正）における PR 本数・リードタイムの極小化（`task_1` を省略せず、`req` / `finalize` も含めた統一ゲートを通す）。
  - **優先したもの**: 非 AI 熟練者や決裁者がどのチケットも同一構造で追跡できる透明性、および Skill / CI / Branch Protection に例外出分岐を持たせない状態機械の堅牢性。なお、`Track S` で誤って `Lead` を起動しないガード、および `Track A` で誤って `dev` を起動しないガードを次スコープで実装する。

### 決定 4: `spec` の本質定義と `tests/unit/` × `tests/integration/` 2 領域分離【意図的トレードオフ②】
- **決定**:
  - `spec` を「実装前にアーキテクチャ・基本設計・責務境界・公開 IF 契約・正本仕様（`docs/specs/`）を凍結合意するゲート」と定義し、結合テストはその契約を検証する手段の 1 つと位置づける。
  - M/L では `spec` で新規結合テストコード（機能レベル内部結合テスト）を `tests/integration/` へ先行配置し、実装中の `task_*` PR では `tests/unit/`（メソッドレベル単体テスト）全通＋公開 IF ロックを強制し、`finalize` および `stg` PR で `tests/unit/`＋`tests/integration/` 両方の全通とスタブ（`@spec-guard-stub:ticket_<id>`）残存 0 件を強制する。
- **言語適用注記**: 標準は `tests/unit/` と `tests/integration/` の物理ディレクトリ 2 分離とするが、Go（同パッケージ単体テスト）や Rust（`#[cfg(test)]`）等コロケーション必須言語を採用する場合は、テストランナーの標準スイート分離機能により同一の「単体 / 結合」2 領域分離を適用する。
- **意図的トレードオフ**:
  - **犠牲にしたもの**: 個々の `task_*` PR 実行ごとに既存結合テストの回帰チェックを回すこと（全タスク統合後の `finalize` へ回帰実行を寄せる）。
  - **優先したもの**: `git diff --diff-filter=A` のような言語依存で脆いファイル差分ハックや `pending` タグ管理コミットの排除による CI 単純性と汎用言語対応。
  - **リスク抑止**: `task_*` 中は公開 IF パスの CI ロックと `tests/unit/` 全通で契約破壊を抑止し、かつ `stg` PR の前段に必ず `finalize` を置くことで、ユーザーに差し出す `stg` PR は常に単体＋結合オール Green であることを保証する。
- **却下した代替案**:
  - `spec` では結合テスト仕様（Markdown）のみ書き、統合時にコード化する案（案 B）：実装後に AI が実装に都合の良い結合テストを書く「後出し甘やかし」リスクを抑えるため、案 A（コード先行＋2 領域ディレクトリ分離）を選択した。

### 決定 5: `req` 軽量 PR の採用
- **決定**: 全トラックの起点として `tickets/<id>/req` PR（`01-business-req.md`）を切り、要件・DoD・S/M/L/A トリアージを PR 上で合意する。
- **却下した代替案**: Issue コメント＋ラベル先行ハイブリッド（案 2）。証跡が Issue と PR に分断され行単位レビューができず、Markdown 転記ズレリスクも残るため却下。

### 決定 6: `finalize` ブランチ（旧 `accept`）の維持
- **決定**: 全トラック共通の仕上げゲートとして `tickets/<id>/finalize` を維持する。
- **根拠**: 結合テスト一括検証に加え、実装中に生じた軽微な仕様詳細の `docs/specs/` への最終整合、および `99-acceptance.md`（検収証跡・DB ロールバック手順等）を Git ファイルとして永続化し、最初から検収済み・オール Green の `stg` PR をユーザーへ提出するため。

### 決定 7: Spec-as-Code と動的状態分離・AI 参照分離
- **決定**: 仕様・ADR・チケット履歴は Git（`docs/specs/`, `docs/tickets/ticket_<id>/`）に蓄積し、リアルタイム状態（進行ステータス・リトライ/コストカウンタ等）は Git 外（GitHub Issues/Labels → 将来の可視化 UI）で管理する。AI エージェントの現行仕様デフォルト参照先は `docs/specs/` のみとし、`docs/tickets/` はアーカイブ扱いとする。

### 決定 8: `ticket_0` 初回ブートストラップ例外と CI 2 段階移行
- **決定**: `ticket_0` のみユーザー手動プッシュで `main` へ投入し、同一コミットから `stg` を作成する。コード未導入の Phase 1 では Docs/ブランチ命名/ラベル/`track:A` 制限を `ticket-guard` で強制し、アプリ基盤導入後の Phase 2 で単体/結合テスト・改ざん検知・公開 IF ロック・スタブ 0 件検証を Required Check へ昇格する。

### 決定 9: 信頼境界 3 極モデルと Read-only Check Run ゲート方式（VCS ポータビリティ確保）
- **決定**: AI 敵対的レビューおよび Gate 1/2 検証の強制ゲートは Commit Status / Check Run API（`Contents: Read`＋`Checks: Write`、鍵はローカルから物理隔離）で統一し、Native PR Approval は人間（`user`）による `stg` 受入・`main` 昇格に専任させる。信頼境界は `worker` / 隔離 `gate` / `user` の 3 極とし、Phase 1（`ticket_0`）は GitHub App 0 個で開始、Phase 2 で VCS アダプタ層と併せて段階導入する。
- **却下した代替案**: ロール別 4〜5 個の GitHub App をローカル環境から利用し Native PR Approval でゲート制御する案（GitHub の `Contents: Write` 強制仕様による最小権限違反、ローカル鍵共有による信頼境界の形骸化、および GitLab Free / Bitbucket Cloud へのポータビリティ破綻を招くため却下）。

---

## 3. 結果と引き継ぎ事項

- 本 ADR により、`ticket_1`（全体アーキテクチャ設計等）から `stg` 起点の正規 `Track A` フローで開発を回せるガバナンス基盤が確定した。
- 次スコープで実装・定量化すべき残課題一覧は [ticket_0 検収レポート](../../tickets/ticket_0/99-acceptance.md) に記録する。
