import type {
  AgentRole,
  CircuitBreakerConfig,
  CircuitBreakerDecision,
  CircuitBreakerState,
  GuardResult,
  HighRiskCategory,
  ModelTier,
  ReviewRoundState,
  ReviewVerdict,
  StubMatch,
  Track,
  WorkKind,
} from "./types.ts";
import type { MergeMethod, MergePullRequestResult, PullRequestInfo } from "./vcs-adapter.ts";

/**
 * Frozen workflow automation contracts, quantitative circuit-breaker defaults,
 * deterministic model selection, and review round state machine rules.
 */

export const DEFAULT_CIRCUIT_BREAKER_CONFIG: CircuitBreakerConfig = {
  maxTaskRetriesByTrack: {
    A: 2,
    S: 3,
    M: 5,
    L: 8,
  },
  maxReviewRoundsPerGate: 3,
  maxExtendedReviewRoundsPerGate: 6,
  maxTokenBudgetPerTicket: 2_000_000,
  maxCostUsdPerTicket: 15.0,
};

export interface InitTicketInput {
  readonly repoRoot: string;
  readonly ticketId: number;
  readonly titleSlug: string;
  readonly track: Track;
  readonly baseBranch?: string | undefined;
  readonly highRiskCategories?: readonly HighRiskCategory[] | undefined;
  readonly changedPaths?: readonly string[] | undefined;
}

export interface InitTicketResult {
  readonly ticketId: number;
  readonly titleSlug: string;
  readonly track: Track;
  readonly intBranch: string;
  readonly baseBranch: string;
}

export interface StartBranchInput {
  readonly repoRoot: string;
  readonly ticketId: number;
  readonly titleSlug: string;
  readonly track: Track;
  readonly workKind: WorkKind;
  readonly revision?: number | undefined;
  readonly taskId?: string | undefined;
  readonly agentRole?: AgentRole | undefined;
}

export interface StartBranchResult {
  readonly branchName: string;
  readonly baseBranch: string;
  readonly workKind: WorkKind;
}

export interface SyncBranchInput {
  readonly repoRoot: string;
  readonly ticketId: number;
  readonly titleSlug: string;
  readonly branchName: string;
  readonly remoteName?: string | undefined;
  readonly protectedConflictPrefixes?: readonly string[] | undefined;
}

export interface SyncBranchResult {
  readonly branchName: string;
  readonly baseBranch: string;
  readonly rebased: boolean;
  readonly hasConflict: boolean;
  readonly conflictedFiles: readonly string[];
  readonly needsLeadEscalation: boolean;
}

export interface OpenPrInput {
  readonly repoRoot: string;
  readonly ticketId?: number | undefined;
  readonly title: string;
  readonly headBranch: string;
  readonly baseBranch: string;
  readonly track?: Track | undefined;
  readonly prKind: "req" | "spec" | "spec-rev" | "task" | "finalize" | "stg" | "release";
  readonly draft?: boolean | undefined;
  readonly summaryLines?: readonly string[] | undefined;
  readonly childPrNumbers?: readonly number[] | undefined;
  readonly testSummary?: string | undefined;
}

export interface MergePrInput {
  readonly prNumber: number;
  readonly headBranch: string;
  readonly baseBranch: string;
  readonly method?: MergeMethod | undefined;
  readonly deleteHeadBranch?: boolean | undefined;
  readonly commitTitle?: string | undefined;
  readonly commitBody?: string | undefined;
}

export interface PreflightInput {
  readonly repoRoot: string;
  readonly headBranch: string;
  readonly baseBranch: string;
  readonly labels: readonly string[];
  readonly isDraft: boolean;
  readonly runChecks?: boolean | undefined;
}

export interface PreflightResult {
  readonly ok: boolean;
  readonly guardResult: GuardResult;
  readonly remainingStubs: readonly StubMatch[];
  readonly brokenMarkdownLinksCount: number;
}

