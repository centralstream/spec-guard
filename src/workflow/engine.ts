import { spawn } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { TicketGuardValidator } from "../contracts/guard.ts";
import {
  type CircuitBreakerConfig,
  type CircuitBreakerDecision,
  type CircuitBreakerState,
  type CircuitBreakerTripReason,
  HIGH_RISK_CATEGORIES,
  HIGH_RISK_PATH_PREFIXES,
  RESERVED_TITLE_SLUGS,
  type ReviewRoundState,
  STANDARD_LABELS,
  TRACK_LABELS,
  type Track,
  type WorkflowEvent,
} from "../contracts/types.ts";
import type {
  CommandExecutionResult,
  CommandRunner,
  MergePullRequestResult,
  PullRequestInfo,
  VcsAdapter,
} from "../contracts/vcs-adapter.ts";
import {
  type AgentLaunchDecision,
  type AgentLaunchInput,
  DEFAULT_CIRCUIT_BREAKER_CONFIG,
  type FinalizeFailureInput,
  type FinalizeFailurePlan,
  type InitTicketInput,
  type InitTicketResult,
  type MergePrInput,
  type ModelSelectionResult,
  type OpenPrInput,
  type PreflightInput,
  type PreflightResult,
  type PromoteTrackInput,
  type PromoteTrackResult,
  type ReviewOutcomeInput,
  type SelectDevModelInput,
  type StartBranchInput,
  type StartBranchResult,
  type SyncBranchInput,
  type SyncBranchResult,
  type WorkflowEngine,
} from "../contracts/workflow.ts";
import {
  createMarkdownLinkChecker,
  createStubScanner,
  createTicketGuardValidator,
} from "../guard/validator.ts";

export interface WorkflowEngineDependencies {
  readonly vcsAdapter: VcsAdapter;
  readonly guardValidator?: TicketGuardValidator | undefined;
  readonly commandRunner?: CommandRunner | undefined;
  readonly onEvent?: ((event: WorkflowEvent) => void) | undefined;
}

const SLUG_RE = /^[a-z0-9][a-z0-9-]*$/;
const TRACK_ORDER: Readonly<Record<Track, number>> = {
  A: 0,
  S: 1,
  M: 2,
  L: 3,
};

