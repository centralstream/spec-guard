// @spec-guard-stub:ticket_1
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import type {
  PreToolUseDecision,
  PreToolUseEvaluateOptions,
  PreToolUseHookEvaluator,
  PreToolUseHookInput,
} from "../contracts/hook.ts";

export class DefaultPreToolUseHookEvaluator implements PreToolUseHookEvaluator {
  async evaluate(
    _input: PreToolUseHookInput,
    _options?: PreToolUseEvaluateOptions,
  ): Promise<PreToolUseDecision> {
    throw new Error("Not implemented (@spec-guard-stub:ticket_1)");
  }
}

export function createPreToolUseHookEvaluator(): PreToolUseHookEvaluator {
  return new DefaultPreToolUseHookEvaluator();
}

export async function handlePreToolUseStdin(
  _rawJson: string,
  _options?: PreToolUseEvaluateOptions,
): Promise<PreToolUseDecision> {
  throw new Error("Not implemented (@spec-guard-stub:ticket_1)");
}

if (
  process.argv[1] !== undefined &&
  pathToFileURL(resolve(process.argv[1])).href === import.meta.url
) {
  throw new Error("Not implemented (@spec-guard-stub:ticket_1)");
}
