// @spec-guard-stub:ticket_1
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import type { WorkflowEngineDependencies } from "./engine.ts";

export async function runWorkflowCli(
  _argv: readonly string[],
  _deps?: Partial<WorkflowEngineDependencies>,
): Promise<number> {
  throw new Error("Not implemented (@spec-guard-stub:ticket_1)");
}

if (
  process.argv[1] !== undefined &&
  pathToFileURL(resolve(process.argv[1])).href === import.meta.url
) {
  throw new Error("Not implemented (@spec-guard-stub:ticket_1)");
}
