/**
 * Frozen VCS adapter boundary hiding `gh` CLI specifics so `ticket_2` can swap
 * in multi-provider `VcsPort` implementations (GitHub App / GitLab / Bitbucket / Forgejo).
 */

export type MergeMethod = "squash" | "merge";

export type PullRequestState = "open" | "closed" | "merged";

export interface PullRequestInfo {
  readonly number: number;
  readonly url: string;
  readonly title: string;
  readonly body: string;
  readonly headBranch: string;
  readonly baseBranch: string;
  readonly state: PullRequestState;
  readonly isDraft: boolean;
  readonly labels: readonly string[];
  readonly mergeable?: boolean | undefined;
  readonly headSha?: string | undefined;
}

export interface CreatePullRequestInput {
  readonly headBranch: string;
  readonly baseBranch: string;
  readonly title: string;
  readonly body: string;
  readonly draft: boolean;
  readonly labels: readonly string[];
}

export interface MergePullRequestInput {
  readonly prNumber: number;
  readonly method: MergeMethod;
  readonly deleteHeadBranch: boolean;
  readonly commitTitle?: string | undefined;
  readonly commitBody?: string | undefined;
}

export interface MergePullRequestResult {
  readonly merged: boolean;
  readonly method: MergeMethod;
  readonly mergeCommitSha?: string | undefined;
  readonly deletedHeadBranch: boolean;
}

export interface ListPullRequestsInput {
  readonly state?: "open" | "closed" | "all" | undefined;
  readonly baseBranch?: string | undefined;
  readonly headBranch?: string | undefined;
  readonly label?: string | undefined;
}

export interface PostCommentInput {
  readonly prNumber: number;
  readonly body: string;
}

export interface PostCommentResult {
  readonly commentId: string;
  readonly url?: string | undefined;
}

export interface CommandExecutionResult {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
}

export interface CommandRunner {
  run(command: string, args: readonly string[], cwd?: string): Promise<CommandExecutionResult>;
}

export interface GhVcsAdapterOptions {
  readonly repoRoot: string;
  readonly commandRunner?: CommandRunner | undefined;
}

export interface VcsAdapter {
  readonly providerName: string;
  createPullRequest(input: CreatePullRequestInput): Promise<PullRequestInfo>;
  mergePullRequest(input: MergePullRequestInput): Promise<MergePullRequestResult>;
  getPullRequest(prNumber: number): Promise<PullRequestInfo>;
  listPullRequests(filter?: ListPullRequestsInput): Promise<readonly PullRequestInfo[]>;
  addLabels(prNumber: number, labels: readonly string[]): Promise<readonly string[]>;
  removeLabel(prNumber: number, label: string): Promise<void>;
  markPullRequestReady(prNumber: number): Promise<PullRequestInfo>;
  postComment(input: PostCommentInput): Promise<PostCommentResult>;
  deleteBranch(branchName: string, remote?: boolean): Promise<void>;
  ensureLabelsExist?(labels: readonly string[]): Promise<void>;
}
