/**
 * Frozen shared domain types and constants for spec-guard.
 * Locked after `tickets/1/spec` merge; changes require `tickets/<id>/spec-rev<N>`.
 */

export const TRACKS = ["A", "S", "M", "L"] as const;
export type Track = (typeof TRACKS)[number];

export const TRACK_LABELS = {
  A: "track:A",
  S: "track:S",
  M: "track:M",
  L: "track:L",
} as const;
export type TrackLabel = (typeof TRACK_LABELS)[Track];

export const STANDARD_LABELS = {
  trackA: "track:A",
  trackS: "track:S",
  trackM: "track:M",
  trackL: "track:L",
  gate1Approved: "gate1:approved",
  blockedSpecIssue: "blocked:spec-issue",
  needsHumanDecision: "needs-human-decision",
} as const;
export type StandardLabel = (typeof STANDARD_LABELS)[keyof typeof STANDARD_LABELS];

export const STUB_MARKER_PREFIX = "@spec-guard-stub:ticket_" as const;
export const GENERIC_STUB_PATTERN_SOURCE = "@spec-guard-stub:ticket_[0-9]+" as const;

export const RESERVED_TITLE_SLUGS = ["req", "spec", "finalize"] as const;

export type WorkKind = "req" | "spec" | "spec-rev" | "task" | "finalize";

export type GuardPhase =
  | "req"
  | "spec"
  | "spec-rev"
  | "task-draft"
  | "task-ready"
  | "finalize"
  | "int-to-stg"
  | "stg-to-main";

export type PrDirection =
  | {
      readonly kind: "work-to-int";
      readonly ticketId: number;
      readonly titleSlug: string;
      readonly workKind: WorkKind;
      readonly workBranchSuffix: string;
      readonly headBranch: string;
      readonly baseBranch: string;
      readonly revision?: number | undefined;
      readonly taskId?: string | undefined;
    }
  | {
      readonly kind: "int-to-stg";
      readonly ticketId: number;
      readonly titleSlug: string;
      readonly headBranch: string;
      readonly baseBranch: "stg";
    }
  | {
      readonly kind: "stg-to-main";
      readonly headBranch: "stg";
      readonly baseBranch: "main";
    };

export type TicketStatus = "draft" | "accepted";
export type AcceptanceVerdict = "pending" | "accepted";

export interface TicketFrontmatter {
  readonly ticket_id: string;
  readonly title: string;
  readonly track: Track;
  readonly status: TicketStatus;
}

export interface AcceptanceFrontmatter {
  readonly ticket_id: string;
  readonly track: Track;
  readonly verdict: AcceptanceVerdict;
}

export interface DesignFrontmatter {
  readonly ticket_id: string;
  readonly track: Track;
  readonly revision: number;
}

export const AGENT_ROLES = ["pl", "lead", "dev", "adversarial-reviewer"] as const;
export type AgentRole = (typeof AGENT_ROLES)[number];

export const MODEL_TIERS = ["pro", "flash", "flash_lite", "inherit"] as const;
export type ModelTier = (typeof MODEL_TIERS)[number];

export const HIGH_RISK_CATEGORIES = [
  "auth",
  "payment",
  "data-migration",
  "breaking-change",
  "governance-control",
] as const;
export type HighRiskCategory = (typeof HIGH_RISK_CATEGORIES)[number];

export const HIGH_RISK_PATH_PREFIXES = ["AGENTS.md", ".agents/", ".github/"] as const;

export type ReviewGateName = "req" | "spec" | "gate1" | "gate2" | "finalize";

export type ReviewVerdict =
  | "APPROVE"
  | "REQUEST CHANGES"
  | "REJECT"
  | "PROCEED"
  | "NEEDS CLARIFICATION"
  | "RETHINK";

export type GuardSeverity = "error" | "warning";

export interface GuardViolation {
  readonly code: string;
  readonly message: string;
  readonly severity: GuardSeverity;
  readonly path?: string | undefined;
}

export interface GuardResult {
  readonly ok: boolean;
  readonly direction?: PrDirection | undefined;
  readonly track?: Track | undefined;
  readonly phase?: GuardPhase | undefined;
  readonly changedFiles: readonly string[];
  readonly violations: readonly GuardViolation[];
  readonly summary: string;
}

