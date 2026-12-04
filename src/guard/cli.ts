import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import type { GuardInput, TicketGuardValidateOptions } from "../contracts/guard.ts";
import { createTicketGuardValidator } from "./validator.ts";

export class GuardCliArgumentError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GuardCliArgumentError";
  }
}

function nonEmpty(val: string | undefined): string | undefined {
  if (val === undefined) {
    return undefined;
  }
  const trimmed = val.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function readFlagValue(argv: readonly string[], index: number, flag: string): string {
  const value = argv[index + 1];
  if (value === undefined || value.startsWith("--")) {
    throw new GuardCliArgumentError(`Flag '${flag}' requires a value.`);
  }
  return value;
}

export function parseGuardCliArgs(
  argv: readonly string[],
  env: NodeJS.ProcessEnv = process.env,
): GuardInput {
  let ciMode = false;
  let preflightMode = false;
  let repoArg: string | undefined;
  let headArg: string | undefined;
  let baseArg: string | undefined;
  let eventArg: string | undefined;
  let labelsArg: string[] | undefined;
  let isDraft = false;
  let runChecks = true;

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === undefined) {
      continue;
    }
    switch (token) {
      case "--ci":
        ciMode = true;
        break;
      case "--preflight":
        preflightMode = true;
        break;
      case "--repo":
        repoArg = readFlagValue(argv, i, "--repo");
        i += 1;
        break;
      case "--head":
        headArg = readFlagValue(argv, i, "--head");
        i += 1;
        break;
      case "--base":
        baseArg = readFlagValue(argv, i, "--base");
        i += 1;
        break;
      case "--event":
        eventArg = readFlagValue(argv, i, "--event");
        i += 1;
        break;
      case "--labels": {
        const raw = readFlagValue(argv, i, "--labels");
        i += 1;
        labelsArg = raw
          .split(",")
          .map((s) => s.trim())
          .filter((s) => s.length > 0);
        break;
      }
      case "--draft":
        isDraft = true;
        break;
      case "--no-checks":
        runChecks = false;
        break;
      default:
        throw new GuardCliArgumentError(`Unknown or unexpected CLI argument: '${token}'.`);
    }
  }

  if (ciMode && preflightMode) {
    throw new GuardCliArgumentError("Flags '--ci' and '--preflight' are mutually exclusive.");
  }
  if (!ciMode && !preflightMode) {
    throw new GuardCliArgumentError("Either '--ci' or '--preflight' must be specified.");
  }

  if (ciMode) {
    const repoRoot = nonEmpty(repoArg) ?? nonEmpty(env.GITHUB_WORKSPACE) ?? process.cwd();
    const headRef = nonEmpty(headArg) ?? nonEmpty(env.HEAD_REF) ?? nonEmpty(env.GITHUB_HEAD_REF);
    const baseRef = nonEmpty(baseArg) ?? nonEmpty(env.BASE_REF) ?? nonEmpty(env.GITHUB_BASE_REF);
    if (headRef === undefined || baseRef === undefined) {
      throw new GuardCliArgumentError(
        "CI mode requires '--head' and '--base' (or HEAD_REF / BASE_REF).",
      );
    }
    const eventPath =
      nonEmpty(eventArg) ?? nonEmpty(env.GITHUB_EVENT_PATH) ?? nonEmpty(env.EVENT_PATH);
    return {
      source: "ci",
      repoRoot,
      headRef,
      baseRef,
      ...(eventPath !== undefined ? { eventPath } : {}),
    };
  }

  const repoRoot = nonEmpty(repoArg) ?? process.cwd();
  const headRef = nonEmpty(headArg);
  const baseRef = nonEmpty(baseArg);
  if (headRef === undefined || baseRef === undefined) {
    throw new GuardCliArgumentError("Preflight mode requires '--head' and '--base'.");
  }

  return {
    source: "preflight",
    repoRoot,
    headRef,
    baseRef,
    labels: labelsArg ?? [],
    isDraft,
    runChecks,
  };
}

export async function runGuardCli(
  argv: readonly string[],
  env: NodeJS.ProcessEnv = process.env,
  options?: TicketGuardValidateOptions,
): Promise<number> {
  let input: GuardInput;
  try {
    input = parseGuardCliArgs(argv, env);
  } catch (error) {
    if (error instanceof GuardCliArgumentError) {
      console.error(error.message);
      return 2;
    }
    throw error;
  }

  const validator = createTicketGuardValidator();
  const result = await validator.validate(input, options);
  if (result.ok) {
    console.log(result.summary);
    return 0;
  }
  console.error(result.summary);
  for (const violation of result.violations) {
    console.error(`[${violation.code}] ${violation.message}`);
  }
  return 1;
}

if (
  process.argv[1] !== undefined &&
  pathToFileURL(resolve(process.argv[1])).href === import.meta.url
) {
  runGuardCli(process.argv.slice(2))
    .then((code) => {
      process.exitCode = code;
    })
    .catch((err) => {
      console.error(err instanceof Error ? err.message : String(err));
      process.exitCode = 2;
    });
}
