import { spawn } from "node:child_process";
import type {
  CommandExecutionResult,
  CommandRunner,
  CreatePullRequestInput,
  GhVcsAdapterOptions,
  ListPullRequestsInput,
  MergePullRequestInput,
  MergePullRequestResult,
  PostCommentInput,
  PostCommentResult,
  PullRequestInfo,
  PullRequestState,
  VcsAdapter,
} from "../contracts/vcs-adapter.ts";

const PR_JSON_FIELDS =
  "number,url,title,body,headRefName,baseRefName,state,isDraft,labels,mergeable,headRefOid";

function createSpawnCommandRunner(): CommandRunner {
  return {
    run(command, args, cwd) {
      return new Promise<CommandExecutionResult>((resolvePromise) => {
        const child = spawn(command, [...args], {
          cwd,
          stdio: ["ignore", "pipe", "pipe"],
        });
        const stdoutChunks: Buffer[] = [];
        const stderrChunks: Buffer[] = [];
        child.stdout.on("data", (chunk: Buffer) => stdoutChunks.push(chunk));
        child.stderr.on("data", (chunk: Buffer) => stderrChunks.push(chunk));
        child.on("error", (err) => {
          resolvePromise({
            exitCode: 1,
            stdout: Buffer.concat(stdoutChunks).toString("utf8"),
            stderr: err.message,
          });
        });
        child.on("close", (code) => {
          resolvePromise({
            exitCode: code ?? 1,
            stdout: Buffer.concat(stdoutChunks).toString("utf8"),
            stderr: Buffer.concat(stderrChunks).toString("utf8"),
          });
        });
      });
    },
  };
}

function parsePullRequestState(raw: unknown): PullRequestState {
  if (typeof raw !== "string") {
    return "open";
  }
  const normalized = raw.toLowerCase();
  if (normalized === "closed") {
    return "closed";
  }
  if (normalized === "merged") {
    return "merged";
  }
  return "open";
}

function parseMergeable(raw: unknown): boolean | undefined {
  if (typeof raw === "boolean") {
    return raw;
  }
  if (typeof raw === "string") {
    const upper = raw.toUpperCase();
    if (upper === "MERGEABLE") {
      return true;
    }
    if (upper === "CONFLICTING") {
      return false;
    }
  }
  return undefined;
}

function parseLabels(raw: unknown): readonly string[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item === "string" && item.length > 0) {
      out.push(item);
    } else if (item !== null && typeof item === "object") {
      const name = (item as { readonly name?: unknown }).name;
      if (typeof name === "string" && name.length > 0) {
        out.push(name);
      }
    }
  }
  return out;
}

function parsePrRecord(raw: unknown): PullRequestInfo {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("Invalid PR JSON payload from gh CLI.");
  }
  const obj = raw as Record<string, unknown>;
  const numberVal = obj.number;
  if (typeof numberVal !== "number") {
    throw new Error("PR JSON payload missing numeric 'number' field.");
  }
  const url = typeof obj.url === "string" ? obj.url : "";
  const title = typeof obj.title === "string" ? obj.title : "";
  const body = typeof obj.body === "string" ? obj.body : "";
  const headBranch =
    typeof obj.headRefName === "string"
      ? obj.headRefName
      : typeof obj.headBranch === "string"
        ? obj.headBranch
        : "";
  const baseBranch =
    typeof obj.baseRefName === "string"
      ? obj.baseRefName
      : typeof obj.baseBranch === "string"
        ? obj.baseBranch
        : "";
  const state = parsePullRequestState(obj.state);
  const isDraft = Boolean(obj.isDraft);
  const labels = parseLabels(obj.labels);
  const mergeable = parseMergeable(obj.mergeable);
  const headSha =
    typeof obj.headRefOid === "string"
      ? obj.headRefOid
      : typeof obj.headSha === "string"
        ? obj.headSha
        : undefined;

  return {
    number: numberVal,
    url,
    title,
    body,
    headBranch,
    baseBranch,
    state,
    isDraft,
    labels,
    ...(mergeable !== undefined ? { mergeable } : {}),
    ...(headSha !== undefined ? { headSha } : {}),
  };
}

export class GhVcsAdapter implements VcsAdapter {
  readonly providerName = "github-gh-cli";
  protected readonly options: GhVcsAdapterOptions;
  protected readonly runner: CommandRunner;

  constructor(options: GhVcsAdapterOptions) {
    this.options = options;
    this.runner = options.commandRunner ?? createSpawnCommandRunner();
  }

  protected async runChecked(
    command: string,
    args: readonly string[],
  ): Promise<CommandExecutionResult> {
    const result = await this.runner.run(command, args, this.options.repoRoot);
    if (result.exitCode !== 0) {
      const detail = (result.stderr || result.stdout).trim();
      throw new Error(
        `Command '${command} ${args.join(" ")}' failed (exit ${result.exitCode})${detail ? `: ${detail}` : ""}`,
      );
    }
    return result;
  }

