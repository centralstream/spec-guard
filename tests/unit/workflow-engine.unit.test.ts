import assert from "node:assert/strict";
import { type ExecFileSyncOptionsWithStringEncoding, execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, it } from "node:test";
import { PHASE_GATE_MATRIX, type TicketGuardValidator } from "../../src/contracts/guard.ts";
import {
  HIGH_RISK_CATEGORIES,
  HIGH_RISK_PATH_PREFIXES,
  type ReviewRoundState,
  STANDARD_LABELS,
  type Track,
  type WorkflowEvent,
} from "../../src/contracts/types.ts";
import type {
  CommandRunner,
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

class InMemoryVcsAdapter implements VcsAdapter {
  readonly providerName = "mock-unit";
  readonly pullRequests = new Map<number, PullRequestInfo>();
  readonly createCalls: CreatePullRequestInput[] = [];
  readonly mergeCalls: MergePullRequestInput[] = [];
  private nextPrNumber = 10;

  async createPullRequest(input: CreatePullRequestInput): Promise<PullRequestInfo> {
    this.createCalls.push(input);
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
    this.mergeCalls.push(input);
    const existing = this.pullRequests.get(input.prNumber);
    if (existing !== undefined) {
      this.pullRequests.set(input.prNumber, { ...existing, state: "merged" });
    }
    return {
      merged: true,
      method: input.method,
      mergeCommitSha: `sha-${input.prNumber}`,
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
    return { commentId: `c-${input.prNumber}` };
  }

  async deleteBranch(_branchName: string, _remote?: boolean): Promise<void> {}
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

function createTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "spec-guard-unit-wf-"));
  createdTempDirs.push(dir);
  return dir;
}

function writeFileAt(rootDir: string, relPath: string, content: string): void {
  const fullPath = join(rootDir, relPath);
  mkdirSync(dirname(fullPath), { recursive: true });
  writeFileSync(fullPath, content, "utf8");
}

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

function createTempGitRepo(): { readonly rootDir: string; readonly workDir: string } {
  const rootDir = createTempDir();
  const remoteDir = join(rootDir, "remote.git");
  const workDir = join(rootDir, "work");

  mkdirSync(remoteDir, { recursive: true });
  runGit(remoteDir, ["init", "--bare", "--initial-branch=main"]);

  mkdirSync(workDir, { recursive: true });
  runGit(workDir, ["init", "--initial-branch=main"]);
  runGit(workDir, ["config", "user.name", "Workflow Unit"]);
  runGit(workDir, ["config", "user.email", "wf@spec-guard.local"]);
  runGit(workDir, ["remote", "add", "origin", remoteDir]);

  writeFileAt(workDir, "README.md", "# Workflow unit repo\n");
  writeFileAt(workDir, ".github/PULL_REQUEST_TEMPLATE.md", "- **Ticket ID**: `ticket_<id>`\n");
  runGit(workDir, ["add", "."]);
  runGit(workDir, ["commit", "-m", "chore: init main"]);
  runGit(workDir, ["push", "-u", "origin", "main"]);

  runGit(workDir, ["checkout", "-b", "stg"]);
  runGit(workDir, ["push", "-u", "origin", "stg"]);

  return { rootDir, workDir };
}

function createSpyCommandRunner(): {
  readonly runner: CommandRunner;
  readonly calls: { readonly command: string; readonly args: readonly string[] }[];
} {
  const calls: { readonly command: string; readonly args: readonly string[] }[] = [];
  const runner: CommandRunner = {
    async run(command, args, cwd) {
      calls.push({ command, args: [...args] });
      try {
        const execOptions: ExecFileSyncOptionsWithStringEncoding = {
          encoding: "utf8",
          stdio: ["ignore", "pipe", "pipe"],
          ...(cwd !== undefined ? { cwd } : {}),
        };
        const stdout = execFileSync(command, args, execOptions);
        return { exitCode: 0, stdout, stderr: "" };
      } catch (error) {
        const err = error as { status?: number; stdout?: string; stderr?: string };
        return {
          exitCode: err.status ?? 1,
          stdout: err.stdout ?? "",
          stderr: err.stderr ?? String(error),
        };
      }
    },
  };
  return { runner, calls };
}

