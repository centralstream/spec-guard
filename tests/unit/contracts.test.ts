import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { createGhVcsAdapter, GhVcsAdapter } from "../../src/adapters/gh-vcs-adapter.ts";
import { PHASE_GATE_MATRIX } from "../../src/contracts/guard.ts";
import {
  AGENT_ROLES,
  GENERIC_STUB_PATTERN_SOURCE,
  HIGH_RISK_CATEGORIES,
  HIGH_RISK_PATH_PREFIXES,
  MODEL_TIERS,
  RESERVED_TITLE_SLUGS,
  STANDARD_LABELS,
  STUB_MARKER_PREFIX,
  TRACK_LABELS,
  TRACKS,
} from "../../src/contracts/types.ts";
import type { VcsAdapter } from "../../src/contracts/vcs-adapter.ts";
import { DEFAULT_CIRCUIT_BREAKER_CONFIG } from "../../src/contracts/workflow.ts";
import { parseGuardCliArgs, runGuardCli } from "../../src/guard/cli.ts";
import {
  createGuardInputAdapter,
  createMarkdownLinkChecker,
  createStubScanner,
  createTestRunnerInspector,
  createTicketGuardValidator,
  DefaultTicketGuardValidator,
} from "../../src/guard/validator.ts";
import {
  createPreToolUseHookEvaluator,
  DefaultPreToolUseHookEvaluator,
  handlePreToolUseStdin,
} from "../../src/hooks/pre-tool-use.ts";
import { runWorkflowCli } from "../../src/workflow/cli.ts";
import { createWorkflowEngine, DefaultWorkflowEngine } from "../../src/workflow/engine.ts";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const TICKET_1_STUB_MARKER = `${STUB_MARKER_PREFIX}1`;

function hasStubMarker(relativePath: string): boolean {
  const source = readFileSync(resolve(REPO_ROOT, relativePath), "utf8");
  return source.includes(TICKET_1_STUB_MARKER);
}

function createNoopVcsAdapter(): VcsAdapter {
  return {
    providerName: "noop-test",
    async createPullRequest() {
      throw new Error("noop");
    },
    async mergePullRequest() {
      throw new Error("noop");
    },
    async getPullRequest() {
      throw new Error("noop");
    },
    async listPullRequests() {
      return [];
    },
    async addLabels() {
      return [];
    },
    async removeLabel() {},
    async markPullRequestReady() {
      throw new Error("noop");
    },
    async postComment() {
      throw new Error("noop");
    },
    async deleteBranch() {},
  };
}

