import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { createGhVcsAdapter } from "../adapters/gh-vcs-adapter.ts";
import {
  AGENT_ROLES,
  type AgentRole,
  HIGH_RISK_CATEGORIES,
  type HighRiskCategory,
  type ReviewGateName,
  TRACKS,
  type Track,
  type WorkKind,
} from "../contracts/types.ts";
import type { MergeMethod } from "../contracts/vcs-adapter.ts";
import type { OpenPrInput } from "../contracts/workflow.ts";
import { createWorkflowEngine, type WorkflowEngineDependencies } from "./engine.ts";

const VALID_WORK_KINDS: readonly WorkKind[] = ["req", "spec", "spec-rev", "task", "finalize"];
const VALID_PR_KINDS: readonly OpenPrInput["prKind"][] = [
  "req",
  "spec",
  "spec-rev",
  "task",
  "finalize",
  "stg",
  "release",
];
const VALID_REVIEW_GATES: readonly ReviewGateName[] = ["req", "spec", "gate1", "gate2", "finalize"];
const VALID_MERGE_METHODS: readonly MergeMethod[] = ["squash", "merge"];

class WorkflowCliError extends Error {
  readonly exitCode: number;

  constructor(message: string, exitCode = 2) {
    super(message);
    this.name = "WorkflowCliError";
    this.exitCode = exitCode;
  }
}

interface ParsedFlags {
  readonly values: ReadonlyMap<string, string>;
  readonly booleans: ReadonlySet<string>;
}

function parseFlags(args: readonly string[]): ParsedFlags {
  const values = new Map<string, string>();
  const booleans = new Set<string>();
  const booleanFlags = new Set(["--draft", "--no-checks", "--extended", "--no-delete-branch"]);

  for (let i = 0; i < args.length; i += 1) {
    const token = args[i];
    if (token === undefined) {
      continue;
    }
    if (!token.startsWith("--")) {
      throw new WorkflowCliError(`Unexpected positional argument: '${token}'.`);
    }
    if (booleanFlags.has(token)) {
      booleans.add(token);
      continue;
    }
    const next = args[i + 1];
    if (next === undefined || next.startsWith("--")) {
      throw new WorkflowCliError(`Flag '${token}' requires a value.`);
    }
    values.set(token, next);
    i += 1;
  }

  return { values, booleans };
}

function requireFlag(flags: ParsedFlags, name: string): string {
  const val = flags.values.get(name);
  if (val === undefined || val.trim().length === 0) {
    throw new WorkflowCliError(`Missing required flag '${name}'.`);
  }
  return val;
}

function parseIntFlag(raw: string, flagName: string): number {
  const num = Number(raw);
  if (!Number.isInteger(num) || num < 0) {
    throw new WorkflowCliError(`Flag '${flagName}' must be a non-negative integer (got '${raw}').`);
  }
  return num;
}

function parseNumberFlag(raw: string, flagName: string): number {
  const num = Number(raw);
  if (!Number.isFinite(num) || num < 0) {
    throw new WorkflowCliError(
      `Flag '${flagName}' must be a non-negative finite number (got '${raw}').`,
    );
  }
  return num;
}

function parseRiskCategories(raw: string | undefined): readonly HighRiskCategory[] {
  const items = parseCsv(raw);
  for (const item of items) {
    if (!(HIGH_RISK_CATEGORIES as readonly string[]).includes(item)) {
      throw new WorkflowCliError(
        `Invalid high-risk category '${item}'. Allowed: ${HIGH_RISK_CATEGORIES.join(", ")}.`,
      );
    }
  }
  return items as readonly HighRiskCategory[];
}

function parseWorkKind(raw: string): WorkKind {
  if (!(VALID_WORK_KINDS as readonly string[]).includes(raw)) {
    throw new WorkflowCliError(
      `Invalid work kind for '--kind': '${raw}'. Allowed: ${VALID_WORK_KINDS.join(", ")}.`,
    );
  }
  return raw as WorkKind;
}

