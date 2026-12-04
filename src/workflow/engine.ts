// @spec-guard-stub:ticket_1
import type { TicketGuardValidator } from "../contracts/guard.ts";
import type {
  CircuitBreakerConfig,
  CircuitBreakerDecision,
  CircuitBreakerState,
  ReviewRoundState,
  WorkflowEvent,
} from "../contracts/types.ts";
import type {
  CommandRunner,
  MergePullRequestResult,
  PullRequestInfo,
  VcsAdapter,
} from "../contracts/vcs-adapter.ts";
import type {
  AgentLaunchDecision,
  AgentLaunchInput,
  FinalizeFailureInput,
  FinalizeFailurePlan,
  InitTicketInput,
  InitTicketResult,
  MergePrInput,
  ModelSelectionResult,
  OpenPrInput,
  PreflightInput,
  PreflightResult,
  PromoteTrackInput,
  PromoteTrackResult,
  ReviewOutcomeInput,
  SelectDevModelInput,
  StartBranchInput,
  StartBranchResult,
  SyncBranchInput,
  SyncBranchResult,
  WorkflowEngine,
} from "../contracts/workflow.ts";

export interface WorkflowEngineDependencies {
  readonly vcsAdapter: VcsAdapter;
  readonly guardValidator?: TicketGuardValidator | undefined;
  readonly commandRunner?: CommandRunner | undefined;
  readonly onEvent?: ((event: WorkflowEvent) => void) | undefined;
}

export class DefaultWorkflowEngine implements WorkflowEngine {
  protected readonly deps: WorkflowEngineDependencies;

  constructor(deps: WorkflowEngineDependencies) {
    this.deps = deps;
  }

  async initTicket(_input: InitTicketInput): Promise<InitTicketResult> {
    throw new Error("Not implemented (@spec-guard-stub:ticket_1)");
  }

  async startBranch(_input: StartBranchInput): Promise<StartBranchResult> {
    throw new Error("Not implemented (@spec-guard-stub:ticket_1)");
  }

  async syncBranch(_input: SyncBranchInput): Promise<SyncBranchResult> {
    throw new Error("Not implemented (@spec-guard-stub:ticket_1)");
  }

  async openPr(_input: OpenPrInput): Promise<PullRequestInfo> {
    throw new Error("Not implemented (@spec-guard-stub:ticket_1)");
  }

  async mergePr(_input: MergePrInput): Promise<MergePullRequestResult> {
    throw new Error("Not implemented (@spec-guard-stub:ticket_1)");
  }

  async preflight(_input: PreflightInput): Promise<PreflightResult> {
    throw new Error("Not implemented (@spec-guard-stub:ticket_1)");
  }

  selectDevModel(_input: SelectDevModelInput): ModelSelectionResult {
    throw new Error("Not implemented (@spec-guard-stub:ticket_1)");
  }

  validateAgentLaunch(_input: AgentLaunchInput): AgentLaunchDecision {
    throw new Error("Not implemented (@spec-guard-stub:ticket_1)");
  }

  async promoteTrack(_input: PromoteTrackInput): Promise<PromoteTrackResult> {
    throw new Error("Not implemented (@spec-guard-stub:ticket_1)");
  }

  async handleFinalizeFailure(_input: FinalizeFailureInput): Promise<FinalizeFailurePlan> {
    throw new Error("Not implemented (@spec-guard-stub:ticket_1)");
  }

  recordReviewRound(_state: ReviewRoundState, _outcome: ReviewOutcomeInput): ReviewRoundState {
    throw new Error("Not implemented (@spec-guard-stub:ticket_1)");
  }

  evaluateCircuitBreaker(
    _state: CircuitBreakerState,
    _config?: CircuitBreakerConfig,
  ): CircuitBreakerDecision {
    throw new Error("Not implemented (@spec-guard-stub:ticket_1)");
  }
}

export function createWorkflowEngine(deps: WorkflowEngineDependencies): WorkflowEngine {
  return new DefaultWorkflowEngine(deps);
}
