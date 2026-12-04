# `ticket_0` 手動ブートストラップ手順（ユーザー実施用）

`ticket_0` はリポジトリ初期化のため、**初回のみユーザーの手動プッシュ**によって `main` および `stg` のベースラインを確立します。以下の手順を順に実施してください。

---

## 1. ローカル差分確認

```bash
git status
git diff
```

不要な一時ファイルが含まれておらず、`README.md`、`AGENTS.md`、`.agents/`、`.github/`、`docs/specs/`、`docs/tickets/ticket_0/` のみが対象であることを確認します。

---

## 2. `main` への初期コミット＆手動プッシュ

```bash
git checkout main
git add README.md AGENTS.md .agents/ .github/ docs/
git commit -m "chore(ticket_0): bootstrap dev-flow specs, ADR-0001, templates, minimal agent defs, and Phase 1 ticket-guard CI"
git push origin main
```

---

## 3. `stg` ブランチ作成＆手動プッシュ（`main == stg` 確立）

`main` と同一コミットから `stg` を作成し、以後のチケット（`ticket_1` 以降）の起点にします。

```bash
git checkout -b stg
git push -u origin stg
```

---

## 4. GitHub Repository Settings（Web UI / API）

`Settings` → `General` → `Pull Requests` で以下を設定します。

- **Allow merge commits**: **ON**（`stg → main` の常設ブランチ間昇格専用）
- **Allow rebase merging**: OFF（無効化）
- **Allow squash merging**: **ON**（チケット系 PR 専用）
  - **Default commit message**: **`Pull request title and description`**（検収サマリ等を Git コミット履歴へ確実に残すため必須）
- **Automatically delete head branches**: **ON**（1 ブランチ＝1 PR＝削除の補助）

> ※ リポジトリ設定上は Merge commit と Squash の両方を ON にし、**Rulesets 側の `Allowed merge methods` でブランチ別に強制分離**します（Section 7 参照）。

---

## 5. 認証・ゲート制御の段階導入方針（Phase 1 は GitHub App 0 個で開始）

`spec-guard` は **Public リポジトリ** であるため、GitHub Repository Rulesets・GitHub Actions・GitHub App の作成・利用はいずれも **完全無料（¥0）** です。

ただし、`ticket_0`（Phase 1）時点では **GitHub App を 0 個** としてベースラインを確立し、**`ticket_1` 以降（Phase 2）で認証設計・VCS アダプタ層を確定した後に段階導入**します。

### Phase 1（現在・`ticket_0`）：App 0 個＋暫定設定で開始する理由
1. **GitHub `Contents: Write` 強制仕様との衝突**: GitHub App が Native PR Approval を `Required approvals` にカウントさせるには、`Pull requests: Read & write` だけでなく `Contents: Read & write` が要求されます（`Contents: Read` のみだと `approved with read-only permissions` 扱いになりカウントされない）。読み取り専用であるべき `Reviewer` へコード書き込み権限を与える最小権限違反を避けるため、Phase 1 時点での Native Approve 用 App 作成は見送ります。
2. **ローカル鍵共有による信頼境界形骸化の回避**: トークン発行ブローカーや隔離実行基盤が未整備の段階でローカルに複数 App の秘密鍵を配置すると、`dev` 等が他ロール鍵を参照してなりすまし可能になるためです。
3. **VCS ポータビリティ確保**: Native PR Approval ルールへの依存は GitLab.com Free や Bitbucket Cloud で破綻するため、設計フェーズで VCS 抽象化境界を固めてから実装します。

> **Phase 1 の運用方法**: Section 7 の Rulesets は `Required approvals: 0` で設定し、PR コメントでの明示承認＋`ticket-guard`（Required Status Check）を必須にして運用を開始します。

### Phase 2（`ticket_1` 以降）：信頼境界 3 極モデル ＋ Read-only Check Run 方式

| 信頼境界 | アクター | 鍵の配置・権限 | 責務と強制手段 |
| :--- | :--- | :--- | :--- |
| **境界 1: 作業側** | `spec-guard-worker` App | ローカル／作業実行側（`Contents: Read & write`, `Pull requests: Read & write`） | PR 作成・作業ブランチ push・ロール別構造化コメント投稿 |
| **境界 2: 監査・ゲート側** | `spec-guard-gate` App | **ローカル非配置**（GitHub Actions Secrets / 独立ブローカーへ物理隔離）。**`Contents: Read`, `Checks: Read & write`, `Pull requests: Read & write`** | AI 敵対的レビューおよび Gate 1/2 改ざん検知の結果を **Required Status Check（Check Run / Commit Status）** として発行（コード読み取り専用 100%・GitHub / GitLab / Bitbucket / Forgejo 共通） |
| **境界 3: 決裁者** | `user`（人間アカウント） | リポジトリ管理者アカウント | `stg` 受入および `main` 昇格の **Native PR Approval（`Required approvals: 1`）** を専任（PR 作成者が `worker` Bot のため自己 Approve 制約も自然解消） |