describe("WorkflowEngine.selectDevModel and validateAgentLaunch", () => {
  it("selects flash by default and deterministically selects pro for HIGH_RISK_CATEGORIES and HIGH_RISK_PATH_PREFIXES", () => {
    const engine = createWorkflowEngine({ vcsAdapter: new InMemoryVcsAdapter() });

    const normal = engine.selectDevModel({
      track: "M",
      touchedPaths: ["src/guard/validator.ts", "docs/specs/dev-flow.md", "docs/agents-note.md"],
    });
    assert.equal(normal.role, "dev");
    assert.equal(normal.model, "flash");
    assert.equal(normal.highRisk, false);
    assert.deepEqual(normal.matchedReasons, []);

    for (const category of HIGH_RISK_CATEGORIES) {
      const res = engine.selectDevModel({
        track: "M",
        highRiskCategories: [category],
      });
      assert.equal(res.model, "pro", `Expected pro for category ${category}`);
      assert.equal(res.highRisk, true);
      assert.ok(res.matchedReasons.length >= 1);
    }

    for (const prefix of HIGH_RISK_PATH_PREFIXES) {
      const samplePath = prefix.endsWith("/") ? `${prefix}plugins/hooks.json` : prefix;
      const res = engine.selectDevModel({
        track: "M",
        touchedPaths: [samplePath],
      });
      assert.equal(res.model, "pro", `Expected pro for path ${samplePath}`);
      assert.equal(res.highRisk, true);
      assert.ok(res.matchedReasons.length >= 1);
    }
  });

  it("enforces role restrictions per track and returns expectedModel", () => {
    const engine = createWorkflowEngine({ vcsAdapter: new InMemoryVcsAdapter() });

    const trackADev = engine.validateAgentLaunch({ role: "dev", track: "A" });
    assert.equal(trackADev.allowed, false);
    assert.ok((trackADev.reason ?? "").length > 0);

    const trackSLead = engine.validateAgentLaunch({ role: "lead", track: "S" });
    assert.equal(trackSLead.allowed, false);
    assert.ok((trackSLead.reason ?? "").length > 0);

    const trackMDevFlash = engine.validateAgentLaunch({
      role: "dev",
      track: "M",
      touchedPaths: ["src/workflow/engine.ts"],
    });
    assert.equal(trackMDevFlash.allowed, true);
    assert.equal(trackMDevFlash.expectedModel, "flash");

    const trackMDevPro = engine.validateAgentLaunch({
      role: "dev",
      track: "M",
      touchedPaths: [".agents/plugins/spec-guard/agents/dev.md"],
    });
    assert.equal(trackMDevPro.allowed, true);
    assert.equal(trackMDevPro.expectedModel, "pro");

    const trackMLead = engine.validateAgentLaunch({ role: "lead", track: "M" });
    assert.equal(trackMLead.allowed, true);
    assert.equal(trackMLead.expectedModel, "pro");

    const trackAReviewer = engine.validateAgentLaunch({
      role: "adversarial-reviewer",
      track: "A",
    });
    assert.equal(trackAReviewer.allowed, true);
    assert.equal(trackAReviewer.expectedModel, "pro");
  });
});

describe("WorkflowEngine.promoteTrack", () => {
  it("allows S->M, M->L, S->L promotions and syncs PR label and 01-business-req.md frontmatter", async () => {
    const repoRoot = createTempDir();
    const vcs = new InMemoryVcsAdapter();
    const engine = createWorkflowEngine({ vcsAdapter: vcs });

    writeFileAt(
      repoRoot,
      "docs/tickets/ticket_21/01-business-req.md",
      [
        "---",
        "ticket_id: ticket_21",
        'title: "promote-demo"',
        "track: S",
        "status: accepted",
        "---",
        "",
        "# Ticket 21",
        "",
      ].join("\n"),
    );

    const pr = await vcs.createPullRequest({
      headBranch: "tickets/21/req",
      baseBranch: "tickets/21/int-promote-demo",
      title: "req",
      body: "req",
      draft: false,
      labels: ["track:S"],
    });

    const smResult = await engine.promoteTrack({
      repoRoot,
      ticketId: 21,
      fromTrack: "S",
      toTrack: "M",
      reason: "Needs public IF contract",
      prNumber: pr.number,
    });
    assert.equal(smResult.fromTrack, "S");
    assert.equal(smResult.toTrack, "M");
    assert.equal(smResult.updatedLabel, STANDARD_LABELS.trackM);
    assert.deepEqual((await vcs.getPullRequest(pr.number)).labels, [STANDARD_LABELS.trackM]);
    assert.match(
      readFileSync(join(repoRoot, "docs/tickets/ticket_21/01-business-req.md"), "utf8"),
      /^track:\s*M\b/m,
    );

    const mlResult = await engine.promoteTrack({
      repoRoot,
      ticketId: 21,
      fromTrack: "M",
      toTrack: "L",
      reason: "Parallel task split needed",
      prNumber: pr.number,
    });
    assert.equal(mlResult.updatedLabel, STANDARD_LABELS.trackL);
    assert.deepEqual((await vcs.getPullRequest(pr.number)).labels, [STANDARD_LABELS.trackL]);
    assert.match(
      readFileSync(join(repoRoot, "docs/tickets/ticket_21/01-business-req.md"), "utf8"),
      /^track:\s*L\b/m,
    );

    writeFileAt(
      repoRoot,
      "docs/tickets/ticket_22/01-business-req.md",
      '---\nticket_id: ticket_22\ntitle: "s-to-l"\ntrack: S\nstatus: accepted\n---\n\n# Ticket 22\n',
    );
    const slResult = await engine.promoteTrack({
      repoRoot,
      ticketId: 22,
      fromTrack: "S",
      toTrack: "L",
      reason: "Large multi-module scope",
    });
    assert.equal(slResult.updatedLabel, STANDARD_LABELS.trackL);
    assert.match(
      readFileSync(join(repoRoot, "docs/tickets/ticket_22/01-business-req.md"), "utf8"),
      /^track:\s*L\b/m,
    );
  });

  it("rejects downgrades, Track A transitions, and missing 01-business-req.md", async () => {
    const repoRoot = createTempDir();
    const engine = createWorkflowEngine({ vcsAdapter: new InMemoryVcsAdapter() });

    writeFileAt(
      repoRoot,
      "docs/tickets/ticket_30/01-business-req.md",
      '---\nticket_id: ticket_30\ntitle: "bad-promo"\ntrack: M\nstatus: accepted\n---\n\n# Ticket 30\n',
    );

    const invalidMoves: readonly (readonly [Track, Track])[] = [
      ["M", "S"],
      ["L", "M"],
      ["L", "S"],
      ["M", "A"],
      ["S", "A"],
      ["A", "M"],
      ["M", "M"],
    ];

    for (const [fromTrack, toTrack] of invalidMoves) {
      await assert.rejects(
        () =>
          engine.promoteTrack({
            repoRoot,
            ticketId: 30,
            fromTrack,
            toTrack,
            reason: "invalid",
          }),
        isNonStubError,
      );
    }

    await assert.rejects(
      () =>
        engine.promoteTrack({
          repoRoot,
          ticketId: 999,
          fromTrack: "S",
          toTrack: "M",
          reason: "missing file",
        }),
      isNonStubError,
    );
  });
});

