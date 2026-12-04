import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, it } from "node:test";
import { type ReviewRoundState, STANDARD_LABELS } from "../../src/contracts/types.ts";
import type {
  CreatePullRequestInput,
  ListPullRequestsInput,
  MergePullRequestInput,
  MergePullRequestResult,
  PostCommentInput,
  PostCommentResult,
  PullRequestInfo,
  VcsAdapter,
} from "../../src/contracts/vcs-adapter.ts";
import { DEFAULT_CIRCUIT_BREAKER_CONFIG } from "../../src/contracts/workflow.ts";
import { runWorkflowCli } from "../../src/workflow/cli.ts";
import { createWorkflowEngine } from "../../src/workflow/engine.ts";

class MockVcsAdapter implements VcsAdapter {
  readonly providerName = "mock-in-memory";
  readonly pullRequests = new Map<number, PullRequestInfo>();
  readonly deletedBranches: string[] = [];
  readonly mergeCalls: MergePullRequestInput[] = [];
  private nextPrNumber = 1;

  async createPullRequest(input: CreatePullRequestInput): Promise<PullRequestInfo> {
    const number = this.nextPrNumber++;
    const pr: PullRequestInfo = {
      number,
      url: `https://mock.vcs/pr/${number}`,
      title: input.title,
      body: input.body,
      headBranch: input.headBranch,
      baseBranch: input.baseBranch,
      state: "open",
      isDraft: input.draft,
      labels: [...input.labels],
    };
    this.pullRequests.set(number, pr);
    return pr;
  }

  async mergePullRequest(input: MergePullRequestInput): Promise<MergePullRequestResult> {
    const existing = this.pullRequests.get(input.prNumber);
    if (existing === undefined) {
      throw new Error(`PR #${input.prNumber} not found`);
    }
    this.mergeCalls.push(input);
    this.pullRequests.set(input.prNumber, {
      ...existing,
      state: "merged",
    });
    if (input.deleteHeadBranch) {
      this.deletedBranches.push(existing.headBranch);
    }
    return {
      merged: true,
      method: input.method,
      mergeCommitSha: `sha-merged-${input.prNumber}`,
      deletedHeadBranch: input.deleteHeadBranch,
    };
  }

  async getPullRequest(prNumber: number): Promise<PullRequestInfo> {
    const pr = this.pullRequests.get(prNumber);
    if (pr === undefined) {
      throw new Error(`PR #${prNumber} not found`);
    }
    return pr;
  }

  async listPullRequests(filter?: ListPullRequestsInput): Promise<readonly PullRequestInfo[]> {
    return [...this.pullRequests.values()].filter((pr) => {
      if (filter?.state !== undefined && filter.state !== "all" && pr.state !== filter.state) {
        return false;
      }
      if (filter?.baseBranch !== undefined && pr.baseBranch !== filter.baseBranch) {
        return false;
      }
      if (filter?.headBranch !== undefined && pr.headBranch !== filter.headBranch) {
        return false;
      }
      if (filter?.label !== undefined && !pr.labels.includes(filter.label)) {
        return false;
      }
      return true;
    });
  }

  async addLabels(prNumber: number, labels: readonly string[]): Promise<readonly string[]> {
    const pr = await this.getPullRequest(prNumber);
    const updated = [...new Set([...pr.labels, ...labels])];
    this.pullRequests.set(prNumber, { ...pr, labels: updated });
    return updated;
  }

  async removeLabel(prNumber: number, label: string): Promise<void> {
    const pr = await this.getPullRequest(prNumber);
    this.pullRequests.set(prNumber, {
      ...pr,
      labels: pr.labels.filter((existing) => existing !== label),
    });
  }

  async markPullRequestReady(prNumber: number): Promise<PullRequestInfo> {
    const pr = await this.getPullRequest(prNumber);
    const updated: PullRequestInfo = { ...pr, isDraft: false };
    this.pullRequests.set(prNumber, updated);
    return updated;
  }

  async postComment(input: PostCommentInput): Promise<PostCommentResult> {
    return {
      commentId: `comment-${input.prNumber}`,
      url: `https://mock.vcs/pr/${input.prNumber}#comment`,
    };
  }

  async deleteBranch(branchName: string): Promise<void> {
    this.deletedBranches.push(branchName);
  }
}

const createdTempDirs: string[] = [];