---

## 6. GitHub Labels 作成

`gh` CLI（または GitHub UI）で標準ラベルを作成します。

```bash
gh label create "track:A" --color "0E8A16" --description "Architecture / Spec Only (no code changes)" --force
gh label create "track:S" --color "1D76DB" --description "Small / Fast Track" --force
gh label create "track:M" --color "FBCA04" --description "Medium / Standard Track" --force
gh label create "track:L" --color "D93F0B" --description "Large / Parallel Track" --force
gh label create "gate1:approved" --color "5319E7" --description "Gate 1 unit tests and internal boundary approved" --force
gh label create "blocked:spec-issue" --color "B60205" --description "Blocked due to public IF or spec defect" --force
gh label create "needs-human-decision" --color "E99695" --description "Escalated after max review rounds or circuit breaker" --force
```

---

## 7. GitHub Repository Rulesets 設定

`Settings` → `Rules` → `Rulesets` で以下 3 つのルールを作成します（Target: Branch）。

### Ruleset 1: `protect-main`
- **Target branches**: Include default branch (`main`)
- **Rules**:
  - Restrict deletions: ON
  - Require a pull request before merging: ON
    - Required approvals: **`0`**（Phase 1・App 0 個期間。Phase 2 で `worker` Bot 導入後に **`1 以上`** へ引き上げ、人間 `user` の昇格 Native Approve を必須化）
    - Dismiss stale pull request approvals: ON
    - **Allowed merge methods**: **`Merge commit` のみ許可**（Squash / Rebase 禁止。`stg → main` 常設ブランチ間の共通祖先を維持し履歴乖離コンフリクトを防ぐため）
  - Require status checks to pass: ON（`Require branches to be up to date before merging`: ON、Check: `ticket-guard`）
  - Block force pushes: ON

### Ruleset 2: `protect-stg`
- **Target branches**: Include pattern `stg`
- **Rules**:
  - Restrict deletions: ON
  - Require a pull request before merging: ON
    - Required approvals: **`0`**（Phase 1・App 0 個期間。Phase 2 で `worker` Bot 導入後に **`1 以上`** へ引き上げ、人間 `user` の受入 Native Approve を必須化）
    - Dismiss stale pull request approvals: ON
    - **Allowed merge methods**: **`Squash` のみ許可**
  - Require status checks to pass: ON（**`Require branches to be up to date before merging`: ON**、Check: `ticket-guard`）
  - Block force pushes: ON

### Ruleset 3: `protect-ticket-integration`
- **Target branches**: **Include pattern `tickets/*/int-*`**（ホワイトリスト 1 行）
- **Rules**:
  - Restrict deletions: OFF（`stg` マージ後の自動削除を許可するため。あるいは管理ポリシーに応じて調整）
  - Require a pull request before merging: ON
    - Required approvals: **`0`**（Phase 1 は PR コメント明示承認＋`ticket-guard` 必須。Phase 2 では AI 敵対的レビュー・Gate 1/2 検証を **Required Status Check（Read-only Check Run）** で強制し、Native Approve には依存しない）
    - Dismiss stale pull request approvals: ON
    - **Allowed merge methods**: **`Squash` のみ許可**
  - Require status checks to pass: ON（Check: `ticket-guard`）
  - Block force pushes: ON

> ※ 作業ブランチ（`tickets/*/req`, `tickets/*/spec`, `tickets/*/spec-rev*`, `tickets/*/task_*`, `tickets/*/finalize`）は上記パターンに一致しないため非保護となり、開発エージェントが push 可能です。

---

## 8. CI 2 段階移行チェックリスト（Phase 1 → Phase 2）

- [x] **Phase 1（現在：`ticket_0` 投入時点）**: `ticket-guard`（ブランチ命名・`track:*` 単一ラベル・`req` スコープ・`track:A` ドキュメント許可パス制限・Markdown/frontmatter 基本検証）を Required Check として有効化。この状態で `ticket_1`（Track A 全体設計）を正規フローで開始可能。
- [ ] **Phase 2（アプリ基盤導入チケット以降）**: 使用言語・テストランナー確定後、以下を Required Check に追加・昇格する。
  - `tests/unit/` 全通（`task_*`・`finalize`・`stg` 必須）
  - `tests/integration/` 全通（`finalize`・`stg` 必須）
  - `@spec-guard-stub:ticket_<id>` 残存 0 件検証（`finalize`・`stg` 必須）
  - 信頼境界分離された Gate 1 テスト改ざん検知・`total >= 1` / `skipped == 0` 検証
  - 隔離された Read-only Check Run（`adversarial-review` 等）による AI ゲート強制（`Contents: Read`＋`Checks: Write`、全 VCS ポータブル設計）
  - 公開 IF ロック検証（`task_*` 必須）