describe("WorkflowEngine.handleFinalizeFailure", () => {
  it("routes implementation-defect to task_fix-<id> and spec-or-contract-defect to spec-rev<N> with blocked:spec-issue", async () => {
    const engine = createWorkflowEngine({ vcsAdapter: new InMemoryVcsAdapter() });

    const implPlan = await engine.handleFinalizeFailure({
      ticketId: 5,
      cause: "implementation-defect",
      fixIdentifier: 1,
      affectedTaskPrNumbers: [10],
    });
    assert.equal(implPlan.ticketId, 5);
    assert.equal(implPlan.mergeFinalizePr, false);
    assert.equal(implPlan.recommendedWorkKind, "task");
    assert.equal(implPlan.recommendedBranch, "tickets/5/task_fix-1");
    assert.equal(implPlan.labelToAdd, undefined);
    assert.deepEqual(implPlan.invalidateGate1TaskPrNumbers, []);

    const specPlan = await engine.handleFinalizeFailure({
      ticketId: 5,
      cause: "spec-or-contract-defect",
      fixIdentifier: 3,
      affectedTaskPrNumbers: [10, 11],
    });
    assert.equal(specPlan.ticketId, 5);
    assert.equal(specPlan.mergeFinalizePr, false);
    assert.equal(specPlan.recommendedWorkKind, "spec-rev");
    assert.equal(specPlan.recommendedBranch, "tickets/5/spec-rev3");
    assert.equal(specPlan.labelToAdd, STANDARD_LABELS.blockedSpecIssue);
    assert.deepEqual(specPlan.invalidateGate1TaskPrNumbers, [10, 11]);
  });
});

describe("WorkflowEngine.recordReviewRound", () => {
  it("stops at 3 rounds, allows +3 human extension once up to 6, rejects double extension, and approves cleanly", () => {
    const engine = createWorkflowEngine({ vcsAdapter: new InMemoryVcsAdapter() });

    const initial: ReviewRoundState = {
      ticketId: 1,
      gate: "gate1",
      currentRound: 0,
      maxRounds: 3,
      humanExtensionCount: 0,
      status: "open",
      blockerCount: 0,
      majorCount: 0,
    };

    // Immediate approval with 0 blockers/majors
    const approved = engine.recordReviewRound(initial, {
      verdict: "APPROVE",
      blockerCount: 0,
      majorCount: 0,
    });
    assert.equal(approved.currentRound, 1);
    assert.equal(approved.status, "approved");

    // Verdict APPROVE with unresolved blocker/major must NOT mark approved
    const r1 = engine.recordReviewRound(initial, {
      verdict: "APPROVE",
      blockerCount: 0,
      majorCount: 1,
    });
    assert.equal(r1.currentRound, 1);
    assert.equal(r1.status, "open");

    const r2 = engine.recordReviewRound(r1, {
      verdict: "REQUEST CHANGES",
      blockerCount: 1,
      majorCount: 0,
    });
    assert.equal(r2.currentRound, 2);
    assert.equal(r2.status, "open");

    const r3 = engine.recordReviewRound(r2, {
      verdict: "REJECT",
      blockerCount: 1,
      majorCount: 1,
    });
    assert.equal(r3.currentRound, 3);
    assert.equal(r3.status, "needs-human-decision");

    // Grant +3 extension once (max 6)
    const r4 = engine.recordReviewRound(r3, {
      verdict: "REQUEST CHANGES",
      blockerCount: 0,
      majorCount: 1,
      grantHumanExtension: true,
    });
    assert.equal(r4.maxRounds, 6);
    assert.equal(r4.humanExtensionCount, 1);
    assert.equal(r4.currentRound, 4);
    assert.equal(r4.status, "open");

    const r5 = engine.recordReviewRound(r4, {
      verdict: "REQUEST CHANGES",
      blockerCount: 0,
      majorCount: 1,
    });
    assert.equal(r5.currentRound, 5);
    assert.equal(r5.status, "open");

    const r6 = engine.recordReviewRound(r5, {
      verdict: "REQUEST CHANGES",
      blockerCount: 0,
      majorCount: 1,
    });
    assert.equal(r6.currentRound, 6);
    assert.equal(r6.status, "needs-human-decision");

    // Second extension must fail
    assert.throws(
      () =>
        engine.recordReviewRound(r6, {
          verdict: "REQUEST CHANGES",
          blockerCount: 0,
          majorCount: 1,
          grantHumanExtension: true,
        }),
      isNonStubError,
    );
  });
});

