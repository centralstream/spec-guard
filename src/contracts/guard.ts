import type {
  GuardPhase,
  GuardResult,
  StubMatch,
  TestRunnerSummary,
  TestSuiteKind,
  Track,
} from "./types.ts";
import type { CommandRunner } from "./vcs-adapter.ts";

/**
 * Frozen contracts for `ticket-guard` input adapters, phase/track gate policies,
 * stub scanning, test runner inspection, and Markdown relative link checking.
 */

export interface GitHubEventPayload {
  readonly action?: string | undefined;
  readonly pull_request?:
    | {
        readonly number?: number | undefined;
        readonly draft?: boolean | undefined;
        readonly labels?: readonly { readonly name?: string | undefined }[] | undefined;
        readonly head?:
          | {
              readonly ref?: string | undefined;
              readonly sha?: string | undefined;
            }
          | undefined;
        readonly base?:
          | {
              readonly ref?: string | undefined;
            }
          | undefined;
      }
    | undefined;
}

export interface CiGuardInput {
  readonly source: "ci";
  readonly repoRoot: string;
  readonly headRef: string;
  readonly baseRef: string;
  readonly eventPath?: string | undefined;
  readonly eventPayload?: GitHubEventPayload | undefined;
  readonly remoteName?: string | undefined;
}

export interface PreflightGuardInput {
  readonly source: "preflight";
  readonly repoRoot: string;
  readonly headRef: string;
  readonly baseRef: string;
  readonly labels: readonly string[];
  readonly isDraft: boolean;
  readonly changedFiles?: readonly string[] | undefined;
  /**
   * When `false` (`--no-checks`), skips only external subprocess checks
   * (`typecheck`, `lint`, `node --test`). Static validations (branch naming,
   * PR direction, labels, frontmatter, `MarkdownLinkChecker`, `StubScanner`)
   * continue to run.
   */
  readonly runChecks?: boolean | undefined;
}

export type GuardInput = CiGuardInput | PreflightGuardInput;

export interface NormalizedGuardContext {
  readonly source: "ci" | "preflight";
  readonly repoRoot: string;
  readonly headRef: string;
  readonly baseRef: string;
  readonly labels: readonly string[];
  readonly isDraft: boolean;
  readonly changedFiles: readonly string[];
}

export interface GuardInputAdapter {
  normalize(input: GuardInput): Promise<NormalizedGuardContext>;
}

export type UnitTestGateMode = "none" | "collect-only" | "pass";
/**
 * `"pass"` enforces `forbidSkipped: true` (`skipped === 0`), `total >= 1`,
 * `failed === 0`, and `hasLoadError !== true`.
 */
export type IntegrationTestGateMode = "none" | "pass";
export type StubScanMode = "none" | "ticket-specific" | "all-tickets";

export interface PhaseGatePolicy {
  readonly phase: GuardPhase;
  readonly track: Track | "release";
  readonly allowed: boolean;
  readonly requireTypecheck: boolean;
  readonly requireLint: boolean;
  readonly unitTestMode: UnitTestGateMode;
  readonly requireUnitNonEmptyAndNoSkip: boolean;
  readonly integrationTestMode: IntegrationTestGateMode;
  readonly stubScanMode: StubScanMode;
  readonly requireDocsLint: boolean;
  readonly requireSpecPathsOnly: boolean;
  /**
   * Phase 2 policy declaration flag (for `ticket_2` CI contract locking).
   * In `ticket_1`, `DefaultTicketGuardValidator` treats this flag as a no-op;
   * public interface lock compliance is provisionally audited by Lead + adversarial-reviewer.
   */
  readonly enforcePublicInterfaceLock: boolean;
}

export type PhaseGateMatrix = Readonly<
  Record<Track | "release", Readonly<Record<GuardPhase, PhaseGatePolicy>>>
>;

function makeDisallowedPolicy(track: Track | "release", phase: GuardPhase): PhaseGatePolicy {
  return {
    phase,
    track,
    allowed: false,
    requireTypecheck: false,
    requireLint: false,
    unitTestMode: "none",
    requireUnitNonEmptyAndNoSkip: false,
    integrationTestMode: "none",
    stubScanMode: "none",
    requireDocsLint: false,
    requireSpecPathsOnly: false,
    enforcePublicInterfaceLock: false,
  };
}