export interface SelectDevModelInput {
  readonly track: Track;
  readonly highRiskCategories?: readonly HighRiskCategory[] | undefined;
  readonly touchedPaths?: readonly string[] | undefined;
}

export interface ModelSelectionResult {
  readonly role: AgentRole;
  readonly model: ModelTier;
  readonly highRisk: boolean;
  readonly matchedReasons: readonly string[];
}

export interface AgentLaunchInput {
  readonly role: AgentRole;
  readonly track: Track;
  readonly highRiskCategories?: readonly HighRiskCategory[] | undefined;
  readonly touchedPaths?: readonly string[] | undefined;
}

export interface AgentLaunchDecision {
  readonly allowed: boolean;
  readonly expectedModel: ModelTier;
  readonly reason?: string | undefined;
}

export interface PromoteTrackInput {
  readonly repoRoot: string;
  readonly ticketId: number;
  readonly fromTrack: Track;
  readonly toTrack: Track;
  readonly reason: string;
  readonly prNumber?: number | undefined;
}

export interface PromoteTrackResult {
  readonly ticketId: number;
  readonly fromTrack: Track;
  readonly toTrack: Track;
  readonly updatedLabel: string;
  readonly reason: string;
}

export interface FinalizeFailureInput {
  readonly ticketId: number;
  readonly cause: "implementation-defect" | "spec-or-contract-defect";
  readonly fixIdentifier: string | number;
  readonly affectedTaskPrNumbers?: readonly number[] | undefined;
}

export interface FinalizeFailurePlan {
  readonly ticketId: number;
  readonly cause: "implementation-defect" | "spec-or-contract-defect";
  readonly mergeFinalizePr: false;
  readonly recommendedWorkKind: "task" | "spec-rev";
  readonly recommendedBranch: string;
  readonly labelToAdd?: "blocked:spec-issue" | undefined;
  readonly invalidateGate1TaskPrNumbers: readonly number[];
}

export interface ReviewOutcomeInput {
  readonly verdict: ReviewVerdict;
  readonly blockerCount: number;
  readonly majorCount: number;
  readonly grantHumanExtension?: boolean | undefined;
}

export interface WorkflowEngine {
  initTicket(input: InitTicketInput): Promise<InitTicketResult>;
  startBranch(input: StartBranchInput): Promise<StartBranchResult>;
  syncBranch(input: SyncBranchInput): Promise<SyncBranchResult>;
  openPr(input: OpenPrInput): Promise<PullRequestInfo>;
  mergePr(input: MergePrInput): Promise<MergePullRequestResult>;
  preflight(input: PreflightInput): Promise<PreflightResult>;
  selectDevModel(input: SelectDevModelInput): ModelSelectionResult;
  validateAgentLaunch(input: AgentLaunchInput): AgentLaunchDecision;
  promoteTrack(input: PromoteTrackInput): Promise<PromoteTrackResult>;
  handleFinalizeFailure(input: FinalizeFailureInput): Promise<FinalizeFailurePlan>;
  recordReviewRound(state: ReviewRoundState, outcome: ReviewOutcomeInput): ReviewRoundState;
  /**
   * Evaluates quantitative circuit-breaker thresholds using `>=` boundary checks:
   * - `retryCount >= config.maxTaskRetriesByTrack[state.track]`
   * - `reviewRoundsAtGate >= (state.extendedByHuman ? config.maxExtendedReviewRoundsPerGate : config.maxReviewRoundsPerGate)`
   * - `tokensUsed >= config.maxTokenBudgetPerTicket`
   * - `estimatedCostUsd >= config.maxCostUsdPerTicket`
   * Retry and review-round counts are primary deterministic triggers; token/cost metrics
   * are evaluated when caller-supplied metadata is present (`0` when unavailable).
   */
  evaluateCircuitBreaker(
    state: CircuitBreakerState,
    config?: CircuitBreakerConfig,
  ): CircuitBreakerDecision;
}