  async createPullRequest(input: CreatePullRequestInput): Promise<PullRequestInfo> {
    const args: string[] = [
      "pr",
      "create",
      "--head",
      input.headBranch,
      "--base",
      input.baseBranch,
      "--title",
      input.title,
      "--body",
      input.body,
    ];
    if (input.draft) {
      args.push("--draft");
    }
    for (const label of input.labels) {
      args.push("--label", label);
    }

    const res = await this.runChecked("gh", args);
    const trimmed = res.stdout.trim();
    const prNumMatch = /\/pull\/([0-9]+)(?:$|[/?#])/.exec(trimmed);
    const refTarget =
      prNumMatch?.[1] !== undefined
        ? prNumMatch[1]
        : trimmed.length > 0
          ? trimmed
          : input.headBranch;

    const viewRes = await this.runChecked("gh", [
      "pr",
      "view",
      refTarget,
      "--json",
      PR_JSON_FIELDS,
    ]);
    return parsePrRecord(JSON.parse(viewRes.stdout));
  }

  async mergePullRequest(input: MergePullRequestInput): Promise<MergePullRequestResult> {
    const args: string[] = [
      "pr",
      "merge",
      String(input.prNumber),
      input.method === "squash" ? "--squash" : "--merge",
    ];
    if (input.deleteHeadBranch) {
      args.push("--delete-branch");
    }
    if (input.commitTitle !== undefined) {
      args.push("--subject", input.commitTitle);
    }
    if (input.commitBody !== undefined) {
      args.push("--body", input.commitBody);
    }

    await this.runChecked("gh", args);

    let mergeCommitSha: string | undefined;
    try {
      const viewRes = await this.runner.run(
        "gh",
        ["pr", "view", String(input.prNumber), "--json", "mergeCommit"],
        this.options.repoRoot,
      );
      if (viewRes.exitCode === 0 && viewRes.stdout.trim().length > 0) {
        const parsed = JSON.parse(viewRes.stdout) as {
          readonly mergeCommit?: { readonly oid?: unknown } | null;
        };
        if (typeof parsed.mergeCommit?.oid === "string" && parsed.mergeCommit.oid.length > 0) {
          mergeCommitSha = parsed.mergeCommit.oid;
        }
      }
    } catch {
      // Optional SHA enrichment failed; merge itself succeeded.
    }

    return {
      merged: true,
      method: input.method,
      ...(mergeCommitSha !== undefined ? { mergeCommitSha } : {}),
      deletedHeadBranch: input.deleteHeadBranch,
    };
  }

  async getPullRequest(prNumber: number): Promise<PullRequestInfo> {
    const res = await this.runChecked("gh", [
      "pr",
      "view",
      String(prNumber),
      "--json",
      PR_JSON_FIELDS,
    ]);
    return parsePrRecord(JSON.parse(res.stdout));
  }

  async listPullRequests(filter?: ListPullRequestsInput): Promise<readonly PullRequestInfo[]> {
    const args: string[] = ["pr", "list"];
    if (filter?.state !== undefined) {
      args.push("--state", filter.state);
    }
    if (filter?.baseBranch !== undefined) {
      args.push("--base", filter.baseBranch);
    }
    if (filter?.headBranch !== undefined) {
      args.push("--head", filter.headBranch);
    }
    if (filter?.label !== undefined) {
      args.push("--label", filter.label);
    }
    args.push("--json", PR_JSON_FIELDS);

    const res = await this.runChecked("gh", args);
    const parsed = JSON.parse(res.stdout) as unknown;
    if (!Array.isArray(parsed)) {
      throw new Error("Expected JSON array from 'gh pr list'.");
    }
    return parsed.map((entry) => parsePrRecord(entry));
  }

  async addLabels(prNumber: number, labels: readonly string[]): Promise<readonly string[]> {
    if (labels.length === 0) {
      const pr = await this.getPullRequest(prNumber);
      return pr.labels;
    }
    const args: string[] = ["pr", "edit", String(prNumber)];
    for (const label of labels) {
      args.push("--add-label", label);
    }
    await this.runChecked("gh", args);
    const updated = await this.getPullRequest(prNumber);
    return updated.labels;
  }

  async removeLabel(prNumber: number, label: string): Promise<void> {
    await this.runChecked("gh", ["pr", "edit", String(prNumber), "--remove-label", label]);
  }

  async markPullRequestReady(prNumber: number): Promise<PullRequestInfo> {
    await this.runChecked("gh", ["pr", "ready", String(prNumber)]);
    return this.getPullRequest(prNumber);
  }

  async postComment(input: PostCommentInput): Promise<PostCommentResult> {
    const res = await this.runChecked("gh", [
      "pr",
      "comment",
      String(input.prNumber),
      "--body",
      input.body,
    ]);
    const url = res.stdout.trim();
    const idMatch = /issuecomment-([0-9]+)/.exec(url);
    const commentId =
      idMatch?.[1] !== undefined ? idMatch[1] : url.length > 0 ? url : `comment-${input.prNumber}`;
    return {
      commentId,
      ...(url.length > 0 ? { url } : {}),
    };
  }

  async deleteBranch(branchName: string, remote = false): Promise<void> {
    if (remote) {
      await this.runChecked("git", ["push", "origin", "--delete", branchName]);
    } else {
      await this.runChecked("git", ["branch", "-D", branchName]);
    }
  }
}

export function createGhVcsAdapter(options: GhVcsAdapterOptions): VcsAdapter {
  return new GhVcsAdapter(options);
}