describe("frozen public contract definitions", () => {
  it("defines canonical tracks, labels, roles, model tiers, and stub markers", () => {
    assert.deepEqual(TRACKS, ["A", "S", "M", "L"]);
    assert.deepEqual(TRACK_LABELS, {
      A: "track:A",
      S: "track:S",
      M: "track:M",
      L: "track:L",
    });
    assert.equal(STANDARD_LABELS.gate1Approved, "gate1:approved");
    assert.equal(STANDARD_LABELS.blockedSpecIssue, "blocked:spec-issue");
    assert.equal(STANDARD_LABELS.needsHumanDecision, "needs-human-decision");
    assert.deepEqual(RESERVED_TITLE_SLUGS, ["req", "spec", "finalize"]);
    assert.deepEqual(AGENT_ROLES, ["pl", "lead", "dev", "adversarial-reviewer"]);
    assert.deepEqual(MODEL_TIERS, ["pro", "flash", "flash_lite", "inherit"]);
    assert.ok(HIGH_RISK_CATEGORIES.includes("auth"));
    assert.ok(HIGH_RISK_CATEGORIES.includes("governance-control"));
    assert.deepEqual(HIGH_RISK_PATH_PREFIXES, ["AGENTS.md", ".agents/", ".github/"]);
    assert.equal(TICKET_1_STUB_MARKER, "@spec-guard-stub:ticket_1");
    assert.equal(GENERIC_STUB_PATTERN_SOURCE, "@spec-guard-stub:ticket_[0-9]+");
  });

  it("encodes PHASE_GATE_MATRIX per dev-flow.md 6.2 and Minor m-3", () => {
    assert.equal(PHASE_GATE_MATRIX.A["task-draft"].allowed, false);
    assert.equal(PHASE_GATE_MATRIX.A["task-ready"].allowed, false);
    assert.equal(PHASE_GATE_MATRIX.A.spec.requireSpecPathsOnly, true);
    assert.equal(PHASE_GATE_MATRIX.A.finalize.requireSpecPathsOnly, true);

    assert.equal(PHASE_GATE_MATRIX.S.spec.allowed, false);
    assert.equal(PHASE_GATE_MATRIX.S["spec-rev"].allowed, false);
    assert.equal(PHASE_GATE_MATRIX.S["task-draft"].unitTestMode, "collect-only");
    assert.equal(PHASE_GATE_MATRIX.S["task-draft"].requireUnitNonEmptyAndNoSkip, true);
    assert.equal(PHASE_GATE_MATRIX.S["task-ready"].unitTestMode, "pass");
    assert.equal(PHASE_GATE_MATRIX.S.finalize.integrationTestMode, "pass");
    assert.equal(PHASE_GATE_MATRIX.S.finalize.stubScanMode, "ticket-specific");

    for (const track of ["M", "L"] as const) {
      assert.equal(PHASE_GATE_MATRIX[track].spec.requireTypecheck, true);
      assert.equal(PHASE_GATE_MATRIX[track].spec.requireLint, true);
      assert.equal(PHASE_GATE_MATRIX[track].spec.unitTestMode, "pass");
      assert.equal(PHASE_GATE_MATRIX[track].spec.requireUnitNonEmptyAndNoSkip, true);
      assert.equal(PHASE_GATE_MATRIX[track].spec.integrationTestMode, "none");
      assert.equal(PHASE_GATE_MATRIX[track]["task-draft"].unitTestMode, "collect-only");
      assert.equal(PHASE_GATE_MATRIX[track]["task-draft"].requireUnitNonEmptyAndNoSkip, true);
      assert.equal(PHASE_GATE_MATRIX[track]["task-ready"].unitTestMode, "pass");
      assert.equal(PHASE_GATE_MATRIX[track]["task-ready"].enforcePublicInterfaceLock, true);
      assert.equal(PHASE_GATE_MATRIX[track].finalize.integrationTestMode, "pass");
      assert.equal(PHASE_GATE_MATRIX[track].finalize.stubScanMode, "ticket-specific");
      assert.equal(PHASE_GATE_MATRIX[track]["int-to-stg"].stubScanMode, "ticket-specific");
    }

    assert.equal(PHASE_GATE_MATRIX.release["stg-to-main"].allowed, true);
    assert.equal(PHASE_GATE_MATRIX.release["stg-to-main"].integrationTestMode, "pass");
    assert.equal(PHASE_GATE_MATRIX.release["stg-to-main"].stubScanMode, "all-tickets");
  });

  it("defines quantitative circuit-breaker defaults", () => {
    assert.equal(DEFAULT_CIRCUIT_BREAKER_CONFIG.maxReviewRoundsPerGate, 3);
    assert.equal(DEFAULT_CIRCUIT_BREAKER_CONFIG.maxExtendedReviewRoundsPerGate, 6);
    assert.ok(DEFAULT_CIRCUIT_BREAKER_CONFIG.maxTaskRetriesByTrack.A >= 1);
    assert.ok(
      DEFAULT_CIRCUIT_BREAKER_CONFIG.maxTaskRetriesByTrack.S <=
        DEFAULT_CIRCUIT_BREAKER_CONFIG.maxTaskRetriesByTrack.M,
    );
    assert.ok(
      DEFAULT_CIRCUIT_BREAKER_CONFIG.maxTaskRetriesByTrack.M <=
        DEFAULT_CIRCUIT_BREAKER_CONFIG.maxTaskRetriesByTrack.L,
    );
    assert.ok(DEFAULT_CIRCUIT_BREAKER_CONFIG.maxTokenBudgetPerTicket > 0);
    assert.ok(DEFAULT_CIRCUIT_BREAKER_CONFIG.maxCostUsdPerTicket > 0);
  });
});

