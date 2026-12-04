import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createGhVcsAdapter, GhVcsAdapter } from "../../src/adapters/gh-vcs-adapter.ts";
import type { CommandExecutionResult, CommandRunner } from "../../src/contracts/vcs-adapter.ts";

interface RecordedCall {
  readonly command: string;
  readonly args: readonly string[];
  readonly cwd: string | undefined;
}

function isNonStubError(err: unknown): boolean {
  return err instanceof Error && !err.message.includes("@spec-guard-stub:");
}

function createMockRunner(
  handler: (
    command: string,
    args: readonly string[],
    cwd?: string,
  ) => CommandExecutionResult | Promise<CommandExecutionResult>,
): { readonly runner: CommandRunner; readonly calls: RecordedCall[] } {
  const calls: RecordedCall[] = [];
  const runner: CommandRunner = {
    async run(command, args, cwd) {
      calls.push({ command, args: [...args], cwd });
      return handler(command, args, cwd);
    },
  };
  return { runner, calls };
}

function makeGhPrJson(overrides?: Record<string, unknown>): Record<string, unknown> {
  return {
    number: 42,
    url: "https://github.com/owner/spec-guard/pull/42",
    title: "feat(ticket_1): implement guard",
    body: "PR body",
    headRefName: "tickets/1/task_1",
    baseRefName: "tickets/1/int-demo",
    state: "OPEN",
    isDraft: true,
    labels: [{ name: "track:M" }],
    mergeable: "MERGEABLE",
    headRefOid: "deadbeef1234",
    ...overrides,
  };
}