describe("WorkflowEngine.evaluateCircuitBreaker", () => {
  it("evaluates >= boundaries for retries by track, review rounds, token budget, cost USD, and 0 fallback", () => {
    const engine = createWorkflowEngine({ vcsAdapter: new InMemoryVcsAdapter() });

    // Unreported token/cost (0) falls back cleanly and continues below retry/round limits
    const baseline = engine.evaluateCircuitBreaker({
      ticketId: 1,
      track: "M",
      retryCount: 0,
      currentGate: "gate1",
      reviewRoundsAtGate: 2,
      extendedByHuman: false,
      tokensUsed: 0,
      estimatedCostUsd: 0,
    });
    assert.equal(baseline.shouldTrip, false);
    assert.equal(baseline.action, "continue");

    // Track-specific maxTaskRetriesByTrack boundaries (A:2, S:3, M:5, L:8)
    for (const track of ["A", "S", "M", "L"] as const) {
      const limit = DEFAULT_CIRCUIT_BREAKER_CONFIG.maxTaskRetriesByTrack[track];
      const below = engine.evaluateCircuitBreaker({
        ticketId: 1,
        track,
        retryCount: limit - 1,
        currentGate: "gate2",
        reviewRoundsAtGate: 0,
        extendedByHuman: false,
        tokensUsed: 0,
        estimatedCostUsd: 0,
      });
      assert.equal(below.shouldTrip, false, `Track ${track} below retry limit should continue`);

      const atLimit = engine.evaluateCircuitBreaker({
        ticketId: 1,
        track,
        retryCount: limit,
        currentGate: "gate2",
        reviewRoundsAtGate: 0,
        extendedByHuman: false,
        tokensUsed: 0,
        estimatedCostUsd: 0,
      });
      assert.equal(atLimit.shouldTrip, true, `Track ${track} at retry limit should trip`);
      assert.equal(atLimit.action, "stop-needs-human-decision");
      assert.equal(atLimit.reason, "max-task-retries");
      assert.equal(atLimit.labelToAdd, STANDARD_LABELS.needsHumanDecision);
    }

    // Review rounds boundary: 3 normal, 6 extended
    assert.equal(
      engine.evaluateCircuitBreaker({
        ticketId: 1,
        track: "M",
        retryCount: 0,
        currentGate: "spec",
        reviewRoundsAtGate: 3,
        extendedByHuman: false,
        tokensUsed: 0,
        estimatedCostUsd: 0,
      }).reason,
      "max-review-rounds",
    );

    assert.equal(
      engine.evaluateCircuitBreaker({
        ticketId: 1,
        track: "M",
        retryCount: 0,
        currentGate: "spec",
        reviewRoundsAtGate: 5,
        extendedByHuman: true,
        tokensUsed: 0,
        estimatedCostUsd: 0,
      }).shouldTrip,
      false,
    );

    assert.equal(
      engine.evaluateCircuitBreaker({
        ticketId: 1,
        track: "M",
        retryCount: 0,
        currentGate: "spec",
        reviewRoundsAtGate: 6,
        extendedByHuman: true,
        tokensUsed: 0,
        estimatedCostUsd: 0,
      }).reason,
      "max-review-rounds",
    );

    // Token budget >= 2_000_000
    assert.equal(
      engine.evaluateCircuitBreaker({
        ticketId: 1,
        track: "M",
        retryCount: 0,
        currentGate: "gate2",
        reviewRoundsAtGate: 0,
        extendedByHuman: false,
        tokensUsed: 1_999_999,
        estimatedCostUsd: 0,
      }).shouldTrip,
      false,
    );
    assert.equal(
      engine.evaluateCircuitBreaker({
        ticketId: 1,
        track: "M",
        retryCount: 0,
        currentGate: "gate2",
        reviewRoundsAtGate: 0,
        extendedByHuman: false,
        tokensUsed: 2_000_000,
        estimatedCostUsd: 0,
      }).reason,
      "max-token-budget",
    );

    // Cost USD >= 15.0
    assert.equal(
      engine.evaluateCircuitBreaker({
        ticketId: 1,
        track: "M",
        retryCount: 0,
        currentGate: "gate2",
        reviewRoundsAtGate: 0,
        extendedByHuman: false,
        tokensUsed: 0,
        estimatedCostUsd: 14.99,
      }).shouldTrip,
      false,
    );
    assert.equal(
      engine.evaluateCircuitBreaker({
        ticketId: 1,
        track: "M",
        retryCount: 0,
        currentGate: "gate2",
        reviewRoundsAtGate: 0,
        extendedByHuman: false,
        tokensUsed: 0,
        estimatedCostUsd: 15.0,
      }).reason,
      "max-cost-usd",
    );
  });
});

