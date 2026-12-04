import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { afterEach, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import type { PreToolUseHookInput } from "../../src/contracts/hook.ts";
import {
  createPreToolUseHookEvaluator,
  handlePreToolUseStdin,
} from "../../src/hooks/pre-tool-use.ts";

const HOOK_SCRIPT_PATH = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "../../src/hooks/pre-tool-use.ts",
);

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
  const dir = mkdtempSync(join(tmpdir(), "spec-guard-unit-hk-"));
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

function makeInput(
  toolName: string,
  args: Readonly<Record<string, unknown>>,
  cwd = "/tmp/fake-repo",
): PreToolUseHookInput {
  return {
    hookEventName: "PreToolUse",
    cwd,
    toolCall: {
      id: "call-1",
      name: toolName,
      args,
    },
  };
}

describe("PreToolUseHookEvaluator subagent track guards", () => {
  it("blocks dev on Track A across all invoke_subagent and define_subagent key variations", async () => {
    const evaluator = createPreToolUseHookEvaluator();
    const invokeKeys = [
      "AgentName",
      "agentName",
      "TypeName",
      "typeName",
      "name",
      "subagent",
      "role",
    ];
    for (const key of invokeKeys) {
      const res = await evaluator.evaluate(makeInput("invoke_subagent", { [key]: "dev" }), {
        track: "A",
        currentBranch: "tickets/1/spec",
      });
      assert.equal(res.decision, "deny", `Expected deny for invoke_subagent.${key}`);
      assert.equal(res.ruleId, "track-a-forbids-dev");
    }

    const defineKeys = ["Name", "name", "AgentName", "agentName"];
    for (const key of defineKeys) {
      const res = await evaluator.evaluate(makeInput("define_subagent", { [key]: "dev" }), {
        track: "A",
        currentBranch: "tickets/1/spec",
      });
      assert.equal(res.decision, "deny", `Expected deny for define_subagent.${key}`);
      assert.equal(res.ruleId, "track-a-forbids-dev");
    }

    const allowLead = await evaluator.evaluate(
      makeInput("invoke_subagent", { agentName: "lead" }),
      { track: "A", currentBranch: "tickets/1/spec" },
    );
    assert.equal(allowLead.decision, "allow");
  });

  it("blocks lead on Track S across all invoke_subagent and define_subagent key variations", async () => {
    const evaluator = createPreToolUseHookEvaluator();
    const invokeKeys = [
      "AgentName",
      "agentName",
      "TypeName",
      "typeName",
      "name",
      "subagent",
      "role",
    ];
    for (const key of invokeKeys) {
      const res = await evaluator.evaluate(makeInput("invoke_subagent", { [key]: "lead" }), {
        track: "S",
        currentBranch: "tickets/2/task_1",
      });
      assert.equal(res.decision, "deny", `Expected deny for invoke_subagent.${key}`);
      assert.equal(res.ruleId, "track-s-forbids-lead");
    }

    const defineKeys = ["Name", "name", "AgentName", "agentName"];
    for (const key of defineKeys) {
      const res = await evaluator.evaluate(makeInput("define_subagent", { [key]: "lead" }), {
        track: "S",
        currentBranch: "tickets/2/task_1",
      });
      assert.equal(res.decision, "deny", `Expected deny for define_subagent.${key}`);
      assert.equal(res.ruleId, "track-s-forbids-lead");
    }

    const allowDev = await evaluator.evaluate(makeInput("invoke_subagent", { agentName: "dev" }), {
      track: "S",
      currentBranch: "tickets/2/task_1",
    });
    assert.equal(allowDev.decision, "allow");
  });

  it("allows both dev and lead on Track M and allows subagents on non-ticket branches", async () => {
    const evaluator = createPreToolUseHookEvaluator();

    assert.equal(
      (
        await evaluator.evaluate(makeInput("invoke_subagent", { agentName: "dev" }), {
          track: "M",
          currentBranch: "tickets/3/task_1",
        })
      ).decision,
      "allow",
    );
    assert.equal(
      (
        await evaluator.evaluate(makeInput("invoke_subagent", { agentName: "lead" }), {
          track: "M",
          currentBranch: "tickets/3/spec",
        })
      ).decision,
      "allow",
    );

    // Non-ticket branch (`stg` / `main`) -> allow subagents to prevent false blocking
    for (const branch of ["stg", "main"]) {
      assert.equal(
        (
          await evaluator.evaluate(makeInput("invoke_subagent", { agentName: "dev" }), {
            currentBranch: branch,
          })
        ).decision,
        "allow",
      );
      assert.equal(
        (
          await evaluator.evaluate(makeInput("invoke_subagent", { TypeName: "lead" }), {
            currentBranch: branch,
          })
        ).decision,
        "allow",
      );
    }
  });
});

