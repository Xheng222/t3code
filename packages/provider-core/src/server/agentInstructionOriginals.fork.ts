import type { AgentFeedbackMode } from "@t3tools/contracts/settings";

import {
  type AgentInstructionId,
  agentInstructionTextKey,
  RUNTIME_PLACEHOLDER,
} from "./agentInstructions.fork.ts";
import {
  T3_CODE_BROWSER_TOOL_INSTRUCTIONS,
  T3_CODE_DEVICE_TOOL_INSTRUCTIONS,
  T3_CODE_DEVICE_TOOL_INSTRUCTIONS_WITH_TOOL_SEARCH,
  t3CodeOrchestrationSections,
} from "./orchestrationInstructions.ts";
import {
  AGENT_FEEDBACK_INSTRUCTIONS,
  buildRuntimeInstructions,
  PULL_REQUEST_LINKING_INSTRUCTIONS,
} from "./runtimeInstructions.ts";

// Claude Code defers most MCP tools behind ToolSearch, and the system prompt tells it when
// to reach for t3_background_wait.
export const CLAUDE_BACKGROUND_WAIT_INSTRUCTIONS = `
### Waiting

To wait for background work (not dev servers), call \`t3_background_wait\` before your turn ends. If only the user can end it (sign-in), add \`needsUserAction: true\`.
`;

// Claude Code words every `Query.backgroundTasks` move as the user's, and only T3 calls it.
export const CLAUDE_BACKGROUND_MOVE_INSTRUCTIONS =
  '"Manually backgrounded by user" means T3 Code moved it to deliver a message, not the user.';

// Claude 5.1+ returns text written before a tool call as a progress update, which the API
// returns only as a summary.
export const CLAUDE_SEND_TO_USER_INSTRUCTIONS = `
### Text the user must read mid-turn

Text you write before a tool call may reach the user only as a one-line summary. When the user must read something in full before your turn ends, such as a draft, a code block, or what a question you're about to ask refers to, send it with \`send_to_user\`. Put everything else in your final reply.
`;

// Claude reads a CLAUDE.md that names a missing browser CLI as the user asking for it, and installs it.
export const CLAUDE_BROWSER_INSTRUCTIONS = `${T3_CODE_BROWSER_TOOL_INSTRUCTIONS.trim()} A browser tool that project docs name but that is not installed is no reason to switch: use preview, and do not install it.`;

const [delegation = "", threads = "", visuals = ""] = t3CodeOrchestrationSections();
const [, codexThreads = ""] = t3CodeOrchestrationSections(true, { themeRouting: true });

/** T3 Code's own texts, under the entries that keep the user's. */
export const AGENT_INSTRUCTION_ORIGINALS = {
  runtime: buildRuntimeInstructions({
    harness: RUNTIME_PLACEHOLDER,
    pullRequestLinking: false,
  }).replace(`${RUNTIME_PLACEHOLDER} harness`, RUNTIME_PLACEHOLDER),
  delegation,
  threads,
  pullRequests: PULL_REQUEST_LINKING_INSTRUCTIONS,
  visuals,
  backgroundWait: CLAUDE_BACKGROUND_WAIT_INSTRUCTIONS.trim(),
  backgroundMove: CLAUDE_BACKGROUND_MOVE_INSTRUCTIONS,
  midTurn: CLAUDE_SEND_TO_USER_INSTRUCTIONS.trim(),
  browser: CLAUDE_BROWSER_INSTRUCTIONS,
  devices: T3_CODE_DEVICE_TOOL_INSTRUCTIONS_WITH_TOOL_SEARCH,
  [agentInstructionTextKey("threads", "codex")]: codexThreads,
  [agentInstructionTextKey("browser", "codex")]: T3_CODE_BROWSER_TOOL_INSTRUCTIONS.trim(),
  [agentInstructionTextKey("devices", "codex")]: T3_CODE_DEVICE_TOOL_INSTRUCTIONS,
} satisfies Record<Exclude<AgentInstructionId, "workspaceFolders">, string>;

export const agentFeedbackOriginal = (mode: AgentFeedbackMode) => AGENT_FEEDBACK_INSTRUCTIONS[mode];
