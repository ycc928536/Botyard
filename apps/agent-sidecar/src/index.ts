import { runClaudeTurn } from "./runner.js";
import type { ClaudeApprovalDecision, ClaudeTurnRequest } from "@app/protocol";

async function readStdin(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks).toString("utf8");
}

export function createApprovalDecisionQueue() {
  const pending = new Map<string, (decision: ClaudeApprovalDecision) => void>();
  const buffered = new Map<string, ClaudeApprovalDecision>();

  return {
    push(decision: ClaudeApprovalDecision) {
      const resolve = pending.get(decision.approvalId);
      if (resolve) {
        pending.delete(decision.approvalId);
        resolve(decision);
        return;
      }
      buffered.set(decision.approvalId, decision);
    },
    waitForDecision(approvalId: string): Promise<ClaudeApprovalDecision | undefined> {
      const bufferedDecision = buffered.get(approvalId);
      if (bufferedDecision) {
        buffered.delete(approvalId);
        return Promise.resolve(bufferedDecision);
      }
      return new Promise((resolve) => {
        pending.set(approvalId, resolve);
      });
    },
  };
}

function parseApprovalDecisionLine(line: string): ClaudeApprovalDecision | undefined {
  if (!line.trim()) return undefined;
  try {
    const parsed = JSON.parse(line) as Partial<ClaudeApprovalDecision>;
    if (parsed.type !== "approval_decision") return undefined;
    if (typeof parsed.approvalId !== "string") return undefined;
    if (parsed.behavior !== "allow" && parsed.behavior !== "deny") return undefined;
    return {
      type: "approval_decision",
      approvalId: parsed.approvalId,
      behavior: parsed.behavior,
    };
  } catch {
    return undefined;
  }
}

async function main() {
  const input = (process.env.CLAUDE_DESKTOP_TURN_REQUEST ?? process.argv[2] ?? (await readStdin())).trim();
  if (!input) {
    throw new Error("Expected a ClaudeTurnRequest JSON object in CLAUDE_DESKTOP_TURN_REQUEST, argv[2], or stdin.");
  }

  const request = JSON.parse(input) as ClaudeTurnRequest;
  const approvalDecisions = createApprovalDecisionQueue();
  process.stdin.on("data", (chunk) => {
    for (const line of chunk.toString("utf8").split(/\r?\n/)) {
      const decision = parseApprovalDecisionLine(line);
      if (decision) {
        approvalDecisions.push(decision);
      }
    }
  });
  await runClaudeTurn(request, (event) => {
    process.stdout.write(`${JSON.stringify(event)}\n`);
  }, { approvalDecisions });
}

main().catch((error) => {
  process.stdout.write(
    `${JSON.stringify({
      type: "error",
      message: error instanceof Error ? error.message : String(error),
    })}\n`,
  );
  process.exitCode = 1;
});
