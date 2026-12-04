import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import type {
  PreToolUseDecision,
  PreToolUseEvaluateOptions,
  PreToolUseHookEvaluator,
  PreToolUseHookInput,
} from "../contracts/hook.ts";
import { TRACKS, type Track } from "../contracts/types.ts";

const FRONTMATTER_RE = /^---\n([\s\S]*?)\n---(?:\n|$)/;
const TICKET_BRANCH_RE = /^tickets\/([0-9]+)\//;
const INT_BRANCH_RE = /^tickets\/[0-9]+\/int-/;

function isProtectedBranch(rawBranch: string): boolean {
  const branch = rawBranch.replace(/^refs\/heads\//, "").trim();
  if (branch === "main" || branch === "stg") {
    return true;
  }
  return INT_BRANCH_RE.test(branch);
}

function parseTrackFromReqFile(repoRoot: string, ticketId: string): Track | undefined {
  const reqPath = join(repoRoot, `docs/tickets/ticket_${ticketId}/01-business-req.md`);
  if (!existsSync(reqPath)) {
    return undefined;
  }
  const normalized = readFileSync(reqPath, "utf8")
    .replace(/^\uFEFF/, "")
    .replace(/\r\n/g, "\n");
  const fmMatch = FRONTMATTER_RE.exec(normalized);
  if (fmMatch === null || fmMatch[1] === undefined) {
    return undefined;
  }
  for (const rawLine of fmMatch[1].split("\n")) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) {
      continue;
    }
    const colonIdx = line.indexOf(":");
    if (colonIdx === -1) {
      continue;
    }
    const key = line.slice(0, colonIdx).trim();
    if (key !== "track") {
      continue;
    }
    let val = line.slice(colonIdx + 1).trim();
    if (
      (val.startsWith('"') && val.indexOf('"', 1) !== -1) ||
      (val.startsWith("'") && val.indexOf("'", 1) !== -1)
    ) {
      const q = val[0] ?? '"';
      val = val.slice(1, val.indexOf(q, 1));
    } else {
      val =
        val
          .split("#")[0]
          ?.trim()
          .replace(/^(['"])(.*)\1$/, "$2") ?? "";
    }
    if ((TRACKS as readonly string[]).includes(val)) {
      return val as Track;
    }
  }
  return undefined;
}

function resolveGitBranch(repoRoot: string | undefined): string | undefined {
  if (repoRoot === undefined || repoRoot.trim().length === 0 || !existsSync(repoRoot)) {
    return undefined;
  }
  try {
    const out = execFileSync("git", ["rev-parse", "--abbrev-ref", "HEAD"], {
      cwd: repoRoot,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();
    return out.length > 0 ? out : undefined;
  } catch {
    return undefined;
  }
}

function resolveGitUpstream(repoRoot: string | undefined): string | undefined {
  if (repoRoot === undefined || repoRoot.trim().length === 0 || !existsSync(repoRoot)) {
    return undefined;
  }
  try {
    const out = execFileSync("git", ["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"], {
      cwd: repoRoot,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();
    return out.length > 0 ? out : undefined;
  } catch {
    return undefined;
  }
}

function extractFirstStringArg(
  args: Readonly<Record<string, unknown>>,
  keys: readonly string[],
): string | undefined {
  for (const key of keys) {
    const val = args[key];
    if (typeof val === "string" && val.trim().length > 0) {
      return val.trim();
    }
  }
  return undefined;
}

interface ParsedSegment {
  readonly tokens: readonly string[];
  readonly hasExpansion: boolean;
  readonly isUnanalyzableEval?: boolean;
}

function splitTopLevelSegments(commandLine: string): readonly string[] {
  const segments: string[] = [];
  let current = "";
  let quote: "'" | '"' | null = null;
  let escaped = false;
  let parenDepth = 0;

  for (let i = 0; i < commandLine.length; i += 1) {
    const ch = commandLine[i] ?? "";
    const next = commandLine[i + 1] ?? "";

    if (escaped) {
      current += ch;
      escaped = false;
      continue;
    }

    if (ch === "\\" && quote !== "'") {
      current += ch;
      escaped = true;
      continue;
    }

    if (quote !== null) {
      if (ch === quote) {
        quote = null;
      }
      current += ch;
      continue;
    }

    if (ch === "'" || ch === '"') {
      quote = ch;
      current += ch;
      continue;
    }

    if (ch === "$" && next === "(") {
      parenDepth += 1;
      current += "$(";
      i += 1;
      continue;
    }

    if (parenDepth > 0) {
      if (ch === "(") {
        parenDepth += 1;
      } else if (ch === ")") {
        parenDepth -= 1;
      }
      current += ch;
      continue;
    }

    if ((ch === "&" && next === "&") || (ch === "|" && next === "|")) {
      if (current.trim().length > 0) {
        segments.push(current.trim());
      }
      current = "";
      i += 1;
      continue;
    }

    if (ch === ";" || ch === "|" || ch === "&" || ch === "\n" || ch === "\r") {
      if (current.trim().length > 0) {
        segments.push(current.trim());
      }
      current = "";
      continue;
    }

    current += ch;
  }

  if (current.trim().length > 0) {
    segments.push(current.trim());
  }
  return segments;
}

function extractEmbeddedCommands(commandLine: string): readonly string[] {
  const embedded: string[] = [];
  let quote: "'" | '"' | null = null;
  let escaped = false;

  for (let i = 0; i < commandLine.length; i += 1) {
    const ch = commandLine[i] ?? "";
    const next = commandLine[i + 1] ?? "";

    if (escaped) {
      escaped = false;
      continue;
    }
    if (ch === "\\" && quote !== "'") {
      escaped = true;
      continue;
    }
    if (quote === "'") {
      if (ch === "'") {
        quote = null;
      }
      continue;
    }
    if (ch === "'" && quote === null) {
      quote = "'";
      continue;
    }
    if (ch === '"') {
      quote = quote === '"' ? null : '"';
      continue;
    }

    if (ch === "$" && next === "(") {
      let depth = 1;
      let inner = "";
      let j = i + 2;
      while (j < commandLine.length && depth > 0) {
        const innerCh = commandLine[j] ?? "";
        if (innerCh === "(") {
          depth += 1;
        } else if (innerCh === ")") {
          depth -= 1;
          if (depth === 0) {
            break;
          }
        }
        inner += innerCh;
        j += 1;
      }
      if (inner.trim().length > 0) {
        embedded.push(inner.trim());
      }
      i = j;
      continue;
    }

    if (ch === "`") {
      let inner = "";
      let j = i + 1;
      while (j < commandLine.length && commandLine[j] !== "`") {
        if (commandLine[j] === "\\" && j + 1 < commandLine.length) {
          inner += commandLine[j + 1] ?? "";
          j += 2;
          continue;
        }
        inner += commandLine[j] ?? "";
        j += 1;
      }
      if (inner.trim().length > 0) {
        embedded.push(inner.trim());
      }
      i = j;
    }
  }

  return embedded;
}

function tokenizeSegment(segment: string): ParsedSegment {
  const tokens: string[] = [];
  let current = "";
  let hasToken = false;
  let hasExpansion = false;
  let quote: "'" | '"' | null = null;
  let escaped = false;

  for (let i = 0; i < segment.length; i += 1) {
    const ch = segment[i] ?? "";
    const next = segment[i + 1] ?? "";

    if (escaped) {
      current += ch;
      hasToken = true;
      escaped = false;
      continue;
    }

    if (ch === "\\" && quote !== "'") {
      escaped = true;
      hasToken = true;
      continue;
    }

    if (quote !== null) {
      if (ch === quote) {
        quote = null;
        continue;
      }
      if (quote === '"' && ((ch === "$" && /[A-Za-z_{@(]/.test(next)) || ch === "`")) {
        hasExpansion = true;
      }
      current += ch;
      hasToken = true;
      continue;
    }

    if (ch === "'" || ch === '"') {
      quote = ch;
      hasToken = true;
      continue;
    }

    if ((ch === "$" && /[A-Za-z_{@(]/.test(next)) || ch === "`") {
      hasExpansion = true;
    }

    if (/\s/.test(ch)) {
      if (hasToken) {
        tokens.push(current);
        current = "";
        hasToken = false;
      }
      continue;
    }

    current += ch;
    hasToken = true;
  }

  if (hasToken) {
    tokens.push(current);
  }

  return { tokens, hasExpansion };
}

const ENV_VALUE_FLAGS = new Set(["-u", "--unset", "-C", "--chdir", "-S", "--split-string"]);

const SUDO_VALUE_FLAGS = new Set([
  "-u",
  "--user",
  "-g",
  "--group",
  "-h",
  "--host",
  "-p",
  "--prompt",
  "-C",
  "--close-from",
  "-D",
  "--chdir",
]);

function skipCommandWrappers(tokens: readonly string[]): number {
  let idx = 0;
  while (idx < tokens.length) {
    const tok = tokens[idx] ?? "";
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(tok)) {
      idx += 1;
      continue;
    }

    const exe = basename(tok);
    if (exe === "env") {
      idx += 1;
      while (idx < tokens.length) {
        const arg = tokens[idx] ?? "";
        if (arg === "--") {
          idx += 1;
          break;
        }
        if (ENV_VALUE_FLAGS.has(arg)) {
          idx += 2;
          continue;
        }
        if (arg.startsWith("-") || /^[A-Za-z_][A-Za-z0-9_]*=/.test(arg)) {
          idx += 1;
          continue;
        }
        break;
      }
      continue;
    }

    if (exe === "command" || exe === "nohup" || exe === "time") {
      idx += 1;
      while (idx < tokens.length) {
        const arg = tokens[idx] ?? "";
        if (arg === "--") {
          idx += 1;
          break;
        }
        if (arg.startsWith("-")) {
          idx += 1;
          continue;
        }
        break;
      }
      continue;
    }

    if (exe === "sudo") {
      idx += 1;
      while (idx < tokens.length) {
        const arg = tokens[idx] ?? "";
        if (arg === "--") {
          idx += 1;
          break;
        }
        if (SUDO_VALUE_FLAGS.has(arg)) {
          idx += 2;
          continue;
        }
        if (arg.startsWith("-")) {
          idx += 1;
          continue;
        }
        break;
      }
      continue;
    }

    break;
  }
  return idx;
}

function collectAllCommandSegments(commandLine: string, depth = 0): readonly ParsedSegment[] {
  if (depth > 6) {
    return [];
  }
  const results: ParsedSegment[] = [];
  for (const rawSeg of splitTopLevelSegments(commandLine)) {
    const parsed = tokenizeSegment(rawSeg);
    if (parsed.tokens.length > 0) {
      results.push(parsed);
    }

    const embedded = extractEmbeddedCommands(rawSeg);
    for (const subCmd of embedded) {
      results.push(...collectAllCommandSegments(subCmd, depth + 1));
    }

    const cmdIdx = skipCommandWrappers(parsed.tokens);
    const exe = basename(parsed.tokens[cmdIdx] ?? "");

    if (exe === "sh" || exe === "bash" || exe === "zsh" || exe === "dash") {
      for (let j = cmdIdx + 1; j < parsed.tokens.length; j += 1) {
        const flag = parsed.tokens[j] ?? "";
        if (flag === "--") {
          break;
        }
        if (/^-[A-Za-z]*c[A-Za-z]*$/.test(flag)) {
          let scriptIdx = j + 1;
          if (parsed.tokens[scriptIdx] === "--") {
            scriptIdx += 1;
          }
          const innerScript = parsed.tokens[scriptIdx];
          if (innerScript !== undefined) {
            results.push(...collectAllCommandSegments(innerScript, depth + 1));
          }
          break;
        }
      }
    } else if (exe === "eval") {
      let argStart = cmdIdx + 1;
      if (parsed.tokens[argStart] === "--") {
        argStart += 1;
      }
      const evalArgs = parsed.tokens.slice(argStart);
      if (parsed.hasExpansion) {
        results.push({
          tokens: ["eval", ...evalArgs],
          hasExpansion: true,
          isUnanalyzableEval: true,
        });
      } else if (evalArgs.length > 0) {
        results.push(...collectAllCommandSegments(evalArgs.join(" "), depth + 1));
      }
    }
  }
  return results;
}

const GIT_GLOBAL_VALUE_FLAGS = new Set([
  "-C",
  "-c",
  "--git-dir",
  "--work-tree",
  "--namespace",
  "--super-prefix",
  "--config-env",
  "--exec-path",
]);

const GIT_PUSH_VALUE_FLAGS = new Set(["--repo", "--receive-pack", "--exec", "-o", "--push-option"]);

function evaluateGitPushSegment(
  segment: ParsedSegment,
  repoRoot: string | undefined,
  options?: PreToolUseEvaluateOptions,
): PreToolUseDecision | undefined {
  if (segment.isUnanalyzableEval) {
    return {
      decision: "deny",
      reason: "Ambiguous eval with shell expansion is denied (Fail-Closed).",
      ruleId: "ambiguous-git-push-fail-closed",
    };
  }

  const idx = skipCommandWrappers(segment.tokens);
  const commandToken = segment.tokens[idx];
  if (commandToken === undefined || basename(commandToken) !== "git") {
    return undefined;
  }

  let effectiveRepoRoot = repoRoot;
  let hasDashC = false;
  let hasExplicitGitDirOrWorkTree = false;
  let subcmdIdx = idx + 1;
  while (subcmdIdx < segment.tokens.length) {
    const tok = segment.tokens[subcmdIdx] ?? "";
    if (tok === "--") {
      subcmdIdx += 1;
      break;
    }
    if (tok === "-C") {
      const dirArg = segment.tokens[subcmdIdx + 1];
      if (dirArg === undefined) {
        return {
          decision: "deny",
          reason: "Incomplete git -C flag is denied (Fail-Closed).",
          ruleId: "ambiguous-git-push-fail-closed",
        };
      }
      hasDashC = true;
      effectiveRepoRoot =
        effectiveRepoRoot !== undefined ? resolve(effectiveRepoRoot, dirArg) : resolve(dirArg);
      subcmdIdx += 2;
      continue;
    }
    if (tok.startsWith("-C") && tok.length > 2) {
      const dirArg = tok.slice(2);
      hasDashC = true;
      effectiveRepoRoot =
        effectiveRepoRoot !== undefined ? resolve(effectiveRepoRoot, dirArg) : resolve(dirArg);
      subcmdIdx += 1;
      continue;
    }
    if (
      tok === "--git-dir" ||
      tok === "--work-tree" ||
      tok.startsWith("--git-dir=") ||
      tok.startsWith("--work-tree=")
    ) {
      hasExplicitGitDirOrWorkTree = true;
      subcmdIdx += tok.includes("=") ? 1 : 2;
      continue;
    }
    if (GIT_GLOBAL_VALUE_FLAGS.has(tok)) {
      subcmdIdx += 2;
      continue;
    }
    if (tok.startsWith("-")) {
      subcmdIdx += 1;
      continue;
    }
    break;
  }

  const subcommand = segment.tokens[subcmdIdx];
  if (subcommand !== "push") {
    return undefined;
  }

  if (hasExplicitGitDirOrWorkTree) {
    return {
      decision: "deny",
      reason: "git push with --git-dir or --work-tree override is denied (Fail-Closed).",
      ruleId: "ambiguous-git-push-fail-closed",
    };
  }

  if (segment.hasExpansion) {
    return {
      decision: "deny",
      reason:
        "Ambiguous git push with shell variable or command expansion is denied (Fail-Closed).",
      ruleId: "ambiguous-git-push-fail-closed",
    };
  }

  let isDelete = false;
  const positionals: string[] = [];
  for (let i = subcmdIdx + 1; i < segment.tokens.length; i += 1) {
    const tok = segment.tokens[i] ?? "";
    if (tok === "--all" || tok === "--mirror") {
      return {
        decision: "deny",
        reason: `git push '${tok}' may target protected branches and is denied (Fail-Closed).`,
        ruleId: "ambiguous-git-push-fail-closed",
      };
    }
    if (tok === "-d" || tok === "--delete") {
      isDelete = true;
      continue;
    }
    if (GIT_PUSH_VALUE_FLAGS.has(tok)) {
      i += 1;
      continue;
    }
    if (tok.startsWith("-")) {
      continue;
    }
    positionals.push(tok);
  }

  const refspecs = positionals.slice(1);
  const currentBranch = hasDashC
    ? resolveGitBranch(effectiveRepoRoot)
    : (options?.currentBranch ?? resolveGitBranch(effectiveRepoRoot));

  if (refspecs.length === 0) {
    if (isDelete) {
      return {
        decision: "deny",
        reason: "Ambiguous git push --delete without explicit refspec is denied (Fail-Closed).",
        ruleId: "ambiguous-git-push-fail-closed",
      };
    }
    if (currentBranch === undefined || currentBranch === "HEAD") {
      return {
        decision: "deny",
        reason:
          "Cannot resolve current branch for implicit git push (Fail-Closed on non-Git or detached HEAD).",
        ruleId: "ambiguous-git-push-fail-closed",
      };
    }
    if (isProtectedBranch(currentBranch)) {
      return {
        decision: "deny",
        reason: `Direct implicit git push while on protected branch '${currentBranch}' is denied.`,
        ruleId: "protected-branch-push-denied",
      };
    }

    const upstream = hasDashC
      ? resolveGitUpstream(effectiveRepoRoot)
      : (options?.upstreamBranch ?? resolveGitUpstream(effectiveRepoRoot));
    if (upstream !== undefined) {
      const slashIdx = upstream.indexOf("/");
      const upstreamBranchPart = slashIdx !== -1 ? upstream.slice(slashIdx + 1) : upstream;
      if (isProtectedBranch(upstreamBranchPart)) {
        return {
          decision: "deny",
          reason: `Implicit git push targeting protected upstream '${upstream}' is denied.`,
          ruleId: "protected-branch-push-denied",
        };
      }
    }
    return undefined;
  }

  for (const rawSpec of refspecs) {
    const refspec = rawSpec.startsWith("+") ? rawSpec.slice(1) : rawSpec;
    let targetBranch: string;
    if (isDelete) {
      targetBranch = refspec;
    } else if (refspec.includes(":")) {
      const colonIdx = refspec.indexOf(":");
      targetBranch = refspec.slice(colonIdx + 1);
    } else if (refspec === "HEAD" || refspec === "@") {
      if (currentBranch === undefined || currentBranch === "HEAD") {
        return {
          decision: "deny",
          reason: "Cannot resolve target branch for 'git push ... HEAD' (Fail-Closed).",
          ruleId: "ambiguous-git-push-fail-closed",
        };
      }
      targetBranch = currentBranch;
    } else {
      targetBranch = refspec;
    }

    const normalizedTarget = targetBranch.replace(/^refs\/heads\//, "").trim();
    if (normalizedTarget.length === 0) {
      return {
        decision: "deny",
        reason: `Ambiguous empty target refspec '${rawSpec}' is denied (Fail-Closed).`,
        ruleId: "ambiguous-git-push-fail-closed",
      };
    }
    if (isProtectedBranch(normalizedTarget)) {
      return {
        decision: "deny",
        reason: `Direct git push to protected branch '${normalizedTarget}' is denied.`,
        ruleId: "protected-branch-push-denied",
      };
    }
  }

  return undefined;
}

export class DefaultPreToolUseHookEvaluator implements PreToolUseHookEvaluator {
  async evaluate(
    input: PreToolUseHookInput,
    options?: PreToolUseEvaluateOptions,
  ): Promise<PreToolUseDecision> {
    const repoRoot =
      options?.repoRoot ??
      (typeof input.cwd === "string" && input.cwd.trim() ? input.cwd : undefined);
    const toolName = input.toolCall.name;

    if (toolName === "invoke_subagent" || toolName === "define_subagent") {
      const keys =
        toolName === "invoke_subagent"
          ? ["AgentName", "agentName", "TypeName", "typeName", "name", "subagent", "role"]
          : ["Name", "name", "AgentName", "agentName"];
      const agentRaw = extractFirstStringArg(input.toolCall.args, keys);
      const role = agentRaw?.toLowerCase();
      if (role === undefined) {
        return { decision: "allow" };
      }

      const currentBranch = options?.currentBranch ?? resolveGitBranch(repoRoot);
      const ticketMatch = currentBranch !== undefined ? TICKET_BRANCH_RE.exec(currentBranch) : null;
      const ticketId = ticketMatch?.[1];

      let track = options?.track;
      if (track === undefined) {
        if (ticketId === undefined || repoRoot === undefined) {
          // Non-ticket branch checkout (e.g. stg / main): do not falsely block subagents.
          return { decision: "allow" };
        }
        track = parseTrackFromReqFile(repoRoot, ticketId);
      }

      if (track === "A" && role === "dev") {
        return {
          decision: "deny",
          reason: "Track A (Arch/Spec Only) forbids launching or defining 'dev' subagent.",
          ruleId: "track-a-forbids-dev",
        };
      }
      if (track === "S" && role === "lead") {
        return {
          decision: "deny",
          reason: "Track S (Small/Fast) forbids launching or defining 'lead' subagent.",
          ruleId: "track-s-forbids-lead",
        };
      }
      return { decision: "allow" };
    }

    if (toolName === "run_command") {
      const cmdLine = extractFirstStringArg(input.toolCall.args, [
        "CommandLine",
        "commandLine",
        "command",
      ]);
      if (cmdLine === undefined) {
        return { decision: "allow" };
      }
      const segments = collectAllCommandSegments(cmdLine);
      for (const seg of segments) {
        const denied = evaluateGitPushSegment(seg, repoRoot, options);
        if (denied !== undefined) {
          return denied;
        }
      }
      return { decision: "allow" };
    }

    return { decision: "allow" };
  }
}

export function createPreToolUseHookEvaluator(): PreToolUseHookEvaluator {
  return new DefaultPreToolUseHookEvaluator();
}

export async function handlePreToolUseStdin(
  rawJson: string,
  options?: PreToolUseEvaluateOptions,
): Promise<PreToolUseDecision> {
  if (rawJson.trim().length === 0) {
    return {
      decision: "deny",
      reason: "Invalid PreToolUse hook payload: empty input.",
    };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    return {
      decision: "deny",
      reason: "Invalid PreToolUse hook payload: malformed JSON.",
    };
  }

  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    return {
      decision: "deny",
      reason: "Invalid PreToolUse hook payload: expected JSON object.",
    };
  }

  const candidate = parsed as Partial<PreToolUseHookInput>;
  if (
    candidate.toolCall === undefined ||
    candidate.toolCall === null ||
    typeof candidate.toolCall !== "object" ||
    typeof candidate.toolCall.name !== "string" ||
    candidate.toolCall.args === undefined ||
    candidate.toolCall.args === null ||
    typeof candidate.toolCall.args !== "object"
  ) {
    return {
      decision: "deny",
      reason: "Invalid PreToolUse hook payload: missing valid 'toolCall'.",
    };
  }

  const input: PreToolUseHookInput = {
    hookEventName:
      typeof candidate.hookEventName === "string" ? candidate.hookEventName : "PreToolUse",
    cwd: typeof candidate.cwd === "string" ? candidate.cwd : "",
    toolCall: {
      id: typeof candidate.toolCall.id === "string" ? candidate.toolCall.id : "",
      name: candidate.toolCall.name,
      args: candidate.toolCall.args,
    },
    ...(candidate.modelName !== undefined ? { modelName: candidate.modelName } : {}),
    ...(candidate.conversationId !== undefined ? { conversationId: candidate.conversationId } : {}),
    ...(candidate.workspacePaths !== undefined ? { workspacePaths: candidate.workspacePaths } : {}),
    ...(candidate.transcriptPath !== undefined ? { transcriptPath: candidate.transcriptPath } : {}),
    ...(candidate.artifactDirectoryPath !== undefined
      ? { artifactDirectoryPath: candidate.artifactDirectoryPath }
      : {}),
    ...(candidate.lastUserInput !== undefined ? { lastUserInput: candidate.lastUserInput } : {}),
    ...(candidate.stepIdx !== undefined ? { stepIdx: candidate.stepIdx } : {}),
  };

  return createPreToolUseHookEvaluator().evaluate(input, options);
}

function serializeProtojsonDecision(decision: PreToolUseDecision): string {
  if (decision.decision === "allow") {
    return JSON.stringify({ decision: "allow" });
  }
  return JSON.stringify({
    decision: "deny",
    reason: decision.reason ?? "Blocked by spec-guard PreToolUse hook.",
  });
}

async function runHookCli(): Promise<void> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) {
    chunks.push(typeof chunk === "string" ? Buffer.from(chunk, "utf8") : (chunk as Buffer));
  }
  const rawInput = Buffer.concat(chunks).toString("utf8");
  const decision = await handlePreToolUseStdin(rawInput);
  process.stdout.write(`${serializeProtojsonDecision(decision)}\n`);
  process.exitCode = 0;
}

if (
  process.argv[1] !== undefined &&
  pathToFileURL(resolve(process.argv[1])).href === import.meta.url
) {
  runHookCli().catch((err) => {
    const msg = err instanceof Error ? err.message : String(err);
    process.stdout.write(
      `${JSON.stringify({ decision: "deny", reason: `PreToolUse hook error: ${msg}` })}\n`,
    );
    process.exitCode = 0;
  });
}