describe("WorkflowEngine.openPr and runWorkflowCli", () => {
  it("renders .github/PULL_REQUEST_TEMPLATE.md with ticket_<id>, summaryLines, childPrNumbers, and testSummary", async () => {
    const repoRoot = createTempDir();
    writeFileAt(
      repoRoot,
      ".github/PULL_REQUEST_TEMPLATE.md",
      [
        "## チケット・PR 情報",
        "- **Ticket ID**: `ticket_<id>`",
        "- **PR 種別**: `req` / `spec` / `task` / `finalize` / `stg`",
        "",
        "## 概要・変更内容",
        "- 変更の目的と要点を簡潔に記載してください。",
        "",
        "## 関連リンク",
        "- 要件: `docs/tickets/ticket_<id>/01-business-req.md`",
        "",
        "## 検収・ロールバック観点（`finalize` / `stg` PR 用）",
        "- **子 PR 一覧**: `#...`",
        "- **テスト結果サマリ**: `unit`: ... / `integration`: ...",
        "",
      ].join("\n"),
    );

    const vcs = new InMemoryVcsAdapter();
    const engine = createWorkflowEngine({ vcsAdapter: vcs });

    const pr = await engine.openPr({
      repoRoot,
      ticketId: 14,
      title: "chore(ticket_14): finalize",
      headBranch: "tickets/14/finalize",
      baseBranch: "tickets/14/int-template-check",
      track: "M",
      prKind: "finalize",
      draft: false,
      summaryLines: ["Add unit suite", "Pass integration tests"],
      childPrNumbers: [101, 102],
      testSummary: "unit: 40/40, integration: 3/3",
    });

    assert.deepEqual(pr.labels, ["track:M"]);
    assert.equal(pr.isDraft, false);
    assert.ok(pr.body.includes("ticket_14"));
    assert.equal(pr.body.includes("ticket_<id>"), false);
    assert.ok(pr.body.includes("Add unit suite"));
    assert.ok(pr.body.includes("Pass integration tests"));
    assert.ok(pr.body.includes("#101"));
    assert.ok(pr.body.includes("#102"));
    assert.ok(pr.body.includes("unit: 40/40, integration: 3/3"));
  });

  it("parses workflow CLI subcommands returning 0 on success and non-zero on error or violation", async () => {
    const { workDir: repoRoot } = createTempGitRepo();
    writeFileAt(
      repoRoot,
      "docs/tickets/ticket_1/01-business-req.md",
      '---\nticket_id: ticket_1\ntitle: "cli-test"\ntrack: S\nstatus: accepted\n---\n\n# Req\n',
    );
    runGit(repoRoot, ["add", "."]);
    runGit(repoRoot, ["commit", "-m", "docs: add ticket 1 req"]);
    runGit(repoRoot, ["push", "origin", "stg"]);

    const vcs = new InMemoryVcsAdapter();

    assert.equal(
      await runWorkflowCli(
        ["check-model", "--track", "M", "--risk", "auth", "--paths", "src/a.ts"],
        { vcsAdapter: vcs },
      ),
      0,
    );

    assert.equal(
      await runWorkflowCli(
        [
          "check-breaker",
          "--ticket",
          "1",
          "--track",
          "M",
          "--retries",
          "1",
          "--gate",
          "gate1",
          "--rounds",
          "1",
          "--tokens",
          "0",
          "--cost",
          "0",
        ],
        { vcsAdapter: vcs },
      ),
      0,
    );

    assert.equal(
      await runWorkflowCli(
        ["finalize-fail", "--ticket", "1", "--cause", "implementation-defect", "--fix", "1"],
        { vcsAdapter: vcs },
      ),
      0,
    );

    assert.equal(
      await runWorkflowCli(
        [
          "pr",
          "--repo",
          repoRoot,
          "--ticket",
          "1",
          "--kind",
          "task",
          "--head",
          "tickets/1/task_1",
          "--base",
          "tickets/1/int-cli-test",
          "--title",
          "feat(ticket_1): task 1",
          "--track",
          "S",
          "--draft",
        ],
        { vcsAdapter: vcs },
      ),
      0,
    );

    assert.equal(
      await runWorkflowCli(
        [
          "promote",
          "--repo",
          repoRoot,
          "--ticket",
          "1",
          "--from",
          "S",
          "--to",
          "M",
          "--reason",
          "Needs IF",
        ],
        { vcsAdapter: vcs },
      ),
      0,
    );

    assert.equal(
      await runWorkflowCli(
        ["merge", "--pr", "10", "--head", "tickets/1/task_1", "--base", "tickets/1/int-cli-test"],
        { vcsAdapter: vcs },
      ),
      0,
    );

    assert.equal(
      await runWorkflowCli(
        ["preflight", "--repo", repoRoot, "--head", "stg", "--base", "main", "--no-checks"],
        { vcsAdapter: vcs },
      ),
      0,
    );

    // Error / unknown / violation subcommands must return non-zero
    assert.notEqual(await runWorkflowCli([], { vcsAdapter: vcs }), 0);
    assert.notEqual(await runWorkflowCli(["unknown-subcmd"], { vcsAdapter: vcs }), 0);
    assert.notEqual(await runWorkflowCli(["check-model"], { vcsAdapter: vcs }), 0);
    assert.notEqual(
      await runWorkflowCli(
        [
          "branch",
          "--repo",
          repoRoot,
          "--ticket",
          "1",
          "--title",
          "cli-test",
          "--track",
          "A",
          "--kind",
          "task",
          "--task",
          "1",
          "--role",
          "dev",
        ],
        { vcsAdapter: vcs },
      ),
      0,
    );

    // preflight on a non-Git directory MUST fail closed (non-zero)
    const nonGitDir = createTempDir();
    assert.notEqual(
      await runWorkflowCli(
        ["preflight", "--repo", nonGitDir, "--head", "stg", "--base", "main", "--no-checks"],
        { vcsAdapter: vcs },
      ),
      0,
    );
  });
});