function makeReqPolicy(track: Track): PhaseGatePolicy {
  return {
    phase: "req",
    track,
    allowed: true,
    requireTypecheck: false,
    requireLint: false,
    unitTestMode: "none",
    requireUnitNonEmptyAndNoSkip: false,
    integrationTestMode: "none",
    stubScanMode: "none",
    requireDocsLint: true,
    requireSpecPathsOnly: false,
    enforcePublicInterfaceLock: false,
  };
}

function makeTrackADocsOnlyPolicy(
  phase: "spec" | "spec-rev" | "finalize" | "int-to-stg",
): PhaseGatePolicy {
  return {
    phase,
    track: "A",
    allowed: true,
    requireTypecheck: false,
    requireLint: false,
    unitTestMode: "none",
    requireUnitNonEmptyAndNoSkip: false,
    integrationTestMode: "none",
    stubScanMode: "none",
    requireDocsLint: true,
    requireSpecPathsOnly: true,
    enforcePublicInterfaceLock: false,
  };
}

function makeSpecPolicy(track: "M" | "L", phase: "spec" | "spec-rev"): PhaseGatePolicy {
  return {
    phase,
    track,
    allowed: true,
    requireTypecheck: true,
    requireLint: true,
    unitTestMode: "pass",
    requireUnitNonEmptyAndNoSkip: true,
    integrationTestMode: "none",
    stubScanMode: "none",
    requireDocsLint: true,
    requireSpecPathsOnly: false,
    enforcePublicInterfaceLock: false,
  };
}

function makeTaskDraftPolicy(track: "S" | "M" | "L"): PhaseGatePolicy {
  return {
    phase: "task-draft",
    track,
    allowed: true,
    requireTypecheck: true,
    requireLint: false,
    unitTestMode: "collect-only",
    requireUnitNonEmptyAndNoSkip: true,
    integrationTestMode: "none",
    stubScanMode: "none",
    requireDocsLint: false,
    requireSpecPathsOnly: false,
    enforcePublicInterfaceLock: false,
  };
}

function makeTaskReadyPolicy(track: "S" | "M" | "L"): PhaseGatePolicy {
  return {
    phase: "task-ready",
    track,
    allowed: true,
    requireTypecheck: true,
    requireLint: true,
    unitTestMode: "pass",
    requireUnitNonEmptyAndNoSkip: true,
    integrationTestMode: "none",
    stubScanMode: "none",
    requireDocsLint: false,
    requireSpecPathsOnly: false,
    enforcePublicInterfaceLock: track !== "S",
  };
}

function makeFinalizeOrStgPolicy(
  track: "S" | "M" | "L",
  phase: "finalize" | "int-to-stg",
): PhaseGatePolicy {
  return {
    phase,
    track,
    allowed: true,
    requireTypecheck: true,
    requireLint: true,
    unitTestMode: "pass",
    requireUnitNonEmptyAndNoSkip: true,
    // Minor m-3: Track S does not add new integration tests in `spec`,
    // but must still run regression on existing `tests/integration/`.
    integrationTestMode: "pass",
    stubScanMode: "ticket-specific",
    requireDocsLint: true,
    requireSpecPathsOnly: false,
    enforcePublicInterfaceLock: false,
  };
}