describe("PreToolUseHookEvaluator run_command git push Fail-Closed guards", () => {
  it("denies protected branch git push variants across CommandLine, commandLine, and command keys", async () => {
    const evaluator = createPreToolUseHookEvaluator();
    const cmdKeys = ["CommandLine", "commandLine", "command"];

    const directProtectedPushCommands = [
      "git push origin main",
      "git push origin stg",
      "git push origin tickets/1/int-foo",
      "git push origin HEAD:stg",
      "git push origin HEAD:refs/heads/main",
      "git push origin +HEAD:stg",
      "git push origin +stg",
      "git push origin +HEAD:refs/heads/main",
      "git push origin +tickets/1/int-foo",
      "git push origin tickets/1/task_1:tickets/1/int-foo",
      "git push origin :main",
      "git push origin --delete stg",
      "git push -d origin main",
      "git -C /tmp/repo push origin stg",
      "git push --force-with-lease origin stg",
    ];

    for (const cmd of directProtectedPushCommands) {
      for (const key of cmdKeys) {
        const res = await evaluator.evaluate(makeInput("run_command", { [key]: cmd }), {
          track: "M",
          currentBranch: "tickets/1/task_1",
          upstreamBranch: "origin/tickets/1/task_1",
        });
        assert.equal(res.decision, "deny", `Expected deny for ${key}="${cmd}"`);
        assert.equal(res.ruleId, "protected-branch-push-denied");
      }
    }

    const ambiguousOrCompoundCommands = [
      "git push origin --all",
      "git push --all origin",
      "git push origin --mirror",
      "git push --mirror origin",
      "git push origin $BRANCH",
      ["git push origin $", "{TARGET}"].join(""),
      'git push origin "$BRANCH"',
      "echo ok && git push origin stg",
      "echo ok; git push origin main",
      "false || git push origin stg",
      "echo a | git push origin main",
      "echo $(git push origin stg)",
      "echo `git push origin main`",
      'sh -c "git push origin stg"',
      "bash -c 'git push origin main'",
    ];

    for (const cmd of ambiguousOrCompoundCommands) {
      const res = await evaluator.evaluate(makeInput("run_command", { CommandLine: cmd }), {
        track: "M",
        currentBranch: "tickets/1/task_1",
        upstreamBranch: "origin/tickets/1/task_1",
      });
      assert.equal(res.decision, "deny", `Expected Fail-Closed deny for "${cmd}"`);
      assert.ok(
        res.ruleId === "protected-branch-push-denied" ||
          res.ruleId === "ambiguous-git-push-fail-closed",
        `Unexpected ruleId "${res.ruleId}" for "${cmd}"`,
      );
    }
  });

  it("denies implicit git push on protected branches or protected upstreams, and allows explicit work branch pushes", async () => {
    const evaluator = createPreToolUseHookEvaluator();

    // Implicit `git push` / `git push origin` / `git push origin HEAD` while checked out on a protected branch
    for (const protectedBranch of ["main", "stg", "tickets/1/int-foo"]) {
      for (const cmd of ["git push", "git push origin", "git push origin HEAD"]) {
        const res = await evaluator.evaluate(makeInput("run_command", { CommandLine: cmd }), {
          currentBranch: protectedBranch,
        });
        assert.equal(res.decision, "deny", `Expected deny for "${cmd}" on ${protectedBranch}`);
        assert.equal(res.ruleId, "protected-branch-push-denied");
      }
    }

    // Work branch whose upstream is accidentally set to protected branch
    const badUpstream = await evaluator.evaluate(
      makeInput("run_command", { CommandLine: "git push" }),
      {
        track: "M",
        currentBranch: "tickets/1/task_1",
        upstreamBranch: "origin/stg",
      },
    );
    assert.equal(badUpstream.decision, "deny");
    assert.equal(badUpstream.ruleId, "protected-branch-push-denied");

    // Work branch with work upstream allows explicit and implicit work pushes
    for (const cmd of [
      "git push origin tickets/1/task_1",
      "git push -u origin tickets/1/task_1",
      "git push origin HEAD:tickets/1/task_1",
      "git push origin HEAD:refs/heads/tickets/1/task_1",
      "git push origin HEAD",
      "git push",
      "git push origin",
      "git status -sb",
      "git rebase origin/tickets/1/int-foo",
    ]) {
      const res = await evaluator.evaluate(makeInput("run_command", { CommandLine: cmd }), {
        track: "M",
        currentBranch: "tickets/1/task_1",
        upstreamBranch: "origin/tickets/1/task_1",
      });
      assert.equal(res.decision, "allow", `Expected allow for "${cmd}" (got ${res.reason})`);
    }
  });

  it("fails closed when currentBranch cannot be resolved (non-Git cwd or detached HEAD)", async () => {
    const evaluator = createPreToolUseHookEvaluator();

    const nonGitDir = createTempDir();
    for (const cmd of ["git push", "git push origin", "git push origin HEAD"]) {
      const res = await evaluator.evaluate(
        makeInput("run_command", { CommandLine: cmd }, nonGitDir),
      );
      assert.equal(res.decision, "deny", `Expected Fail-Closed deny on non-Git cwd for "${cmd}"`);
      assert.ok(
        res.ruleId === "protected-branch-push-denied" ||
          res.ruleId === "ambiguous-git-push-fail-closed",
      );
    }

    const detachedDir = createTempDir();
    runGit(detachedDir, ["init", "--initial-branch=main"]);
    runGit(detachedDir, ["config", "user.name", "Detached Hook"]);
    runGit(detachedDir, ["config", "user.email", "hook@spec-guard.local"]);
    writeFileAt(detachedDir, "README.md", "# Detached\n");
    runGit(detachedDir, ["add", "."]);
    runGit(detachedDir, ["commit", "-m", "init"]);
    runGit(detachedDir, ["checkout", "--detach", "HEAD"]);

    for (const cmd of ["git push", "git push origin", "git push origin HEAD"]) {
      const res = await evaluator.evaluate(
        makeInput("run_command", { CommandLine: cmd }, detachedDir),
      );
      assert.equal(res.decision, "deny", `Expected Fail-Closed deny on detached HEAD for "${cmd}"`);
      assert.ok(
        res.ruleId === "protected-branch-push-denied" ||
          res.ruleId === "ambiguous-git-push-fail-closed",
      );
    }
  });
});

