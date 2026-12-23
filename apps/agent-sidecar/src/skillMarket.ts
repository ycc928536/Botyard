import type { SkillMarketRequest } from "@app/protocol";
import { fetchCatalog, reviewSkill } from "./skillCatalog.js";
import { cancelInstall, checkRemoval, installProgress, installSkill, removeSkill } from "./skillInstall.js";

const operations: Record<SkillMarketRequest["operation"], string[]> = {
  catalog: [],
  review: ["id", "commit"],
  install: ["jobId", "id", "commit", "place"],
  progress: ["jobId"],
  cancel: ["jobId"],
  check_removal: ["id", "place"],
  remove: ["id", "place"]
};

const hasExactly = (value: object, keys: string[]) =>
  Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));

function isPlace(value: unknown) {
  if (!value || typeof value !== "object") return false;
  const { scope, cwd } = value as Record<string, unknown>;
  return scope === "user" ? hasExactly(value, ["scope"])
    : scope === "project" && typeof cwd === "string" && hasExactly(value, ["scope", "cwd"]);
}

/** Only the exact shape of an operation is accepted: the interface cannot slip in a repository or a path. */
function official(request: SkillMarketRequest) {
  const fields = operations[request.operation];
  if (!hasExactly(request, ["operation", ...fields]) || !fields.every(key => {
    const value = (request as unknown as Record<string, unknown>)[key];
    return key === "place" ? isPlace(value) : typeof value === "string";
  })) throw new Error("无效的技能操作");
  switch (request.operation) {
    case "catalog": return fetchCatalog();
    case "review": return reviewSkill(request.commit, request.id);
    case "install": return installSkill(request);
    case "progress": return installProgress(request.jobId);
    case "cancel": return cancelInstall(request.jobId);
    case "check_removal": return checkRemoval(request.id, request.place);
    case "remove": return removeSkill(request.id, request.place);
  }
}

export async function skillMarket(input: unknown) {
  if (!input || typeof input !== "object" || !("operation" in input) || typeof input.operation !== "string" ||
      !Object.hasOwn(operations, input.operation)) throw new Error("无效的技能操作");
  return official(input as SkillMarketRequest);
}
