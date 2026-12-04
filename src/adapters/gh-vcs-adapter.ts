// @spec-guard-stub:ticket_1
import type {
  CreatePullRequestInput,
  GhVcsAdapterOptions,
  ListPullRequestsInput,
  MergePullRequestInput,
  MergePullRequestResult,
  PostCommentInput,
  PostCommentResult,
  PullRequestInfo,
  VcsAdapter,
} from "../contracts/vcs-adapter.ts";

export class GhVcsAdapter implements VcsAdapter {
  readonly providerName = "github-gh-cli";
  protected readonly options: GhVcsAdapterOptions;

  constructor(options: GhVcsAdapterOptions) {
    this.options = options;
  }

  async createPullRequest(_input: CreatePullRequestInput): Promise<PullRequestInfo> {
    throw new Error("Not implemented (@spec-guard-stub:ticket_1)");
  }

  async mergePullRequest(_input: MergePullRequestInput): Promise<MergePullRequestResult> {
    throw new Error("Not implemented (@spec-guard-stub:ticket_1)");
  }

  async getPullRequest(_prNumber: number): Promise<PullRequestInfo> {
    throw new Error("Not implemented (@spec-guard-stub:ticket_1)");
  }

  async listPullRequests(_filter?: ListPullRequestsInput): Promise<readonly PullRequestInfo[]> {
    throw new Error("Not implemented (@spec-guard-stub:ticket_1)");
  }

  async addLabels(_prNumber: number, _labels: readonly string[]): Promise<readonly string[]> {
    throw new Error("Not implemented (@spec-guard-stub:ticket_1)");
  }

  async removeLabel(_prNumber: number, _label: string): Promise<void> {
    throw new Error("Not implemented (@spec-guard-stub:ticket_1)");
  }

  async markPullRequestReady(_prNumber: number): Promise<PullRequestInfo> {
    throw new Error("Not implemented (@spec-guard-stub:ticket_1)");
  }

  async postComment(_input: PostCommentInput): Promise<PostCommentResult> {
    throw new Error("Not implemented (@spec-guard-stub:ticket_1)");
  }

  async deleteBranch(_branchName: string, _remote?: boolean): Promise<void> {
    throw new Error("Not implemented (@spec-guard-stub:ticket_1)");
  }
}

export function createGhVcsAdapter(options: GhVcsAdapterOptions): VcsAdapter {
  return new GhVcsAdapter(options);
}
