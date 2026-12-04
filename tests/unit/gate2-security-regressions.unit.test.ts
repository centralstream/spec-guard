import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { afterEach, describe, it } from "node:test";
import type { WorkKind } from "../../src/contracts/types.ts";
import type {
  MergePullRequestResult,
  PullRequestInfo,
  VcsAdapter,
} from "../../src/contracts/vcs-adapter.ts";
import { GuardCliArgumentError, parseGuardCliArgs } from "../../src/guard/cli.ts";
import { createPreToolUseHookEvaluator } from "../../src/hooks/pre-tool-use.ts";
import { runWorkflowCli } from "../../src/workflow/cli.ts";
import { createWorkflowEngine } from "../../src/workflow/engine.ts";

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
  const dir = mkdtempSync(join(tmpdir(), "spec-guard-gate2-reg-"));
  createdTempDirs.push(dir);
  return dir;
}

function writeFileAt(rootDir: string, relPath: string, content: string): void {
  const fullPath = join(rootDir, relPath);
  mkdirSync(dirname(fullPath), { recursive: true });
  writeFileSync(fullPath, content, "utf8");
}

function runGit(cwd: string, args: readonly string[]): string {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}

function createNoopVcsAdapter(): VcsAdapter {
  const dummyPr: PullRequestInfo = {
    number: 1,
    url: "https://mock.vcs/pr/1",
    title: "dummy",
    body: "dummy",
    headBranch: "tickets/1/task_1",
    baseBranch: "tickets/1/int-demo",
    state: "open",
    isDraft: false,
    labels: ["track:M"],
  };
  const dummyMerge: MergePullRequestResult = {
    merged: true,
    method: "squash",
    deletedHeadBranch: true,
  };
  return {
    providerName: "noop-reg",
    async createPullRequest() {
      return dummyPr;
    },
    async mergePullRequest() {
      return dummyMerge;
    },
    async getPullRequest() {
      return dummyPr;
    },
    async listPullRequests() {
      return [];
    },
    async addLabels() {
      return [];
    },
    async removeLabel() {},
    async markPullRequestReady() {
      return dummyPr;
    },
    async postComment() {
      return { commentId: "c1" };
    },
    async deleteBranch() {},
  };
}