describe("GhVcsAdapter", () => {
  const repoRoot = "/tmp/mock-repo";

  it("assembles gh pr create args with --draft and single track:* label and parses returned PR info", async () => {
    const createdJson = makeGhPrJson({
      number: 55,
      url: "https://github.com/owner/spec-guard/pull/55",
      isDraft: true,
      labels: [{ name: "track:M" }],
    });

    const { runner, calls } = createMockRunner((command, args) => {
      if (command === "gh" && args[0] === "pr" && args[1] === "create") {
        return {
          exitCode: 0,
          stdout: "https://github.com/owner/spec-guard/pull/55\n",
          stderr: "",
        };
      }
      if (command === "gh" && args[0] === "pr" && args[1] === "view") {
        return { exitCode: 0, stdout: JSON.stringify(createdJson), stderr: "" };
      }
      return {
        exitCode: 1,
        stdout: "",
        stderr: `Unexpected command: ${command} ${args.join(" ")}`,
      };
    });

    const adapter = createGhVcsAdapter({ repoRoot, commandRunner: runner });
    assert.ok(adapter instanceof GhVcsAdapter);
    assert.equal(adapter.providerName, "github-gh-cli");

    const pr = await adapter.createPullRequest({
      headBranch: "tickets/1/task_1",
      baseBranch: "tickets/1/int-demo",
      title: "feat(ticket_1): implement guard",
      body: "PR body",
      draft: true,
      labels: ["track:M"],
    });

    assert.equal(pr.number, 55);
    assert.equal(pr.isDraft, true);
    assert.equal(pr.state, "open");
    assert.equal(pr.headBranch, "tickets/1/task_1");
    assert.equal(pr.baseBranch, "tickets/1/int-demo");
    assert.deepEqual(pr.labels, ["track:M"]);

    const createCall = calls.find(
      (c) => c.command === "gh" && c.args[0] === "pr" && c.args[1] === "create",
    );
    assert.ok(createCall !== undefined);
    assert.equal(createCall.cwd, repoRoot);
    assert.ok(createCall.args.includes("--draft"));
    assert.ok(createCall.args.includes("--head"));
    assert.ok(createCall.args.includes("tickets/1/task_1"));
    assert.ok(createCall.args.includes("--base"));
    assert.ok(createCall.args.includes("tickets/1/int-demo"));
    assert.ok(createCall.args.includes("--title"));
    assert.ok(createCall.args.includes("--body"));
    assert.ok(createCall.args.includes("--label"));
    assert.ok(createCall.args.includes("track:M"));
  });

  it("omits --draft when draft=false in createPullRequest", async () => {
    const { runner, calls } = createMockRunner((command, args) => {
      if (command === "gh" && args[0] === "pr" && args[1] === "create") {
        return { exitCode: 0, stdout: "https://github.com/owner/spec-guard/pull/56\n", stderr: "" };
      }
      return {
        exitCode: 0,
        stdout: JSON.stringify(makeGhPrJson({ number: 56, isDraft: false, labels: [] })),
        stderr: "",
      };
    });

    const adapter = createGhVcsAdapter({ repoRoot, commandRunner: runner });
    const pr = await adapter.createPullRequest({
      headBranch: "stg",
      baseBranch: "main",
      title: "release: stg to main",
      body: "Release",
      draft: false,
      labels: [],
    });

    assert.equal(pr.isDraft, false);
    const createCall = calls.find((c) => c.args[1] === "create");
    assert.ok(createCall !== undefined);
    assert.equal(createCall.args.includes("--draft"), false);
  });

  it("assembles gh pr merge args for --squash / --merge and --delete-branch", async () => {
    const { runner, calls } = createMockRunner((command, args) => {
      if (command === "gh" && args[0] === "pr" && args[1] === "merge") {
        return { exitCode: 0, stdout: "Merged\n", stderr: "" };
      }
      if (command === "gh" && args[0] === "pr" && args[1] === "view") {
        return {
          exitCode: 0,
          stdout: JSON.stringify({
            ...makeGhPrJson({ state: "MERGED" }),
            mergeCommit: { oid: "abc999" },
          }),
          stderr: "",
        };
      }
      return { exitCode: 0, stdout: "", stderr: "" };
    });

    const adapter = createGhVcsAdapter({ repoRoot, commandRunner: runner });

    const squashRes = await adapter.mergePullRequest({
      prNumber: 42,
      method: "squash",
      deleteHeadBranch: true,
      commitTitle: "feat: squash",
      commitBody: "details",
    });
    assert.equal(squashRes.merged, true);
    assert.equal(squashRes.method, "squash");
    assert.equal(squashRes.deletedHeadBranch, true);

    const squashCall = calls.find((c) => c.args[1] === "merge");
    assert.ok(squashCall !== undefined);
    assert.ok(squashCall.args.includes("42"));
    assert.ok(squashCall.args.includes("--squash"));
    assert.ok(squashCall.args.includes("--delete-branch"));
    assert.ok(squashCall.args.includes("--subject"));
    assert.ok(squashCall.args.includes("feat: squash"));
    assert.ok(squashCall.args.includes("--body"));
    assert.ok(squashCall.args.includes("details"));
    assert.equal(squashCall.args.includes("--merge"), false);

    calls.length = 0;

    const mergeRes = await adapter.mergePullRequest({
      prNumber: 99,
      method: "merge",
      deleteHeadBranch: false,
    });
    assert.equal(mergeRes.merged, true);
    assert.equal(mergeRes.method, "merge");
    assert.equal(mergeRes.deletedHeadBranch, false);

    const mergeCall = calls.find((c) => c.args[1] === "merge");
    assert.ok(mergeCall !== undefined);
    assert.ok(mergeCall.args.includes("99"));
    assert.ok(mergeCall.args.includes("--merge"));
    assert.equal(mergeCall.args.includes("--squash"), false);
    assert.equal(mergeCall.args.includes("--delete-branch"), false);
  });

  it("parses getPullRequest and listPullRequests JSON including state, labels, mergeable, and filters", async () => {
    const prList = [
      makeGhPrJson({ number: 1, state: "OPEN", mergeable: "MERGEABLE" }),
      makeGhPrJson({ number: 2, state: "CLOSED", isDraft: false, mergeable: "CONFLICTING" }),
      makeGhPrJson({ number: 3, state: "MERGED", isDraft: false, mergeable: "UNKNOWN" }),
      makeGhPrJson({ number: 4, state: "OPEN", isDraft: false, mergeable: null }),
    ];

    const { runner, calls } = createMockRunner((_cmd, args) => {
      if (args[1] === "view") {
        return { exitCode: 0, stdout: JSON.stringify(prList[0]), stderr: "" };
      }
      if (args[1] === "list") {
        return { exitCode: 0, stdout: JSON.stringify(prList), stderr: "" };
      }
      return { exitCode: 1, stdout: "", stderr: "unexpected" };
    });

    const adapter = createGhVcsAdapter({ repoRoot, commandRunner: runner });

    const single = await adapter.getPullRequest(1);
    assert.equal(single.number, 1);
    assert.equal(single.state, "open");
    assert.equal(single.mergeable, true);
    assert.equal(single.headSha, "deadbeef1234");
    assert.ok(calls[0]?.args.includes("--json"));

    const listed = await adapter.listPullRequests({
      state: "all",
      baseBranch: "tickets/1/int-demo",
      headBranch: "tickets/1/task_1",
      label: "track:M",
    });
    assert.equal(listed.length, 4);
    assert.equal(listed[1]?.state, "closed");
    assert.equal(listed[1]?.mergeable, false);
    assert.equal(listed[2]?.state, "merged");
    assert.equal(listed[2]?.mergeable, undefined);
    assert.equal(listed[3]?.mergeable, undefined);

    const listCall = calls.find((c) => c.args[1] === "list");
    assert.ok(listCall !== undefined);
    assert.ok(listCall.args.includes("--state"));
    assert.ok(listCall.args.includes("all"));
    assert.ok(listCall.args.includes("--base"));
    assert.ok(listCall.args.includes("tickets/1/int-demo"));
    assert.ok(listCall.args.includes("--head"));
    assert.ok(listCall.args.includes("tickets/1/task_1"));
    assert.ok(listCall.args.includes("--label"));
    assert.ok(listCall.args.includes("track:M"));
    assert.ok(listCall.args.includes("--json"));
  });

  it("handles addLabels, removeLabel, markPullRequestReady, postComment, and deleteBranch", async () => {
    const { runner, calls } = createMockRunner((command, args) => {
      if (command === "gh" && args[1] === "edit") {
        return { exitCode: 0, stdout: "", stderr: "" };
      }
      if (command === "gh" && args[1] === "ready") {
        return { exitCode: 0, stdout: "", stderr: "" };
      }
      if (command === "gh" && args[1] === "view") {
        return {
          exitCode: 0,
          stdout: JSON.stringify(
            makeGhPrJson({
              isDraft: false,
              labels: [{ name: "track:M" }, { name: "gate1:approved" }],
            }),
          ),
          stderr: "",
        };
      }
      if (command === "gh" && args[1] === "comment") {
        return {
          exitCode: 0,
          stdout: "https://github.com/owner/spec-guard/pull/42#issuecomment-777\n",
          stderr: "",
        };
      }
      if (command === "git") {
        return { exitCode: 0, stdout: "", stderr: "" };
      }
      return { exitCode: 1, stdout: "", stderr: "unexpected" };
    });

    const adapter = createGhVcsAdapter({ repoRoot, commandRunner: runner });

    const added = await adapter.addLabels(42, ["gate1:approved"]);
    assert.ok(added.includes("gate1:approved"));
    const addCall = calls.find((c) => c.args[1] === "edit" && c.args.includes("--add-label"));
    assert.ok(addCall !== undefined);

    // Empty labels array must NOT call `gh pr edit`
    calls.length = 0;
    const emptyLabelsRes = await adapter.addLabels(42, []);
    assert.ok(Array.isArray(emptyLabelsRes));
    assert.equal(
      calls.some((c) => c.args[1] === "edit"),
      false,
    );

    await adapter.removeLabel(42, "track:S");
    const removeCall = calls.find((c) => c.args[1] === "edit" && c.args.includes("--remove-label"));
    assert.ok(removeCall !== undefined);
    assert.ok(removeCall.args.includes("track:S"));

    const readyPr = await adapter.markPullRequestReady(42);
    assert.equal(readyPr.isDraft, false);
    const readyCall = calls.find((c) => c.args[1] === "ready");
    assert.ok(readyCall !== undefined);
    assert.ok(readyCall.args.includes("42"));

    const commentRes = await adapter.postComment({ prNumber: 42, body: "LGTM" });
    assert.ok(commentRes.commentId.length > 0);
    assert.ok(commentRes.url?.includes("issuecomment-777"));
    const commentCall = calls.find((c) => c.args[1] === "comment");
    assert.ok(commentCall !== undefined);
    assert.ok(commentCall.args.includes("--body"));
    assert.ok(commentCall.args.includes("LGTM"));

    await adapter.deleteBranch("tickets/1/task_1", false);
    assert.ok(calls.some((c) => c.command === "git" && c.args.includes("tickets/1/task_1")));

    await adapter.deleteBranch("tickets/1/task_1", true);
    assert.ok(
      calls.some(
        (c) =>
          c.command === "git" && c.args.includes("--delete") && c.args.includes("tickets/1/task_1"),
      ),
    );
  });

  it("propagates errors when gh/git exits non-zero or returns malformed JSON", async () => {
    const { runner: failingRunner } = createMockRunner(() => ({
      exitCode: 1,
      stdout: "",
      stderr: "gh: command failed",
    }));
    const failingAdapter = createGhVcsAdapter({ repoRoot, commandRunner: failingRunner });

    await assert.rejects(
      () =>
        failingAdapter.createPullRequest({
          headBranch: "tickets/1/task_1",
          baseBranch: "tickets/1/int-demo",
          title: "t",
          body: "b",
          draft: true,
          labels: ["track:M"],
        }),
      isNonStubError,
    );
    await assert.rejects(
      () =>
        failingAdapter.mergePullRequest({
          prNumber: 1,
          method: "squash",
          deleteHeadBranch: true,
        }),
      isNonStubError,
    );
    await assert.rejects(() => failingAdapter.getPullRequest(1), isNonStubError);
    await assert.rejects(() => failingAdapter.listPullRequests(), isNonStubError);
    await assert.rejects(() => failingAdapter.addLabels(1, ["track:M"]), isNonStubError);
    await assert.rejects(() => failingAdapter.removeLabel(1, "track:M"), isNonStubError);
    await assert.rejects(() => failingAdapter.markPullRequestReady(1), isNonStubError);
    await assert.rejects(
      () => failingAdapter.postComment({ prNumber: 1, body: "hi" }),
      isNonStubError,
    );
    await assert.rejects(
      () => failingAdapter.deleteBranch("tickets/1/task_1", true),
      isNonStubError,
    );

    const { runner: badJsonRunner } = createMockRunner(() => ({
      exitCode: 0,
      stdout: "{not-valid-json",
      stderr: "",
    }));
    const badJsonAdapter = createGhVcsAdapter({ repoRoot, commandRunner: badJsonRunner });
    await assert.rejects(() => badJsonAdapter.getPullRequest(1), isNonStubError);
    await assert.rejects(() => badJsonAdapter.listPullRequests(), isNonStubError);
  });
});