afterEach(() => {
  while (createdTempDirs.length > 0) {
    const dir = createdTempDirs.pop();
    if (dir !== undefined) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

function isNonStubError(err: unknown): boolean {
  return err instanceof Error && !err.message.includes("@spec-guard-stub:");
}

function runGit(cwd: string, args: readonly string[]): string {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}

function writeRepoFile(repoDir: string, relPath: string, content: string): void {
  const fullPath = join(repoDir, relPath);
  mkdirSync(dirname(fullPath), { recursive: true });
  writeFileSync(fullPath, content, "utf8");
}

function createTempWorkflowRepo(): { readonly rootDir: string; readonly workDir: string } {
  const rootDir = mkdtempSync(join(tmpdir(), "spec-guard-wf-it-"));
  createdTempDirs.push(rootDir);

  const remoteDir = join(rootDir, "remote.git");
  const workDir = join(rootDir, "work");

  mkdirSync(remoteDir, { recursive: true });
  runGit(remoteDir, ["init", "--bare", "--initial-branch=main"]);

  mkdirSync(workDir, { recursive: true });
  runGit(workDir, ["init", "--initial-branch=main"]);
  runGit(workDir, ["config", "user.name", "Workflow Test"]);
  runGit(workDir, ["config", "user.email", "wf@spec-guard.local"]);
  runGit(workDir, ["remote", "add", "origin", remoteDir]);

  writeRepoFile(workDir, "README.md", "# workflow fixture\n");
  writeRepoFile(
    workDir,
    ".github/PULL_REQUEST_TEMPLATE.md",
    [
      "## チケット・PR 情報",
      "- **Ticket ID**: `ticket_<id>`",
      "- **PR 種別**: `req` / `spec` / `task` / `finalize` / `stg`",
      "",
      "## 概要・変更内容",
      "- 変更の目的と要点を簡潔に記載してください。",
      "",
      "## 検収・ロールバック観点（`finalize` / `stg` PR 用）",
      "- **子 PR 一覧**: `#...`",
      "- **テスト結果サマリ**: `unit`: ... / `integration`: ...",
      "",
    ].join("\n"),
  );
  runGit(workDir, ["add", "."]);
  runGit(workDir, ["commit", "-m", "chore: init"]);
  runGit(workDir, ["push", "-u", "origin", "main"]);

  runGit(workDir, ["checkout", "-b", "stg"]);
  runGit(workDir, ["push", "-u", "origin", "stg"]);

  return { rootDir, workDir };
}

describe("workflow CLI and engine integration", () => {
  it("initializes tickets, creates branches, syncs via rebase, and escalates contract conflicts", async () => {
    const repo = createTempWorkflowRepo();
    const vcs = new MockVcsAdapter();
    const engine = createWorkflowEngine({ vcsAdapter: vcs });

    // Reject reserved slug or Track S with high risk
    await assert.rejects(
      () =>
        engine.initTicket({
          repoRoot: repo.workDir,
          ticketId: 10,
          titleSlug: "spec",
          track: "M",
        }),
      isNonStubError,
    );
    await assert.rejects(
      () =>
        engine.initTicket({
          repoRoot: repo.workDir,
          ticketId: 10,
          titleSlug: "auth-fix",
          track: "S",
          highRiskCategories: ["auth"],
        }),
      isNonStubError,
    );

    const initRes = await engine.initTicket({
      repoRoot: repo.workDir,
      ticketId: 10,
      titleSlug: "auth-guard",
      track: "M",
      highRiskCategories: ["auth"],
    });
    assert.equal(initRes.intBranch, "tickets/10/int-auth-guard");
    assert.equal(runGit(repo.workDir, ["rev-parse", "--abbrev-ref", "HEAD"]), initRes.intBranch);

    // Track guard on branch creation
    await assert.rejects(
      () =>
        engine.startBranch({
          repoRoot: repo.workDir,
          ticketId: 10,
          titleSlug: "auth-guard",
          track: "A",
          workKind: "task",
          taskId: "1",
        }),
      isNonStubError,
    );
    await assert.rejects(
      () =>
        engine.startBranch({
          repoRoot: repo.workDir,
          ticketId: 10,
          titleSlug: "auth-guard",
          track: "S",
          workKind: "spec",
        }),
      isNonStubError,
    );

    const taskBranch = await engine.startBranch({
      repoRoot: repo.workDir,
      ticketId: 10,
      titleSlug: "auth-guard",
      track: "M",
      workKind: "task",
      taskId: "1",
      agentRole: "dev",
    });
    assert.equal(taskBranch.branchName, "tickets/10/task_1");
    assert.equal(taskBranch.baseBranch, initRes.intBranch);

    // Advance origin/tickets/10/int-auth-guard on a shared contract file and conflict on task_1
    writeRepoFile(repo.workDir, "src/contracts/types.ts", "export const VERSION = 1;\n");
    runGit(repo.workDir, ["add", "."]);
    runGit(repo.workDir, ["commit", "-m", "feat: task 1 touches contract"]);

    runGit(repo.workDir, ["checkout", initRes.intBranch]);
    writeRepoFile(repo.workDir, "src/contracts/types.ts", "export const VERSION = 2;\n");
    runGit(repo.workDir, ["add", "."]);
    runGit(repo.workDir, ["commit", "-m", "spec-rev: update contract"]);
    runGit(repo.workDir, ["push", "origin", initRes.intBranch]);

    runGit(repo.workDir, ["checkout", taskBranch.branchName]);
    const syncRes = await engine.syncBranch({
      repoRoot: repo.workDir,
      ticketId: 10,
      titleSlug: "auth-guard",
      branchName: taskBranch.branchName,
      protectedConflictPrefixes: ["src/contracts/", "docs/specs/"],
    });
    assert.equal(syncRes.hasConflict, true);
    assert.equal(syncRes.needsLeadEscalation, true);
  });

  it("opens PRs with track labels/Draft rules and enforces squash vs merge commit strategies", async () => {
    const repo = createTempWorkflowRepo();
    const vcs = new MockVcsAdapter();
    const engine = createWorkflowEngine({ vcsAdapter: vcs });

    const taskPr = await engine.openPr({
      repoRoot: repo.workDir,
      ticketId: 10,
      title: "feat(ticket_10): implement auth guard",
      headBranch: "tickets/10/task_1",
      baseBranch: "tickets/10/int-auth-guard",
      track: "M",
      prKind: "task",
      draft: true,
      summaryLines: ["Implement auth guard boundary"],
      childPrNumbers: [12, 13],
      testSummary: "unit: 10/10, integration: 3/3",
    });
    assert.equal(taskPr.isDraft, true);
    assert.deepEqual(taskPr.labels, ["track:M"]);
    assert.ok(taskPr.body.includes("ticket_10"));
    assert.ok(!taskPr.body.includes("ticket_<id>"));
    assert.ok(taskPr.body.includes("Implement auth guard boundary"));
    assert.ok(taskPr.body.includes("#12"));
    assert.ok(taskPr.body.includes("#13"));
    assert.ok(taskPr.body.includes("unit: 10/10, integration: 3/3"));

    const mergeWorkRes = await engine.mergePr({
      prNumber: taskPr.number,
      headBranch: taskPr.headBranch,
      baseBranch: taskPr.baseBranch,
    });
    assert.equal(mergeWorkRes.method, "squash");
    assert.equal(mergeWorkRes.deletedHeadBranch, true);

    const releasePr = await engine.openPr({
      repoRoot: repo.workDir,
      title: "release: promote stg to main",
      headBranch: "stg",
      baseBranch: "main",
      prKind: "release",
    });
    assert.equal(releasePr.isDraft, false);
    assert.deepEqual(releasePr.labels, []);

    const mergeReleaseRes = await engine.mergePr({
      prNumber: releasePr.number,
      headBranch: "stg",
      baseBranch: "main",
    });
    assert.equal(mergeReleaseRes.method, "merge");
    assert.equal(mergeReleaseRes.deletedHeadBranch, false);
  });

  it("enforces role guards, track promotion, finalize failure routing, deterministic model selection, 3+3 review limit, and circuit breaker", async () => {
    const repo = createTempWorkflowRepo();
    const vcs = new MockVcsAdapter();
    const engine = createWorkflowEngine({ vcsAdapter: vcs });

    // Role launch validation
    assert.equal(engine.validateAgentLaunch({ role: "dev", track: "A" }).allowed, false);
    assert.equal(engine.validateAgentLaunch({ role: "lead", track: "S" }).allowed, false);
    assert.equal(engine.validateAgentLaunch({ role: "dev", track: "M" }).allowed, true);
    assert.equal(engine.validateAgentLaunch({ role: "lead", track: "M" }).expectedModel, "pro");

    // Deterministic dev model selection (no dynamic escalation)
    const normalDev = engine.selectDevModel({
      track: "M",
      touchedPaths: ["src/guard/validator.ts"],
    });
    assert.equal(normalDev.model, "flash");
    assert.equal(normalDev.highRisk, false);

    const highRiskPathDev = engine.selectDevModel({
      track: "M",
      touchedPaths: [".github/workflows/ticket-guard.yml"],
    });
    assert.equal(highRiskPathDev.model, "pro");
    assert.equal(highRiskPathDev.highRisk, true);

    const highRiskCategoryDev = engine.selectDevModel({
      track: "M",
      highRiskCategories: ["payment"],
    });
    assert.equal(highRiskCategoryDev.model, "pro");
    assert.equal(highRiskCategoryDev.highRisk, true);

    // Track promotion S -> M: syncs both PR label and 01-business-req.md frontmatter; rejects missing req & downgrade
    writeRepoFile(
      repo.workDir,
      "docs/tickets/ticket_11/01-business-req.md",
      [
        "---",
        "ticket_id: ticket_11",
        'title: "promo"',
        "track: S",
        "status: accepted",
        "---",
        "",
        "# Ticket 11",
        "",
      ].join("\n"),
    );
    runGit(repo.workDir, ["add", "docs/tickets/ticket_11/01-business-req.md"]);
    runGit(repo.workDir, ["commit", "-m", "docs: add ticket_11 req (track S)"]);

    await assert.rejects(
      () =>
        engine.promoteTrack({
          repoRoot: repo.workDir,
          ticketId: 99,
          fromTrack: "S",
          toTrack: "M",
          reason: "Missing 01-business-req.md should fail",
        }),
      isNonStubError,
    );

    const pr = await engine.openPr({
      repoRoot: repo.workDir,
      ticketId: 11,
      title: "feat(ticket_11): req",
      headBranch: "tickets/11/req",
      baseBranch: "tickets/11/int-promo",
      track: "S",
      prKind: "req",
    });
    const promoRes = await engine.promoteTrack({
      repoRoot: repo.workDir,
      ticketId: 11,
      fromTrack: "S",
      toTrack: "M",
      reason: "Requires public IF contract change",
      prNumber: pr.number,
    });
    assert.equal(promoRes.updatedLabel, STANDARD_LABELS.trackM);
    assert.deepEqual((await vcs.getPullRequest(pr.number)).labels, [STANDARD_LABELS.trackM]);
    const updatedReqContent = readFileSync(
      join(repo.workDir, "docs/tickets/ticket_11/01-business-req.md"),
      "utf8",
    );
    assert.match(updatedReqContent, /^track:\s*M\b/m);

    await assert.rejects(
      () =>
        engine.promoteTrack({
          repoRoot: repo.workDir,
          ticketId: 11,
          fromTrack: "M",
          toTrack: "S",
          reason: "Invalid downgrade",
        }),
      isNonStubError,
    );

    // Finalize failure routing
    const implFixPlan = await engine.handleFinalizeFailure({
      ticketId: 11,
      cause: "implementation-defect",
      fixIdentifier: 1,
    });
    assert.equal(implFixPlan.mergeFinalizePr, false);
    assert.equal(implFixPlan.recommendedWorkKind, "task");
    assert.equal(implFixPlan.recommendedBranch, "tickets/11/task_fix-1");

    const specRevPlan = await engine.handleFinalizeFailure({
      ticketId: 11,
      cause: "spec-or-contract-defect",
      fixIdentifier: 2,
      affectedTaskPrNumbers: [41, 42],
    });
    assert.equal(specRevPlan.mergeFinalizePr, false);
    assert.equal(specRevPlan.recommendedWorkKind, "spec-rev");
    assert.equal(specRevPlan.recommendedBranch, "tickets/11/spec-rev2");
    assert.equal(specRevPlan.labelToAdd, STANDARD_LABELS.blockedSpecIssue);
    assert.deepEqual(specRevPlan.invalidateGate1TaskPrNumbers, [41, 42]);

    // Review round 3-round stop + max +3 human extension
    let reviewState: ReviewRoundState = {
      ticketId: 11,
      gate: "spec",
      currentRound: 0,
      maxRounds: 3,
      humanExtensionCount: 0,
      status: "open",
      blockerCount: 0,
      majorCount: 0,
    };
    reviewState = engine.recordReviewRound(reviewState, {
      verdict: "REQUEST CHANGES",
      blockerCount: 1,
      majorCount: 0,
    });
    assert.equal(reviewState.currentRound, 1);
    assert.equal(reviewState.status, "open");

    reviewState = engine.recordReviewRound(reviewState, {
      verdict: "REQUEST CHANGES",
      blockerCount: 0,
      majorCount: 1,
    });
    assert.equal(reviewState.currentRound, 2);
    assert.equal(reviewState.status, "open");

    reviewState = engine.recordReviewRound(reviewState, {
      verdict: "REQUEST CHANGES",
      blockerCount: 0,
      majorCount: 1,
    });
    assert.equal(reviewState.currentRound, 3);
    assert.equal(reviewState.status, "needs-human-decision");

    // Human grants +3 extension (up to 6 rounds, once)
    reviewState = engine.recordReviewRound(reviewState, {
      verdict: "REQUEST CHANGES",
      blockerCount: 0,
      majorCount: 1,
      grantHumanExtension: true,
    });
    assert.equal(reviewState.maxRounds, 6);
    assert.equal(reviewState.humanExtensionCount, 1);
    assert.equal(reviewState.currentRound, 4);
    assert.equal(reviewState.status, "open");

    reviewState = engine.recordReviewRound(reviewState, {
      verdict: "REQUEST CHANGES",
      blockerCount: 0,
      majorCount: 1,
    });
    reviewState = engine.recordReviewRound(reviewState, {
      verdict: "REQUEST CHANGES",
      blockerCount: 0,
      majorCount: 1,
    });
    assert.equal(reviewState.currentRound, 6);
    assert.equal(reviewState.status, "needs-human-decision");

    // Second extension must NOT allow > 6 rounds
    assert.throws(
      () =>
        engine.recordReviewRound(reviewState, {
          verdict: "REQUEST CHANGES",
          blockerCount: 0,
          majorCount: 1,
          grantHumanExtension: true,
        }),
      isNonStubError,
    );

    // Quantitative circuit breaker
    const okBreaker = engine.evaluateCircuitBreaker({
      ticketId: 11,
      track: "M",
      retryCount: 2,
      currentGate: "gate2",
      reviewRoundsAtGate: 2,
      extendedByHuman: false,
      tokensUsed: 100_000,
      estimatedCostUsd: 2.0,
    });
    assert.equal(okBreaker.shouldTrip, false);

    const retryTripped = engine.evaluateCircuitBreaker({
      ticketId: 11,
      track: "M",
      retryCount: DEFAULT_CIRCUIT_BREAKER_CONFIG.maxTaskRetriesByTrack.M,
      currentGate: "gate2",
      reviewRoundsAtGate: 1,
      extendedByHuman: false,
      tokensUsed: 100_000,
      estimatedCostUsd: 2.0,
    });
    assert.equal(retryTripped.shouldTrip, true);
    assert.equal(retryTripped.reason, "max-task-retries");
    assert.equal(retryTripped.labelToAdd, STANDARD_LABELS.needsHumanDecision);

    const tokenTripped = engine.evaluateCircuitBreaker({
      ticketId: 11,
      track: "M",
      retryCount: 1,
      currentGate: "gate2",
      reviewRoundsAtGate: 1,
      extendedByHuman: false,
      tokensUsed: DEFAULT_CIRCUIT_BREAKER_CONFIG.maxTokenBudgetPerTicket,
      estimatedCostUsd: 2.0,
    });
    assert.equal(tokenTripped.shouldTrip, true);
    assert.equal(tokenTripped.reason, "max-token-budget");

    const costTripped = engine.evaluateCircuitBreaker({
      ticketId: 11,
      track: "M",
      retryCount: 1,
      currentGate: "gate2",
      reviewRoundsAtGate: 1,
      extendedByHuman: false,
      tokensUsed: 100_000,
      estimatedCostUsd: DEFAULT_CIRCUIT_BREAKER_CONFIG.maxCostUsdPerTicket,
    });
    assert.equal(costTripped.shouldTrip, true);
    assert.equal(costTripped.reason, "max-cost-usd");

    // CLI entrypoint preflight invocation
    const cliCode = await runWorkflowCli(
      ["preflight", "--repo", repo.workDir, "--head", "stg", "--base", "main", "--no-checks"],
      { vcsAdapter: vcs },
    );
    assert.equal(cliCode, 0);
  });
});