describe("handlePreToolUseStdin, input.cwd resolution, and protojson CLI output", () => {
  it("fails closed on empty or invalid JSON payloads", async () => {
    for (const badPayload of ["", "   ", "{broken-json", "null", "{}"]) {
      const decision = await handlePreToolUseStdin(badPayload);
      assert.equal(decision.decision, "deny");
      assert.ok((decision.reason ?? "").length > 0);
    }
  });

  it("resolves repository track/branch from input.cwd rather than hook process cwd and strips ruleId on stdout", async () => {
    const repoDir = createTempDir();
    const hookPluginCwd = createTempDir();

    runGit(repoDir, ["init", "--initial-branch=main"]);
    runGit(repoDir, ["config", "user.name", "Unit Hook"]);
    runGit(repoDir, ["config", "user.email", "hook@spec-guard.local"]);
    writeFileAt(
      repoDir,
      "docs/tickets/ticket_9/01-business-req.md",
      '---\nticket_id: ticket_9\ntitle: "cwd-test"\ntrack: S\nstatus: accepted\n---\n\n# Req\n',
    );
    runGit(repoDir, ["add", "."]);
    runGit(repoDir, ["commit", "-m", "init"]);
    runGit(repoDir, ["checkout", "-b", "tickets/9/task_1"]);

    // Place conflicting Track M in hookPluginCwd to prove input.cwd takes precedence
    writeFileAt(
      hookPluginCwd,
      "docs/tickets/ticket_9/01-business-req.md",
      '---\nticket_id: ticket_9\ntitle: "wrong"\ntrack: M\nstatus: accepted\n---\n\n# Wrong\n',
    );

    const denyPayload = JSON.stringify({
      hookEventName: "PreToolUse",
      cwd: repoDir,
      toolCall: {
        id: "u1",
        name: "invoke_subagent",
        args: { agentName: "lead", prompt: "forbidden on Track S" },
      },
    });

    const decision = await handlePreToolUseStdin(denyPayload);
    assert.equal(decision.decision, "deny");
    assert.equal(decision.ruleId, "track-s-forbids-lead");

    // Subprocess CLI checks protojson strict schema & exit code 0
    const denyProc = spawnSync(process.execPath, [HOOK_SCRIPT_PATH], {
      cwd: hookPluginCwd,
      input: denyPayload,
      encoding: "utf8",
    });
    assert.equal(denyProc.status, 0, denyProc.stderr);
    const denyJson = JSON.parse(denyProc.stdout) as Record<string, unknown>;
    assert.deepEqual(Object.keys(denyJson).sort(), ["decision", "reason"]);
    assert.equal(denyJson.decision, "deny");
    assert.equal("ruleId" in denyJson, false);

    const allowPayload = JSON.stringify({
      hookEventName: "PreToolUse",
      cwd: repoDir,
      toolCall: {
        id: "u2",
        name: "run_command",
        args: { command: "git push origin tickets/9/task_1" },
      },
    });
    const allowProc = spawnSync(process.execPath, [HOOK_SCRIPT_PATH], {
      cwd: hookPluginCwd,
      input: allowPayload,
      encoding: "utf8",
    });
    assert.equal(allowProc.status, 0, allowProc.stderr);
    const allowJson = JSON.parse(allowProc.stdout) as Record<string, unknown>;
    assert.deepEqual(Object.keys(allowJson), ["decision"]);
    assert.equal(allowJson.decision, "allow");
    assert.equal("ruleId" in allowJson, false);

    const invalidProc = spawnSync(process.execPath, [HOOK_SCRIPT_PATH], {
      cwd: hookPluginCwd,
      input: "{bad",
      encoding: "utf8",
    });
    assert.equal(invalidProc.status, 0, invalidProc.stderr);
    const invalidJson = JSON.parse(invalidProc.stdout) as Record<string, unknown>;
    assert.deepEqual(Object.keys(invalidJson).sort(), ["decision", "reason"]);
    assert.equal(invalidJson.decision, "deny");
    assert.equal("ruleId" in invalidJson, false);
  });
});