export type TestSuiteKind = "unit" | "integration";

export interface TestRunnerSummary {
  readonly total: number;
  readonly passed: number;
  readonly failed: number;
  readonly skipped: number;
  readonly durationMs: number;
  readonly suite?: TestSuiteKind | undefined;
  readonly exitCode?: number | undefined;
  readonly hasLoadError?: boolean | undefined;
  readonly cancelled?: number | undefined;
  readonly todo?: number | undefined;
}

export interface StubMatch {
  readonly filePath: string;
  readonly line: number;
  readonly marker: string;
  readonly ticketId: string;
}

export interface CircuitBreakerConfig {
  readonly maxTaskRetriesByTrack: Readonly<Record<Track, number>>;
  readonly maxReviewRoundsPerGate: number;
  readonly maxExtendedReviewRoundsPerGate: number;
  readonly maxTokenBudgetPerTicket: number;
  readonly maxCostUsdPerTicket: number;
}

export interface CircuitBreakerState {
  readonly ticketId: number;
  readonly track: Track;
  readonly retryCount: number;
  readonly currentGate: ReviewGateName;
  readonly reviewRoundsAtGate: number;
  readonly extendedByHuman: boolean;
  readonly tokensUsed: number;
  readonly estimatedCostUsd: number;
}

export type CircuitBreakerTripReason =
  | "max-task-retries"
  | "max-review-rounds"
  | "max-token-budget"
  | "max-cost-usd";

export interface CircuitBreakerDecision {
  readonly shouldTrip: boolean;
  readonly action: "continue" | "stop-needs-human-decision";
  readonly reason?: CircuitBreakerTripReason | undefined;
  readonly labelToAdd?: typeof STANDARD_LABELS.needsHumanDecision | undefined;
  readonly message: string;
}

export interface ReviewRoundState {
  readonly ticketId: number;
  readonly gate: ReviewGateName;
  readonly currentRound: number;
  readonly maxRounds: number;
  readonly humanExtensionCount: number;
  readonly status: "open" | "approved" | "needs-human-decision";
  readonly blockerCount: number;
  readonly majorCount: number;
  readonly lastVerdict?: ReviewVerdict | undefined;
}

export type WorkflowEvent =
  | {
      readonly type: "ticket:initialized";
      readonly ticketId: number;
      readonly track: Track;
      readonly intBranch: string;
      readonly timestamp: string;
    }
  | {
      readonly type: "branch:created";
      readonly ticketId: number;
      readonly branchName: string;
      readonly workKind: WorkKind;
      readonly timestamp: string;
    }
  | {
      readonly type: "branch:synced";
      readonly ticketId: number;
      readonly branchName: string;
      readonly baseBranch: string;
      readonly rebased: boolean;
      readonly timestamp: string;
    }
  | {
      readonly type: "pr:opened";
      readonly ticketId: number;
      readonly prNumber: number;
      readonly headBranch: string;
      readonly baseBranch: string;
      readonly draft: boolean;
      readonly timestamp: string;
    }
  | {
      readonly type: "pr:merged";
      readonly prNumber: number;
      readonly method: "squash" | "merge";
      readonly headBranch: string;
      readonly baseBranch: string;
      readonly timestamp: string;
    }
  | {
      readonly type: "track:promoted";
      readonly ticketId: number;
      readonly fromTrack: Track;
      readonly toTrack: Track;
      readonly reason: string;
      readonly timestamp: string;
    }
  | {
      readonly type: "finalize:failed";
      readonly ticketId: number;
      readonly cause: "implementation-defect" | "spec-or-contract-defect";
      readonly nextBranch: string;
      readonly timestamp: string;
    }
  | {
      readonly type: "review:round-recorded";
      readonly ticketId: number;
      readonly gate: ReviewGateName;
      readonly round: number;
      readonly status: ReviewRoundState["status"];
      readonly timestamp: string;
    }
  | {
      readonly type: "circuit-breaker:tripped";
      readonly ticketId: number;
      readonly reason: CircuitBreakerTripReason;
      readonly timestamp: string;
    }
  | {
      readonly type: "guard:blocked";
      readonly source: "cli" | "hook" | "ci";
      readonly ruleId: string;
      readonly reason: string;
      readonly timestamp: string;
    };
