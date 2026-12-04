import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { afterEach, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import type { Track } from "../../src/contracts/types.ts";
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

function createHookTestRepo(options: {
  readonly ticketId: number;
  readonly track: Track;
  readonly checkedOutBranch: string;
}): string {
  const rootDir = mkdtempSync(join(tmpdir(), "spec-guard-hook-it-"));
  createdTempDirs.push(rootDir);

  const remoteDir = join(rootDir, "remote.git");
  const workDir = join(rootDir, "work");

  mkdirSync(remoteDir, { recursive: true });
  runGit(remoteDir, ["init", "--bare", "--initial-branch=main"]);

  mkdirSync(workDir, { recursive: true });
  runGit(workDir, ["init", "--initial-branch=main"]);
  runGit(workDir, ["config", "user.name", "Hook Test"]);
  runGit(workDir, ["config", "user.email", "hook@spec-guard.local"]);
  runGit(workDir, ["remote", "add", "origin", remoteDir]);

  writeRepoFile(
    workDir,
    `docs/tickets/ticket_${options.ticketId}/01-business-req.md`,
    [
      "---",
      `ticket_id: ticket_${options.ticketId}`,
      'title: "hook-test"',
      `track: ${options.track}`,
      "status: accepted",
      "---",
      "",
      "# Hook test",
      "",
    ].join("\n"),
  );
  runGit(workDir, ["add", "."]);
  runGit(workDir, ["commit", "-m", "chore: init main"]);
  runGit(workDir, ["push", "-u", "origin", "main"]);

  runGit(workDir, ["checkout", "-b", "stg"]);
  runGit(workDir, ["push", "-u", "origin", "stg"]);

  const intBranch = `tickets/${options.ticketId}/int-hook-test`;
  runGit(workDir, ["checkout", "-b", intBranch]);
  runGit(workDir, ["push", "-u", "origin", intBranch]);

  if (options.checkedOutBranch === "main" || options.checkedOutBranch === "stg") {
    runGit(workDir, ["checkout", options.checkedOutBranch]);
  } else if (options.checkedOutBranch !== intBranch) {
    runGit(workDir, ["checkout", "-b", options.checkedOutBranch]);
    runGit(workDir, ["push", "-u", "origin", options.checkedOutBranch]);
  }

  return workDir;
}

describe("PreToolUse hook integration", () => {
  it("blocks dev on Track A and lead on Track S while allowing Track M, handling PascalCase/camelCase args", async () => {
    const evaluator = createPreToolUseHookEvaluator();

    const repoA = createHookTestRepo({
      ticketId: 1,
      track: "A",
      checkedOutBranch: "tickets/1/spec",
    });
    const denyDevA = await evaluator.evaluate({
      hookEventName: "PreToolUse",
      cwd: repoA,
      modelName: "gemini-pro",
      toolCall: {
        id: "t1",
        name: "invoke_subagent",
        args: { AgentName: "dev", Prompt: "implement code" },
      },
    });
    assert.equal(denyDevA.decision, "deny");
    assert.equal(denyDevA.ruleId, "track-a-forbids-dev");

    // TypeName / typeName arg variation on invoke_subagent and define_subagent (Name / name)
    const denyDevTypeName = await evaluator.evaluate({
      hookEventName: "PreToolUse",
      cwd: repoA,
      toolCall: {
        id: "t1b",
        name: "invoke_subagent",
        args: { TypeName: "dev", Prompt: "implement code" },
      },
    });
    assert.equal(denyDevTypeName.decision, "deny");
    assert.equal(denyDevTypeName.ruleId, "track-a-forbids-dev");

    const denyDefineDevA = await evaluator.evaluate({
      hookEventName: "PreToolUse",
      cwd: repoA,
      toolCall: {
        id: "t1c",
        name: "define_subagent",
        args: { Name: "dev", Description: "ad-hoc dev subagent" },
      },
    });
    assert.equal(denyDefineDevA.decision, "deny");
    assert.equal(denyDefineDevA.ruleId, "track-a-forbids-dev");

    const repoS = createHookTestRepo({
      ticketId: 2,
      track: "S",
      checkedOutBranch: "tickets/2/task_1",
    });
    const denyLeadS = await evaluator.evaluate({
      hookEventName: "PreToolUse",
      cwd: repoS,
      modelName: "gemini-pro",
      toolCall: {
        id: "t2",
        name: "invoke_subagent",
        args: { agentName: "lead", prompt: "design spec" },
      },
    });
    assert.equal(denyLeadS.decision, "deny");
    assert.equal(denyLeadS.ruleId, "track-s-forbids-lead");

    const denyLeadTypeNameS = await evaluator.evaluate({
      hookEventName: "PreToolUse",
      cwd: repoS,
      toolCall: {
        id: "t2b",
        name: "invoke_subagent",
        args: { typeName: "lead", prompt: "design spec" },
      },
    });
    assert.equal(denyLeadTypeNameS.decision, "deny");
    assert.equal(denyLeadTypeNameS.ruleId, "track-s-forbids-lead");

    const denyDefineLeadS = await evaluator.evaluate({
      hookEventName: "PreToolUse",
      cwd: repoS,
      toolCall: {
        id: "t2c",
        name: "define_subagent",
        args: { name: "lead", description: "ad-hoc lead subagent" },
      },
    });
    assert.equal(denyDefineLeadS.decision, "deny");
    assert.equal(denyDefineLeadS.ruleId, "track-s-forbids-lead");

    const repoM = createHookTestRepo({
      ticketId: 3,
      track: "M",
      checkedOutBranch: "tickets/3/spec",
    });
    const allowLeadM = await evaluator.evaluate({
      hookEventName: "PreToolUse",
      cwd: repoM,
      toolCall: {
        id: "t3",
        name: "invoke_subagent",
        args: { agentName: "lead", prompt: "design spec" },
      },
    });
    assert.equal(allowLeadM.decision, "allow");

    const allowDevM = await evaluator.evaluate({
      hookEventName: "PreToolUse",
      cwd: repoM,
      toolCall: {
        id: "t4",
        name: "invoke_subagent",
        args: { name: "dev", task: "implement task_1" },
      },
    });
    assert.equal(allowDevM.decision, "allow");
  });

  it("blocks protected branch git push variants Fail-Closed and allows work branch push", async () => {
    const evaluator = createPreToolUseHookEvaluator();

    const workRepo = createHookTestRepo({
      ticketId: 4,
      track: "M",
      checkedOutBranch: "tickets/4/task_1",
    });

    const deniedCommands = [
      "git push origin main",
      "git push origin stg",
      "git push origin tickets/4/int-hook-test",
      "git push origin HEAD:stg",
      "git push origin HEAD:refs/heads/main",
      "git push origin tickets/4/task_1:tickets/4/int-hook-test",
      "git push origin --delete stg",
      "git push origin :main",
      "cd /tmp && git push origin stg",
      "echo ok; git push origin main",
      "git push --all origin",
      "git push --mirror origin",
      'git push origin "$TARGET_BRANCH"',
      'sh -c "git push origin stg"',
    ];

    for (const cmd of deniedCommands) {
      const camelResult = await evaluator.evaluate({
        hookEventName: "PreToolUse",
        cwd: workRepo,
        toolCall: {
          id: "cmd-camel",
          name: "run_command",
          args: { commandLine: cmd },
        },
      });
      assert.equal(camelResult.decision, "deny", `Expected deny for: ${cmd}`);

      const pascalResult = await evaluator.evaluate({
        hookEventName: "PreToolUse",
        cwd: workRepo,
        toolCall: {
          id: "cmd-pascal",
          name: "run_command",
          args: { CommandLine: cmd },
        },
      });
      assert.equal(pascalResult.decision, "deny", `Expected deny (PascalCase) for: ${cmd}`);
    }

    // Implicit `git push` when checked out on protected branch (`stg`, `main`, `tickets/4/int-*`)
    for (const protectedBranch of ["main", "stg", "tickets/4/int-hook-test"]) {
      const protectedRepo = createHookTestRepo({
        ticketId: 5,
        track: "M",
        checkedOutBranch: protectedBranch,
      });
      const implicitDeny = await evaluator.evaluate({
        hookEventName: "PreToolUse",
        cwd: protectedRepo,
        toolCall: {
          id: "implicit-push",
          name: "run_command",
          args: { CommandLine: "git push" },
        },
      });
      assert.equal(
        implicitDeny.decision,
        "deny",
        `Expected implicit git push deny on ${protectedBranch}`,
      );
    }

    // Allowed work branch pushes and non-push git commands
    const allowedCommands = [
      "git push origin tickets/4/task_1",
      "git push -u origin tickets/4/spec",
      "git push origin HEAD:tickets/4/task_1",
      "git push",
      "git status -sb",
      "git rebase origin/tickets/4/int-hook-test",
    ];
    for (const cmd of allowedCommands) {
      const res = await evaluator.evaluate({
        hookEventName: "PreToolUse",
        cwd: workRepo,
        toolCall: {
          id: "cmd-allow",
          name: "run_command",
          args: { CommandLine: cmd },
        },
      });
      assert.equal(res.decision, "allow", `Expected allow for: ${cmd} (got ${res.reason})`);
    }
  });

  it("uses stdin payload cwd rather than hook process cwd, fails closed on invalid JSON, and handles non-ticket branches via CLI subprocess", async () => {
    const repoS = createHookTestRepo({
      ticketId: 6,
      track: "S",
      checkedOutBranch: "tickets/6/task_1",
    });
    const hookPluginCwd = join(repoS, ".agents/plugins/spec-guard");
    mkdirSync(hookPluginCwd, { recursive: true });

    // Even if the hook process itself starts in `.agents/plugins/spec-guard`,
    // handlePreToolUseStdin & subprocess CLI must resolve repo/track/branch from payload.cwd (`repoS`).
    const denyPayload = JSON.stringify({
      conversationId: "conv-1",
      workspacePaths: [repoS],
      modelName: "gemini-2.5-pro",
      hookEventName: "PreToolUse",
      cwd: repoS,
      stepIdx: 3,
      toolCall: {
        id: "toolu_01",
        name: "invoke_subagent",
        args: {
          agentName: "lead",
          prompt: "attempt disallowed lead launch",
        },
      },
    });

    const decision = await handlePreToolUseStdin(denyPayload);
    assert.equal(decision.decision, "deny");
    assert.equal(decision.ruleId, "track-s-forbids-lead");

    // Non-ticket branch (`stg`): subagent launch has no ticket context -> allow,
    // while protected-branch direct git push MUST still deny Fail-Closed.
    const stgRepo = createHookTestRepo({
      ticketId: 7,
      track: "S",
      checkedOutBranch: "stg",
    });
    const evaluator = createPreToolUseHookEvaluator();
    const allowOnStg = await evaluator.evaluate({
      hookEventName: "PreToolUse",
      cwd: stgRepo,
      toolCall: {
        id: "stg-subagent",
        name: "invoke_subagent",
        args: { TypeName: "lead", Prompt: "inspect stg" },
      },
    });
    assert.equal(allowOnStg.decision, "allow");

    const denyPushOnStg = await evaluator.evaluate({
      hookEventName: "PreToolUse",
      cwd: stgRepo,
      toolCall: {
        id: "stg-push",
        name: "run_command",
        args: { CommandLine: "git push" },
      },
    });
    assert.equal(denyPushOnStg.decision, "deny");
    assert.equal(denyPushOnStg.ruleId, "protected-branch-push-denied");

    // Invalid / empty JSON in handlePreToolUseStdin -> Fail-Closed deny
    const emptyDecision = await handlePreToolUseStdin("");
    assert.equal(emptyDecision.decision, "deny");
    const malformedDecision = await handlePreToolUseStdin("{not-valid-json");
    assert.equal(malformedDecision.decision, "deny");

    // Real CLI subprocess (`node src/hooks/pre-tool-use.ts`):
    // 1. Valid deny payload -> exit 0, stdout JSON has ONLY { decision, reason } (no ruleId)
    const denyProc = spawnSync(process.execPath, [HOOK_SCRIPT_PATH], {
      cwd: hookPluginCwd,
      input: denyPayload,
      encoding: "utf8",
    });
    assert.equal(denyProc.status, 0, denyProc.stderr);
    const denyOut = JSON.parse(denyProc.stdout) as Record<string, unknown>;
    assert.equal(denyOut.decision, "deny");
    assert.equal(typeof denyOut.reason, "string");
    assert.equal("ruleId" in denyOut, false);
    assert.deepEqual(Object.keys(denyOut).sort(), ["decision", "reason"]);

    // 2. Valid allow payload -> exit 0, stdout JSON has ONLY { decision: "allow" }
    const allowPayload = JSON.stringify({
      hookEventName: "PreToolUse",
      cwd: repoS,
      toolCall: {
        id: "toolu_02",
        name: "run_command",
        args: { CommandLine: "git status -sb" },
      },
    });
    const allowProc = spawnSync(process.execPath, [HOOK_SCRIPT_PATH], {
      cwd: hookPluginCwd,
      input: allowPayload,
      encoding: "utf8",
    });
    assert.equal(allowProc.status, 0, allowProc.stderr);
    const allowOut = JSON.parse(allowProc.stdout) as Record<string, unknown>;
    assert.equal(allowOut.decision, "allow");
    assert.equal("ruleId" in allowOut, false);

    // 3. Invalid / empty stdin JSON -> exit 0, Fail-Closed deny JSON without ruleId
    for (const badInput of ["", "{invalid-json"]) {
      const badProc = spawnSync(process.execPath, [HOOK_SCRIPT_PATH], {
        cwd: hookPluginCwd,
        input: badInput,
        encoding: "utf8",
      });
      assert.equal(badProc.status, 0, badProc.stderr);
      const badOut = JSON.parse(badProc.stdout) as Record<string, unknown>;
      assert.equal(badOut.decision, "deny");
      assert.equal(typeof badOut.reason, "string");
      assert.equal("ruleId" in badOut, false);
    }
  });
});