describe("entrypoint exports and stub contract smoke checks", () => {
  it("loads guard modules cleanly and satisfies stub/implementation shape", async () => {
    const adapter = createGuardInputAdapter();
    const scanner = createStubScanner();
    const inspector = createTestRunnerInspector();
    const linkChecker = createMarkdownLinkChecker();
    const validator = createTicketGuardValidator();

    assert.ok(validator instanceof DefaultTicketGuardValidator);
    assert.equal(typeof adapter.normalize, "function");
    assert.equal(typeof scanner.scan, "function");
    assert.equal(typeof inspector.inspectOutput, "function");
    assert.equal(typeof inspector.runSuite, "function");
    assert.equal(typeof linkChecker.check, "function");
    assert.equal(typeof validator.validate, "function");
    assert.equal(typeof validator.getPolicy, "function");
    assert.equal(typeof parseGuardCliArgs, "function");
    assert.equal(typeof runGuardCli, "function");

    if (hasStubMarker("src/guard/validator.ts")) {
      await assert.rejects(
        () =>
          validator.validate({
            source: "preflight",
            repoRoot: REPO_ROOT,
            headRef: "tickets/1/spec",
            baseRef: "tickets/1/int-workflow-skills-and-agents",
            labels: ["track:M"],
            isDraft: false,
          }),
        /@spec-guard-stub:ticket_1/,
      );
      await assert.rejects(
        () => scanner.scan({ repoRoot: REPO_ROOT }),
        /@spec-guard-stub:ticket_1/,
      );
      assert.throws(() => inspector.inspectOutput("unit", "", 0), /@spec-guard-stub:ticket_1/);
      await assert.rejects(
        () => linkChecker.check({ repoRoot: REPO_ROOT }),
        /@spec-guard-stub:ticket_1/,
      );
    }

    if (hasStubMarker("src/guard/cli.ts")) {
      assert.throws(() => parseGuardCliArgs([]), /@spec-guard-stub:ticket_1/);
      await assert.rejects(() => runGuardCli([]), /@spec-guard-stub:ticket_1/);
    }
  });

  it("loads vcs adapter, workflow engine, and hook modules cleanly", async () => {
    const vcs = createGhVcsAdapter({ repoRoot: REPO_ROOT });
    assert.ok(vcs instanceof GhVcsAdapter);
    assert.equal(vcs.providerName, "github-gh-cli");
    assert.equal(typeof vcs.createPullRequest, "function");
    assert.equal(typeof vcs.mergePullRequest, "function");

    const engine = createWorkflowEngine({ vcsAdapter: createNoopVcsAdapter() });
    assert.ok(engine instanceof DefaultWorkflowEngine);
    assert.equal(typeof engine.initTicket, "function");
    assert.equal(typeof engine.selectDevModel, "function");
    assert.equal(typeof engine.recordReviewRound, "function");
    assert.equal(typeof engine.evaluateCircuitBreaker, "function");
    assert.equal(typeof runWorkflowCli, "function");

    const hook = createPreToolUseHookEvaluator();
    assert.ok(hook instanceof DefaultPreToolUseHookEvaluator);
    assert.equal(typeof hook.evaluate, "function");
    assert.equal(typeof handlePreToolUseStdin, "function");

    if (hasStubMarker("src/adapters/gh-vcs-adapter.ts")) {
      await assert.rejects(() => vcs.getPullRequest(1), /@spec-guard-stub:ticket_1/);
    }

    if (hasStubMarker("src/workflow/engine.ts")) {
      assert.throws(() => engine.selectDevModel({ track: "M" }), /@spec-guard-stub:ticket_1/);
      assert.throws(
        () => engine.validateAgentLaunch({ role: "dev", track: "A" }),
        /@spec-guard-stub:ticket_1/,
      );
    }

    if (hasStubMarker("src/workflow/cli.ts")) {
      await assert.rejects(() => runWorkflowCli(["preflight"]), /@spec-guard-stub:ticket_1/);
    }

    if (hasStubMarker("src/hooks/pre-tool-use.ts")) {
      await assert.rejects(
        () =>
          hook.evaluate({
            hookEventName: "PreToolUse",
            cwd: REPO_ROOT,
            toolCall: { id: "1", name: "run_command", args: { CommandLine: "git status" } },
          }),
        /@spec-guard-stub:ticket_1/,
      );
      await assert.rejects(() => handlePreToolUseStdin("{}"), /@spec-guard-stub:ticket_1/);
    }
  });
});
