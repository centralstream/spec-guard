import type { Track } from "./types.ts";

/**
 * Frozen Antigravity `PreToolUse` hook contracts following `agy-customizations/docs/hooks.md`.
 * Handles camelCase and PascalCase tool argument variations (e.g., `CommandLine`/`commandLine`,
 * `AgentName`/`agentName`/`TypeName`/`typeName`/`Name`/`name`), monitors `run_command`,
 * `invoke_subagent`, and `define_subagent`, and separates hook process CWD from `input.cwd`.
 *
 * NOTE: `ruleId` on `PreToolUseDecision` is internal telemetry for TypeScript callers/tests and
 * MUST be stripped when serializing `stdout` JSON (`{"decision":"allow"}` or
 * `{"decision":"deny","reason":"..."}`) for Antigravity protojson compatibility.
 */

export interface PreToolUseToolCall {
  readonly id: string;
  readonly name: string;
  readonly args: Readonly<Record<string, unknown>>;
}

export interface PreToolUseHookInput {
  readonly hookEventName: string;
  readonly cwd: string;
  readonly modelName?: string | undefined;
  readonly conversationId?: string | undefined;
  readonly workspacePaths?: readonly string[] | undefined;
  readonly transcriptPath?: string | undefined;
  readonly artifactDirectoryPath?: string | undefined;
  readonly lastUserInput?: string | undefined;
  readonly stepIdx?: number | undefined;
  readonly toolCall: PreToolUseToolCall;
}

export type PreToolUseDecisionKind = "allow" | "deny";

export interface PreToolUseDecision {
  readonly decision: PreToolUseDecisionKind;
  readonly reason?: string | undefined;
  readonly ruleId?:
    | "track-a-forbids-dev"
    | "track-s-forbids-lead"
    | "protected-branch-push-denied"
    | "ambiguous-git-push-fail-closed"
    | undefined;
}

export interface PreToolUseEvaluateOptions {
  readonly track?: Track | undefined;
  readonly currentBranch?: string | undefined;
  readonly upstreamBranch?: string | undefined;
  readonly repoRoot?: string | undefined;
}

export interface PreToolUseHookEvaluator {
  evaluate(
    input: PreToolUseHookInput,
    options?: PreToolUseEvaluateOptions,
  ): Promise<PreToolUseDecision>;
}