describe("WorkflowEngine.initTicket, startBranch, syncBranch, mergePr, preflight, and dependencies", () => {
  it("initializes tickets from stg, validates slugs and high-risk Track S restrictions, and emits ticket:initialized", async () => {
    const { workDir } = createTempGitRepo();
    const events: WorkflowEvent[] = [];
    const { runner, calls } = createSpyCommandRunner();
    const engine = createWorkflowEngine({
      vcsAdapter: new InMemoryVcsAdapter(),
      commandRunner: runner,
      onEvent: (e) => events.push(e),
    });

    for (const badSlug of ["req", "spec", "finalize", "spec-rev1", "task_1", "BadCase"]) {
      await assert.rejects(
        () =>
          engine.initTicket({
            repoRoot: workDir,
            ticketId: 10,
            titleSlug: badSlug,
            track: "M",
          }),
        isNonStubError,
      );
    }

    await assert.rejects(
      () =>
        engine.initTicket({
          repoRoot: workDir,
          ticketId: 10,
          titleSlug: "auth-fix",
          track: "S",
          highRiskCategories: ["auth"],
        }),
      isNonStubError,
    );

    await assert.rejects(
      () =>
        engine.initTicket({
          repoRoot: workDir,
          ticketId: 10,
          titleSlug: "workflow-fix",
          track: "S",
          changedPaths: [".github/workflows/ticket-guard.yml"],
        }),
      isNonStubError,
    );

    const res = await engine.initTicket({
      repoRoot: workDir,
      ticketId: 10,
      titleSlug: "auth-guard",
      track: "M",
      highRiskCategories: ["auth"],
    });
    assert.equal(res.ticketId, 10);
    assert.equal(res.titleSlug, "auth-guard");
    assert.equal(res.track, "M");
    assert.equal(res.baseBranch, "stg");
    assert.equal(res.intBranch, "tickets/10/int-auth-guard");
    assert.equal(
      runGit(workDir, ["rev-parse", "--abbrev-ref", "HEAD"]),
      "tickets/10/int-auth-guard",
    );
    assert.ok(calls.some((c) => c.command === "git"));
    assert.ok(
      events.some(
        (e) =>
          e.type === "ticket:initialized" &&
          e.ticketId === 10 &&
          e.intBranch === "tickets/10/int-auth-guard",
      ),
    );
  });

  it("creates valid work branches via startBranch, rejects Track/Role violations, and emits branch:created", async () => {
    const { workDir } = createTempGitRepo();
    const events: WorkflowEvent[] = [];
    const { runner } = createSpyCommandRunner();
    const engine = createWorkflowEngine({
      vcsAdapter: new InMemoryVcsAdapter(),
      commandRunner: runner,
      onEvent: (e) => events.push(e),
    });

    await engine.initTicket({
      repoRoot: workDir,
      ticketId: 10,
      titleSlug: "auth-guard",
      track: "M",
    });

    await assert.rejects(
      () =>
        engine.startBranch({
          repoRoot: workDir,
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
          repoRoot: workDir,
          ticketId: 10,
          titleSlug: "auth-guard",
          track: "S",
          workKind: "spec",
        }),
      isNonStubError,
    );
    await assert.rejects(
      () =>
        engine.startBranch({
          repoRoot: workDir,
          ticketId: 10,
          titleSlug: "auth-guard",
          track: "S",
          workKind: "spec-rev",
          revision: 1,
        }),
      isNonStubError,
    );
    await assert.rejects(
      () =>
        engine.startBranch({
          repoRoot: workDir,
          ticketId: 10,
          titleSlug: "auth-guard",
          track: "S",
          workKind: "task",
          taskId: "1",
          agentRole: "lead",
        }),
      isNonStubError,
    );
    await assert.rejects(
      () =>
        engine.startBranch({
          repoRoot: workDir,
          ticketId: 10,
          titleSlug: "auth-guard",
          track: "A",
          workKind: "spec",
          agentRole: "dev",
        }),
      isNonStubError,
    );

    const specBranch = await engine.startBranch({
      repoRoot: workDir,
      ticketId: 10,
      titleSlug: "auth-guard",
      track: "M",
      workKind: "spec",
      agentRole: "lead",
    });
    assert.equal(specBranch.branchName, "tickets/10/spec");
    assert.equal(specBranch.baseBranch, "tickets/10/int-auth-guard");

    const taskBranch = await engine.startBranch({
      repoRoot: workDir,
      ticketId: 10,
      titleSlug: "auth-guard",
      track: "M",
      workKind: "task",
      taskId: "1",
      agentRole: "dev",
    });
    assert.equal(taskBranch.branchName, "tickets/10/task_1");

    const specRevBranch = await engine.startBranch({
      repoRoot: workDir,
      ticketId: 10,
      titleSlug: "auth-guard",
      track: "M",
      workKind: "spec-rev",
      revision: 2,
      agentRole: "lead",
    });
    assert.equal(specRevBranch.branchName, "tickets/10/spec-rev2");
    assert.ok(
      events.some((e) => e.type === "branch:created" && e.branchName === "tickets/10/task_1"),
    );
  });

  it("syncs branches via rebase and distinguishes clean rebase vs protected vs non-protected conflicts", async () => {
    const { workDir } = createTempGitRepo();
    const events: WorkflowEvent[] = [];
    const engine = createWorkflowEngine({
      vcsAdapter: new InMemoryVcsAdapter(),
      onEvent: (e) => events.push(e),
    });

    const init = await engine.initTicket({
      repoRoot: workDir,
      ticketId: 12,
      titleSlug: "sync-test",
      track: "M",
    });
    runGit(workDir, ["push", "-u", "origin", init.intBranch]);

    // 1. Clean rebase: int-* touches file A, task_1 touches file B
    const task1 = await engine.startBranch({
      repoRoot: workDir,
      ticketId: 12,
      titleSlug: "sync-test",
      track: "M",
      workKind: "task",
      taskId: "1",
    });
    writeFileAt(workDir, "src/task1.ts", "export const t1 = 1;\n");
    runGit(workDir, ["add", "."]);
    runGit(workDir, ["commit", "-m", "feat: task 1"]);

    runGit(workDir, ["checkout", init.intBranch]);
    writeFileAt(workDir, "src/int-only.ts", "export const intOnly = 1;\n");
    runGit(workDir, ["add", "."]);
    runGit(workDir, ["commit", "-m", "chore: advance int"]);
    runGit(workDir, ["push", "origin", init.intBranch]);

    runGit(workDir, ["checkout", task1.branchName]);
    const cleanSync = await engine.syncBranch({
      repoRoot: workDir,
      ticketId: 12,
      titleSlug: "sync-test",
      branchName: task1.branchName,
    });
    assert.equal(cleanSync.rebased, true);
    assert.equal(cleanSync.hasConflict, false);
    assert.deepEqual(cleanSync.conflictedFiles, []);
    assert.equal(cleanSync.needsLeadEscalation, false);
    assert.ok(events.some((e) => e.type === "branch:synced" && e.rebased === true));

    // 2. Non-protected conflict -> hasConflict: true, needsLeadEscalation: false
    const task2 = await engine.startBranch({
      repoRoot: workDir,
      ticketId: 12,
      titleSlug: "sync-test",
      track: "M",
      workKind: "task",
      taskId: "2",
    });
    writeFileAt(workDir, "src/shared.ts", "export const v = 'task2';\n");
    runGit(workDir, ["add", "."]);
    runGit(workDir, ["commit", "-m", "feat: task2 shared"]);

    runGit(workDir, ["checkout", init.intBranch]);
    writeFileAt(workDir, "src/shared.ts", "export const v = 'int';\n");
    runGit(workDir, ["add", "."]);
    runGit(workDir, ["commit", "-m", "chore: int shared"]);
    runGit(workDir, ["push", "origin", init.intBranch]);

    runGit(workDir, ["checkout", task2.branchName]);
    const normalConflict = await engine.syncBranch({
      repoRoot: workDir,
      ticketId: 12,
      titleSlug: "sync-test",
      branchName: task2.branchName,
    });
    assert.equal(normalConflict.rebased, false);
    assert.equal(normalConflict.hasConflict, true);
    assert.ok(normalConflict.conflictedFiles.includes("src/shared.ts"));
    assert.equal(normalConflict.needsLeadEscalation, false);

    // 3. Protected conflict on docs/specs/ -> needsLeadEscalation: true
    runGit(workDir, ["checkout", init.intBranch]);
    const task3 = await engine.startBranch({
      repoRoot: workDir,
      ticketId: 12,
      titleSlug: "sync-test",
      track: "M",
      workKind: "task",
      taskId: "3",
    });
    writeFileAt(workDir, "docs/specs/workflow-automation.md", "# Task 3 edit\n");
    runGit(workDir, ["add", "."]);
    runGit(workDir, ["commit", "-m", "docs: task3 spec edit"]);

    runGit(workDir, ["checkout", init.intBranch]);
    writeFileAt(workDir, "docs/specs/workflow-automation.md", "# Spec rev edit\n");
    runGit(workDir, ["add", "."]);
    runGit(workDir, ["commit", "-m", "docs: spec rev"]);
    runGit(workDir, ["push", "origin", init.intBranch]);

    runGit(workDir, ["checkout", task3.branchName]);
    const protectedConflict = await engine.syncBranch({
      repoRoot: workDir,
      ticketId: 12,
      titleSlug: "sync-test",
      branchName: task3.branchName,
      protectedConflictPrefixes: ["src/contracts/", "docs/specs/"],
    });
    assert.equal(protectedConflict.rebased, false);
    assert.equal(protectedConflict.hasConflict, true);
    assert.ok(protectedConflict.conflictedFiles.includes("docs/specs/workflow-automation.md"));
    assert.equal(protectedConflict.needsLeadEscalation, true);
  });

  it("auto-selects squash vs merge strategy in mergePr and emits pr:merged", async () => {
    const vcs = new InMemoryVcsAdapter();
    const events: WorkflowEvent[] = [];
    const engine = createWorkflowEngine({ vcsAdapter: vcs, onEvent: (e) => events.push(e) });

    const workPr = await vcs.createPullRequest({
      headBranch: "tickets/1/task_1",
      baseBranch: "tickets/1/int-demo",
      title: "task 1",
      body: "body",
      draft: false,
      labels: ["track:M"],
    });
    const workMerged = await engine.mergePr({
      prNumber: workPr.number,
      headBranch: workPr.headBranch,
      baseBranch: workPr.baseBranch,
    });
    assert.equal(workMerged.method, "squash");
    assert.equal(workMerged.deletedHeadBranch, true);

    const stgPr = await vcs.createPullRequest({
      headBranch: "tickets/1/int-demo",
      baseBranch: "stg",
      title: "int to stg",
      body: "body",
      draft: false,
      labels: ["track:M"],
    });
    const stgMerged = await engine.mergePr({
      prNumber: stgPr.number,
      headBranch: stgPr.headBranch,
      baseBranch: stgPr.baseBranch,
    });
    assert.equal(stgMerged.method, "squash");
    assert.equal(stgMerged.deletedHeadBranch, true);

    const releasePr = await vcs.createPullRequest({
      headBranch: "stg",
      baseBranch: "main",
      title: "release",
      body: "body",
      draft: false,
      labels: [],
    });
    const releaseMerged = await engine.mergePr({
      prNumber: releasePr.number,
      headBranch: "stg",
      baseBranch: "main",
    });
    assert.equal(releaseMerged.method, "merge");
    assert.equal(releaseMerged.deletedHeadBranch, false);
    assert.equal(events.filter((e) => e.type === "pr:merged").length, 3);
  });

  it("runs preflight with injected guardValidator and real Git repo, reporting stubs and broken links and failing closed on non-Git dirs", async () => {
    const { workDir } = createTempGitRepo();
    let validatorCalled = false;
    const mockValidator: TicketGuardValidator = {
      getPolicy(phase, track) {
        return PHASE_GATE_MATRIX[track][phase];
      },
      async validate(input) {
        validatorCalled = true;
        return {
          ok: true,
          phase: "stg-to-main",
          changedFiles: [],
          violations: [],
          summary: `validated ${input.headRef}->${input.baseRef}`,
        };
      },
    };

    const injectedEngine = createWorkflowEngine({
      vcsAdapter: new InMemoryVcsAdapter(),
      guardValidator: mockValidator,
    });
    const cleanRes = await injectedEngine.preflight({
      repoRoot: workDir,
      headBranch: "stg",
      baseBranch: "main",
      labels: [],
      isDraft: false,
      runChecks: false,
    });
    assert.equal(validatorCalled, true);
    assert.equal(cleanRes.ok, true);
    assert.equal(cleanRes.guardResult.ok, true);
    assert.deepEqual(cleanRes.remainingStubs, []);
    assert.equal(cleanRes.brokenMarkdownLinksCount, 0);

    // Real preflight detecting leftover stub and broken markdown link
    writeFileAt(workDir, "src/todo.ts", "// @spec-guard-stub:ticket_15\nexport const todo = 1;\n");
    writeFileAt(workDir, "docs/specs/broken.md", "# Broken\n[bad](./missing.md)\n");
    writeFileAt(
      workDir,
      "docs/tickets/ticket_15/01-business-req.md",
      '---\nticket_id: ticket_15\ntitle: "pf"\ntrack: M\nstatus: accepted\n---\n\n# Req\n',
    );
    writeFileAt(
      workDir,
      "docs/tickets/ticket_15/99-acceptance.md",
      "---\nticket_id: ticket_15\ntrack: M\nverdict: accepted\n---\n\n# Acc\n",
    );
    runGit(workDir, ["checkout", "-b", "tickets/15/int-pf"]);
    runGit(workDir, ["add", "."]);
    runGit(workDir, ["commit", "-m", "setup int"]);
    runGit(workDir, ["push", "-u", "origin", "tickets/15/int-pf"]);
    runGit(workDir, ["checkout", "-b", "tickets/15/finalize"]);

    const realEngine = createWorkflowEngine({ vcsAdapter: new InMemoryVcsAdapter() });
    const failRes = await realEngine.preflight({
      repoRoot: workDir,
      headBranch: "tickets/15/finalize",
      baseBranch: "tickets/15/int-pf",
      labels: ["track:M"],
      isDraft: false,
      runChecks: false,
    });
    assert.equal(failRes.ok, false);
    assert.equal(failRes.guardResult.ok, false);
    assert.equal(failRes.remainingStubs.length, 1);
    assert.ok(failRes.brokenMarkdownLinksCount >= 1);

    // Non-Git dir must fail closed (either rejects with non-stub error or returns ok: false)
    const nonGitDir = createTempDir();
    let failedClosed = false;
    try {
      const res = await realEngine.preflight({
        repoRoot: nonGitDir,
        headBranch: "stg",
        baseBranch: "main",
        labels: [],
        isDraft: false,
        runChecks: false,
      });
      failedClosed = !res.ok;
    } catch (error) {
      failedClosed = isNonStubError(error);
    }
    assert.equal(failedClosed, true);
  });
});
