// @spec-guard-stub:ticket_1
import type {
  GuardInput,
  GuardInputAdapter,
  MarkdownLinkChecker,
  MarkdownLinkCheckOptions,
  MarkdownLinkIssue,
  NormalizedGuardContext,
  PhaseGatePolicy,
  StubScanner,
  StubScanOptions,
  TestRunnerInspector,
  TestRunOptions,
  TicketGuardValidateOptions,
  TicketGuardValidator,
} from "../contracts/guard.ts";
import type {
  GuardPhase,
  GuardResult,
  StubMatch,
  TestRunnerSummary,
  TestSuiteKind,
  Track,
} from "../contracts/types.ts";

export class DefaultGuardInputAdapter implements GuardInputAdapter {
  async normalize(_input: GuardInput): Promise<NormalizedGuardContext> {
    throw new Error("Not implemented (@spec-guard-stub:ticket_1)");
  }
}

export class DefaultStubScanner implements StubScanner {
  async scan(_options: StubScanOptions): Promise<readonly StubMatch[]> {
    throw new Error("Not implemented (@spec-guard-stub:ticket_1)");
  }
}

export class DefaultTestRunnerInspector implements TestRunnerInspector {
  inspectOutput(_suite: TestSuiteKind, _output: string, _exitCode: number): TestRunnerSummary {
    throw new Error("Not implemented (@spec-guard-stub:ticket_1)");
  }

  async runSuite(_options: TestRunOptions): Promise<TestRunnerSummary> {
    throw new Error("Not implemented (@spec-guard-stub:ticket_1)");
  }
}

export class DefaultMarkdownLinkChecker implements MarkdownLinkChecker {
  async check(_options: MarkdownLinkCheckOptions): Promise<readonly MarkdownLinkIssue[]> {
    throw new Error("Not implemented (@spec-guard-stub:ticket_1)");
  }
}

export class DefaultTicketGuardValidator implements TicketGuardValidator {
  async validate(_input: GuardInput, _options?: TicketGuardValidateOptions): Promise<GuardResult> {
    throw new Error("Not implemented (@spec-guard-stub:ticket_1)");
  }

  getPolicy(_phase: GuardPhase, _track: Track | "release"): PhaseGatePolicy {
    throw new Error("Not implemented (@spec-guard-stub:ticket_1)");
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