export const PHASE_GATE_MATRIX: PhaseGateMatrix = {
  A: {
    req: makeReqPolicy("A"),
    spec: makeTrackADocsOnlyPolicy("spec"),
    "spec-rev": makeTrackADocsOnlyPolicy("spec-rev"),
    "task-draft": makeDisallowedPolicy("A", "task-draft"),
    "task-ready": makeDisallowedPolicy("A", "task-ready"),
    finalize: makeTrackADocsOnlyPolicy("finalize"),
    "int-to-stg": makeTrackADocsOnlyPolicy("int-to-stg"),
    "stg-to-main": makeDisallowedPolicy("A", "stg-to-main"),
  },
  S: {
    req: makeReqPolicy("S"),
    spec: makeDisallowedPolicy("S", "spec"),
    "spec-rev": makeDisallowedPolicy("S", "spec-rev"),
    "task-draft": makeTaskDraftPolicy("S"),
    "task-ready": makeTaskReadyPolicy("S"),
    finalize: makeFinalizeOrStgPolicy("S", "finalize"),
    "int-to-stg": makeFinalizeOrStgPolicy("S", "int-to-stg"),
    "stg-to-main": makeDisallowedPolicy("S", "stg-to-main"),
  },
  M: {
    req: makeReqPolicy("M"),
    spec: makeSpecPolicy("M", "spec"),
    "spec-rev": makeSpecPolicy("M", "spec-rev"),
    "task-draft": makeTaskDraftPolicy("M"),
    "task-ready": makeTaskReadyPolicy("M"),
    finalize: makeFinalizeOrStgPolicy("M", "finalize"),
    "int-to-stg": makeFinalizeOrStgPolicy("M", "int-to-stg"),
    "stg-to-main": makeDisallowedPolicy("M", "stg-to-main"),
  },
  L: {
    req: makeReqPolicy("L"),
    spec: makeSpecPolicy("L", "spec"),
    "spec-rev": makeSpecPolicy("L", "spec-rev"),
    "task-draft": makeTaskDraftPolicy("L"),
    "task-ready": makeTaskReadyPolicy("L"),
    finalize: makeFinalizeOrStgPolicy("L", "finalize"),
    "int-to-stg": makeFinalizeOrStgPolicy("L", "int-to-stg"),
    "stg-to-main": makeDisallowedPolicy("L", "stg-to-main"),
  },
  release: {
    req: makeDisallowedPolicy("release", "req"),
    spec: makeDisallowedPolicy("release", "spec"),
    "spec-rev": makeDisallowedPolicy("release", "spec-rev"),
    "task-draft": makeDisallowedPolicy("release", "task-draft"),
    "task-ready": makeDisallowedPolicy("release", "task-ready"),
    finalize: makeDisallowedPolicy("release", "finalize"),
    "int-to-stg": makeDisallowedPolicy("release", "int-to-stg"),
    "stg-to-main": {
      phase: "stg-to-main",
      track: "release",
      allowed: true,
      requireTypecheck: true,
      requireLint: true,
      unitTestMode: "pass",
      requireUnitNonEmptyAndNoSkip: true,
      integrationTestMode: "pass",
      // Minor m-3: Release PR must ensure 0 stubs across all ticket IDs (`@spec-guard-stub:ticket_[0-9]+`).
      stubScanMode: "all-tickets",
      requireDocsLint: true,
      requireSpecPathsOnly: false,
      enforcePublicInterfaceLock: false,
    },
  },
};

export interface StubScanOptions {
  readonly repoRoot: string;
  /** When omitted, scans for any `@spec-guard-stub:ticket_[0-9]+`. */
  readonly ticketId?: number | undefined;
  readonly includePaths?: readonly string[] | undefined;
  /** Defaults to excluding `docs/`, `tests/`, `node_modules/`, `.git/`. */
  readonly excludePaths?: readonly string[] | undefined;
}

export interface StubScanner {
  scan(options: StubScanOptions): Promise<readonly StubMatch[]>;
}

export interface TestRunOptions {
  readonly repoRoot: string;
  readonly suite: TestSuiteKind;
  readonly requireNonEmpty?: boolean | undefined;
  readonly forbidSkipped?: boolean | undefined;
  /** Gate 1 allows test assertion failures, but still rejects syntax/import/load errors. */
  readonly allowFailingTests?: boolean | undefined;
}

export interface TestRunnerInspector {
  inspectOutput(suite: TestSuiteKind, output: string, exitCode: number): TestRunnerSummary;
  runSuite(options: TestRunOptions): Promise<TestRunnerSummary>;
}

export interface MarkdownLinkIssue {
  readonly sourceFile: string;
  readonly line: number;
  readonly linkTarget: string;
  readonly reason: "missing-target" | "empty-target";
}

export interface MarkdownLinkCheckOptions {
  readonly repoRoot: string;
  readonly targetFiles?: readonly string[] | undefined;
}

export interface MarkdownLinkChecker {
  check(options: MarkdownLinkCheckOptions): Promise<readonly MarkdownLinkIssue[]>;
}

export interface TicketGuardValidateOptions {
  /**
   * Defaults to `true` (or `input.runChecks` in preflight mode). When `false`,
   * skips external subprocess checks (`typecheck`, `lint`, `node --test`) only;
   * static checks (`MarkdownLinkChecker`, `StubScanner`, frontmatter, diff paths) still run.
   */
  readonly runChecks?: boolean | undefined;
  readonly commandRunner?: CommandRunner | undefined;
  readonly inputAdapter?: GuardInputAdapter | undefined;
  readonly stubScanner?: StubScanner | undefined;
  readonly testInspector?: TestRunnerInspector | undefined;
  readonly markdownLinkChecker?: MarkdownLinkChecker | undefined;
}

export interface TicketGuardValidator {
  validate(input: GuardInput, options?: TicketGuardValidateOptions): Promise<GuardResult>;
  getPolicy(phase: GuardPhase, track: Track | "release"): PhaseGatePolicy;
}
