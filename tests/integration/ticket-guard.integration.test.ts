import assert from "node:assert/strict";
import { type ExecFileSyncOptionsWithStringEncoding, execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, it } from "node:test";
import type { CiGuardInput, PreflightGuardInput } from "../../src/contracts/guard.ts";
import type { CommandRunner } from "../../src/contracts/vcs-adapter.ts";
import { parseGuardCliArgs, runGuardCli } from "../../src/guard/cli.ts";
import {
  createMarkdownLinkChecker,
  createStubScanner,
  createTestRunnerInspector,
  createTicketGuardValidator,
} from "../../src/guard/validator.ts";

interface TempRepoFixture {
  readonly rootDir: string;
  readonly remoteDir: string;
  readonly workDir: string;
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

function createTempGitRepo(): TempRepoFixture {
  const rootDir = mkdtempSync(join(tmpdir(), "spec-guard-guard-it-"));
  createdTempDirs.push(rootDir);

  const remoteDir = join(rootDir, "remote.git");
  const workDir = join(rootDir, "work");

  mkdirSync(remoteDir, { recursive: true });
  runGit(remoteDir, ["init", "--bare", "--initial-branch=main"]);

  mkdirSync(workDir, { recursive: true });
  runGit(workDir, ["init", "--initial-branch=main"]);
  runGit(workDir, ["config", "user.name", "Spec Guard Test"]);
  runGit(workDir, ["config", "user.email", "test@spec-guard.local"]);
  runGit(workDir, ["remote", "add", "origin", remoteDir]);

  writeRepoFile(workDir, "README.md", "# spec-guard fixture\n");
  writeRepoFile(
    workDir,
    "tests/unit/smoke.test.ts",
    [
      'import assert from "node:assert/strict";',
      'import { test } from "node:test";',
      'test("base unit smoke", () => { assert.equal(1 + 1, 2); });',
      "",
    ].join("\n"),
  );
  writeRepoFile(
    workDir,
    "tests/integration/existing.integration.test.ts",
    [
      'import assert from "node:assert/strict";',
      'import { test } from "node:test";',
      'test("existing integration regression", () => { assert.equal(2 * 2, 4); });',
      "",
    ].join("\n"),
  );

  runGit(workDir, ["add", "."]);
  runGit(workDir, ["commit", "-m", "chore: initial main"]);
  runGit(workDir, ["push", "-u", "origin", "main"]);

  runGit(workDir, ["checkout", "-b", "stg"]);
  runGit(workDir, ["push", "-u", "origin", "stg"]);

  return { rootDir, remoteDir, workDir };
}

function writeEventFile(rootDir: string, labels: readonly string[], draft = false): string {
  const eventPath = join(rootDir, "github-event.json");
  writeFileSync(
    eventPath,
    JSON.stringify({
      action: "opened",
      pull_request: {
        number: 101,
        draft,
        labels: labels.map((name) => ({ name })),
      },
    }),
    "utf8",
  );
  return eventPath;
}

function createHybridCommandRunner(options?: {
  readonly typecheckExitCode?: number;
  readonly lintExitCode?: number;
}): CommandRunner {
  const typecheckExitCode = options?.typecheckExitCode ?? 0;
  const lintExitCode = options?.lintExitCode ?? 0;
  return {
    async run(command, args, cwd) {
      if (command === "npm") {
        const script = args[1];
        if (script === "typecheck") {
          return {
            exitCode: typecheckExitCode,
            stdout: typecheckExitCode === 0 ? "tsc ok" : "",
            stderr: typecheckExitCode === 0 ? "" : "TS2322 type error",
          };
        }
        if (script === "lint") {
          return {
            exitCode: lintExitCode,
            stdout: lintExitCode === 0 ? "biome ok" : "",
            stderr: lintExitCode === 0 ? "" : "lint error",
          };
        }
      }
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
}

function setupTicketIntegrationBranch(
  repo: TempRepoFixture,
  ticketId: number,
  titleSlug: string,
  track: "A" | "S" | "M" | "L",
): string {
  const intBranch = `tickets/${ticketId}/int-${titleSlug}`;
  runGit(repo.workDir, ["checkout", "stg"]);
  runGit(repo.workDir, ["checkout", "-b", intBranch]);
  writeRepoFile(
    repo.workDir,
    `docs/tickets/ticket_${ticketId}/01-business-req.md`,
    [
      "---",
      `ticket_id: ticket_${ticketId}`,
      `title: "${titleSlug}"`,
      `track: ${track}`,
      "status: accepted",
      "---",
      "",
      `# Ticket ${ticketId}`,
      "",
    ].join("\n"),
  );
  runGit(repo.workDir, ["add", "."]);
  runGit(repo.workDir, ["commit", "-m", `docs: ticket_${ticketId} req accepted`]);
  runGit(repo.workDir, ["push", "-u", "origin", intBranch]);
  return intBranch;
}

describe("ticket-guard integration: 11 boundary regressions and phase gates", () => {
  it("validates req PR strict scope, creation, modification, and deletion rejection", async () => {
    const repo = createTempGitRepo();
    const intBranch = "tickets/1/int-demo";
    runGit(repo.workDir, ["checkout", "stg"]);
    runGit(repo.workDir, ["checkout", "-b", intBranch]);
    runGit(repo.workDir, ["push", "-u", "origin", intBranch]);

    const reqBranch = "tickets/1/req";
    runGit(repo.workDir, ["checkout", "-b", reqBranch]);
    writeRepoFile(
      repo.workDir,
      "docs/tickets/ticket_1/01-business-req.md",
      '---\nticket_id: ticket_1\ntitle: "demo"\ntrack: M\nstatus: draft\n---\n\n# Req\n',
    );
    runGit(repo.workDir, ["add", "."]);
    runGit(repo.workDir, ["commit", "-m", "docs: add 01-business-req.md"]);
    runGit(repo.workDir, ["push", "-u", "origin", reqBranch]);

    const validator = createTicketGuardValidator();
    const commandRunner = createHybridCommandRunner();
    const eventPath = writeEventFile(repo.rootDir, ["track:M"]);

    const okResult = await validator.validate(
      {
        source: "ci",
        repoRoot: repo.workDir,
        headRef: reqBranch,
        baseRef: intBranch,
        eventPath,
      },
      { runChecks: false, commandRunner },
    );
    assert.equal(okResult.ok, true, okResult.summary);

    // Boundary 2: req PR modifying extra file must fail
    writeRepoFile(repo.workDir, "README.md", "# modified unexpectedly\n");
    runGit(repo.workDir, ["add", "README.md"]);
    runGit(repo.workDir, ["commit", "-m", "bad extra file in req"]);
    runGit(repo.workDir, ["push", "origin", reqBranch]);

    const extraFileResult = await validator.validate(
      {
        source: "ci",
        repoRoot: repo.workDir,
        headRef: reqBranch,
        baseRef: intBranch,
        eventPath,
      },
      { runChecks: false, commandRunner },
    );
    assert.equal(extraFileResult.ok, false);

    // Boundary 3: req PR deleting 01-business-req.md must fail
    runGit(repo.workDir, ["reset", "--hard", "HEAD~1"]);
    runGit(repo.workDir, ["rm", "docs/tickets/ticket_1/01-business-req.md"]);
    runGit(repo.workDir, ["commit", "-m", "delete req file"]);
    runGit(repo.workDir, ["push", "--force", "origin", reqBranch]);

    const deletedResult = await validator.validate(
      {
        source: "ci",
        repoRoot: repo.workDir,
        headRef: reqBranch,
        baseRef: intBranch,
        eventPath,
      },
      { runChecks: false, commandRunner },
    );
    assert.equal(deletedResult.ok, false);
  });

  it("blocks track spoofing, missing/multiple labels, cross-ticket PRs, and reserved slugs", async () => {
    const repo = createTempGitRepo();
    const intBranch = setupTicketIntegrationBranch(repo, 1, "demo", "M");
    const workBranch = "tickets/1/spec";
    runGit(repo.workDir, ["checkout", "-b", workBranch]);
    writeRepoFile(repo.workDir, "docs/specs/new-spec.md", "# Spec\n");
    runGit(repo.workDir, ["add", "."]);
    runGit(repo.workDir, ["commit", "-m", "docs: add spec"]);
    runGit(repo.workDir, ["push", "-u", "origin", workBranch]);

    const validator = createTicketGuardValidator();
    const commandRunner = createHybridCommandRunner();

    // Frontmatter says M, label says S -> reject
    const spoofEvent = writeEventFile(repo.rootDir, ["track:S"]);
    const spoofResult = await validator.validate(
      {
        source: "ci",
        repoRoot: repo.workDir,
        headRef: workBranch,
        baseRef: intBranch,
        eventPath: spoofEvent,
      },
      { runChecks: false, commandRunner },
    );
    assert.equal(spoofResult.ok, false);

    // Missing track:* label (0 labels on non-release PR) -> reject
    const noTrackEvent = writeEventFile(repo.rootDir, ["gate1:approved"]);
    const noTrackResult = await validator.validate(
      {
        source: "ci",
        repoRoot: repo.workDir,
        headRef: workBranch,
        baseRef: intBranch,
        eventPath: noTrackEvent,
      },
      { runChecks: false, commandRunner },
    );
    assert.equal(noTrackResult.ok, false);

    // Multiple track labels -> reject
    const multiEvent = writeEventFile(repo.rootDir, ["track:M", "track:L"]);
    const multiResult = await validator.validate(
      {
        source: "ci",
        repoRoot: repo.workDir,
        headRef: workBranch,
        baseRef: intBranch,
        eventPath: multiEvent,
      },
      { runChecks: false, commandRunner },
    );
    assert.equal(multiResult.ok, false);

    // Cross-ticket PR -> reject
    const crossResult = await validator.validate(
      {
        source: "preflight",
        repoRoot: repo.workDir,
        headRef: "tickets/2/spec",
        baseRef: intBranch,
        labels: ["track:M"],
        isDraft: false,
      },
      { runChecks: false, commandRunner },
    );
    assert.equal(crossResult.ok, false);

    // Reserved title slugs -> reject
    for (const badInt of ["tickets/1/int-spec", "tickets/1/int-spec-rev1"]) {
      const slugResult = await validator.validate(
        {
          source: "preflight",
          repoRoot: repo.workDir,
          headRef: badInt,
          baseRef: "stg",
          labels: ["track:M"],
          isDraft: false,
        },
        { runChecks: false, commandRunner },
      );
      assert.equal(slugResult.ok, false, `Expected failure for ${badInt}`);
    }
  });

  it("handles template edits, empty markdown rejection, and Japanese UTF-8 file paths", async () => {
    const repo = createTempGitRepo();
    const intBranch = setupTicketIntegrationBranch(repo, 2, "utf8-check", "M");
    const specBranch = "tickets/2/spec";
    runGit(repo.workDir, ["checkout", "-b", specBranch]);
    writeRepoFile(repo.workDir, "docs/specs/基本設計メモ.md", "# 基本設計\n");
    writeRepoFile(repo.workDir, ".github/PULL_REQUEST_TEMPLATE.md", "## PR Template\n");
    runGit(repo.workDir, ["add", "."]);
    runGit(repo.workDir, ["commit", "-m", "docs: utf8 path and template"]);
    runGit(repo.workDir, ["push", "-u", "origin", specBranch]);

    const validator = createTicketGuardValidator();
    const commandRunner = createHybridCommandRunner();
    const eventPath = writeEventFile(repo.rootDir, ["track:M"]);

    const utf8Result = await validator.validate(
      { source: "ci", repoRoot: repo.workDir, headRef: specBranch, baseRef: intBranch, eventPath },
      { runChecks: false, commandRunner },
    );
    assert.equal(utf8Result.ok, true, utf8Result.summary);
    assert.ok(utf8Result.changedFiles.includes("docs/specs/基本設計メモ.md"));

    // Empty markdown file must fail
    writeRepoFile(repo.workDir, "docs/specs/empty.md", "   \n");
    runGit(repo.workDir, ["add", "."]);
    runGit(repo.workDir, ["commit", "-m", "docs: add empty md"]);
    runGit(repo.workDir, ["push", "origin", specBranch]);

    const emptyMdResult = await validator.validate(
      { source: "ci", repoRoot: repo.workDir, headRef: specBranch, baseRef: intBranch, eventPath },
      { runChecks: false, commandRunner },
    );
    assert.equal(emptyMdResult.ok, false);
  });

  it("enforces Track A path whitelist / task_* prohibition and Track S spec prohibition", async () => {
    const repo = createTempGitRepo();
    const validator = createTicketGuardValidator();
    const commandRunner = createHybridCommandRunner();

    // Track A setup
    const intA = setupTicketIntegrationBranch(repo, 3, "arch-only", "A");
    const specA = "tickets/3/spec";
    runGit(repo.workDir, ["checkout", "-b", specA]);
    writeRepoFile(repo.workDir, "docs/specs/arch.md", "# Arch\n");
    runGit(repo.workDir, ["add", "."]);
    runGit(repo.workDir, ["commit", "-m", "docs: arch"]);
    runGit(repo.workDir, ["push", "-u", "origin", specA]);

    const eventA = writeEventFile(repo.rootDir, ["track:A"]);
    const passA = await validator.validate(
      { source: "ci", repoRoot: repo.workDir, headRef: specA, baseRef: intA, eventPath: eventA },
      { runChecks: false, commandRunner },
    );
    assert.equal(passA.ok, true, passA.summary);

    // Track A modifying `.agents/` or `src/` must fail
    writeRepoFile(repo.workDir, ".agents/plugins/spec-guard/agents/dev.md", "# forbidden\n");
    runGit(repo.workDir, ["add", "."]);
    runGit(repo.workDir, ["commit", "-m", "bad track A code path"]);
    runGit(repo.workDir, ["push", "origin", specA]);

    const failPathA = await validator.validate(
      { source: "ci", repoRoot: repo.workDir, headRef: specA, baseRef: intA, eventPath: eventA },
      { runChecks: false, commandRunner },
    );
    assert.equal(failPathA.ok, false);

    // Track A task_1 branch forbidden
    const failTaskA = await validator.validate(
      {
        source: "preflight",
        repoRoot: repo.workDir,
        headRef: "tickets/3/task_1",
        baseRef: intA,
        labels: ["track:A"],
        isDraft: true,
      },
      { runChecks: false, commandRunner },
    );
    assert.equal(failTaskA.ok, false);

    // Track S forbids spec and spec-rev1
    const intS = setupTicketIntegrationBranch(repo, 4, "small-fix", "S");
    for (const forbiddenBranch of ["tickets/4/spec", "tickets/4/spec-rev1"]) {
      const failSpecS = await validator.validate(
        {
          source: "preflight",
          repoRoot: repo.workDir,
          headRef: forbiddenBranch,
          baseRef: intS,
          labels: ["track:S"],
          isDraft: false,
        },
        { runChecks: false, commandRunner },
      );
      assert.equal(failSpecS.ok, false, `Expected Track S to reject ${forbiddenBranch}`);
    }
  });

  it("enforces Gate 1 collection (total >= 1, skipped == 0, load error rejected) vs Gate 2 unit pass", async () => {
    const repo = createTempGitRepo();
    const intBranch = setupTicketIntegrationBranch(repo, 5, "gates", "M");
    const taskBranch = "tickets/5/task_1";
    runGit(repo.workDir, ["checkout", "-b", taskBranch]);
    writeRepoFile(
      repo.workDir,
      "tests/unit/red.test.ts",
      [
        'import assert from "node:assert/strict";',
        'import { test } from "node:test";',
        'test("red tdd test", () => { assert.equal(1, 2); });',
        "",
      ].join("\n"),
    );
    runGit(repo.workDir, ["add", "."]);
    runGit(repo.workDir, ["commit", "-m", "test: gate 1 red unit test"]);
    runGit(repo.workDir, ["push", "-u", "origin", taskBranch]);

    const validator = createTicketGuardValidator();
    const commandRunner = createHybridCommandRunner();
    const testInspector = createTestRunnerInspector();

    // Gate 1 Draft PR with Red assertion (total >= 1, skipped == 0) MUST PASS,
    // and lint failure does NOT fail Gate 1 (`requireLint: false`), while typecheck failure DOES fail Gate 1.
    const draftEvent = writeEventFile(repo.rootDir, ["track:M"], true);
    const gate1Pass = await validator.validate(
      {
        source: "ci",
        repoRoot: repo.workDir,
        headRef: taskBranch,
        baseRef: intBranch,
        eventPath: draftEvent,
      },
      { runChecks: true, commandRunner, testInspector },
    );
    assert.equal(gate1Pass.ok, true, gate1Pass.summary);

    const gate1LintIgnoredPass = await validator.validate(
      {
        source: "ci",
        repoRoot: repo.workDir,
        headRef: taskBranch,
        baseRef: intBranch,
        eventPath: draftEvent,
      },
      {
        runChecks: true,
        commandRunner: createHybridCommandRunner({ lintExitCode: 1 }),
        testInspector,
      },
    );
    assert.equal(gate1LintIgnoredPass.ok, true);

    const gate1TypecheckFail = await validator.validate(
      {
        source: "ci",
        repoRoot: repo.workDir,
        headRef: taskBranch,
        baseRef: intBranch,
        eventPath: draftEvent,
      },
      {
        runChecks: true,
        commandRunner: createHybridCommandRunner({ typecheckExitCode: 1 }),
        testInspector,
      },
    );
    assert.equal(gate1TypecheckFail.ok, false);

    // Gate 2 Ready PR with Red assertion MUST FAIL
    const readyEvent = writeEventFile(repo.rootDir, ["track:M"], false);
    const gate2Fail = await validator.validate(
      {
        source: "ci",
        repoRoot: repo.workDir,
        headRef: taskBranch,
        baseRef: intBranch,
        eventPath: readyEvent,
      },
      { runChecks: true, commandRunner, testInspector },
    );
    assert.equal(gate2Fail.ok, false);

    // Make unit tests Green, then verify Gate 2 rejects typecheck or lint failure
    writeRepoFile(
      repo.workDir,
      "tests/unit/red.test.ts",
      [
        'import assert from "node:assert/strict";',
        'import { test } from "node:test";',
        'test("green unit test", () => { assert.equal(1, 1); });',
        "",
      ].join("\n"),
    );
    runGit(repo.workDir, ["add", "."]);
    runGit(repo.workDir, ["commit", "-m", "test: green unit test"]);
    runGit(repo.workDir, ["push", "origin", taskBranch]);

    const gate2TypecheckFail = await validator.validate(
      {
        source: "ci",
        repoRoot: repo.workDir,
        headRef: taskBranch,
        baseRef: intBranch,
        eventPath: readyEvent,
      },
      {
        runChecks: true,
        commandRunner: createHybridCommandRunner({ typecheckExitCode: 1 }),
        testInspector,
      },
    );
    assert.equal(gate2TypecheckFail.ok, false);

    const gate2LintFail = await validator.validate(
      {
        source: "ci",
        repoRoot: repo.workDir,
        headRef: taskBranch,
        baseRef: intBranch,
        eventPath: readyEvent,
      },
      {
        runChecks: true,
        commandRunner: createHybridCommandRunner({ lintExitCode: 1 }),
        testInspector,
      },
    );
    assert.equal(gate2LintFail.ok, false);

    // Gate 1 Draft PR with skipped test MUST FAIL
    writeRepoFile(
      repo.workDir,
      "tests/unit/red.test.ts",
      [
        'import { test } from "node:test";',
        'test("skipped test", { skip: true }, () => {});',
        "",
      ].join("\n"),
    );
    runGit(repo.workDir, ["add", "."]);
    runGit(repo.workDir, ["commit", "-m", "test: skipped unit test"]);
    runGit(repo.workDir, ["push", "origin", taskBranch]);

    const gate1SkippedFail = await validator.validate(
      {
        source: "ci",
        repoRoot: repo.workDir,
        headRef: taskBranch,
        baseRef: intBranch,
        eventPath: draftEvent,
      },
      { runChecks: true, commandRunner, testInspector },
    );
    assert.equal(gate1SkippedFail.ok, false);

    // Gate 1 Draft PR with broken module import MUST FAIL even though allowFailingTests is true
    writeRepoFile(
      repo.workDir,
      "tests/unit/red.test.ts",
      [
        'import { missingSymbol } from "../../src/does-not-exist.ts";',
        'import { test } from "node:test";',
        'test("broken import", () => { console.log(missingSymbol); });',
        "",
      ].join("\n"),
    );
    runGit(repo.workDir, ["add", "."]);
    runGit(repo.workDir, ["commit", "-m", "test: broken import"]);
    runGit(repo.workDir, ["push", "origin", taskBranch]);

    const gate1LoadFail = await validator.validate(
      {
        source: "ci",
        repoRoot: repo.workDir,
        headRef: taskBranch,
        baseRef: intBranch,
        eventPath: draftEvent,
      },
      { runChecks: true, commandRunner, testInspector },
    );
    assert.equal(gate1LoadFail.ok, false);
  });

  it("enforces finalize/stg acceptance, Track S integration regression, and stg->main stub scan (Minor m-3)", async () => {
    const repo = createTempGitRepo();
    const validator = createTicketGuardValidator();
    const commandRunner = createHybridCommandRunner();
    const stubScanner = createStubScanner();
    const testInspector = createTestRunnerInspector();

    // Track S finalize must run existing integration regression (Minor m-3)
    const intS = setupTicketIntegrationBranch(repo, 6, "small-regression", "S");
    const finS = "tickets/6/finalize";
    runGit(repo.workDir, ["checkout", "-b", finS]);
    writeRepoFile(
      repo.workDir,
      "docs/tickets/ticket_6/99-acceptance.md",
      "---\nticket_id: ticket_6\ntrack: S\nverdict: pending\n---\n\n# Acceptance\n",
    );
    // Break existing integration test to prove Track S finalize catches regression
    writeRepoFile(
      repo.workDir,
      "tests/integration/existing.integration.test.ts",
      [
        'import assert from "node:assert/strict";',
        'import { test } from "node:test";',
        'test("existing integration regression", () => { assert.equal(2 * 2, 5); });',
        "",
      ].join("\n"),
    );
    runGit(repo.workDir, ["add", "."]);
    runGit(repo.workDir, ["commit", "-m", "test: simulate regression on existing integration"]);
    runGit(repo.workDir, ["push", "-u", "origin", finS]);

    const eventS = writeEventFile(repo.rootDir, ["track:S"]);
    const trackSRegressionFail = await validator.validate(
      { source: "ci", repoRoot: repo.workDir, headRef: finS, baseRef: intS, eventPath: eventS },
      { runChecks: true, commandRunner, stubScanner, testInspector },
    );
    assert.equal(trackSRegressionFail.ok, false);

    // Fix integration test, leave a stub in src/ but also mention stub in docs/ & tests/
    writeRepoFile(
      repo.workDir,
      "tests/integration/existing.integration.test.ts",
      [
        'import assert from "node:assert/strict";',
        'import { test } from "node:test";',
        'test("existing integration regression", () => { assert.equal(2 * 2, 4); });',
        "",
      ].join("\n"),
    );
    writeRepoFile(
      repo.workDir,
      "docs/specs/note.md",
      "Docs mentioning @spec-guard-stub:ticket_6 must NOT trigger false positive.\n",
    );
    writeRepoFile(
      repo.workDir,
      "tests/unit/stub-ref.test.ts",
      [
        'import assert from "node:assert/strict";',
        'import { test } from "node:test";',
        'test("stub reference mention", () => {',
        '  const marker = "@spec-guard-stub:ticket_6";',
        "  assert.ok(marker.length > 0);",
        "});",
        "",
      ].join("\n"),
    );
    writeRepoFile(
      repo.workDir,
      "src/leftover.ts",
      "// @spec-guard-stub:ticket_6\nexport const todo = 1;\n",
    );
    runGit(repo.workDir, ["add", "."]);
    runGit(repo.workDir, ["commit", "-m", "chore: leftover stub in src"]);
    runGit(repo.workDir, ["push", "origin", finS]);

    // Direct StubScanner check: ignores docs/ and tests/, finds only src/leftover.ts
    const scanWithSrc = await stubScanner.scan({ repoRoot: repo.workDir, ticketId: 6 });
    assert.equal(scanWithSrc.length, 1);
    assert.equal(scanWithSrc[0]?.filePath, "src/leftover.ts");

    const stubRemainingFail = await validator.validate(
      { source: "ci", repoRoot: repo.workDir, headRef: finS, baseRef: intS, eventPath: eventS },
      { runChecks: true, commandRunner, stubScanner, testInspector },
    );
    assert.equal(stubRemainingFail.ok, false);

    // Remove src stub (docs/ & tests/ mentions remain) -> StubScanner returns 0 and finalize passes
    runGit(repo.workDir, ["rm", "src/leftover.ts"]);
    runGit(repo.workDir, ["commit", "-m", "chore: remove src stub"]);
    runGit(repo.workDir, ["push", "origin", finS]);

    const scanClean = await stubScanner.scan({ repoRoot: repo.workDir, ticketId: 6 });
    assert.equal(scanClean.length, 0);

    const finalizePass = await validator.validate(
      { source: "ci", repoRoot: repo.workDir, headRef: finS, baseRef: intS, eventPath: eventS },
      { runChecks: true, commandRunner, stubScanner, testInspector },
    );
    assert.equal(finalizePass.ok, true, finalizePass.summary);

    // int -> stg requires verdict: accepted (reject pending, pass accepted)
    runGit(repo.workDir, ["checkout", intS]);
    writeRepoFile(
      repo.workDir,
      "docs/tickets/ticket_6/99-acceptance.md",
      "---\nticket_id: ticket_6\ntrack: S\nverdict: pending\n---\n\n# Acceptance\n",
    );
    runGit(repo.workDir, ["add", "."]);
    runGit(repo.workDir, ["commit", "-m", "docs: add pending acceptance on intS"]);
    runGit(repo.workDir, ["push", "origin", intS]);

    const intToStgPendingFail = await validator.validate(
      { source: "ci", repoRoot: repo.workDir, headRef: intS, baseRef: "stg", eventPath: eventS },
      { runChecks: false, commandRunner },
    );
    assert.equal(intToStgPendingFail.ok, false);

    writeRepoFile(
      repo.workDir,
      "docs/tickets/ticket_6/99-acceptance.md",
      "---\nticket_id: ticket_6\ntrack: S\nverdict: accepted\n---\n\n# Acceptance\n",
    );
    runGit(repo.workDir, ["add", "."]);
    runGit(repo.workDir, ["commit", "-m", "docs: mark acceptance accepted on intS"]);
    runGit(repo.workDir, ["push", "origin", intS]);

    const intToStgAcceptedPass = await validator.validate(
      { source: "ci", repoRoot: repo.workDir, headRef: intS, baseRef: "stg", eventPath: eventS },
      { runChecks: true, commandRunner, stubScanner, testInspector },
    );
    assert.equal(intToStgAcceptedPass.ok, true, intToStgAcceptedPass.summary);

    // stg -> main direction check + generic @spec-guard-stub:ticket_[0-9]+ scan (Minor m-3)
    const badReleaseHead = await validator.validate(
      {
        source: "preflight",
        repoRoot: repo.workDir,
        headRef: intS,
        baseRef: "main",
        labels: [],
        isDraft: false,
      },
      { runChecks: false, commandRunner },
    );
    assert.equal(badReleaseHead.ok, false);

    runGit(repo.workDir, ["checkout", "stg"]);
    writeRepoFile(
      repo.workDir,
      "src/rogue-stub.ts",
      "// @spec-guard-stub:ticket_99\nexport const rogue = true;\n",
    );
    runGit(repo.workDir, ["add", "."]);
    runGit(repo.workDir, ["commit", "-m", "chore: rogue stub ticket_99"]);
    runGit(repo.workDir, ["push", "origin", "stg"]);

    const releaseStubFail = await validator.validate(
      {
        source: "ci",
        repoRoot: repo.workDir,
        headRef: "stg",
        baseRef: "main",
      },
      { runChecks: true, commandRunner, stubScanner, testInspector },
    );
    assert.equal(releaseStubFail.ok, false);

    // Clean rogue stub -> stg -> main Release PR passes with runChecks: true
    runGit(repo.workDir, ["rm", "src/rogue-stub.ts"]);
    runGit(repo.workDir, ["commit", "-m", "chore: remove rogue stub"]);
    runGit(repo.workDir, ["push", "origin", "stg"]);

    const releasePass = await validator.validate(
      {
        source: "ci",
        repoRoot: repo.workDir,
        headRef: "stg",
        baseRef: "main",
      },
      { runChecks: true, commandRunner, stubScanner, testInspector },
    );
    assert.equal(releasePass.ok, true, releasePass.summary);
  });

  it("allows Track M spec PR with passing unit tests and Red integration tests against stubs", async () => {
    const repo = createTempGitRepo();
    const intM = setupTicketIntegrationBranch(repo, 8, "spec-red-int", "M");
    const specM = "tickets/8/spec";
    runGit(repo.workDir, ["checkout", "-b", specM]);
    writeRepoFile(
      repo.workDir,
      "src/feature.ts",
      '// @spec-guard-stub:ticket_8\nexport function runFeature(): string { throw new Error("Not implemented (@spec-guard-stub:ticket_8)"); }\n',
    );
    writeRepoFile(
      repo.workDir,
      "tests/integration/feature.integration.test.ts",
      [
        'import assert from "node:assert/strict";',
        'import { test } from "node:test";',
        'import { runFeature } from "../../src/feature.ts";',
        'test("feature integration stub red", () => { assert.equal(runFeature(), "ok"); });',
        "",
      ].join("\n"),
    );
    runGit(repo.workDir, ["add", "."]);
    runGit(repo.workDir, ["commit", "-m", "spec: add stub and preceding integration test"]);
    runGit(repo.workDir, ["push", "-u", "origin", specM]);

    const validator = createTicketGuardValidator();
    const commandRunner = createHybridCommandRunner();
    const testInspector = createTestRunnerInspector();
    const eventM = writeEventFile(repo.rootDir, ["track:M"]);

    const specPass = await validator.validate(
      { source: "ci", repoRoot: repo.workDir, headRef: specM, baseRef: intM, eventPath: eventM },
      { runChecks: true, commandRunner, testInspector },
    );
    assert.equal(specPass.ok, true, specPass.summary);
  });

  it("shares SSOT validation across CI and preflight adapters, enforces MarkdownLinkChecker with runChecks=false, and supports CLI modes", async () => {
    const repo = createTempGitRepo();
    const intBranch = setupTicketIntegrationBranch(repo, 7, "ssot-links", "M");
    const specBranch = "tickets/7/spec";
    runGit(repo.workDir, ["checkout", "-b", specBranch]);
    writeRepoFile(
      repo.workDir,
      "docs/specs/broken.md",
      "# Broken\nSee [missing](./missing-target.md) and [ok](../../README.md).\n",
    );
    runGit(repo.workDir, ["add", "."]);
    runGit(repo.workDir, ["commit", "-m", "docs: broken relative link"]);
    runGit(repo.workDir, ["push", "-u", "origin", specBranch]);

    const linkChecker = createMarkdownLinkChecker();
    const issues = await linkChecker.check({
      repoRoot: repo.workDir,
      targetFiles: ["docs/specs/broken.md"],
    });
    assert.equal(issues.length, 1);
    assert.equal(issues[0]?.linkTarget, "./missing-target.md");

    const validator = createTicketGuardValidator();
    const commandRunner = createHybridCommandRunner();
    const eventPath = writeEventFile(repo.rootDir, ["track:M"]);
    const ciInput: CiGuardInput = {
      source: "ci",
      repoRoot: repo.workDir,
      headRef: specBranch,
      baseRef: intBranch,
      eventPath,
    };
    const preflightInput: PreflightGuardInput = {
      source: "preflight",
      repoRoot: repo.workDir,
      headRef: specBranch,
      baseRef: intBranch,
      labels: ["track:M"],
      isDraft: false,
      changedFiles: ["docs/specs/broken.md"],
    };

    // runChecks: false skips subprocess checks only; MarkdownLinkChecker MUST still fail broken links
    const ciResult = await validator.validate(ciInput, { runChecks: false, commandRunner });
    const preflightResult = await validator.validate(preflightInput, {
      runChecks: false,
      commandRunner,
    });
    assert.equal(ciResult.ok, false);
    assert.equal(preflightResult.ok, false);
    assert.equal(ciResult.phase, preflightResult.phase);
    assert.equal(ciResult.track, preflightResult.track);

    // Fix broken link -> CLI CI & preflight modes return exit code 0; invalid CLI args return exit code 2
    writeRepoFile(repo.workDir, "docs/specs/broken.md", "# Fixed\nSee [ok](../../README.md).\n");
    runGit(repo.workDir, ["add", "."]);
    runGit(repo.workDir, ["commit", "-m", "docs: fix relative link"]);
    runGit(repo.workDir, ["push", "origin", specBranch]);

    const parsedCi = parseGuardCliArgs(["--ci", "--repo", repo.workDir], {
      HEAD_REF: specBranch,
      BASE_REF: intBranch,
      GITHUB_EVENT_PATH: eventPath,
    });
    assert.equal(parsedCi.source, "ci");
    assert.equal(parsedCi.headRef, specBranch);

    const parsedPreflight = parseGuardCliArgs([
      "--preflight",
      "--repo",
      repo.workDir,
      "--head",
      specBranch,
      "--base",
      intBranch,
      "--labels",
      "track:M",
      "--no-checks",
    ]);
    assert.equal(parsedPreflight.source, "preflight");

    const cliCiPass = await runGuardCli(
      ["--ci", "--repo", repo.workDir],
      { HEAD_REF: specBranch, BASE_REF: intBranch, GITHUB_EVENT_PATH: eventPath },
      { runChecks: false, commandRunner },
    );
    assert.equal(cliCiPass, 0);

    const cliPreflightPass = await runGuardCli(
      [
        "--preflight",
        "--repo",
        repo.workDir,
        "--head",
        specBranch,
        "--base",
        intBranch,
        "--labels",
        "track:M",
        "--no-checks",
      ],
      {},
      { commandRunner },
    );
    assert.equal(cliPreflightPass, 0);

    const cliViolation = await runGuardCli(
      [
        "--preflight",
        "--repo",
        repo.workDir,
        "--head",
        "tickets/99/req",
        "--base",
        intBranch,
        "--labels",
        "track:M",
        "--no-checks",
      ],
      {},
      { commandRunner },
    );
    assert.equal(cliViolation, 1);

    const cliSyntaxError = await runGuardCli(["--ci", "--unknown-flag"], {});
    assert.equal(cliSyntaxError, 2);
  });
});