function createSpawnCommandRunner(): CommandRunner {
  return {
    run(command, args, cwd) {
      return new Promise<CommandExecutionResult>((resolvePromise) => {
        const child = spawn(command, [...args], {
          cwd,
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

function validateTicketIdAndSlug(ticketId: number, titleSlug: string): void {
  if (!Number.isInteger(ticketId) || ticketId < 0) {
    throw new Error(`Invalid ticketId '${ticketId}': must be a non-negative integer.`);
  }
  if (!SLUG_RE.test(titleSlug)) {
    throw new Error(`Invalid titleSlug '${titleSlug}': must match ^[a-z0-9][a-z0-9-]*$.`);
  }
  if (
    (RESERVED_TITLE_SLUGS as readonly string[]).includes(titleSlug) ||
    titleSlug.startsWith("spec-rev") ||
    titleSlug.startsWith("task_")
  ) {
    throw new Error(`titleSlug '${titleSlug}' uses a reserved branch keyword.`);
  }
}

function inferTicketIdFromBranch(branchName: string): number | undefined {
  const m = /^tickets\/([0-9]+)\//.exec(branchName);
  if (m === null || m[1] === undefined) {
    return undefined;
  }
  return Number.parseInt(m[1], 10);
}

function formatPrBody(input: OpenPrInput, ticketId: number | undefined): string {
  const templatePath = join(input.repoRoot, ".github", "PULL_REQUEST_TEMPLATE.md");
  let body = existsSync(templatePath)
    ? readFileSync(templatePath, "utf8")
    : [
        "## チケット・PR 情報",
        "- **Ticket ID**: `ticket_<id>`",
        `- **PR 種別**: \`${input.prKind}\``,
        "",
        "## 概要・変更内容",
        "- 変更の目的と要点を簡潔に記載してください。",
        "",
        "## 検収・ロールバック観点",
        "- **子 PR 一覧**: `#...`",
        "- **テスト結果サマリ**: `unit`: ... / `integration`: ...",
        "",
      ].join("\n");

  if (ticketId !== undefined) {
    body = body.replaceAll("ticket_<id>", `ticket_${ticketId}`);
  }

  if (input.summaryLines !== undefined && input.summaryLines.length > 0) {
    const bulletBlock = input.summaryLines.map((line) => `- ${line}`).join("\n");
    const placeholder = "- 変更の目的と要点を簡潔に記載してください。";
    if (body.includes(placeholder)) {
      body = body.replace(placeholder, bulletBlock);
    } else {
      body = `${body.trimEnd()}\n\n## 概要・変更内容\n${bulletBlock}\n`;
    }
  }

  if (input.childPrNumbers !== undefined && input.childPrNumbers.length > 0) {
    const refs = input.childPrNumbers.map((num) => `#${num}`).join(", ");
    if (body.includes("`#...`")) {
      body = body.replace("`#...`", refs);
    } else {
      body = `${body.trimEnd()}\n- **子 PR 一覧**: ${refs}\n`;
    }
  }

  if (input.testSummary !== undefined && input.testSummary.trim().length > 0) {
    const testPlaceholder = "`unit`: ... / `integration`: ...";
    if (body.includes(testPlaceholder)) {
      body = body.replace(testPlaceholder, input.testSummary);
    } else {
      body = `${body.trimEnd()}\n- **テスト結果サマリ**: ${input.testSummary}\n`;
    }
  }

  return body;
}

export class DefaultWorkflowEngine implements WorkflowEngine {
  protected readonly deps: WorkflowEngineDependencies;
  protected readonly runner: CommandRunner;

  constructor(deps: WorkflowEngineDependencies) {
    this.deps = deps;
    this.runner = deps.commandRunner ?? createSpawnCommandRunner();
  }

  protected emit(event: WorkflowEvent): void {
    this.deps.onEvent?.(event);
  }

  protected nowIso(): string {
    return new Date().toISOString();
  }

  protected async runGitChecked(repoRoot: string, args: readonly string[]): Promise<string> {
    const res = await this.runner.run("git", args, repoRoot);
    if (res.exitCode !== 0) {
      const detail = (res.stderr || res.stdout).trim();
      throw new Error(
        `git ${args.join(" ")} failed (exit ${res.exitCode})${detail ? `: ${detail}` : ""}`,
      );
    }
    return res.stdout.trim();
  }

  async initTicket(input: InitTicketInput): Promise<InitTicketResult> {
    validateTicketIdAndSlug(input.ticketId, input.titleSlug);

    const highRiskReasons = this.collectHighRiskReasons(
      input.highRiskCategories,
      input.changedPaths,
    );
    if (highRiskReasons.length > 0 && (input.track === "S" || input.track === "A")) {
      throw new Error(
        `Track ${input.track} is forbidden for high-risk work (${highRiskReasons.join(", ")}); Track M or L is required.`,
      );
    }

    const baseBranch = input.baseBranch ?? "stg";
    const intBranch = `tickets/${input.ticketId}/int-${input.titleSlug}`;
    await this.runGitChecked(input.repoRoot, ["checkout", "-b", intBranch, baseBranch]);

    this.emit({
      type: "ticket:initialized",
      ticketId: input.ticketId,
      track: input.track,
      intBranch,
      timestamp: this.nowIso(),
    });

    return {
      ticketId: input.ticketId,
      titleSlug: input.titleSlug,
      track: input.track,
      intBranch,
      baseBranch,
    };
  }

  async startBranch(input: StartBranchInput): Promise<StartBranchResult> {
    validateTicketIdAndSlug(input.ticketId, input.titleSlug);

    if (input.agentRole !== undefined) {
      const launchDecision = this.validateAgentLaunch({
        role: input.agentRole,
        track: input.track,
      });
      if (!launchDecision.allowed) {
        throw new Error(
          launchDecision.reason ??
            `Role '${input.agentRole}' is not allowed on Track ${input.track}.`,
        );
      }
    }

    if (input.track === "A" && input.workKind === "task") {
      throw new Error("Track A (Arch/Spec Only) forbids 'task_*' branches.");
    }
    if (input.track === "S" && (input.workKind === "spec" || input.workKind === "spec-rev")) {
      throw new Error(`Track S (Small/Fast) forbids '${input.workKind}' branches.`);
    }

    let suffix: string;
    switch (input.workKind) {
      case "req":
        suffix = "req";
        break;
      case "spec":
        suffix = "spec";
        break;
      case "finalize":
        suffix = "finalize";
        break;
      case "spec-rev": {
        if (
          input.revision === undefined ||
          !Number.isInteger(input.revision) ||
          input.revision < 1
        ) {
          throw new Error("workKind 'spec-rev' requires a positive integer revision (>= 1).");
        }
        suffix = `spec-rev${input.revision}`;
        break;
      }
      case "task": {
        if (input.taskId === undefined || !SLUG_RE.test(input.taskId)) {
          throw new Error("workKind 'task' requires a valid taskId matching ^[a-z0-9][a-z0-9-]*$.");
        }
        suffix = `task_${input.taskId}`;
        break;
      }
      default: {
        const exhaustive: never = input.workKind;
        throw new Error(`Unsupported workKind: '${String(exhaustive)}'.`);
      }
    }

    const baseBranch = `tickets/${input.ticketId}/int-${input.titleSlug}`;
    const branchName = `tickets/${input.ticketId}/${suffix}`;
    await this.runGitChecked(input.repoRoot, ["checkout", "-b", branchName, baseBranch]);

    this.emit({
      type: "branch:created",
      ticketId: input.ticketId,
      branchName,
      workKind: input.workKind,
      timestamp: this.nowIso(),
    });

    return {
      branchName,
      baseBranch,
      workKind: input.workKind,
    };
  }

  async syncBranch(input: SyncBranchInput): Promise<SyncBranchResult> {
    const remoteName = input.remoteName ?? "origin";
    const baseBranch = `tickets/${input.ticketId}/int-${input.titleSlug}`;
    const protectedPrefixes = input.protectedConflictPrefixes ?? ["src/contracts/", "docs/specs/"];

    const currentHead = await this.runGitChecked(input.repoRoot, [
      "rev-parse",
      "--abbrev-ref",
      "HEAD",
    ]);
    if (currentHead !== input.branchName) {
      await this.runGitChecked(input.repoRoot, ["checkout", input.branchName]);
    }

    await this.runGitChecked(input.repoRoot, ["fetch", "--no-tags", remoteName, baseBranch]);
    const rebaseRes = await this.runner.run(
      "git",
      ["rebase", `${remoteName}/${baseBranch}`],
      input.repoRoot,
    );

    if (rebaseRes.exitCode === 0) {
      this.emit({
        type: "branch:synced",
        ticketId: input.ticketId,
        branchName: input.branchName,
        baseBranch,
        rebased: true,
        timestamp: this.nowIso(),
      });
      return {
        branchName: input.branchName,
        baseBranch,
        rebased: true,
        hasConflict: false,
        conflictedFiles: [],
        needsLeadEscalation: false,
      };
    }

    const unmergedRes = await this.runner.run(
      "git",
      ["-c", "core.quotepath=false", "diff", "--name-only", "--diff-filter=U"],
      input.repoRoot,
    );
    let conflictedFiles = unmergedRes.stdout
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line.length > 0);

    if (conflictedFiles.length === 0) {
      const statusRes = await this.runner.run(
        "git",
        ["-c", "core.quotepath=false", "status", "--porcelain"],
        input.repoRoot,
      );
      const conflictCodes = new Set(["UU", "AA", "DD", "AU", "UA", "DU", "UD"]);
      conflictedFiles = statusRes.stdout
        .split(/\r?\n/)
        .filter((line) => line.length >= 4 && conflictCodes.has(line.slice(0, 2)))
        .map((line) => line.slice(3).trim())
        .filter((filePath) => filePath.length > 0);
    }

    await this.runner.run("git", ["rebase", "--abort"], input.repoRoot);

    if (conflictedFiles.length === 0) {
      const detail = (rebaseRes.stderr || rebaseRes.stdout).trim();
      throw new Error(`git rebase ${remoteName}/${baseBranch} failed: ${detail}`);
    }

    const needsLeadEscalation = conflictedFiles.some((filePath) =>
      protectedPrefixes.some((prefix) => filePath.startsWith(prefix)),
    );

    this.emit({
      type: "branch:synced",
      ticketId: input.ticketId,
      branchName: input.branchName,
      baseBranch,
      rebased: false,
      timestamp: this.nowIso(),
    });

    return {
      branchName: input.branchName,
      baseBranch,
      rebased: false,
      hasConflict: true,
      conflictedFiles,
      needsLeadEscalation,
    };
  }

  async openPr(input: OpenPrInput): Promise<PullRequestInfo> {
    const isRelease = input.prKind === "release";
    if (!isRelease && input.track === undefined) {
      throw new Error(`Track is required for non-release PR kind '${input.prKind}'.`);
    }

    const ticketId =
      input.ticketId ??
      inferTicketIdFromBranch(input.headBranch) ??
      inferTicketIdFromBranch(input.baseBranch);
    const labels = isRelease || input.track === undefined ? [] : [TRACK_LABELS[input.track]];
    const draft = isRelease ? false : (input.draft ?? false);
    const body = formatPrBody(input, ticketId);

    const pr = await this.deps.vcsAdapter.createPullRequest({
      headBranch: input.headBranch,
      baseBranch: input.baseBranch,
      title: input.title,
      body,
      draft,
      labels,
    });

    if (ticketId !== undefined) {
      this.emit({
        type: "pr:opened",
        ticketId,
        prNumber: pr.number,
        headBranch: pr.headBranch,
        baseBranch: pr.baseBranch,
        draft: pr.isDraft,
        timestamp: this.nowIso(),
      });
    }

    return pr;
  }

  async mergePr(input: MergePrInput): Promise<MergePullRequestResult> {
    const isRelease = input.headBranch === "stg" && input.baseBranch === "main";
    const method = input.method ?? (isRelease ? "merge" : "squash");
    const deleteHeadBranch = input.deleteHeadBranch ?? !isRelease;

    const result = await this.deps.vcsAdapter.mergePullRequest({
      prNumber: input.prNumber,
      method,
      deleteHeadBranch,
      ...(input.commitTitle !== undefined ? { commitTitle: input.commitTitle } : {}),
      ...(input.commitBody !== undefined ? { commitBody: input.commitBody } : {}),
    });

    this.emit({
      type: "pr:merged",
      prNumber: input.prNumber,
      method: result.method,
      headBranch: input.headBranch,
      baseBranch: input.baseBranch,
      timestamp: this.nowIso(),
    });

    return result;
  }

  async preflight(input: PreflightInput): Promise<PreflightResult> {
    const validator = this.deps.guardValidator ?? createTicketGuardValidator();
    const guardResult = await validator.validate(
      {
        source: "preflight",
        repoRoot: input.repoRoot,
        headRef: input.headBranch,
        baseRef: input.baseBranch,
        labels: input.labels,
        isDraft: input.isDraft,
        ...(input.runChecks !== undefined ? { runChecks: input.runChecks } : {}),
      },
      {
        ...(this.deps.commandRunner !== undefined
          ? { commandRunner: this.deps.commandRunner }
          : {}),
      },
    );

    const isRelease = input.headBranch === "stg" && input.baseBranch === "main";
    const inferredTicketId =
      inferTicketIdFromBranch(input.headBranch) ?? inferTicketIdFromBranch(input.baseBranch);

    const stubScanner = createStubScanner();
    const remainingStubs = await stubScanner.scan({
      repoRoot: input.repoRoot,
      ...(!isRelease && inferredTicketId !== undefined ? { ticketId: inferredTicketId } : {}),
    });

    const linkChecker = createMarkdownLinkChecker();
    const linkIssues = await linkChecker.check({ repoRoot: input.repoRoot });

    return {
      ok: guardResult.ok,
      guardResult,
      remainingStubs,
      brokenMarkdownLinksCount: linkIssues.length,
    };
  }

  protected collectHighRiskReasons(
    categories?: readonly string[],
    touchedPaths?: readonly string[],
  ): readonly string[] {
    const reasons: string[] = [];
    for (const cat of categories ?? []) {
      if ((HIGH_RISK_CATEGORIES as readonly string[]).includes(cat)) {
        reasons.push(`category:${cat}`);
      }
    }
    for (const rawPath of touchedPaths ?? []) {
      const normalized = rawPath.replace(/\\/g, "/").replace(/^\.\//, "");
      for (const prefix of HIGH_RISK_PATH_PREFIXES) {
        if (normalized === prefix || normalized.startsWith(prefix)) {
          reasons.push(`path:${rawPath}`);
          break;
        }
      }
    }
    return reasons;
  }

  selectDevModel(input: SelectDevModelInput): ModelSelectionResult {
    const matchedReasons = this.collectHighRiskReasons(
      input.highRiskCategories,
      input.touchedPaths,
    );
    const highRisk = matchedReasons.length > 0;
    return {
      role: "dev",
      model: highRisk ? "pro" : "flash",
      highRisk,
      matchedReasons,
    };
  }

  validateAgentLaunch(input: AgentLaunchInput): AgentLaunchDecision {
    if (input.track === "A" && input.role === "dev") {
      return {
        allowed: false,
        expectedModel: "pro",
        reason: "Track A (Arch/Spec Only) forbids launching dev.",
      };
    }
    if (input.track === "S" && input.role === "lead") {
      return {
        allowed: false,
        expectedModel: "pro",
        reason: "Track S (Small/Fast) forbids launching lead.",
      };
    }

    if (input.role === "dev") {
      const selection = this.selectDevModel({
        track: input.track,
        ...(input.highRiskCategories !== undefined
          ? { highRiskCategories: input.highRiskCategories }
          : {}),
        ...(input.touchedPaths !== undefined ? { touchedPaths: input.touchedPaths } : {}),
      });
      return {
        allowed: true,
        expectedModel: selection.model,
      };
    }

    return {
      allowed: true,
      expectedModel: "pro",
    };
  }

  async promoteTrack(input: PromoteTrackInput): Promise<PromoteTrackResult> {
    if (input.fromTrack === "A" || input.toTrack === "A") {
      throw new Error("Track promotion to or from Track A is forbidden.");
    }
    if (TRACK_ORDER[input.toTrack] <= TRACK_ORDER[input.fromTrack]) {
      throw new Error(
        `Invalid track transition '${input.fromTrack} -> ${input.toTrack}': only upward promotion (S->M, M->L, S->L) is allowed.`,
      );
    }

    const reqPath = join(
      input.repoRoot,
      `docs/tickets/ticket_${input.ticketId}/01-business-req.md`,
    );
    if (!existsSync(reqPath)) {
      throw new Error(`Required business requirement file '${reqPath}' does not exist.`);
    }

    const content = readFileSync(reqPath, "utf8");
    const eol = content.includes("\r\n") ? "\r\n" : "\n";
    const normalized = content.replace(/\r\n/g, "\n");
    const fmMatch = /^---\n([\s\S]*?)\n---(\n|$)/.exec(normalized);
    if (fmMatch === null || fmMatch[1] === undefined) {
      throw new Error(`'${reqPath}' is missing valid YAML frontmatter.`);
    }

    let foundTrackLine = false;
    const updatedFmLines = fmMatch[1].split("\n").map((line) => {
      const trackLine = /^(\s*track\s*:\s*)(['"]?)([A-Z])(\2)(\s*(?:#.*)?)$/.exec(line);
      if (trackLine !== null && trackLine[3] !== undefined) {
        if (trackLine[3] !== input.fromTrack) {
          throw new Error(
            `'${reqPath}' frontmatter track is '${trackLine[3]}', expected '${input.fromTrack}'.`,
          );
        }
        foundTrackLine = true;
        return `${trackLine[1]}${trackLine[2]}${input.toTrack}${trackLine[2]}${trackLine[5] ?? ""}`;
      }
      return line;
    });

    if (!foundTrackLine) {
      throw new Error(`'${reqPath}' frontmatter is missing 'track' field.`);
    }

    const rest = normalized.slice(fmMatch[0].length);
    const updatedContent = `---\n${updatedFmLines.join("\n")}\n---${fmMatch[2]}${rest}`;
    writeFileSync(
      reqPath,
      eol === "\r\n" ? updatedContent.replace(/\n/g, "\r\n") : updatedContent,
      "utf8",
    );

    const updatedLabel = TRACK_LABELS[input.toTrack];
    if (input.prNumber !== undefined) {
      await this.deps.vcsAdapter.removeLabel(input.prNumber, TRACK_LABELS[input.fromTrack]);
      await this.deps.vcsAdapter.addLabels(input.prNumber, [updatedLabel]);
    }

    this.emit({
      type: "track:promoted",
      ticketId: input.ticketId,
      fromTrack: input.fromTrack,
      toTrack: input.toTrack,
      reason: input.reason,
      timestamp: this.nowIso(),
    });

    return {
      ticketId: input.ticketId,
      fromTrack: input.fromTrack,
      toTrack: input.toTrack,
      updatedLabel,
      reason: input.reason,
    };
  }

  async handleFinalizeFailure(input: FinalizeFailureInput): Promise<FinalizeFailurePlan> {
    if (input.cause === "implementation-defect") {
      const rawFix = String(input.fixIdentifier).trim();
      const suffix = rawFix.startsWith("fix-") ? rawFix : `fix-${rawFix}`;
      const recommendedBranch = `tickets/${input.ticketId}/task_${suffix}`;

      this.emit({
        type: "finalize:failed",
        ticketId: input.ticketId,
        cause: input.cause,
        nextBranch: recommendedBranch,
        timestamp: this.nowIso(),
      });

      return {
        ticketId: input.ticketId,
        cause: input.cause,
        mergeFinalizePr: false,
        recommendedWorkKind: "task",
        recommendedBranch,
        invalidateGate1TaskPrNumbers: [],
      };
    }

    const revStr = String(input.fixIdentifier).trim().replace(/^rev/, "");
    const recommendedBranch = `tickets/${input.ticketId}/spec-rev${revStr}`;

    this.emit({
      type: "finalize:failed",
      ticketId: input.ticketId,
      cause: input.cause,
      nextBranch: recommendedBranch,
      timestamp: this.nowIso(),
    });

    return {
      ticketId: input.ticketId,
      cause: input.cause,
      mergeFinalizePr: false,
      recommendedWorkKind: "spec-rev",
      recommendedBranch,
      labelToAdd: STANDARD_LABELS.blockedSpecIssue,
      invalidateGate1TaskPrNumbers: [...(input.affectedTaskPrNumbers ?? [])],
    };
  }

  recordReviewRound(state: ReviewRoundState, outcome: ReviewOutcomeInput): ReviewRoundState {
    let maxRounds = state.maxRounds;
    let humanExtensionCount = state.humanExtensionCount;

    if (outcome.grantHumanExtension === true) {
      if (
        humanExtensionCount >= 1 ||
        maxRounds >= DEFAULT_CIRCUIT_BREAKER_CONFIG.maxExtendedReviewRoundsPerGate
      ) {
        throw new Error(
          `Review extension can only be granted once per gate (max ${DEFAULT_CIRCUIT_BREAKER_CONFIG.maxExtendedReviewRoundsPerGate} rounds).`,
        );
      }
      maxRounds = DEFAULT_CIRCUIT_BREAKER_CONFIG.maxExtendedReviewRoundsPerGate;
      humanExtensionCount += 1;
    }

    const currentRound = state.currentRound + 1;
    const isCleanApproval =
      (outcome.verdict === "APPROVE" || outcome.verdict === "PROCEED") &&
      outcome.blockerCount === 0 &&
      outcome.majorCount === 0;

    let status: ReviewRoundState["status"];
    if (isCleanApproval) {
      status = "approved";
    } else if (currentRound >= maxRounds) {
      status = "needs-human-decision";
    } else {
      status = "open";
    }

    this.emit({
      type: "review:round-recorded",
      ticketId: state.ticketId,
      gate: state.gate,
      round: currentRound,
      status,
      timestamp: this.nowIso(),
    });

    return {
      ticketId: state.ticketId,
      gate: state.gate,
      currentRound,
      maxRounds,
      humanExtensionCount,
      status,
      blockerCount: outcome.blockerCount,
      majorCount: outcome.majorCount,
      lastVerdict: outcome.verdict,
    };
  }

  evaluateCircuitBreaker(
    state: CircuitBreakerState,
    config: CircuitBreakerConfig = DEFAULT_CIRCUIT_BREAKER_CONFIG,
  ): CircuitBreakerDecision {
    let reason: CircuitBreakerTripReason | undefined;
    let message = "Circuit breaker thresholds not reached; continue.";

    const retryLimit = config.maxTaskRetriesByTrack[state.track];
    const roundLimit = state.extendedByHuman
      ? config.maxExtendedReviewRoundsPerGate
      : config.maxReviewRoundsPerGate;

    if (state.retryCount >= retryLimit) {
      reason = "max-task-retries";
      message = `Retry count ${state.retryCount} reached Track ${state.track} limit (${retryLimit}).`;
    } else if (state.reviewRoundsAtGate >= roundLimit) {
      reason = "max-review-rounds";
      message = `Review rounds ${state.reviewRoundsAtGate} at gate '${state.currentGate}' reached limit (${roundLimit}).`;
    } else if (state.tokensUsed >= config.maxTokenBudgetPerTicket) {
      reason = "max-token-budget";
      message = `Tokens used (${state.tokensUsed}) reached ticket budget (${config.maxTokenBudgetPerTicket}).`;
    } else if (state.estimatedCostUsd >= config.maxCostUsdPerTicket) {
      reason = "max-cost-usd";
      message = `Estimated cost ($${state.estimatedCostUsd.toFixed(2)}) reached ticket limit ($${config.maxCostUsdPerTicket.toFixed(2)}).`;
    }

    if (reason !== undefined) {
      this.emit({
        type: "circuit-breaker:tripped",
        ticketId: state.ticketId,
        reason,
        timestamp: this.nowIso(),
      });
      return {
        shouldTrip: true,
        action: "stop-needs-human-decision",
        reason,
        labelToAdd: STANDARD_LABELS.needsHumanDecision,
        message,
      };
    }

    return {
      shouldTrip: false,
      action: "continue",
      message,
    };
  }
}

export function createWorkflowEngine(deps: WorkflowEngineDependencies): WorkflowEngine {
  return new DefaultWorkflowEngine(deps);
}
