import { spawn } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";
import {
  type CiGuardInput,
  type GitHubEventPayload,
  type GuardInput,
  type GuardInputAdapter,
  type MarkdownLinkChecker,
  type MarkdownLinkCheckOptions,
  type MarkdownLinkIssue,
  type NormalizedGuardContext,
  PHASE_GATE_MATRIX,
  type PhaseGatePolicy,
  type StubScanner,
  type StubScanOptions,
  type TestRunnerInspector,
  type TestRunOptions,
  type TicketGuardValidateOptions,
  type TicketGuardValidator,
} from "../contracts/guard.ts";
import {
  GENERIC_STUB_PATTERN_SOURCE,
  type GuardPhase,
  type GuardResult,
  type GuardViolation,
  type PrDirection,
  RESERVED_TITLE_SLUGS,
  STUB_MARKER_PREFIX,
  type StubMatch,
  type TestRunnerSummary,
  type TestSuiteKind,
  TRACK_LABELS,
  TRACKS,
  type Track,
  type WorkKind,
} from "../contracts/types.ts";
import type { CommandExecutionResult, CommandRunner } from "../contracts/vcs-adapter.ts";

const INT_BRANCH_RE = /^tickets\/([0-9]+)\/int-([a-z0-9][a-z0-9-]*)$/;
const WORK_BRANCH_RE =
  /^tickets\/([0-9]+)\/(req|spec|spec-rev([1-9][0-9]*)|task_([a-z0-9][a-z0-9-]*)|finalize)$/;
const FRONTMATTER_RE = /^---\n([\s\S]*?)\n---(?:\n|$)/;
const DEFAULT_STUB_EXCLUDES = ["docs/", "tests/", "node_modules/", ".git/"] as const;

function createCleanTestEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  delete env.NODE_TEST_WORKER_ID;
  return env;
}

function createSpawnCommandRunner(): CommandRunner {
  return {
    run(command, args, cwd) {
      return new Promise<CommandExecutionResult>((resolvePromise) => {
        const child = spawn(command, [...args], {
          cwd,
          env: createCleanTestEnv(),
          stdio: ["ignore", "pipe", "pipe"],
        });
        const stdoutChunks: Buffer[] = [];
        const stderrChunks: Buffer[] = [];
        child.stdout.on("data", (chunk: Buffer) => stdoutChunks.push(chunk));
        child.stderr.on("data", (chunk: Buffer) => stderrChunks.push(chunk));
        child.on("error", (err) => {
          resolvePromise({
            exitCode: 1,
            stdout: Buffer.concat(stdoutChunks).toString("utf8"),
            stderr: err.message,
          });
        });
        child.on("close", (code) => {
          resolvePromise({
            exitCode: code ?? 1,
            stdout: Buffer.concat(stdoutChunks).toString("utf8"),
            stderr: Buffer.concat(stderrChunks).toString("utf8"),
          });
        });
      });
    },
  };
}

function toPosixRelative(repoRoot: string, fullPath: string): string {
  return relative(repoRoot, fullPath).replace(/\\/g, "/");
}

