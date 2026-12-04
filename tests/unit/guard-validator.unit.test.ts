import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, it } from "node:test";
import {
  type MarkdownLinkCheckOptions,
  type MarkdownLinkIssue,
  PHASE_GATE_MATRIX,
  type PreflightGuardInput,
  type StubScanOptions,
  type TestRunnerInspector,
  type TestRunOptions,
} from "../../src/contracts/guard.ts";
import type {
  GuardPhase,
  StubMatch,
  TestRunnerSummary,
  TestSuiteKind,
  Track,
} from "../../src/contracts/types.ts";
import type { CommandRunner } from "../../src/contracts/vcs-adapter.ts";
import { parseGuardCliArgs, runGuardCli } from "../../src/guard/cli.ts";
import {
  createGuardInputAdapter,
  createMarkdownLinkChecker,
  createStubScanner,
  createTestRunnerInspector,
  createTicketGuardValidator,
} from "../../src/guard/validator.ts";

const createdTempDirs: string[] = [];

afterEach(() => {
  while (createdTempDirs.length > 0) {
    const dir = createdTempDirs.pop();
    if (dir !== undefined) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

function createTempDir(prefix = "spec-guard-unit-gd-"): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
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

function writeReqFile(
  rootDir: string,
  ticketId: number,
  track: Track,
  options?: { readonly crlf?: boolean; readonly status?: string },
): string {
  const relPath = `docs/tickets/ticket_${ticketId}/01-business-req.md`;
  const eol = options?.crlf ? "\r\n" : "\n";
  const content = [
    "---",
    `ticket_id: ticket_${ticketId}`,
    'title: "my-feature"',
    `track: ${track}`,
    `status: ${options?.status ?? "accepted"}`,
    "---",
    "",
    `# Ticket ${ticketId}`,
    "",
  ].join(eol);
  writeFileAt(rootDir, relPath, content);
  return relPath;
}

function writeAcceptanceFile(
  rootDir: string,
  ticketId: number,
  track: Track,
  verdict: "pending" | "accepted",
  crlf = false,
): string {
  const relPath = `docs/tickets/ticket_${ticketId}/99-acceptance.md`;
  const eol = crlf ? "\r\n" : "\n";
  const content = [
    "---",
    `ticket_id: ticket_${ticketId}`,
    `track: ${track}`,
    `verdict: ${verdict}`,
    "---",
    "",
    `# Acceptance ${ticketId}`,
    "",
  ].join(eol);
  writeFileAt(rootDir, relPath, content);
  return relPath;
}

function isNonStubError(err: unknown): boolean {
  return err instanceof Error && !err.message.includes("@spec-guard-stub:");
}

function createFakeCommandRunner(options?: {
  readonly typecheckExitCode?: number;
  readonly lintExitCode?: number;
  readonly calls?: string[];
}): CommandRunner {
  const typecheckExit = options?.typecheckExitCode ?? 0;
  const lintExit = options?.lintExitCode ?? 0;
  return {
    async run(command, args) {
      options?.calls?.push(`${command} ${args.join(" ")}`);
      if (command === "npm" && args[1] === "typecheck") {
        return {
          exitCode: typecheckExit,
          stdout: typecheckExit === 0 ? "ok" : "",
          stderr: typecheckExit === 0 ? "" : "TS error",
        };
      }
      if (command === "npm" && args[1] === "lint") {
        return {
          exitCode: lintExit,
          stdout: lintExit === 0 ? "ok" : "",
          stderr: lintExit === 0 ? "" : "Biome error",
        };
      }
      return { exitCode: 0, stdout: "", stderr: "" };
    },
  };
}

function createFakeTestInspector(
  handler: (options: TestRunOptions) => TestRunnerSummary,
): TestRunnerInspector {
  const real = createTestRunnerInspector();
  return {
    inspectOutput(suite: TestSuiteKind, output: string, exitCode: number): TestRunnerSummary {
      return real.inspectOutput(suite, output, exitCode);
    },
    async runSuite(options: TestRunOptions): Promise<TestRunnerSummary> {
      return handler(options);
    },
  };
}

describe("guard branch and PR direction parser", () => {
  it("parses valid work-to-int, int-to-stg, and stg-to-main directions", async () => {
    const repoRoot = createTempDir();
    const validator = createTicketGuardValidator();
    const reqPath = writeReqFile(repoRoot, 12, "M");
    writeAcceptanceFile(repoRoot, 12, "M", "pending");
    writeFileAt(repoRoot, "docs/specs/x.md", "# Spec X\n");
    writeFileAt(repoRoot, "src/a.ts", "export const a = 1;\n");

    const reqRes = await validator.validate(
      {
        source: "preflight",
        repoRoot,
        headRef: "tickets/12/req",
        baseRef: "tickets/12/int-my-feature",
        labels: ["track:M"],
        isDraft: false,
        changedFiles: [reqPath],
      },
      { runChecks: false },
    );
    assert.equal(reqRes.ok, true, reqRes.summary);
    assert.equal(reqRes.phase, "req");
    assert.deepEqual(reqRes.direction, {
      kind: "work-to-int",
      ticketId: 12,
      titleSlug: "my-feature",
      workKind: "req",
      workBranchSuffix: "req",
      headBranch: "tickets/12/req",
      baseBranch: "tickets/12/int-my-feature",
    });

    const specRes = await validator.validate(
      {
        source: "preflight",
        repoRoot,
        headRef: "tickets/12/spec",
        baseRef: "tickets/12/int-my-feature",
        labels: ["track:M"],
        isDraft: false,
        changedFiles: ["docs/specs/x.md"],
      },
      { runChecks: false },
    );
    assert.equal(specRes.ok, true, specRes.summary);
    assert.equal(specRes.phase, "spec");
    assert.equal(specRes.direction?.kind, "work-to-int");
    if (specRes.direction?.kind === "work-to-int") {
      assert.equal(specRes.direction.workKind, "spec");
    }

    const specRevRes = await validator.validate(
      {
        source: "preflight",
        repoRoot,
        headRef: "tickets/12/spec-rev2",
        baseRef: "tickets/12/int-my-feature",
        labels: ["track:M"],
        isDraft: false,
        changedFiles: ["docs/specs/x.md"],
      },
      { runChecks: false },
    );
    assert.equal(specRevRes.ok, true, specRevRes.summary);
    assert.equal(specRevRes.phase, "spec-rev");
    if (specRevRes.direction?.kind === "work-to-int") {
      assert.equal(specRevRes.direction.workKind, "spec-rev");
      assert.equal(specRevRes.direction.revision, 2);
    }

    const taskDraftRes = await validator.validate(
      {
        source: "preflight",
        repoRoot,
        headRef: "tickets/12/task_1",
        baseRef: "tickets/12/int-my-feature",
        labels: ["track:M"],
        isDraft: true,
        changedFiles: ["src/a.ts"],
      },
      { runChecks: false },
    );
    assert.equal(taskDraftRes.ok, true, taskDraftRes.summary);
    assert.equal(taskDraftRes.phase, "task-draft");
    if (taskDraftRes.direction?.kind === "work-to-int") {
      assert.equal(taskDraftRes.direction.workKind, "task");
      assert.equal(taskDraftRes.direction.taskId, "1");
    }

    const taskFixDraftRes = await validator.validate(
      {
        source: "preflight",
        repoRoot,
        headRef: "tickets/12/task_fix-1",
        baseRef: "tickets/12/int-my-feature",
        labels: ["track:M"],
        isDraft: true,
        changedFiles: ["src/a.ts"],
      },
      { runChecks: false },
    );
    assert.equal(taskFixDraftRes.ok, true, taskFixDraftRes.summary);
    assert.equal(taskFixDraftRes.phase, "task-draft");
    if (taskFixDraftRes.direction?.kind === "work-to-int") {
      assert.equal(taskFixDraftRes.direction.workKind, "task");
      assert.equal(taskFixDraftRes.direction.taskId, "fix-1");
    }

    const finRes = await validator.validate(
      {
        source: "preflight",
        repoRoot,
        headRef: "tickets/12/finalize",
        baseRef: "tickets/12/int-my-feature",
        labels: ["track:M"],
        isDraft: false,
        changedFiles: ["docs/tickets/ticket_12/99-acceptance.md"],
      },
      { runChecks: false },
    );
    assert.equal(finRes.ok, true, finRes.summary);
    assert.equal(finRes.phase, "finalize");

    writeAcceptanceFile(repoRoot, 12, "M", "accepted");
    const stgRes = await validator.validate(
      {
        source: "preflight",
        repoRoot,
        headRef: "tickets/12/int-my-feature",
        baseRef: "stg",
        labels: ["track:M"],
        isDraft: false,
        changedFiles: ["src/a.ts"],
      },
      { runChecks: false },
    );
    assert.equal(stgRes.ok, true, stgRes.summary);
    assert.equal(stgRes.phase, "int-to-stg");
    assert.deepEqual(stgRes.direction, {
      kind: "int-to-stg",
      ticketId: 12,
      titleSlug: "my-feature",
      headBranch: "tickets/12/int-my-feature",
      baseBranch: "stg",
    });

    const releaseRes = await validator.validate(
      {
        source: "preflight",
        repoRoot,
        headRef: "stg",
        baseRef: "main",
        labels: [],
        isDraft: false,
        changedFiles: ["src/a.ts"],
      },
      { runChecks: false },
    );
    assert.equal(releaseRes.ok, true, releaseRes.summary);
    assert.equal(releaseRes.phase, "stg-to-main");
    assert.deepEqual(releaseRes.direction, {
      kind: "stg-to-main",
      headBranch: "stg",
      baseBranch: "main",
    });
  });

  it("rejects reserved slugs, cross-ticket PRs, invalid IDs/titles/task suffixes, and bad directions", async () => {
    const repoRoot = createTempDir();
    const validator = createTicketGuardValidator();
    writeReqFile(repoRoot, 1, "M");
    writeAcceptanceFile(repoRoot, 1, "M", "accepted");
    writeFileAt(repoRoot, "docs/specs/x.md", "# Spec X\n");

    const invalidPairs: readonly {
      readonly head: string;
      readonly base: string;
      readonly labels: readonly string[];
      readonly note: string;
    }[] = [
      { head: "tickets/1/int-req", base: "stg", labels: ["track:M"], note: "reserved req" },
      { head: "tickets/1/int-spec", base: "stg", labels: ["track:M"], note: "reserved spec" },
      {
        head: "tickets/1/int-finalize",
        base: "stg",
        labels: ["track:M"],
        note: "reserved finalize",
      },
      {
        head: "tickets/1/int-spec-rev1",
        base: "stg",
        labels: ["track:M"],
        note: "reserved spec-rev1",
      },
      {
        head: "tickets/1/spec",
        base: "tickets/1/int-spec",
        labels: ["track:M"],
        note: "reserved base slug",
      },
      {
        head: "tickets/2/spec",
        base: "tickets/1/int-demo",
        labels: ["track:M"],
        note: "cross-ticket PR",
      },
      {
        head: "tickets/abc/spec",
        base: "tickets/abc/int-demo",
        labels: ["track:M"],
        note: "non-numeric id",
      },
      {
        head: "tickets/-1/spec",
        base: "tickets/-1/int-demo",
        labels: ["track:M"],
        note: "negative id",
      },
      {
        head: "tickets/1/int-MyFeature",
        base: "stg",
        labels: ["track:M"],
        note: "uppercase title slug",
      },
      {
        head: "tickets/1/int-my_feature",
        base: "stg",
        labels: ["track:M"],
        note: "underscore in title slug",
      },
      {
        head: "tickets/1/int--bad",
        base: "stg",
        labels: ["track:M"],
        note: "leading hyphen title slug",
      },
      {
        head: "tickets/1/int-",
        base: "stg",
        labels: ["track:M"],
        note: "empty title slug",
      },
      {
        head: "tickets/1/task_",
        base: "tickets/1/int-demo",
        labels: ["track:M"],
        note: "empty task suffix",
      },
      {
        head: "tickets/1/task_Upper",
        base: "tickets/1/int-demo",
        labels: ["track:M"],
        note: "uppercase task suffix",
      },
      {
        head: "tickets/1/task_-1",
        base: "tickets/1/int-demo",
        labels: ["track:M"],
        note: "leading hyphen task suffix",
      },
      {
        head: "tickets/1/spec-rev0",
        base: "tickets/1/int-demo",
        labels: ["track:M"],
        note: "spec-rev0 disallowed",
      },
      {
        head: "tickets/1/task_1",
        base: "stg",
        labels: ["track:M"],
        note: "work branch targeting stg",
      },
      {
        head: "main",
        base: "stg",
        labels: [],
        note: "main -> stg reverse direction",
      },
      {
        head: "tickets/1/int-demo",
        base: "main",
        labels: ["track:M"],
        note: "int -> main skipping stg",
      },
    ];

    for (const item of invalidPairs) {
      const res = await validator.validate(
        {
          source: "preflight",
          repoRoot,
          headRef: item.head,
          baseRef: item.base,
          labels: item.labels,
          isDraft: false,
          changedFiles: ["docs/specs/x.md"],
        },
        { runChecks: false },
      );
      assert.equal(res.ok, false, `Expected failure for ${item.note}`);
      assert.ok(res.violations.length > 0, `Expected violation for ${item.note}`);
    }
  });
});

describe("YAML frontmatter validation", () => {
  it("parses single/double quotes, comments, blank lines, and CRLF in 01-business-req.md and 99-acceptance.md", async () => {
    const repoRoot = createTempDir();
    const validator = createTicketGuardValidator();

    writeFileAt(
      repoRoot,
      "docs/tickets/ticket_4/01-business-req.md",
      [
        "---",
        "# leading comment",
        "ticket_id: 'ticket_4' # single-quoted",
        'title: "quoted-title"',
        "",
        'track: "M" # inline comment',
        "status: 'accepted'",
        "---",
        "",
        "# Requirement",
        "",
      ].join("\r\n"),
    );

    writeFileAt(
      repoRoot,
      "docs/tickets/ticket_4/99-acceptance.md",
      [
        "---",
        'ticket_id: "ticket_4"',
        "track: 'M' # track match",
        'verdict: "accepted" # done',
        "---",
        "",
        "# Acceptance",
        "",
      ].join("\r\n"),
    );

    const finalizeRes = await validator.validate(
      {
        source: "preflight",
        repoRoot,
        headRef: "tickets/4/finalize",
        baseRef: "tickets/4/int-quoted-title",
        labels: ["track:M"],
        isDraft: false,
        changedFiles: ["docs/tickets/ticket_4/99-acceptance.md"],
      },
      { runChecks: false },
    );
    assert.equal(finalizeRes.ok, true, finalizeRes.summary);

    const stgRes = await validator.validate(
      {
        source: "preflight",
        repoRoot,
        headRef: "tickets/4/int-quoted-title",
        baseRef: "stg",
        labels: ["track:M"],
        isDraft: false,
        changedFiles: ["docs/tickets/ticket_4/99-acceptance.md"],
      },
      { runChecks: false },
    );
    assert.equal(stgRes.ok, true, stgRes.summary);
  });

  it("rejects missing frontmatter, missing files, invalid verdict, and track/ticket_id mismatches", async () => {
    const validator = createTicketGuardValidator();

    // Missing frontmatter delimiters in 01-business-req.md
    const noFmDir = createTempDir();
    writeFileAt(noFmDir, "docs/specs/x.md", "# Spec X\n");
    writeFileAt(noFmDir, "docs/tickets/ticket_1/01-business-req.md", "# No frontmatter\n");
    const noFmRes = await validator.validate(
      {
        source: "preflight",
        repoRoot: noFmDir,
        headRef: "tickets/1/spec",
        baseRef: "tickets/1/int-demo",
        labels: ["track:M"],
        isDraft: false,
        changedFiles: ["docs/specs/x.md"],
      },
      { runChecks: false },
    );
    assert.equal(noFmRes.ok, false);

    // Track spoofing in 01-business-req.md (frontmatter says S while label says track:M)
    writeReqFile(noFmDir, 1, "S");
    const reqTrackSpoof = await validator.validate(
      {
        source: "preflight",
        repoRoot: noFmDir,
        headRef: "tickets/1/task_1",
        baseRef: "tickets/1/int-demo",
        labels: ["track:M"],
        isDraft: true,
        changedFiles: ["docs/specs/x.md"],
      },
      { runChecks: false },
    );
    assert.equal(reqTrackSpoof.ok, false);

    // Mismatched ticket_id in 01-business-req.md
    writeFileAt(
      noFmDir,
      "docs/tickets/ticket_1/01-business-req.md",
      '---\nticket_id: ticket_99\ntitle: "demo"\ntrack: M\nstatus: accepted\n---\n\n# Bad\n',
    );
    const reqTicketMismatch = await validator.validate(
      {
        source: "preflight",
        repoRoot: noFmDir,
        headRef: "tickets/1/spec",
        baseRef: "tickets/1/int-demo",
        labels: ["track:M"],
        isDraft: false,
        changedFiles: ["docs/specs/x.md"],
      },
      { runChecks: false },
    );
    assert.equal(reqTicketMismatch.ok, false);

    // Missing 01-business-req.md altogether
    const missingReqDir = createTempDir();
    writeFileAt(missingReqDir, "docs/specs/x.md", "# Spec X\n");
    const missingReqRes = await validator.validate(
      {
        source: "preflight",
        repoRoot: missingReqDir,
        headRef: "tickets/1/spec",
        baseRef: "tickets/1/int-demo",
        labels: ["track:M"],
        isDraft: false,
        changedFiles: ["docs/specs/x.md"],
      },
      { runChecks: false },
    );
    assert.equal(missingReqRes.ok, false);

    // Missing 99-acceptance.md on finalize
    const missingAccDir = createTempDir();
    writeReqFile(missingAccDir, 1, "M");
    writeFileAt(missingAccDir, "docs/specs/x.md", "# Spec X\n");
    const missingAccRes = await validator.validate(
      {
        source: "preflight",
        repoRoot: missingAccDir,
        headRef: "tickets/1/finalize",
        baseRef: "tickets/1/int-demo",
        labels: ["track:M"],
        isDraft: false,
        changedFiles: ["docs/specs/x.md"],
      },
      { runChecks: false },
    );
    assert.equal(missingAccRes.ok, false);

    // 99-acceptance.md verdict: pending allowed on finalize, rejected on int-to-stg
    writeAcceptanceFile(missingAccDir, 1, "M", "pending");
    const pendingFinalize = await validator.validate(
      {
        source: "preflight",
        repoRoot: missingAccDir,
        headRef: "tickets/1/finalize",
        baseRef: "tickets/1/int-demo",
        labels: ["track:M"],
        isDraft: false,
        changedFiles: ["docs/tickets/ticket_1/99-acceptance.md"],
      },
      { runChecks: false },
    );
    assert.equal(pendingFinalize.ok, true, pendingFinalize.summary);

    const pendingStg = await validator.validate(
      {
        source: "preflight",
        repoRoot: missingAccDir,
        headRef: "tickets/1/int-demo",
        baseRef: "stg",
        labels: ["track:M"],
        isDraft: false,
        changedFiles: ["docs/tickets/ticket_1/99-acceptance.md"],
      },
      { runChecks: false },
    );
    assert.equal(pendingStg.ok, false);

    // Invalid verdict string in 99-acceptance.md rejected on finalize and int-to-stg
    writeFileAt(
      missingAccDir,
      "docs/tickets/ticket_1/99-acceptance.md",
      "---\nticket_id: ticket_1\ntrack: M\nverdict: invalid-status\n---\n\n# Bad\n",
    );
    const badVerdictFin = await validator.validate(
      {
        source: "preflight",
        repoRoot: missingAccDir,
        headRef: "tickets/1/finalize",
        baseRef: "tickets/1/int-demo",
        labels: ["track:M"],
        isDraft: false,
        changedFiles: ["docs/tickets/ticket_1/99-acceptance.md"],
      },
      { runChecks: false },
    );
    assert.equal(badVerdictFin.ok, false);

    // Track mismatch in 99-acceptance.md (frontmatter says S while PR label is track:M)
    writeAcceptanceFile(missingAccDir, 1, "S", "accepted");
    const accTrackSpoof = await validator.validate(
      {
        source: "preflight",
        repoRoot: missingAccDir,
        headRef: "tickets/1/int-demo",
        baseRef: "stg",
        labels: ["track:M"],
        isDraft: false,
        changedFiles: ["docs/tickets/ticket_1/99-acceptance.md"],
      },
      { runChecks: false },
    );
    assert.equal(accTrackSpoof.ok, false);

    // Mismatched ticket_id in 99-acceptance.md
    writeFileAt(
      missingAccDir,
      "docs/tickets/ticket_1/99-acceptance.md",
      "---\nticket_id: ticket_99\ntrack: M\nverdict: accepted\n---\n\n# Bad\n",
    );
    const badAccTicket = await validator.validate(
      {
        source: "preflight",
        repoRoot: missingAccDir,
        headRef: "tickets/1/int-demo",
        baseRef: "stg",
        labels: ["track:M"],
        isDraft: false,
        changedFiles: ["docs/tickets/ticket_1/99-acceptance.md"],
      },
      { runChecks: false },
    );
    assert.equal(badAccTicket.ok, false);
  });
});

describe("DefaultStubScanner", () => {
  it("distinguishes specific ticketId vs all-tickets, respects default exclusions, and records exact filePath and line", async () => {
    const repoRoot = createTempDir();
    const scanner = createStubScanner();

    writeFileAt(
      repoRoot,
      "src/feature.ts",
      [
        "export function alpha(): void {}",
        "",
        "// @spec-guard-stub:ticket_1",
        "export function beta(): void {}",
      ].join("\n"),
    );
    writeFileAt(repoRoot, "src/other.ts", "// @spec-guard-stub:ticket_10\nexport const x = 1;\n");
    writeFileAt(
      repoRoot,
      ".agents/plugins/spec-guard/dummy.json",
      '// @spec-guard-stub:ticket_1\n{"ok":true}\n',
    );
    // Default excluded paths must NOT be scanned
    writeFileAt(repoRoot, "docs/specs/guide.md", "Reference @spec-guard-stub:ticket_1\n");
    writeFileAt(repoRoot, "tests/unit/sample.test.ts", 'const s = "@spec-guard-stub:ticket_1";\n');
    writeFileAt(repoRoot, "node_modules/pkg/index.js", "// @spec-guard-stub:ticket_1\n");
    writeFileAt(repoRoot, ".git/COMMIT_EDITMSG", "@spec-guard-stub:ticket_1\n");

    const ticket1Matches = await scanner.scan({ repoRoot, ticketId: 1 });
    assert.equal(ticket1Matches.length, 2);
    const srcMatch = ticket1Matches.find((m) => m.filePath === "src/feature.ts");
    assert.ok(srcMatch !== undefined);
    assert.equal(srcMatch.line, 3);
    assert.equal(srcMatch.marker, "@spec-guard-stub:ticket_1");
    assert.ok(srcMatch.ticketId === "1" || srcMatch.ticketId === "ticket_1");
    // Must not falsely match ticket_10 when searching ticket_1
    assert.equal(
      ticket1Matches.some((m) => m.filePath === "src/other.ts"),
      false,
    );

    const allMatches = await scanner.scan({ repoRoot });
    assert.equal(allMatches.length, 3);
    assert.ok(allMatches.some((m) => m.filePath === "src/other.ts" && m.line === 1));
    assert.equal(
      allMatches.some((m) => m.filePath.startsWith("docs/") || m.filePath.startsWith("tests/")),
      false,
    );
  });
});

describe("DefaultTestRunnerInspector.inspectOutput", () => {
  it("parses passing TAP summaries accurately", () => {
    const inspector = createTestRunnerInspector();
    const tap = [
      "TAP version 13",
      "# Subtest: sample",
      "ok 1 - sample",
      "  ---",
      "  duration_ms: 1.25",
      "  type: 'test'",
      "  ...",
      "1..1",
      "# tests 5",
      "# suites 2",
      "# pass 5",
      "# fail 0",
      "# cancelled 0",
      "# skipped 0",
      "# todo 0",
      "# duration_ms 109.863901",
    ].join("\n");

    const summary = inspector.inspectOutput("unit", tap, 0);
    assert.equal(summary.suite, "unit");
    assert.equal(summary.exitCode, 0);
    assert.equal(summary.total, 5);
    assert.equal(summary.passed, 5);
    assert.equal(summary.failed, 0);
    assert.equal(summary.skipped, 0);
    assert.ok(Math.abs(summary.durationMs - 109.863901) < 0.001);
    assert.equal(summary.hasLoadError, false);
  });

  it("detects empty suites (# tests 0) and distinguishes assertion failures from load/syntax errors", () => {
    const inspector = createTestRunnerInspector();

    const emptyTap = [
      "TAP version 13",
      "1..0",
      "# tests 0",
      "# suites 0",
      "# pass 0",
      "# fail 0",
      "# cancelled 0",
      "# skipped 0",
      "# todo 0",
      "# duration_ms 6.2608",
    ].join("\n");
    const emptySummary = inspector.inspectOutput("unit", emptyTap, 0);
    assert.equal(emptySummary.total, 0);
    assert.equal(emptySummary.skipped, 0);
    assert.equal(emptySummary.hasLoadError, false);

    // Normal assertion failure + skipped test (NOT a module load error)
    const assertionFailTap = [
      "TAP version 13",
      "# Subtest: p",
      "ok 1 - p",
      "# Subtest: f",
      "not ok 2 - f",
      "  ---",
      "  duration_ms: 0.8979",
      "  type: 'test'",
      "  location: '/tmp/fs.test.ts:4:1'",
      "  failureType: 'testCodeFailure'",
      "  error: |-",
      "    Expected values to be strictly equal:",
      "    1 !== 2",
      "  code: 'ERR_ASSERTION'",
      "  name: 'AssertionError'",
      "  ...",
      "# Subtest: s",
      "ok 3 - s # SKIP",
      "1..3",
      "# tests 3",
      "# suites 0",
      "# pass 1",
      "# fail 1",
      "# cancelled 0",
      "# skipped 1",
      "# todo 0",
      "# duration_ms 98.3142",
    ].join("\n");
    const failSkipSummary = inspector.inspectOutput("unit", assertionFailTap, 1);
    assert.equal(failSkipSummary.total, 3);
    assert.equal(failSkipSummary.passed, 1);
    assert.equal(failSkipSummary.failed, 1);
    assert.equal(failSkipSummary.skipped, 1);
    assert.equal(failSkipSummary.hasLoadError, false);

    // ERR_MODULE_NOT_FOUND load failure
    const moduleNotFoundTap = [
      "TAP version 13",
      "# Error [ERR_MODULE_NOT_FOUND]: Cannot find module '/tmp/missing.ts'",
      "# Subtest: /tmp/bad.test.ts",
      "not ok 1 - /tmp/bad.test.ts",
      "  ---",
      "  duration_ms: 63.6855",
      "  type: 'test'",
      "  location: '/tmp/bad.test.ts:1:1'",
      "  failureType: 'testCodeFailure'",
      "  exitCode: 1",
      "  error: 'test failed'",
      "  code: 'ERR_TEST_FAILURE'",
      "  ...",
      "1..1",
      "# tests 1",
      "# suites 0",
      "# pass 0",
      "# fail 1",
      "# cancelled 0",
      "# skipped 0",
      "# todo 0",
      "# duration_ms 70.9603",
    ].join("\n");
    const loadErrSummary = inspector.inspectOutput("unit", moduleNotFoundTap, 1);
    assert.equal(loadErrSummary.total, 1);
    assert.equal(loadErrSummary.failed, 1);
    assert.equal(loadErrSummary.hasLoadError, true);

    // ERR_INVALID_TYPESCRIPT_SYNTAX load failure
    const syntaxErrTap = [
      "TAP version 13",
      "# SyntaxError [ERR_INVALID_TYPESCRIPT_SYNTAX]: Expression expected",
      "# Subtest: /tmp/syntax.test.ts",
      "not ok 1 - /tmp/syntax.test.ts",
      "  ---",
      "  failureType: 'testCodeFailure'",
      "  exitCode: 1",
      "  error: 'test failed'",
      "  code: 'ERR_TEST_FAILURE'",
      "  ...",
      "1..1",
      "# tests 1",
      "# pass 0",
      "# fail 1",
      "# skipped 0",
      "# duration_ms 74.8225",
    ].join("\n");
    const syntaxErrSummary = inspector.inspectOutput("integration", syntaxErrTap, 1);
    assert.equal(syntaxErrSummary.suite, "integration");
    assert.equal(syntaxErrSummary.hasLoadError, true);

    const crashedSummary = inspector.inspectOutput("unit", "", 1);
    assert.equal(crashedSummary.exitCode, 1);
    assert.equal(crashedSummary.hasLoadError, true);
  });
});

describe("DefaultMarkdownLinkChecker", () => {
  it("validates relative targets, anchors, empty targets, titles, and ignores fenced/inline code", async () => {
    const repoRoot = createTempDir();
    const checker = createMarkdownLinkChecker();

    writeFileAt(repoRoot, "README.md", "# Root\n");
    writeFileAt(repoRoot, "docs/specs/target.md", "# Target\n\n## Section\n");
    writeFileAt(
      repoRoot,
      "docs/specs/doc.md",
      [
        "# Doc",
        "",
        'Valid: [target](./target.md), [section](./target.md#section), [root](../../README.md), [titled](./target.md "Title").',
        "External/anchor: [ext](https://example.com/404.md), [hash](#local).",
        "Inline code ignored: `[ignored](./nope-inline.md)`.",
        "",
        "```markdown",
        "[ignored-in-fence](./nope-fence.md)",
        "[empty-in-fence]()",
        "```",
        "",
        "Broken missing: [broken](./missing-file.md#anchor).",
        "Broken empty: [empty]() and [blank](   ).",
        "",
      ].join("\n"),
    );

    const issues = await checker.check({
      repoRoot,
      targetFiles: ["docs/specs/doc.md"],
    });
    assert.equal(issues.length, 3);

    const missing = issues.find((i) => i.reason === "missing-target");
    assert.ok(missing !== undefined);
    assert.equal(missing.sourceFile, "docs/specs/doc.md");
    assert.equal(missing.line, 12);
    assert.equal(missing.linkTarget, "./missing-file.md#anchor");

    const empties = issues.filter((i) => i.reason === "empty-target");
    assert.equal(empties.length, 2);
    assert.ok(empties.every((e) => e.line === 13));
  });
});

describe("parseGuardCliArgs and runGuardCli", () => {
  it("parses CI and preflight flags with CLI > env fallback precedence", () => {
    // CLI flags override env vars
    const cliWins = parseGuardCliArgs(
      [
        "--ci",
        "--repo",
        "/cli/repo",
        "--head",
        "tickets/1/spec",
        "--base",
        "tickets/1/int-demo",
        "--event",
        "/cli/event.json",
      ],
      {
        GITHUB_WORKSPACE: "/env/workspace",
        HEAD_REF: "env-head",
        GITHUB_HEAD_REF: "gh-head",
        BASE_REF: "env-base",
        GITHUB_BASE_REF: "gh-base",
        GITHUB_EVENT_PATH: "/env/gh-event.json",
        EVENT_PATH: "/env/event.json",
      },
    );
    assert.equal(cliWins.source, "ci");
    assert.equal(cliWins.repoRoot, "/cli/repo");
    assert.equal(cliWins.headRef, "tickets/1/spec");
    assert.equal(cliWins.baseRef, "tickets/1/int-demo");
    if (cliWins.source === "ci") {
      assert.equal(cliWins.eventPath, "/cli/event.json");
    }

    // Primary env vars beat secondary env vars
    const primaryEnv = parseGuardCliArgs(["--ci"], {
      GITHUB_WORKSPACE: "/env/ws",
      HEAD_REF: "head-primary",
      GITHUB_HEAD_REF: "head-secondary",
      BASE_REF: "base-primary",
      GITHUB_BASE_REF: "base-secondary",
      GITHUB_EVENT_PATH: "/gh/event.json",
      EVENT_PATH: "/alt/event.json",
    });
    assert.equal(primaryEnv.source, "ci");
    assert.equal(primaryEnv.repoRoot, "/env/ws");
    assert.equal(primaryEnv.headRef, "head-primary");
    assert.equal(primaryEnv.baseRef, "base-primary");
    if (primaryEnv.source === "ci") {
      assert.equal(primaryEnv.eventPath, "/gh/event.json");
    }

    // Secondary env vars used when primary missing
    const secondaryEnv = parseGuardCliArgs(["--ci"], {
      GITHUB_HEAD_REF: "head-secondary",
      GITHUB_BASE_REF: "base-secondary",
      EVENT_PATH: "/alt/event.json",
    });
    assert.equal(secondaryEnv.headRef, "head-secondary");
    assert.equal(secondaryEnv.baseRef, "base-secondary");
    if (secondaryEnv.source === "ci") {
      assert.equal(secondaryEnv.eventPath, "/alt/event.json");
    }

    // Preflight flags
    const preflight = parseGuardCliArgs([
      "--preflight",
      "--repo",
      "/local/repo",
      "--head",
      "tickets/1/task_1",
      "--base",
      "tickets/1/int-demo",
      "--labels",
      "track:M,gate1:approved",
      "--draft",
      "--no-checks",
    ]);
    assert.equal(preflight.source, "preflight");
    if (preflight.source === "preflight") {
      assert.deepEqual(preflight.labels, ["track:M", "gate1:approved"]);
      assert.equal(preflight.isDraft, true);
      assert.equal(preflight.runChecks, false);
    }
  });

  it("throws argument error and returns exit code 2 on conflicting modes, missing required flags, or unknown flags, and returns 0/1 for pass/violation", async () => {
    const invalidArgvs: readonly (readonly string[])[] = [
      [],
      ["--ci", "--preflight", "--head", "a", "--base", "b"],
      ["--head", "a", "--base", "b"],
      ["--ci", "--head", "a"],
      ["--ci", "--base", "b"],
      ["--preflight", "--head", "a", "--base", "b", "--unknown"],
      ["--ci", "--head"],
    ];

    for (const argv of invalidArgvs) {
      assert.throws(() => parseGuardCliArgs(argv, {}), isNonStubError);
      const code = await runGuardCli(argv, {});
      assert.equal(code, 2, `Expected exit code 2 for argv: ${argv.join(" ")}`);
    }

    // Exit 0 on pass and Exit 1 on guard violation
    const cliRepo = createTempDir();
    writeReqFile(cliRepo, 5, "M");
    writeFileAt(cliRepo, "docs/specs/ok.md", "# OK\n");
    const cliPassCode = await runGuardCli(
      [
        "--preflight",
        "--repo",
        cliRepo,
        "--head",
        "tickets/5/spec",
        "--base",
        "tickets/5/int-demo",
        "--labels",
        "track:M",
        "--no-checks",
      ],
      {},
      {
        inputAdapter: {
          async normalize(input) {
            return {
              source: input.source,
              repoRoot: input.repoRoot,
              headRef: input.headRef,
              baseRef: input.baseRef,
              labels: input.source === "preflight" ? [...input.labels] : [],
              isDraft: input.source === "preflight" ? input.isDraft : false,
              changedFiles: ["docs/specs/ok.md"],
            };
          },
        },
      },
    );
    assert.equal(cliPassCode, 0);

    const cliViolationCode = await runGuardCli(
      [
        "--preflight",
        "--repo",
        cliRepo,
        "--head",
        "tickets/5/task_1",
        "--base",
        "tickets/5/int-demo",
        "--labels",
        "track:A",
        "--draft",
        "--no-checks",
      ],
      {},
      {
        inputAdapter: {
          async normalize(input) {
            return {
              source: input.source,
              repoRoot: input.repoRoot,
              headRef: input.headRef,
              baseRef: input.baseRef,
              labels: input.source === "preflight" ? [...input.labels] : [],
              isDraft: input.source === "preflight" ? input.isDraft : false,
              changedFiles: ["docs/specs/ok.md"],
            };
          },
        },
      },
    );
    assert.equal(cliViolationCode, 1);
  });
});

describe("DefaultTicketGuardValidator policy matrix, runChecks=false, and Phase 2 lock no-op", () => {
  it("returns policies matching PHASE_GATE_MATRIX", () => {
    const validator = createTicketGuardValidator();
    const tracks: readonly (Track | "release")[] = ["A", "S", "M", "L", "release"];
    const phases: readonly GuardPhase[] = [
      "req",
      "spec",
      "spec-rev",
      "task-draft",
      "task-ready",
      "finalize",
      "int-to-stg",
      "stg-to-main",
    ];
    for (const track of tracks) {
      for (const phase of phases) {
        assert.deepEqual(validator.getPolicy(phase, track), PHASE_GATE_MATRIX[track][phase]);
      }
    }
  });

  it("skips external subprocess checks when runChecks=false while continuing static checks", async () => {
    const repoRoot = createTempDir();
    const validator = createTicketGuardValidator();
    writeReqFile(repoRoot, 7, "M");
    writeAcceptanceFile(repoRoot, 7, "M", "accepted");
    writeFileAt(repoRoot, "docs/specs/broken.md", "# Broken\n[missing](./nope.md)\n");

    const commandCalls: string[] = [];
    let suiteInvoked = false;
    let linkCheckerInvoked = false;
    let stubScannerInvoked = false;

    const commandRunner = createFakeCommandRunner({ calls: commandCalls });
    const testInspector = createFakeTestInspector(() => {
      suiteInvoked = true;
      return { total: 1, passed: 1, failed: 0, skipped: 0, durationMs: 1 };
    });

    const spyLinkChecker = {
      async check(opts: MarkdownLinkCheckOptions): Promise<readonly MarkdownLinkIssue[]> {
        linkCheckerInvoked = true;
        return createMarkdownLinkChecker().check(opts);
      },
    };
    const spyStubScanner = {
      async scan(opts: StubScanOptions): Promise<readonly StubMatch[]> {
        stubScannerInvoked = true;
        return createStubScanner().scan(opts);
      },
    };

    const input: PreflightGuardInput = {
      source: "preflight",
      repoRoot,
      headRef: "tickets/7/finalize",
      baseRef: "tickets/7/int-demo",
      labels: ["track:M"],
      isDraft: false,
      changedFiles: ["docs/specs/broken.md", "docs/tickets/ticket_7/99-acceptance.md"],
      runChecks: false,
    };

    const res = await validator.validate(input, {
      runChecks: false,
      commandRunner,
      testInspector,
      markdownLinkChecker: spyLinkChecker,
      stubScanner: spyStubScanner,
    });

    assert.equal(res.ok, false);
    assert.equal(
      commandCalls.some((c) => c.includes("typecheck") || c.includes("lint")),
      false,
    );
    assert.equal(suiteInvoked, false);
    assert.equal(linkCheckerInvoked, true);
    assert.equal(stubScannerInvoked, true);
  });

  it("treats Track M/L task-ready enforcePublicInterfaceLock=true as Phase 2 no-op in ticket_1 and enforces Track/Gate rules", async () => {
    const repoRoot = createTempDir();
    const validator = createTicketGuardValidator();
    writeReqFile(repoRoot, 8, "M");
    writeFileAt(repoRoot, "src/contracts/types.ts", "export const x = 1;\n");
    writeFileAt(repoRoot, "src/contracts/guard.ts", "export const y = 1;\n");
    writeFileAt(repoRoot, "src/impl.ts", "export const z = 1;\n");
    writeFileAt(repoRoot, "tests/unit/a.test.ts", "export {};\n");

    assert.equal(validator.getPolicy("task-ready", "M").enforcePublicInterfaceLock, true);
    assert.equal(validator.getPolicy("task-ready", "L").enforcePublicInterfaceLock, true);

    const okRunner = createFakeCommandRunner();
    const greenInspector = createFakeTestInspector((opts) => ({
      total: 4,
      passed: 4,
      failed: 0,
      skipped: 0,
      durationMs: 10,
      suite: opts.suite,
      exitCode: 0,
      hasLoadError: false,
    }));

    // Track M and Track L task-ready touching src/contracts/*.ts MUST NOT be blocked by enforcePublicInterfaceLock in ticket_1
    const taskReadyResult = await validator.validate(
      {
        source: "preflight",
        repoRoot,
        headRef: "tickets/8/task_1",
        baseRef: "tickets/8/int-demo",
        labels: ["track:M"],
        isDraft: false,
        changedFiles: ["src/contracts/types.ts", "src/impl.ts"],
      },
      { runChecks: true, commandRunner: okRunner, testInspector: greenInspector },
    );
    assert.equal(taskReadyResult.ok, true, taskReadyResult.summary);

    writeReqFile(repoRoot, 9, "L");
    const trackLReadyResult = await validator.validate(
      {
        source: "preflight",
        repoRoot,
        headRef: "tickets/9/task_1",
        baseRef: "tickets/9/int-demo",
        labels: ["track:L"],
        isDraft: false,
        changedFiles: ["src/contracts/guard.ts", "src/impl.ts"],
      },
      { runChecks: true, commandRunner: okRunner, testInspector: greenInspector },
    );
    assert.equal(trackLReadyResult.ok, true, trackLReadyResult.summary);

    // DefaultGuardInputAdapter also normalizes preflight context
    const adapter = createGuardInputAdapter();
    const normalized = await adapter.normalize({
      source: "preflight",
      repoRoot,
      headRef: "tickets/8/task_1",
      baseRef: "tickets/8/int-demo",
      labels: ["track:M"],
      isDraft: true,
      changedFiles: ["tests/unit/a.test.ts"],
    });
    assert.deepEqual(normalized.changedFiles, ["tests/unit/a.test.ts"]);
    assert.equal(normalized.isDraft, true);
    assert.deepEqual(normalized.labels, ["track:M"]);

    // Gate 1 (task-draft) passes with assertion failures when total >= 1, skipped === 0, hasLoadError === false
    const redInspector = createFakeTestInspector((opts) => ({
      total: 2,
      passed: 0,
      failed: 2,
      skipped: 0,
      durationMs: 8,
      suite: opts.suite,
      exitCode: 1,
      hasLoadError: false,
    }));
    const gate1Pass = await validator.validate(
      {
        source: "preflight",
        repoRoot,
        headRef: "tickets/8/task_1",
        baseRef: "tickets/8/int-demo",
        labels: ["track:M"],
        isDraft: true,
        changedFiles: ["tests/unit/a.test.ts"],
      },
      {
        runChecks: true,
        commandRunner: createFakeCommandRunner({ lintExitCode: 1 }),
        testInspector: redInspector,
      },
    );
    assert.equal(gate1Pass.ok, true, gate1Pass.summary);
  });

  it("normalizes CiGuardInput from eventPath or eventPayload with NUL-delimited UTF-8 git diff and rejects missing event JSON", async () => {
    const rootDir = createTempDir();
    const remoteDir = join(rootDir, "remote.git");
    const workDir = join(rootDir, "work");
    mkdirSync(remoteDir, { recursive: true });
    runGit(remoteDir, ["init", "--bare", "--initial-branch=main"]);
    mkdirSync(workDir, { recursive: true });
    runGit(workDir, ["init", "--initial-branch=main"]);
    runGit(workDir, ["config", "user.name", "Guard Unit"]);
    runGit(workDir, ["config", "user.email", "guard@spec-guard.local"]);
    runGit(workDir, ["remote", "add", "origin", remoteDir]);
    writeFileAt(workDir, "README.md", "# Base\n");
    runGit(workDir, ["add", "."]);
    runGit(workDir, ["commit", "-m", "init"]);
    runGit(workDir, ["push", "-u", "origin", "main"]);

    const intBranch = "tickets/15/int-utf8-diff";
    runGit(workDir, ["checkout", "-b", intBranch]);
    writeReqFile(workDir, 15, "M");
    runGit(workDir, ["add", "."]);
    runGit(workDir, ["commit", "-m", "req"]);
    runGit(workDir, ["push", "-u", "origin", intBranch]);

    const specBranch = "tickets/15/spec";
    runGit(workDir, ["checkout", "-b", specBranch]);
    writeFileAt(workDir, "docs/specs/基本設計.md", "# 日本語仕様\n");
    writeFileAt(workDir, "docs/specs/guide.md", "# Guide\n");
    runGit(workDir, ["add", "."]);
    runGit(workDir, ["commit", "-m", "add utf8 specs"]);
    runGit(workDir, ["push", "-u", "origin", specBranch]);

    const eventPath = join(rootDir, "event.json");
    writeFileSync(
      eventPath,
      JSON.stringify({
        action: "opened",
        pull_request: {
          draft: true,
          labels: [{ name: "track:M" }, { name: "gate1:approved" }],
        },
      }),
      "utf8",
    );

    const adapter = createGuardInputAdapter();
    const fromEventPath = await adapter.normalize({
      source: "ci",
      repoRoot: workDir,
      headRef: specBranch,
      baseRef: intBranch,
      eventPath,
    });
    assert.equal(fromEventPath.source, "ci");
    assert.equal(fromEventPath.isDraft, true);
    assert.deepEqual(fromEventPath.labels, ["track:M", "gate1:approved"]);
    assert.ok(fromEventPath.changedFiles.includes("docs/specs/基本設計.md"));
    assert.ok(fromEventPath.changedFiles.includes("docs/specs/guide.md"));

    const fromPayload = await adapter.normalize({
      source: "ci",
      repoRoot: workDir,
      headRef: specBranch,
      baseRef: intBranch,
      eventPayload: {
        pull_request: {
          draft: false,
          labels: [{ name: "track:M" }],
        },
      },
    });
    assert.equal(fromPayload.isDraft, false);
    assert.deepEqual(fromPayload.labels, ["track:M"]);
    assert.ok(fromPayload.changedFiles.includes("docs/specs/基本設計.md"));

    await assert.rejects(
      () =>
        adapter.normalize({
          source: "ci",
          repoRoot: workDir,
          headRef: specBranch,
          baseRef: intBranch,
          eventPath: join(rootDir, "missing-event.json"),
        }),
      isNonStubError,
    );

    const badJsonEvent = join(rootDir, "bad-event.json");
    writeFileSync(badJsonEvent, "{broken", "utf8");
    await assert.rejects(
      () =>
        adapter.normalize({
          source: "ci",
          repoRoot: workDir,
          headRef: specBranch,
          baseRef: intBranch,
          eventPath: badJsonEvent,
        }),
      isNonStubError,
    );
  });

  it("enforces req strict scope, Track A whitelist, Track S spec ban, label cardinality, empty markdown, and deleted markdown tolerance", async () => {
    const repoRoot = createTempDir();
    const validator = createTicketGuardValidator();
    const reqPath = writeReqFile(repoRoot, 20, "M");
    writeFileAt(repoRoot, "README.md", "# Readme\n");
    writeFileAt(repoRoot, "docs/specs/arch.md", "# Arch\n");
    writeFileAt(repoRoot, ".agents/plugins/spec-guard/agents/dev.md", "# Dev\n");
    writeFileAt(repoRoot, "src/app.ts", "export const app = 1;\n");

    // req strict scope violations: extra file, wrong file, empty list, missing/deleted req file
    for (const badFiles of [[reqPath, "README.md"], ["README.md"], []] as const) {
      const badReq = await validator.validate(
        {
          source: "preflight",
          repoRoot,
          headRef: "tickets/20/req",
          baseRef: "tickets/20/int-demo",
          labels: ["track:M"],
          isDraft: false,
          changedFiles: badFiles,
        },
        { runChecks: false },
      );
      assert.equal(badReq.ok, false, `Expected req failure for ${badFiles.join(",")}`);
    }

    const deletedReqDir = createTempDir();
    const deletedReqRes = await validator.validate(
      {
        source: "preflight",
        repoRoot: deletedReqDir,
        headRef: "tickets/20/req",
        baseRef: "tickets/20/int-demo",
        labels: ["track:M"],
        isDraft: false,
        changedFiles: ["docs/tickets/ticket_20/01-business-req.md"],
      },
      { runChecks: false },
    );
    assert.equal(deletedReqRes.ok, false);

    // Track A whitelist & task_* prohibition
    writeReqFile(repoRoot, 21, "A");
    const trackAPass = await validator.validate(
      {
        source: "preflight",
        repoRoot,
        headRef: "tickets/21/spec",
        baseRef: "tickets/21/int-arch",
        labels: ["track:A"],
        isDraft: false,
        changedFiles: ["docs/specs/arch.md", "README.md"],
      },
      { runChecks: false },
    );
    assert.equal(trackAPass.ok, true, trackAPass.summary);

    for (const disallowed of [".agents/plugins/spec-guard/agents/dev.md", "src/app.ts"]) {
      const trackAFailPath = await validator.validate(
        {
          source: "preflight",
          repoRoot,
          headRef: "tickets/21/spec",
          baseRef: "tickets/21/int-arch",
          labels: ["track:A"],
          isDraft: false,
          changedFiles: [disallowed],
        },
        { runChecks: false },
      );
      assert.equal(trackAFailPath.ok, false, `Track A should reject ${disallowed}`);
    }

    for (const isDraft of [true, false]) {
      const trackATaskFail = await validator.validate(
        {
          source: "preflight",
          repoRoot,
          headRef: "tickets/21/task_1",
          baseRef: "tickets/21/int-arch",
          labels: ["track:A"],
          isDraft,
          changedFiles: ["docs/specs/arch.md"],
        },
        { runChecks: false },
      );
      assert.equal(trackATaskFail.ok, false);
    }

    // Track S forbids spec and spec-rev*
    writeReqFile(repoRoot, 22, "S");
    for (const head of ["tickets/22/spec", "tickets/22/spec-rev1"]) {
      const trackSSpecFail = await validator.validate(
        {
          source: "preflight",
          repoRoot,
          headRef: head,
          baseRef: "tickets/22/int-fix",
          labels: ["track:S"],
          isDraft: false,
          changedFiles: ["docs/specs/arch.md"],
        },
        { runChecks: false },
      );
      assert.equal(trackSSpecFail.ok, false, `Track S should reject ${head}`);
    }

    // Missing (0) and duplicate track:* labels on non-release PR
    for (const badLabels of [[], ["gate1:approved"], ["track:M", "track:L"]] as const) {
      const badLabelRes = await validator.validate(
        {
          source: "preflight",
          repoRoot,
          headRef: "tickets/20/spec",
          baseRef: "tickets/20/int-demo",
          labels: badLabels,
          isDraft: false,
          changedFiles: ["docs/specs/arch.md"],
        },
        { runChecks: false },
      );
      assert.equal(badLabelRes.ok, false, `Expected label failure for ${badLabels.join(",")}`);
    }

    // Empty / whitespace-only markdown file rejected
    writeFileAt(repoRoot, "docs/specs/empty.md", "   \n\t\n");
    const emptyMdRes = await validator.validate(
      {
        source: "preflight",
        repoRoot,
        headRef: "tickets/20/spec",
        baseRef: "tickets/20/int-demo",
        labels: ["track:M"],
        isDraft: false,
        changedFiles: ["docs/specs/empty.md"],
      },
      { runChecks: false },
    );
    assert.equal(emptyMdRes.ok, false);

    // Deleted markdown file present in changedFiles but absent from working tree must NOT throw ENOENT
    const deletedMdRes = await validator.validate(
      {
        source: "preflight",
        repoRoot,
        headRef: "tickets/20/spec",
        baseRef: "tickets/20/int-demo",
        labels: ["track:M"],
        isDraft: false,
        changedFiles: ["docs/specs/arch.md", "docs/specs/deleted-in-pr.md"],
      },
      { runChecks: false },
    );
    assert.equal(deletedMdRes.ok, true, deletedMdRes.summary);
  });

  it("rejects Gate 1, Gate 2, finalize, and stg-to-main failures across typecheck, lint, unit, integration, and stubs", async () => {
    const repoRoot = createTempDir();
    const validator = createTicketGuardValidator();
    writeReqFile(repoRoot, 23, "M");
    writeAcceptanceFile(repoRoot, 23, "M", "accepted");
    writeFileAt(repoRoot, "src/impl.ts", "export const v = 1;\n");
    writeFileAt(repoRoot, "tests/unit/u.test.ts", "export {};\n");

    const okRunner = createFakeCommandRunner();
    const greenInspector = createFakeTestInspector((opts) => ({
      total: 3,
      passed: 3,
      failed: 0,
      skipped: 0,
      durationMs: 5,
      suite: opts.suite,
      exitCode: 0,
      hasLoadError: false,
    }));

    // Gate 1 rejections: total=0, skipped>0, hasLoadError=true, typecheck failure
    const gate1BadSummaries: readonly TestRunnerSummary[] = [
      { total: 0, passed: 0, failed: 0, skipped: 0, durationMs: 2, hasLoadError: false },
      { total: 2, passed: 1, failed: 0, skipped: 1, durationMs: 2, hasLoadError: false },
      { total: 1, passed: 0, failed: 1, skipped: 0, durationMs: 2, hasLoadError: true },
    ];
    for (const summary of gate1BadSummaries) {
      const res = await validator.validate(
        {
          source: "preflight",
          repoRoot,
          headRef: "tickets/23/task_1",
          baseRef: "tickets/23/int-gates",
          labels: ["track:M"],
          isDraft: true,
          changedFiles: ["tests/unit/u.test.ts"],
        },
        {
          runChecks: true,
          commandRunner: okRunner,
          testInspector: createFakeTestInspector(() => summary),
        },
      );
      assert.equal(res.ok, false);
    }

    const gate1TypecheckFail = await validator.validate(
      {
        source: "preflight",
        repoRoot,
        headRef: "tickets/23/task_1",
        baseRef: "tickets/23/int-gates",
        labels: ["track:M"],
        isDraft: true,
        changedFiles: ["tests/unit/u.test.ts"],
      },
      {
        runChecks: true,
        commandRunner: createFakeCommandRunner({ typecheckExitCode: 1 }),
        testInspector: greenInspector,
      },
    );
    assert.equal(gate1TypecheckFail.ok, false);

    // Gate 2 rejections: typecheck fail, lint fail, unit failed>0, unit skipped>0
    for (const runner of [
      createFakeCommandRunner({ typecheckExitCode: 1 }),
      createFakeCommandRunner({ lintExitCode: 1 }),
    ]) {
      const res = await validator.validate(
        {
          source: "preflight",
          repoRoot,
          headRef: "tickets/23/task_1",
          baseRef: "tickets/23/int-gates",
          labels: ["track:M"],
          isDraft: false,
          changedFiles: ["src/impl.ts"],
        },
        { runChecks: true, commandRunner: runner, testInspector: greenInspector },
      );
      assert.equal(res.ok, false);
    }

    for (const badUnit of [
      { total: 2, passed: 1, failed: 1, skipped: 0, durationMs: 2, hasLoadError: false },
      { total: 2, passed: 1, failed: 0, skipped: 1, durationMs: 2, hasLoadError: false },
    ]) {
      const res = await validator.validate(
        {
          source: "preflight",
          repoRoot,
          headRef: "tickets/23/task_1",
          baseRef: "tickets/23/int-gates",
          labels: ["track:M"],
          isDraft: false,
          changedFiles: ["src/impl.ts"],
        },
        {
          runChecks: true,
          commandRunner: okRunner,
          testInspector: createFakeTestInspector(() => badUnit),
        },
      );
      assert.equal(res.ok, false);
    }

    // finalize and stg-to-main rejections: remaining stub, integration failed>0, integration skipped>0
    const leftoverStubScanner = {
      async scan(): Promise<readonly StubMatch[]> {
        return [
          {
            filePath: "src/impl.ts",
            line: 1,
            marker: "@spec-guard-stub:ticket_23",
            ticketId: "23",
          },
        ];
      },
    };
    const finStubFail = await validator.validate(
      {
        source: "preflight",
        repoRoot,
        headRef: "tickets/23/finalize",
        baseRef: "tickets/23/int-gates",
        labels: ["track:M"],
        isDraft: false,
        changedFiles: ["docs/tickets/ticket_23/99-acceptance.md"],
      },
      {
        runChecks: true,
        commandRunner: okRunner,
        testInspector: greenInspector,
        stubScanner: leftoverStubScanner,
      },
    );
    assert.equal(finStubFail.ok, false);

    const releaseStubFail = await validator.validate(
      {
        source: "preflight",
        repoRoot,
        headRef: "stg",
        baseRef: "main",
        labels: [],
        isDraft: false,
        changedFiles: ["src/impl.ts"],
      },
      {
        runChecks: true,
        commandRunner: okRunner,
        testInspector: greenInspector,
        stubScanner: leftoverStubScanner,
      },
    );
    assert.equal(releaseStubFail.ok, false);

    for (const badInt of [
      { total: 2, passed: 1, failed: 1, skipped: 0, durationMs: 5, hasLoadError: false },
      { total: 2, passed: 1, failed: 0, skipped: 1, durationMs: 5, hasLoadError: false },
    ]) {
      const finIntFail = await validator.validate(
        {
          source: "preflight",
          repoRoot,
          headRef: "tickets/23/finalize",
          baseRef: "tickets/23/int-gates",
          labels: ["track:M"],
          isDraft: false,
          changedFiles: ["docs/tickets/ticket_23/99-acceptance.md"],
        },
        {
          runChecks: true,
          commandRunner: okRunner,
          testInspector: createFakeTestInspector((opts) =>
            opts.suite === "integration"
              ? { ...badInt, suite: "integration" }
              : { total: 2, passed: 2, failed: 0, skipped: 0, durationMs: 2, suite: "unit" },
          ),
        },
      );
      assert.equal(finIntFail.ok, false);
    }
  });
});