function parsePrKind(raw: string): OpenPrInput["prKind"] {
  if (!(VALID_PR_KINDS as readonly string[]).includes(raw)) {
    throw new WorkflowCliError(
      `Invalid PR kind for '--kind': '${raw}'. Allowed: ${VALID_PR_KINDS.join(", ")}.`,
    );
  }
  return raw as OpenPrInput["prKind"];
}

function parseReviewGate(raw: string): ReviewGateName {
  if (!(VALID_REVIEW_GATES as readonly string[]).includes(raw)) {
    throw new WorkflowCliError(
      `Invalid review gate for '--gate': '${raw}'. Allowed: ${VALID_REVIEW_GATES.join(", ")}.`,
    );
  }
  return raw as ReviewGateName;
}

function parseMergeMethod(raw: string): MergeMethod {
  if (!(VALID_MERGE_METHODS as readonly string[]).includes(raw)) {
    throw new WorkflowCliError(
      `Invalid merge method for '--method': '${raw}'. Allowed: ${VALID_MERGE_METHODS.join(", ")}.`,
    );
  }
  return raw as MergeMethod;
}

function parseTrack(raw: string, flagName = "--track"): Track {
  if (!(TRACKS as readonly string[]).includes(raw)) {
    throw new WorkflowCliError(`Invalid track for '${flagName}': '${raw}'.`);
  }
  return raw as Track;
}

function parseRole(raw: string): AgentRole {
  if (!(AGENT_ROLES as readonly string[]).includes(raw)) {
    throw new WorkflowCliError(`Invalid agent role: '${raw}'.`);
  }
  return raw as AgentRole;
}