function normalizeRelPrefix(prefix: string): string {
  return prefix.replace(/\\/g, "/").replace(/^\.\//, "");
}

function isReservedTitleSlug(slug: string): boolean {
  return (
    (RESERVED_TITLE_SLUGS as readonly string[]).includes(slug) ||
    slug.startsWith("spec-rev") ||
    slug.startsWith("task_")
  );
}

function parsePrDirection(
  headRef: string,
  baseRef: string,
): { readonly direction?: PrDirection; readonly violation?: GuardViolation } {
  if (!headRef.trim() || !baseRef.trim()) {
    return {
      violation: {
        code: "missing-branch-ref",
        message: "Both headRef and baseRef must be non-empty.",
        severity: "error",
      },
    };
  }

  if (baseRef === "main") {
    if (headRef !== "stg") {
      return {
        violation: {
          code: "invalid-release-head",
          message: `PRs targeting 'main' must come from 'stg' (got '${headRef}').`,
          severity: "error",
        },
      };
    }
    return {
      direction: {
        kind: "stg-to-main",
        headBranch: "stg",
        baseBranch: "main",
      },
    };
  }

  if (baseRef === "stg") {
    const m = INT_BRANCH_RE.exec(headRef);
    if (m === null || m[1] === undefined || m[2] === undefined) {
      return {
        violation: {
          code: "invalid-stg-head",
          message: `PRs targeting 'stg' must come from 'tickets/<id>/int-<title>' (got '${headRef}').`,
          severity: "error",
        },
      };
    }
    const ticketId = Number.parseInt(m[1], 10);
    const titleSlug = m[2];
    if (isReservedTitleSlug(titleSlug)) {
      return {
        violation: {
          code: "reserved-title-slug",
          message: `Ticket title slug '${titleSlug}' uses a reserved keyword.`,
          severity: "error",
        },
      };
    }
    return {
      direction: {
        kind: "int-to-stg",
        ticketId,
        titleSlug,
        headBranch: headRef,
        baseBranch: "stg",
      },
    };
  }

  const baseMatch = INT_BRANCH_RE.exec(baseRef);
  if (baseMatch === null || baseMatch[1] === undefined || baseMatch[2] === undefined) {
    return {
      violation: {
        code: "unsupported-base-branch",
        message: `Unsupported base branch '${baseRef}'. Expected 'main', 'stg', or 'tickets/<id>/int-<title>'.`,
        severity: "error",
      },
    };
  }

  const baseTicketId = Number.parseInt(baseMatch[1], 10);
  const baseTitleSlug = baseMatch[2];
  if (isReservedTitleSlug(baseTitleSlug)) {
    return {
      violation: {
        code: "reserved-title-slug",
        message: `Ticket title slug '${baseTitleSlug}' uses a reserved keyword.`,
        severity: "error",
      },
    };
  }

  const workMatch = WORK_BRANCH_RE.exec(headRef);
  if (workMatch === null || workMatch[1] === undefined || workMatch[2] === undefined) {
    return {
      violation: {
        code: "invalid-work-head",
        message: `PRs targeting '${baseRef}' must come from 'tickets/${baseTicketId}/(req|spec|spec-revN|task_<n>|finalize)' (got '${headRef}').`,
        severity: "error",
      },
    };
  }

  const headTicketId = Number.parseInt(workMatch[1], 10);
  if (headTicketId !== baseTicketId) {
    return {
      violation: {
        code: "cross-ticket-pr",
        message: `Cross-ticket PR is forbidden: head is ticket '${headTicketId}', base is ticket '${baseTicketId}'.`,
        severity: "error",
      },
    };
  }

  const suffix = workMatch[2];
  const revStr = workMatch[3];
  const taskId = workMatch[4];
  let workKind: WorkKind;
  if (suffix === "req") {
    workKind = "req";
  } else if (suffix === "spec") {
    workKind = "spec";
  } else if (suffix === "finalize") {
    workKind = "finalize";
  } else if (revStr !== undefined) {
    workKind = "spec-rev";
  } else {
    workKind = "task";
  }

  const revision = revStr !== undefined ? Number.parseInt(revStr, 10) : undefined;
  return {
    direction: {
      kind: "work-to-int",
      ticketId: baseTicketId,
      titleSlug: baseTitleSlug,
      workKind,
      workBranchSuffix: suffix,
      headBranch: headRef,
      baseBranch: baseRef,
      ...(revision !== undefined ? { revision } : {}),
      ...(taskId !== undefined ? { taskId } : {}),
    },
  };
}

function parseFrontmatter(text: string): Record<string, string> {
  const normalized = text.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n");
  const match = FRONTMATTER_RE.exec(normalized);
  if (match === null || match[1] === undefined) {
    return {};
  }
  const result: Record<string, string> = {};
  for (const rawLine of match[1].split("\n")) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) {
      continue;
    }
    const colonIdx = line.indexOf(":");
    if (colonIdx === -1) {
      continue;
    }
    const key = line.slice(0, colonIdx).trim();
    if (!key) {
      continue;
    }
    let rawVal = line.slice(colonIdx + 1).trim();
    if (
      (rawVal.startsWith('"') && rawVal.indexOf('"', 1) !== -1) ||
      (rawVal.startsWith("'") && rawVal.indexOf("'", 1) !== -1)
    ) {
      const quoteChar = rawVal[0];
      const endQuote = rawVal.indexOf(quoteChar ?? '"', 1);
      rawVal = rawVal.slice(1, endQuote);
    } else {
      const hashIdx = rawVal.indexOf("#");
      if (hashIdx !== -1) {
        rawVal = rawVal.slice(0, hashIdx);
      }
      rawVal = rawVal.trim().replace(/^(['"])(.*)\1$/, "$2");
    }
    result[key] = rawVal.trim();
  }
  return result;
}

function extractLabelsAndDraft(payload: GitHubEventPayload): {
  readonly labels: readonly string[];
  readonly isDraft: boolean;
} {
  const pr = payload.pull_request;
  const rawLabels = pr?.labels ?? [];
  const labels = rawLabels
    .map((entry) => entry.name)
    .filter((name): name is string => typeof name === "string" && name.length > 0);
  return {
    labels,
    isDraft: Boolean(pr?.draft),
  };
}

function splitNullDelimitedPaths(stdout: string): readonly string[] {
  return stdout
    .split("\0")
    .map((p) => p.trim())
    .filter((p) => p.length > 0);
}

export class DefaultGuardInputAdapter implements GuardInputAdapter {
  protected readonly commandRunner: CommandRunner;

  constructor(commandRunner?: CommandRunner) {
    this.commandRunner = commandRunner ?? createSpawnCommandRunner();
  }

  async normalize(input: GuardInput): Promise<NormalizedGuardContext> {
    if (input.source === "preflight") {
      if (input.changedFiles !== undefined) {
        return {
          source: "preflight",
          repoRoot: input.repoRoot,
          headRef: input.headRef,
          baseRef: input.baseRef,
          labels: [...input.labels],
          isDraft: input.isDraft,
          changedFiles: [...input.changedFiles],
        };
      }

      const insideCheck = await this.commandRunner.run(
        "git",
        ["rev-parse", "--is-inside-work-tree"],
        input.repoRoot,
      );
      if (insideCheck.exitCode !== 0 || insideCheck.stdout.trim() !== "true") {
        throw new Error(`Repository root is not a git work tree: ${input.repoRoot}`);
      }

      const baseRev = await this.resolveGitRef(input.repoRoot, input.baseRef);
      const headRev = await this.resolveGitRef(input.repoRoot, input.headRef);
      const diffRes = await this.commandRunner.run(
        "git",
        ["-c", "core.quotepath=false", "diff", "--name-only", "-z", `${baseRev}...${headRev}`],
        input.repoRoot,
      );
      if (diffRes.exitCode !== 0) {
        throw new Error(
          `git diff failed for ${baseRev}...${headRev}: ${diffRes.stderr || diffRes.stdout}`,
        );
      }

      return {
        source: "preflight",
        repoRoot: input.repoRoot,
        headRef: input.headRef,
        baseRef: input.baseRef,
        labels: [...input.labels],
        isDraft: input.isDraft,
        changedFiles: splitNullDelimitedPaths(diffRes.stdout),
      };
    }

    return this.normalizeCiInput(input);
  }

  protected async resolveGitRef(repoRoot: string, refName: string): Promise<string> {
    for (const candidate of [refName, `origin/${refName}`]) {
      const check = await this.commandRunner.run(
        "git",
        ["rev-parse", "--verify", "--quiet", candidate],
        repoRoot,
      );
      if (check.exitCode === 0) {
        return candidate;
      }
    }
    const headBranch = await this.commandRunner.run(
      "git",
      ["rev-parse", "--abbrev-ref", "HEAD"],
      repoRoot,
    );
    if (headBranch.exitCode === 0 && headBranch.stdout.trim() === refName) {
      return "HEAD";
    }
    throw new Error(`Unable to resolve git ref '${refName}' in ${repoRoot}`);
  }

  protected async normalizeCiInput(input: CiGuardInput): Promise<NormalizedGuardContext> {
    let labels: readonly string[] = [];
    let isDraft = false;

    if (input.eventPath !== undefined) {
      if (!existsSync(input.eventPath)) {
        throw new Error(`GitHub event file not found: ${input.eventPath}`);
      }
      const raw = readFileSync(input.eventPath, "utf8");
      const parsed = JSON.parse(raw) as GitHubEventPayload;
      if (parsed === null || typeof parsed !== "object") {
        throw new Error(`Invalid GitHub event JSON object in ${input.eventPath}`);
      }
      const extracted = extractLabelsAndDraft(parsed);
      labels = extracted.labels;
      isDraft = extracted.isDraft;
    } else if (input.eventPayload !== undefined) {
      const extracted = extractLabelsAndDraft(input.eventPayload);
      labels = extracted.labels;
      isDraft = extracted.isDraft;
    }

    const remoteName = input.remoteName ?? "origin";
    const fetchRes = await this.commandRunner.run(
      "git",
      ["fetch", "--no-tags", remoteName, input.baseRef],
      input.repoRoot,
    );
    if (fetchRes.exitCode !== 0) {
      throw new Error(
        `git fetch ${remoteName} ${input.baseRef} failed: ${fetchRes.stderr || fetchRes.stdout}`,
      );
    }

    const diffRes = await this.commandRunner.run(
      "git",
      ["-c", "core.quotepath=false", "diff", "--name-only", "-z", "FETCH_HEAD...HEAD"],
      input.repoRoot,
    );
    if (diffRes.exitCode !== 0) {
      throw new Error(`git diff FETCH_HEAD...HEAD failed: ${diffRes.stderr || diffRes.stdout}`);
    }

    return {
      source: "ci",
      repoRoot: input.repoRoot,
      headRef: input.headRef,
      baseRef: input.baseRef,
      labels,
      isDraft,
      changedFiles: splitNullDelimitedPaths(diffRes.stdout),
    };
  }
}

function isExcludedPath(relPath: string, excludePrefixes: readonly string[]): boolean {
  const normalized = normalizeRelPrefix(relPath);
  return excludePrefixes.some((rawPrefix) => {
    const prefix = normalizeRelPrefix(rawPrefix);
    const bare = prefix.endsWith("/") ? prefix.slice(0, -1) : prefix;
    return normalized === bare || normalized.startsWith(`${bare}/`);
  });
}

function collectFilesRecursive(
  repoRoot: string,
  dirPath: string,
  excludePrefixes: readonly string[],
  out: string[],
): void {
  if (!existsSync(dirPath)) {
    return;
  }
  const entries = readdirSync(dirPath, { withFileTypes: true });
  for (const entry of entries) {
    const fullPath = resolve(dirPath, entry.name);
    const relPath = toPosixRelative(repoRoot, fullPath);
    if (isExcludedPath(relPath, excludePrefixes)) {
      continue;
    }
    if (entry.isDirectory()) {
      collectFilesRecursive(repoRoot, fullPath, excludePrefixes, out);
    } else if (entry.isFile()) {
      out.push(relPath);
    }
  }
}

export class DefaultStubScanner implements StubScanner {
  async scan(options: StubScanOptions): Promise<readonly StubMatch[]> {
    const excludePrefixes = options.excludePaths ?? DEFAULT_STUB_EXCLUDES;
    const candidateFiles: string[] = [];

    if (options.includePaths !== undefined && options.includePaths.length > 0) {
      for (const inc of options.includePaths) {
        const full = resolve(options.repoRoot, inc);
        if (!existsSync(full)) {
          continue;
        }
        const st = statSync(full);
        if (st.isDirectory()) {
          collectFilesRecursive(options.repoRoot, full, excludePrefixes, candidateFiles);
        } else if (st.isFile()) {
          const rel = toPosixRelative(options.repoRoot, full);
          if (!isExcludedPath(rel, excludePrefixes)) {
            candidateFiles.push(rel);
          }
        }
      }
    } else {
      collectFilesRecursive(options.repoRoot, options.repoRoot, excludePrefixes, candidateFiles);
    }

    const uniqueFiles = [...new Set(candidateFiles)].sort();
    const pattern =
      options.ticketId !== undefined
        ? new RegExp(`${STUB_MARKER_PREFIX}${options.ticketId}(?![0-9])`, "g")
        : new RegExp(GENERIC_STUB_PATTERN_SOURCE, "g");

    const matches: StubMatch[] = [];
    for (const relPath of uniqueFiles) {
      const fullPath = resolve(options.repoRoot, relPath);
      const buf = readFileSync(fullPath);
      if (buf.includes(0)) {
        continue;
      }
      const lines = buf.toString("utf8").split(/\r?\n/);
      for (let i = 0; i < lines.length; i += 1) {
        const lineText = lines[i] ?? "";
        pattern.lastIndex = 0;
        let m = pattern.exec(lineText);
        while (m !== null) {
          const marker = m[0];
          const ticketId = marker.slice(STUB_MARKER_PREFIX.length);
          matches.push({
            filePath: relPath,
            line: i + 1,
            marker,
            ticketId,
          });
          m = pattern.exec(lineText);
        }
      }
    }

    return matches;
  }
}

function extractLastTapNumber(
  output: string,
  label: string,
): {
  readonly found: boolean;
  readonly value: number;
} {
  const re = new RegExp(`^# ${label} ([0-9]+(?:\\.[0-9]+)?)\\s*$`, "gm");
  let last: RegExpExecArray | null = null;
  let current = re.exec(output);
  while (current !== null) {
    last = current;
    current = re.exec(output);
  }
  if (last === null || last[1] === undefined) {
    return { found: false, value: 0 };
  }
  return { found: true, value: Number.parseFloat(last[1]) };
}

function detectTapLoadError(output: string, exitCode: number, hasTestsSummary: boolean): boolean {
  if (exitCode !== 0 && !hasTestsSummary) {
    return true;
  }
  if (
    /ERR_MODULE_NOT_FOUND|ERR_INVALID_TYPESCRIPT_SYNTAX|ERR_UNSUPPORTED_ESM_URL_SCHEME|ERR_UNKNOWN_FILE_EXTENSION|SyntaxError\b|Cannot find module\b|Cannot find package\b/.test(
      output,
    )
  ) {
    return true;
  }
  // File-level failure emitted by node --test when a test file fails to load/execute cleanly
  const hasFileFailureYaml =
    /failureType:\s*['"]?testCodeFailure['"]?/.test(output) &&
    /error:\s*['"]test failed['"]/.test(output) &&
    /code:\s*['"]ERR_TEST_FAILURE['"]/.test(output);
  return hasFileFailureYaml;
}

export class DefaultTestRunnerInspector implements TestRunnerInspector {
  protected readonly commandRunner: CommandRunner;

  constructor(commandRunner?: CommandRunner) {
    this.commandRunner = commandRunner ?? createSpawnCommandRunner();
  }

  inspectOutput(suite: TestSuiteKind, output: string, exitCode: number): TestRunnerSummary {
    const testsMetric = extractLastTapNumber(output, "tests");
    const passedMetric = extractLastTapNumber(output, "pass");
    const failedMetric = extractLastTapNumber(output, "fail");
    const skippedMetric = extractLastTapNumber(output, "skipped");
    const cancelledMetric = extractLastTapNumber(output, "cancelled");
    const todoMetric = extractLastTapNumber(output, "todo");
    const durationMetric = extractLastTapNumber(output, "duration_ms");

    const hasLoadError = detectTapLoadError(output, exitCode, testsMetric.found);

    return {
      total: testsMetric.value,
      passed: passedMetric.value,
      failed: failedMetric.value,
      skipped: skippedMetric.value,
      durationMs: durationMetric.value,
      suite,
      exitCode,
      hasLoadError,
      cancelled: cancelledMetric.value,
      todo: todoMetric.value,
    };
  }

  async runSuite(options: TestRunOptions): Promise<TestRunnerSummary> {
    const globPattern =
      options.suite === "unit" ? "tests/unit/**/*.test.ts" : "tests/integration/**/*.test.ts";
    const result = await this.commandRunner.run(
      process.execPath,
      ["--test", "--test-reporter=tap", globPattern],
      options.repoRoot,
    );
    const combinedOutput = [result.stdout, result.stderr].filter((s) => s.length > 0).join("\n");
    return this.inspectOutput(options.suite, combinedOutput, result.exitCode);
  }
}

const EXTERNAL_SCHEME_RE = /^([a-z][a-z0-9+.-]*:|\/\/)/i;

function extractLinkTarget(rawInsideParens: string): string {
  const trimmed = rawInsideParens.trim();
  if (trimmed.length === 0) {
    return "";
  }
  if (trimmed.startsWith("<")) {
    const closeIdx = trimmed.indexOf(">");
    if (closeIdx !== -1) {
      return trimmed.slice(1, closeIdx).trim();
    }
  }
  const titleMatch = /^(.*?)\s+(?:"[^"]*"|'[^']*'|\([^)]*\))\s*$/.exec(trimmed);
  if (titleMatch !== null && titleMatch[1] !== undefined) {
    return titleMatch[1].trim();
  }
  return trimmed;
}

export class DefaultMarkdownLinkChecker implements MarkdownLinkChecker {
  async check(options: MarkdownLinkCheckOptions): Promise<readonly MarkdownLinkIssue[]> {
    let targetFiles: readonly string[];
    if (options.targetFiles !== undefined) {
      targetFiles = options.targetFiles;
    } else {
      const discovered: string[] = [];
      collectFilesRecursive(
        options.repoRoot,
        options.repoRoot,
        ["node_modules/", ".git/"],
        discovered,
      );
      targetFiles = discovered.filter((p) => p.endsWith(".md")).sort();
    }

    const issues: MarkdownLinkIssue[] = [];
    for (const relPath of targetFiles) {
      const fullPath = resolve(options.repoRoot, relPath);
      if (!existsSync(fullPath) || !statSync(fullPath).isFile()) {
        continue;
      }

      const content = readFileSync(fullPath, "utf8");
      const lines = content.split(/\r?\n/);
      let inFence = false;
      let fenceChar = "";
      let fenceLen = 0;

      for (let i = 0; i < lines.length; i += 1) {
        const lineText = lines[i] ?? "";
        const fenceMatch = /^\s{0,3}(`{3,}|~{3,})/.exec(lineText);
        if (fenceMatch !== null && fenceMatch[1] !== undefined) {
          const marker = fenceMatch[1];
          const ch = marker[0] ?? "`";
          if (!inFence) {
            inFence = true;
            fenceChar = ch;
            fenceLen = marker.length;
            continue;
          }
          if (ch === fenceChar && marker.length >= fenceLen) {
            inFence = false;
            fenceChar = "";
            fenceLen = 0;
            continue;
          }
        }
        if (inFence) {
          continue;
        }

        // Strip inline code spans before scanning for markdown links
        const withoutInlineCode = lineText.replace(/`+[^`]*`+/g, "");
        const linkRe = /!?\[[^\]]*\]\(([^)\n]*)\)/g;
        let match = linkRe.exec(withoutInlineCode);
        while (match !== null) {
          const rawInside = match[1] ?? "";
          const target = extractLinkTarget(rawInside);
          if (target.length === 0) {
            issues.push({
              sourceFile: relPath,
              line: i + 1,
              linkTarget: "",
              reason: "empty-target",
            });
            match = linkRe.exec(withoutInlineCode);
            continue;
          }

          if (EXTERNAL_SCHEME_RE.test(target) || target.startsWith("#")) {
            match = linkRe.exec(withoutInlineCode);
            continue;
          }

          const filePart = target.split("#")[0]?.split("?")[0] ?? "";
          if (filePart.length === 0) {
            match = linkRe.exec(withoutInlineCode);
            continue;
          }

          let decodedPart = filePart;
          try {
            decodedPart = decodeURIComponent(filePart);
          } catch {
            decodedPart = filePart;
          }

          const resolvedTarget = decodedPart.startsWith("/")
            ? resolve(options.repoRoot, decodedPart.slice(1))
            : resolve(dirname(fullPath), decodedPart);
          if (!existsSync(resolvedTarget)) {
            issues.push({
              sourceFile: relPath,
              line: i + 1,
              linkTarget: target,
              reason: "missing-target",
            });
          }

          match = linkRe.exec(withoutInlineCode);
        }
      }
    }

    return issues;
  }
}

const VALID_TRACK_LABEL_SET = new Set<string>(Object.values(TRACK_LABELS));

export class DefaultTicketGuardValidator implements TicketGuardValidator {
  getPolicy(phase: GuardPhase, track: Track | "release"): PhaseGatePolicy {
    return PHASE_GATE_MATRIX[track][phase];
  }

  async validate(input: GuardInput, options?: TicketGuardValidateOptions): Promise<GuardResult> {
    const commandRunner = options?.commandRunner ?? createSpawnCommandRunner();
    const inputAdapter = options?.inputAdapter ?? new DefaultGuardInputAdapter(commandRunner);
    const stubScanner = options?.stubScanner ?? new DefaultStubScanner();
    const testInspector = options?.testInspector ?? new DefaultTestRunnerInspector();
    const markdownLinkChecker = options?.markdownLinkChecker ?? new DefaultMarkdownLinkChecker();
    const runChecks =
      options?.runChecks ?? (input.source === "preflight" ? (input.runChecks ?? true) : true);

    let ctx: NormalizedGuardContext;
    try {
      ctx = await inputAdapter.normalize(input);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return {
        ok: false,
        changedFiles: [],
        violations: [{ code: "input-normalization-error", message, severity: "error" }],
        summary: `ticket-guard failed: ${message}`,
      };
    }

    const violations: GuardViolation[] = [];
    const parsedDir = parsePrDirection(ctx.headRef, ctx.baseRef);
    if (parsedDir.violation !== undefined) {
      violations.push(parsedDir.violation);
      return {
        ok: false,
        changedFiles: ctx.changedFiles,
        violations,
        summary: `ticket-guard failed: ${parsedDir.violation.message}`,
      };
    }

    const direction = parsedDir.direction;
    if (direction === undefined) {
      return {
        ok: false,
        changedFiles: ctx.changedFiles,
        violations: [
          {
            code: "unknown-pr-direction",
            message: "Unable to parse PR direction.",
            severity: "error",
          },
        ],
        summary: "ticket-guard failed: Unable to parse PR direction.",
      };
    }

    let policyTrack: Track | "release";
    let track: Track | undefined;
    let phase: GuardPhase;

    if (direction.kind === "stg-to-main") {
      policyTrack = "release";
      phase = "stg-to-main";
    } else {
      const matchedTrackLabels = ctx.labels.filter((l) => VALID_TRACK_LABEL_SET.has(l)).sort();
      if (matchedTrackLabels.length !== 1 || matchedTrackLabels[0] === undefined) {
        violations.push({
          code: "invalid-track-labels",
          message: `PR must have exactly one track:* label; found [${matchedTrackLabels.join(", ")}].`,
          severity: "error",
        });
        return {
          ok: false,
          direction,
          changedFiles: ctx.changedFiles,
          violations,
          summary: `ticket-guard failed: ${violations[0]?.message ?? "invalid track labels"}`,
        };
      }

      const rawTrack = matchedTrackLabels[0].slice("track:".length);
      if (!(TRACKS as readonly string[]).includes(rawTrack)) {
        violations.push({
          code: "invalid-track-label-value",
          message: `Invalid track label '${matchedTrackLabels[0]}'.`,
          severity: "error",
        });
        return {
          ok: false,
          direction,
          changedFiles: ctx.changedFiles,
          violations,
          summary: `ticket-guard failed: ${violations[0]?.message ?? "invalid track label"}`,
        };
      }

      track = rawTrack as Track;
      policyTrack = track;
      if (direction.kind === "int-to-stg") {
        phase = "int-to-stg";
      } else if (direction.workKind === "req") {
        phase = "req";
      } else if (direction.workKind === "spec") {
        phase = "spec";
      } else if (direction.workKind === "spec-rev") {
        phase = "spec-rev";
      } else if (direction.workKind === "finalize") {
        phase = "finalize";
      } else {
        phase = ctx.isDraft ? "task-draft" : "task-ready";
      }
    }

    const policy = this.getPolicy(phase, policyTrack);
    if (!policy.allowed) {
      violations.push({
        code: "disallowed-phase-for-track",
        message: `Phase '${phase}' is forbidden for track '${policyTrack}'.`,
        severity: "error",
      });
    }

    const ticketId = direction.kind === "stg-to-main" ? undefined : direction.ticketId;

    // 1. `req` PR strict scope check
    if (phase === "req" && ticketId !== undefined) {
      const expectedReqPath = `docs/tickets/ticket_${ticketId}/01-business-req.md`;
      const expectedFull = resolve(ctx.repoRoot, expectedReqPath);
      if (
        ctx.changedFiles.length !== 1 ||
        ctx.changedFiles[0] !== expectedReqPath ||
        !existsSync(expectedFull)
      ) {
        violations.push({
          code: "req-scope-violation",
          message: `'req' PR may only create/modify '${expectedReqPath}', got: [${ctx.changedFiles.join(", ")}].`,
          severity: "error",
          path: expectedReqPath,
        });
      }
    }

    // 2. Track A path whitelist check (`docs/**` and `README.md` only)
    if (policy.requireSpecPathsOnly) {
      for (const filePath of ctx.changedFiles) {
        if (!filePath.startsWith("docs/") && filePath !== "README.md") {
          violations.push({
            code: "track-a-disallowed-path",
            message: `Track A allows only 'docs/**' and 'README.md'; disallowed file: '${filePath}'.`,
            severity: "error",
            path: filePath,
          });
        }
      }
    }

    // 3. Unconditional `01-business-req.md` & `99-acceptance.md` frontmatter validation
    if (ticketId !== undefined && track !== undefined) {
      const reqRel = `docs/tickets/ticket_${ticketId}/01-business-req.md`;
      const reqFull = resolve(ctx.repoRoot, reqRel);
      if (!existsSync(reqFull)) {
        violations.push({
          code: "missing-business-req",
          message: `Required business requirement file '${reqRel}' does not exist.`,
          severity: "error",
          path: reqRel,
        });
      } else {
        const reqContent = readFileSync(reqFull, "utf8");
        if (reqContent.trim().length === 0) {
          violations.push({
            code: "empty-business-req",
            message: `'${reqRel}' must not be empty.`,
            severity: "error",
            path: reqRel,
          });
        } else {
          const reqFm = parseFrontmatter(reqContent);
          if (Object.keys(reqFm).length === 0) {
            violations.push({
              code: "missing-req-frontmatter",
              message: `'${reqRel}' must include valid YAML frontmatter ('---').`,
              severity: "error",
              path: reqRel,
            });
          } else {
            if (reqFm.ticket_id !== `ticket_${ticketId}`) {
              violations.push({
                code: "req-ticket-id-mismatch",
                message: `'${reqRel}' frontmatter ticket_id must be 'ticket_${ticketId}' (got '${reqFm.ticket_id ?? ""}').`,
                severity: "error",
                path: reqRel,
              });
            }
            const reqTrack = reqFm.track ?? "";
            if (!(TRACKS as readonly string[]).includes(reqTrack)) {
              violations.push({
                code: "req-invalid-track",
                message: `'${reqRel}' frontmatter track must be one of A/S/M/L (got '${reqTrack}').`,
                severity: "error",
                path: reqRel,
              });
            } else if (reqTrack !== track) {
              violations.push({
                code: "req-track-spoofing",
                message: `'${reqRel}' frontmatter track '${reqTrack}' does not match PR label 'track:${track}'.`,
                severity: "error",
                path: reqRel,
              });
            }
          }
        }
      }

      if (phase === "finalize" || phase === "int-to-stg") {
        const accRel = `docs/tickets/ticket_${ticketId}/99-acceptance.md`;
        const accFull = resolve(ctx.repoRoot, accRel);
        if (!existsSync(accFull)) {
          violations.push({
            code: "missing-acceptance-file",
            message: `Required acceptance report '${accRel}' does not exist.`,
            severity: "error",
            path: accRel,
          });
        } else {
          const accContent = readFileSync(accFull, "utf8");
          if (accContent.trim().length === 0) {
            violations.push({
              code: "empty-acceptance-file",
              message: `'${accRel}' must not be empty.`,
              severity: "error",
              path: accRel,
            });
          } else {
            const accFm = parseFrontmatter(accContent);
            if (Object.keys(accFm).length === 0) {
              violations.push({
                code: "missing-acceptance-frontmatter",
                message: `'${accRel}' must include valid YAML frontmatter ('---').`,
                severity: "error",
                path: accRel,
              });
            } else {
              if (accFm.ticket_id !== `ticket_${ticketId}`) {
                violations.push({
                  code: "acceptance-ticket-id-mismatch",
                  message: `'${accRel}' frontmatter ticket_id must be 'ticket_${ticketId}' (got '${accFm.ticket_id ?? ""}').`,
                  severity: "error",
                  path: accRel,
                });
              }
              if (accFm.track !== track) {
                violations.push({
                  code: "acceptance-track-mismatch",
                  message: `'${accRel}' frontmatter track '${accFm.track ?? ""}' does not match PR label 'track:${track}'.`,
                  severity: "error",
                  path: accRel,
                });
              }
              const verdict = accFm.verdict ?? "";
              const allowedVerdicts =
                phase === "int-to-stg" ? ["accepted"] : ["pending", "accepted"];
              if (!allowedVerdicts.includes(verdict)) {
                violations.push({
                  code: "acceptance-invalid-verdict",
                  message: `'${accRel}' frontmatter verdict must be one of [${allowedVerdicts.join(", ")}] (got '${verdict}').`,
                  severity: "error",
                  path: accRel,
                });
              }
            }
          }
        }
      }
    }

    // 4. Non-empty check on existing changed markdown files (tolerates deleted files)
    const existingChangedMdFiles: string[] = [];
    for (const relPath of ctx.changedFiles) {
      if (!relPath.endsWith(".md")) {
        continue;
      }
      const fullPath = resolve(ctx.repoRoot, relPath);
      if (existsSync(fullPath) && statSync(fullPath).isFile()) {
        existingChangedMdFiles.push(relPath);
        if (readFileSync(fullPath, "utf8").trim().length === 0) {
          violations.push({
            code: "empty-markdown-file",
            message: `Markdown file '${relPath}' must not be empty.`,
            severity: "error",
            path: relPath,
          });
        }
      }
    }

    // 5. Markdown relative link checking (static check, continues when runChecks=false)
    if (policy.requireDocsLint) {
      const scanWholeRepo =
        phase === "finalize" || phase === "int-to-stg" || phase === "stg-to-main";
      if (scanWholeRepo || existingChangedMdFiles.length > 0) {
        const linkIssues = await markdownLinkChecker.check({
          repoRoot: ctx.repoRoot,
          ...(scanWholeRepo ? {} : { targetFiles: existingChangedMdFiles }),
        });
        for (const issue of linkIssues) {
          violations.push({
            code: `markdown-link-${issue.reason}`,
            message: `Broken markdown link in '${issue.sourceFile}:${issue.line}' (${issue.reason}): '${issue.linkTarget}'.`,
            severity: "error",
            path: issue.sourceFile,
          });
        }
      }
    }

    // 6. Stub marker scanning (static check, continues when runChecks=false)
    if (policy.stubScanMode !== "none") {
      const stubMatches = await stubScanner.scan({
        repoRoot: ctx.repoRoot,
        ...(policy.stubScanMode === "ticket-specific" && ticketId !== undefined
          ? { ticketId }
          : {}),
      });
      for (const stub of stubMatches) {
        violations.push({
          code: "remaining-stub-marker",
          message: `Unimplemented stub marker '${stub.marker}' found at ${stub.filePath}:${stub.line}.`,
          severity: "error",
          path: stub.filePath,
        });
      }
    }

    // 7. External subprocess checks (skipped when runChecks=false)
    // Note: `policy.enforcePublicInterfaceLock` is intentionally a Phase 2 no-op in `ticket_1`.
    if (runChecks && policy.allowed) {
      if (policy.requireTypecheck) {
        const tscRes = await commandRunner.run("npm", ["run", "typecheck"], ctx.repoRoot);
        if (tscRes.exitCode !== 0) {
          violations.push({
            code: "typecheck-failed",
            message: `npm run typecheck failed (exit ${tscRes.exitCode}): ${tscRes.stderr || tscRes.stdout}`,
            severity: "error",
          });
        }
      }

      if (policy.requireLint) {
        const lintRes = await commandRunner.run("npm", ["run", "lint"], ctx.repoRoot);
        if (lintRes.exitCode !== 0) {
          violations.push({
            code: "lint-failed",
            message: `npm run lint failed (exit ${lintRes.exitCode}): ${lintRes.stderr || lintRes.stdout}`,
            severity: "error",
          });
        }
      }

      if (policy.unitTestMode !== "none") {
        const allowFailingTests = policy.unitTestMode === "collect-only";
        const unitSummary = await testInspector.runSuite({
          repoRoot: ctx.repoRoot,
          suite: "unit",
          requireNonEmpty: policy.requireUnitNonEmptyAndNoSkip,
          forbidSkipped: policy.requireUnitNonEmptyAndNoSkip,
          allowFailingTests,
        });
        this.validateTestSummary("unit", unitSummary, {
          requireNonEmpty: policy.requireUnitNonEmptyAndNoSkip,
          forbidSkipped: policy.requireUnitNonEmptyAndNoSkip,
          allowFailingTests,
          violations,
        });
      }

      if (policy.integrationTestMode === "pass") {
        const intSummary = await testInspector.runSuite({
          repoRoot: ctx.repoRoot,
          suite: "integration",
          requireNonEmpty: true,
          forbidSkipped: true,
          allowFailingTests: false,
        });
        this.validateTestSummary("integration", intSummary, {
          requireNonEmpty: true,
          forbidSkipped: true,
          allowFailingTests: false,
          violations,
        });
      }
    }

    const ok = violations.length === 0;
    const summary = ok
      ? `ticket-guard passed: ${ctx.headRef} -> ${ctx.baseRef} (phase=${phase}, track=${policyTrack}, files=${ctx.changedFiles.length})`
      : `ticket-guard failed (${violations.length} violation(s)): ${violations.map((v) => v.message).join(" | ")}`;

    return {
      ok,
      direction,
      ...(track !== undefined ? { track } : {}),
      phase,
      changedFiles: ctx.changedFiles,
      violations,
      summary,
    };
  }

  protected validateTestSummary(
    suite: TestSuiteKind,
    summary: TestRunnerSummary,
    rules: {
      readonly requireNonEmpty: boolean;
      readonly forbidSkipped: boolean;
      readonly allowFailingTests: boolean;
      readonly violations: GuardViolation[];
    },
  ): void {
    if (summary.hasLoadError === true) {
      rules.violations.push({
        code: `${suite}-test-load-error`,
        message: `${suite} test suite encountered a syntax/module load error.`,
        severity: "error",
      });
    }
    if (rules.requireNonEmpty && summary.total < 1) {
      rules.violations.push({
        code: `${suite}-test-empty`,
        message: `${suite} test suite must execute at least 1 test (got ${summary.total}).`,
        severity: "error",
      });
    }
    if (rules.forbidSkipped && summary.skipped > 0) {
      rules.violations.push({
        code: `${suite}-test-skipped`,
        message: `${suite} test suite must have 0 skipped tests (got ${summary.skipped}).`,
        severity: "error",
      });
    }
    if (
      !rules.allowFailingTests &&
      (summary.failed > 0 || (summary.exitCode !== undefined && summary.exitCode !== 0))
    ) {
      rules.violations.push({
        code: `${suite}-test-failed`,
        message: `${suite} test suite failed (${summary.failed} failing, exit ${summary.exitCode ?? "unknown"}).`,
        severity: "error",
      });
    }
  }
}

export function createGuardInputAdapter(): GuardInputAdapter {
  return new DefaultGuardInputAdapter();
}

export function createStubScanner(): StubScanner {
  return new DefaultStubScanner();
}

export function createTestRunnerInspector(): TestRunnerInspector {
  return new DefaultTestRunnerInspector();
}

export function createMarkdownLinkChecker(): MarkdownLinkChecker {
  return new DefaultMarkdownLinkChecker();
}

export function createTicketGuardValidator(): TicketGuardValidator {
  return new DefaultTicketGuardValidator();
}