describe("Gate 2 security and validation regressions (B-1, M-1, m-1, m-2, m-3)", () => {
  it("B-1: blocks wrapper-prefixed shells, combined short flags (-ec/-xc), '--' separator, and eval variants", async () => {
    const evaluator = createPreToolUseHookEvaluator();

    const deniedCommands = [
      'env sh -c "git push origin main"',
      'env -i PATH=/usr/bin VAR=1 sh -c "git push origin main"',
      'command bash -c "git push origin stg"',
      'sh -ec "git push origin main"',
      'bash -xc "git push origin main"',
      'sh -c -- "git push origin main"',
      'eval "git push origin main"',
      'eval "$CMD"',
      "eval $CMD",
    ];

    for (const cmd of deniedCommands) {
      const res = await evaluator.evaluate(
        {
          hookEventName: "PreToolUse",
          cwd: "/tmp/nonexistent-work",
          toolCall: { id: "b1", name: "run_command", args: { CommandLine: cmd } },
        },
        {
          track: "M",
          currentBranch: "tickets/1/task_1",
          upstreamBranch: "origin/tickets/1/task_1",
        },
      );
      assert.equal(res.decision, "deny", `Expected deny for "${cmd}"`);
    }

    for (const safeCmd of ['eval "echo ok"', "env VAR=1 git status -sb"]) {
      const res = await evaluator.evaluate(
        {
          hookEventName: "PreToolUse",
          cwd: "/tmp/nonexistent-work",
          toolCall: { id: "b1-ok", name: "run_command", args: { CommandLine: safeCmd } },
        },
        {
          track: "M",
          currentBranch: "tickets/1/task_1",
          upstreamBranch: "origin/tickets/1/task_1",
        },
      );
      assert.equal(res.decision, "allow", `Expected allow for "${safeCmd}"`);
    }
  });

  it("M-1: rejects invalid --risk, --kind, --gate, --method, and negative numeric workflow CLI arguments with exit code 2", async () => {
    const vcs = createNoopVcsAdapter();
    const invalidInvocations: readonly (readonly string[])[] = [
      ["init", "--ticket", "1", "--title", "demo", "--track", "S", "--risk", "authh"],
      ["check-model", "--track", "M", "--risk", "authh"],
      ["branch", "--ticket", "1", "--title", "demo", "--track", "M", "--kind", "bogus"],
      [
        "pr",
        "--kind",
        "bogus",
        "--head",
        "tickets/1/task_1",
        "--base",
        "tickets/1/int-demo",
        "--title",
        "t",
        "--track",
        "M",
      ],
      [
        "check-breaker",
        "--ticket",
        "1",
        "--track",
        "M",
        "--retries",
        "0",
        "--gate",
        "bogus",
        "--rounds",
        "0",
        "--tokens",
        "0",
        "--cost",
        "0",
      ],
      [
        "merge",
        "--pr",
        "1",
        "--head",
        "tickets/1/task_1",
        "--base",
        "tickets/1/int-demo",
        "--method",
        "rebase",
      ],
      ["init", "--ticket", "-1", "--title", "demo", "--track", "M"],
      [
        "check-breaker",
        "--ticket",
        "1",
        "--track",
        "M",
        "--retries",
        "-1",
        "--gate",
        "gate1",
        "--rounds",
        "0",
        "--tokens",
        "0",
        "--cost",
        "0",
      ],
      [
        "check-breaker",
        "--ticket",
        "1",
        "--track",
        "M",
        "--retries",
        "0",
        "--gate",
        "gate1",
        "--rounds",
        "-1",
        "--tokens",
        "0",
        "--cost",
        "0",
      ],
      [
        "check-breaker",
        "--ticket",
        "1",
        "--track",
        "M",
        "--retries",
        "0",
        "--gate",
        "gate1",
        "--rounds",
        "0",
        "--tokens",
        "-5",
        "--cost",
        "0",
      ],
      [
        "check-breaker",
        "--ticket",
        "1",
        "--track",
        "M",
        "--retries",
        "0",
        "--gate",
        "gate1",
        "--rounds",
        "0",
        "--tokens",
        "0",
        "--cost",
        "-0.1",
      ],
    ];

    for (const argv of invalidInvocations) {
      const code = await runWorkflowCli(argv, { vcsAdapter: vcs });
      assert.equal(code, 2, `Expected exit 2 for: ${argv.join(" ")}`);
    }

    const engine = createWorkflowEngine({ vcsAdapter: vcs });
    await assert.rejects(
      () =>
        engine.startBranch({
          repoRoot: "/tmp/unused",
          ticketId: 1,
          titleSlug: "demo",
          track: "M",
          workKind: "bogus" as WorkKind,
        }),
      /Unsupported workKind/,
    );
  });

  it("m-1: isolates preflight mode from CI environment variable fallbacks", () => {
    const poisonedEnv: NodeJS.ProcessEnv = {
      HEAD_REF: "tickets/99/spec",
      GITHUB_HEAD_REF: "tickets/99/spec",
      BASE_REF: "tickets/99/int-env",
      GITHUB_BASE_REF: "tickets/99/int-env",
      GITHUB_WORKSPACE: "/env/workspace",
    };

    assert.throws(() => parseGuardCliArgs(["--preflight"], poisonedEnv), GuardCliArgumentError);

    const parsed = parseGuardCliArgs(
      ["--preflight", "--head", "tickets/1/spec", "--base", "tickets/1/int-demo"],
      poisonedEnv,
    );
    assert.equal(parsed.source, "preflight");
    assert.equal(parsed.headRef, "tickets/1/spec");
    assert.equal(parsed.baseRef, "tickets/1/int-demo");
    assert.equal(parsed.repoRoot, process.cwd());
  });

  it("m-2: resolves git -C <dir> relative to input.cwd for implicit push and fails closed on --git-dir / --work-tree", async () => {
    const baseDir = createTempDir();
    const workRepo = join(baseDir, "work-repo");
    const protectedRepo = join(baseDir, "protected-repo");

    for (const [repo, branch] of [
      [workRepo, "tickets/1/task_1"],
      [protectedRepo, "stg"],
    ] as const) {
      mkdirSync(repo, { recursive: true });
      runGit(repo, ["init", "--initial-branch=main"]);
      runGit(repo, ["config", "user.name", "Hook Reg"]);
      runGit(repo, ["config", "user.email", "hook@spec-guard.local"]);
      writeFileAt(repo, "README.md", "# Repo\n");
      runGit(repo, ["add", "."]);
      runGit(repo, ["commit", "-m", "init"]);
      runGit(repo, ["checkout", "-b", branch]);
    }

    const evaluator = createPreToolUseHookEvaluator();
    const relProtected = relative(workRepo, protectedRepo);

    // git -C <workRepo> push on non-protected branch IS allowed (with non-protected upstream)
    const allowWorkRes = await evaluator.evaluate({
      hookEventName: "PreToolUse",
      cwd: protectedRepo,
      toolCall: {
        id: "m2-allow",
        name: "run_command",
        args: { CommandLine: `git -C ${workRepo} push` },
      },
    });
    assert.equal(allowWorkRes.decision, "allow");

    for (const cmd of [
      `git -C ${protectedRepo} push`,
      `git -C ${relProtected} push`,
      `git -C ${protectedRepo} push origin`,
      `git -C ${protectedRepo} push origin HEAD`,
      `git --git-dir=${workRepo}/.git push origin tickets/1/task_1`,
      `git --work-tree=${workRepo} push origin tickets/1/task_1`,
    ]) {
      const res = await evaluator.evaluate({
        hookEventName: "PreToolUse",
        cwd: workRepo,
        toolCall: { id: "m2", name: "run_command", args: { CommandLine: cmd } },
      });
      assert.equal(res.decision, "deny", `Expected deny for "${cmd}"`);
    }
  });

  it("m-3: detects non-ASCII UTF-8 protected conflict paths without octal escaping in syncBranch", async () => {
    const rootDir = createTempDir();
    const remoteDir = join(rootDir, "remote.git");
    const workDir = join(rootDir, "work");

    mkdirSync(remoteDir, { recursive: true });
    runGit(remoteDir, ["init", "--bare", "--initial-branch=main"]);

    mkdirSync(workDir, { recursive: true });
    runGit(workDir, ["init", "--initial-branch=main"]);
    runGit(workDir, ["config", "user.name", "Sync UTF8"]);
    runGit(workDir, ["config", "user.email", "sync@spec-guard.local"]);
    runGit(workDir, ["remote", "add", "origin", remoteDir]);
    writeFileAt(workDir, "README.md", "# Init\n");
    runGit(workDir, ["add", "."]);
    runGit(workDir, ["commit", "-m", "init"]);
    runGit(workDir, ["push", "-u", "origin", "main"]);
    runGit(workDir, ["checkout", "-b", "stg"]);
    runGit(workDir, ["push", "-u", "origin", "stg"]);

    const engine = createWorkflowEngine({ vcsAdapter: createNoopVcsAdapter() });
    const init = await engine.initTicket({
      repoRoot: workDir,
      ticketId: 33,
      titleSlug: "utf8-conflict",
      track: "M",
    });
    runGit(workDir, ["push", "-u", "origin", init.intBranch]);

    const task = await engine.startBranch({
      repoRoot: workDir,
      ticketId: 33,
      titleSlug: "utf8-conflict",
      track: "M",
      workKind: "task",
      taskId: "1",
    });
    writeFileAt(workDir, "docs/specs/日本語仕様.md", "# Task edit\n");
    runGit(workDir, ["add", "."]);
    runGit(workDir, ["commit", "-m", "task utf8 spec edit"]);

    runGit(workDir, ["checkout", init.intBranch]);
    writeFileAt(workDir, "docs/specs/日本語仕様.md", "# Int edit\n");
    runGit(workDir, ["add", "."]);
    runGit(workDir, ["commit", "-m", "int utf8 spec edit"]);
    runGit(workDir, ["push", "origin", init.intBranch]);

    runGit(workDir, ["checkout", task.branchName]);
    const syncRes = await engine.syncBranch({
      repoRoot: workDir,
      ticketId: 33,
      titleSlug: "utf8-conflict",
      branchName: task.branchName,
    });
    assert.equal(syncRes.hasConflict, true);
    assert.ok(
      syncRes.conflictedFiles.includes("docs/specs/日本語仕様.md"),
      `Expected unescaped UTF-8 path in conflictedFiles, got: ${JSON.stringify(syncRes.conflictedFiles)}`,
    );
    assert.equal(syncRes.needsLeadEscalation, true);
  });
});