function parseCsv(raw: string | undefined): readonly string[] {
  if (raw === undefined || raw.trim().length === 0) {
    return [];
  }
  return raw
    .split(",")
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

function inferTicketId(branchName: string): number | undefined {
  const m = /^tickets\/([0-9]+)\//.exec(branchName);
  if (m === null || m[1] === undefined) {
    return undefined;
  }
  return Number.parseInt(m[1], 10);
}

export async function runWorkflowCli(
  argv: readonly string[],
  deps?: Partial<WorkflowEngineDependencies>,
): Promise<number> {
  const subcommand = argv[0];
  if (subcommand === undefined || subcommand.startsWith("--")) {
    console.error("Missing workflow subcommand.");
    return 2;
  }

  try {
    const flags = parseFlags(argv.slice(1));
    const repoRoot = flags.values.get("--repo") ?? process.cwd();
    const vcsAdapter = deps?.vcsAdapter ?? createGhVcsAdapter({ repoRoot });
    const engine = createWorkflowEngine({
      vcsAdapter,
      ...(deps?.guardValidator !== undefined ? { guardValidator: deps.guardValidator } : {}),
      ...(deps?.commandRunner !== undefined ? { commandRunner: deps.commandRunner } : {}),
      ...(deps?.onEvent !== undefined ? { onEvent: deps.onEvent } : {}),
    });

    switch (subcommand) {
      case "init": {
        const ticketId = parseIntFlag(requireFlag(flags, "--ticket"), "--ticket");
        const titleSlug = requireFlag(flags, "--title");
        const track = parseTrack(requireFlag(flags, "--track"));
        const baseBranch = flags.values.get("--base");
        const risk = parseRiskCategories(flags.values.get("--risk"));
        const paths = parseCsv(flags.values.get("--paths"));
        const res = await engine.initTicket({
          repoRoot,
          ticketId,
          titleSlug,
          track,
          ...(baseBranch !== undefined ? { baseBranch } : {}),
          ...(risk.length > 0 ? { highRiskCategories: risk } : {}),
          ...(paths.length > 0 ? { changedPaths: paths } : {}),
        });
        console.log(JSON.stringify(res));
        return 0;
      }

      case "branch": {
        const ticketId = parseIntFlag(requireFlag(flags, "--ticket"), "--ticket");
        const titleSlug = requireFlag(flags, "--title");
        const track = parseTrack(requireFlag(flags, "--track"));
        const workKind = parseWorkKind(requireFlag(flags, "--kind"));
        const taskId = flags.values.get("--task");
        const revRaw = flags.values.get("--rev");
        const revision = revRaw !== undefined ? parseIntFlag(revRaw, "--rev") : undefined;
        const roleRaw = flags.values.get("--role");
        const agentRole = roleRaw !== undefined ? parseRole(roleRaw) : undefined;
        const res = await engine.startBranch({
          repoRoot,
          ticketId,
          titleSlug,
          track,
          workKind,
          ...(taskId !== undefined ? { taskId } : {}),
          ...(revision !== undefined ? { revision } : {}),
          ...(agentRole !== undefined ? { agentRole } : {}),
        });
        console.log(JSON.stringify(res));
        return 0;
      }

      case "sync": {
        const ticketId = parseIntFlag(requireFlag(flags, "--ticket"), "--ticket");
        const titleSlug = requireFlag(flags, "--title");
        const branchName = requireFlag(flags, "--branch");
        const remoteName = flags.values.get("--remote");
        const res = await engine.syncBranch({
          repoRoot,
          ticketId,
          titleSlug,
          branchName,
          ...(remoteName !== undefined ? { remoteName } : {}),
        });
        console.log(JSON.stringify(res));
        return res.hasConflict && res.needsLeadEscalation ? 1 : 0;
      }

      case "pr": {
        const prKind = parsePrKind(requireFlag(flags, "--kind"));
        const headBranch = requireFlag(flags, "--head");
        const baseBranch = requireFlag(flags, "--base");
        const title = requireFlag(flags, "--title");
        const trackRaw = flags.values.get("--track");
        const track = trackRaw !== undefined ? parseTrack(trackRaw) : undefined;
        const ticketRaw = flags.values.get("--ticket");
        const ticketId =
          ticketRaw !== undefined
            ? parseIntFlag(ticketRaw, "--ticket")
            : (inferTicketId(headBranch) ?? inferTicketId(baseBranch));
        const draft = flags.booleans.has("--draft");
        const summaryRaw = flags.values.get("--summary");
        const summaryLines =
          summaryRaw !== undefined
            ? summaryRaw
                .split(";")
                .map((s) => s.trim())
                .filter((s) => s.length > 0)
            : undefined;
        const childrenRaw = flags.values.get("--children");
        const childPrNumbers =
          childrenRaw !== undefined
            ? parseCsv(childrenRaw).map((n) => parseIntFlag(n, "--children"))
            : undefined;
        const testSummary = flags.values.get("--test-summary");

        const pr = await engine.openPr({
          repoRoot,
          ...(ticketId !== undefined ? { ticketId } : {}),
          title,
          headBranch,
          baseBranch,
          ...(track !== undefined ? { track } : {}),
          prKind,
          draft,
          ...(summaryLines !== undefined ? { summaryLines } : {}),
          ...(childPrNumbers !== undefined ? { childPrNumbers } : {}),
          ...(testSummary !== undefined ? { testSummary } : {}),
        });
        console.log(JSON.stringify(pr));
        return 0;
      }

      case "merge": {
        const prNumber = parseIntFlag(requireFlag(flags, "--pr"), "--pr");
        const headBranch = requireFlag(flags, "--head");
        const baseBranch = requireFlag(flags, "--base");
        const methodRaw = flags.values.get("--method");
        const method = methodRaw !== undefined ? parseMergeMethod(methodRaw) : undefined;
        const deleteHeadBranch = flags.booleans.has("--no-delete-branch") ? false : undefined;
        const res = await engine.mergePr({
          prNumber,
          headBranch,
          baseBranch,
          ...(method !== undefined ? { method } : {}),
          ...(deleteHeadBranch !== undefined ? { deleteHeadBranch } : {}),
        });
        console.log(JSON.stringify(res));
        return res.merged ? 0 : 1;
      }

      case "preflight": {
        const headBranch = requireFlag(flags, "--head");
        const baseBranch = requireFlag(flags, "--base");
        const labels = parseCsv(flags.values.get("--labels"));
        const isDraft = flags.booleans.has("--draft");
        const runChecks = !flags.booleans.has("--no-checks");
        const res = await engine.preflight({
          repoRoot,
          headBranch,
          baseBranch,
          labels,
          isDraft,
          runChecks,
        });
        console.log(JSON.stringify(res));
        return res.ok ? 0 : 1;
      }

      case "promote": {
        const ticketId = parseIntFlag(requireFlag(flags, "--ticket"), "--ticket");
        const fromTrack = parseTrack(requireFlag(flags, "--from"), "--from");
        const toTrack = parseTrack(requireFlag(flags, "--to"), "--to");
        const reason = requireFlag(flags, "--reason");
        const prRaw = flags.values.get("--pr");
        const prNumber = prRaw !== undefined ? parseIntFlag(prRaw, "--pr") : undefined;
        const res = await engine.promoteTrack({
          repoRoot,
          ticketId,
          fromTrack,
          toTrack,
          reason,
          ...(prNumber !== undefined ? { prNumber } : {}),
        });
        console.log(JSON.stringify(res));
        return 0;
      }

      case "finalize-fail": {
        const ticketId = parseIntFlag(requireFlag(flags, "--ticket"), "--ticket");
        const causeRaw = requireFlag(flags, "--cause");
        if (causeRaw !== "implementation-defect" && causeRaw !== "spec-or-contract-defect") {
          throw new WorkflowCliError(`Invalid --cause '${causeRaw}'.`);
        }
        const fixIdentifier = requireFlag(flags, "--fix");
        const affectedRaw = flags.values.get("--affected-prs");
        const affectedTaskPrNumbers =
          affectedRaw !== undefined
            ? parseCsv(affectedRaw).map((n) => parseIntFlag(n, "--affected-prs"))
            : undefined;
        const res = await engine.handleFinalizeFailure({
          ticketId,
          cause: causeRaw,
          fixIdentifier,
          ...(affectedTaskPrNumbers !== undefined ? { affectedTaskPrNumbers } : {}),
        });
        console.log(JSON.stringify(res));
        return 0;
      }

      case "check-model": {
        const track = parseTrack(requireFlag(flags, "--track"));
        const risk = parseRiskCategories(flags.values.get("--risk"));
        const paths = parseCsv(flags.values.get("--paths"));
        const res = engine.selectDevModel({
          track,
          ...(risk.length > 0 ? { highRiskCategories: risk } : {}),
          ...(paths.length > 0 ? { touchedPaths: paths } : {}),
        });
        console.log(JSON.stringify(res));
        return 0;
      }

      case "check-breaker": {
        const ticketId = parseIntFlag(requireFlag(flags, "--ticket"), "--ticket");
        const track = parseTrack(requireFlag(flags, "--track"));
        const retryCount = parseIntFlag(requireFlag(flags, "--retries"), "--retries");
        const currentGate = parseReviewGate(requireFlag(flags, "--gate"));
        const reviewRoundsAtGate = parseIntFlag(requireFlag(flags, "--rounds"), "--rounds");
        const extendedByHuman = flags.booleans.has("--extended");
        const tokensUsed = parseIntFlag(requireFlag(flags, "--tokens"), "--tokens");
        const estimatedCostUsd = parseNumberFlag(requireFlag(flags, "--cost"), "--cost");
        const res = engine.evaluateCircuitBreaker({
          ticketId,
          track,
          retryCount,
          currentGate,
          reviewRoundsAtGate,
          extendedByHuman,
          tokensUsed,
          estimatedCostUsd,
        });
        console.log(JSON.stringify(res));
        return 0;
      }

      default:
        console.error(`Unknown workflow subcommand: '${subcommand}'.`);
        return 2;
    }
  } catch (error) {
    if (error instanceof WorkflowCliError) {
      console.error(error.message);
      return error.exitCode;
    }
    console.error(error instanceof Error ? error.message : String(error));
    return 1;
  }
}

if (
  process.argv[1] !== undefined &&
  pathToFileURL(resolve(process.argv[1])).href === import.meta.url
) {
  runWorkflowCli(process.argv.slice(2))
    .then((code) => {
      process.exitCode = code;
    })
    .catch((err) => {
      console.error(err instanceof Error ? err.message : String(err));
      process.exitCode = 1;
    });
}
