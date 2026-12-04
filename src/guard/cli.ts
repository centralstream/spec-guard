// @spec-guard-stub:ticket_1
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import type { GuardInput, TicketGuardValidateOptions } from "../contracts/guard.ts";

/**
 * Parses CLI flags (`--ci`/`--preflight`, `--repo`, `--head`, `--base`, `--event`,
 * `--labels`, `--draft`, `--no-checks`) with env fallbacks (`HEAD_REF`, `BASE_REF`,
 * `GITHUB_EVENT_PATH`, etc.) for CI mode. Throws on invalid CLI syntax (exit code 2).
 */
export function parseGuardCliArgs(_argv: readonly string[], _env?: NodeJS.ProcessEnv): GuardInput {
  throw new Error("Not implemented (@spec-guard-stub:ticket_1)");
}

/**
 * Exit codes: `0` = passed, `1` = guard violation, `2` = CLI argument/syntax error.
 */
export async function runGuardCli(
  _argv: readonly string[],
  _env?: NodeJS.ProcessEnv,
  _options?: TicketGuardValidateOptions,
): Promise<number> {
  throw new Error("Not implemented (@spec-guard-stub:ticket_1)");
}

if (
  process.argv[1] !== undefined &&
  pathToFileURL(resolve(process.argv[1])).href === import.meta.url
) {
  throw new Error("Not implemented (@spec-guard-stub:ticket_1)");
}
