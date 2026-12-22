import type { ServerSettings } from "@t3tools/contracts/settings";

import type { ProviderAdapterRuntimePolicy } from "./ProviderAdapter.ts";

/** The texts T3 Code adds to an agent session, in the order Settings lists them. */
export const AGENT_INSTRUCTION_IDS = [
  "runtime",
  "workspaceFolders",
  "delegation",
  "threads",
  "pullRequests",
  "visuals",
  "backgroundWait",
  "backgroundMove",
  "midTurn",
  "browser",
  "devices",
] as const;
export type AgentInstructionId = (typeof AGENT_INSTRUCTION_IDS)[number];
export type AgentInstructionSettings = ServerSettings["agentInstructions"];

export const INSTRUCTED_AGENTS = ["claude", "codex"] as const;
export type InstructedAgent = (typeof INSTRUCTED_AGENTS)[number];

const TEXT_PER_AGENT: ReadonlySet<AgentInstructionId> = new Set(["threads", "browser", "devices"]);

/** The agents `id` keeps a text for. Most texts are the same for both, so Claude's stands for them. */
export const agentInstructionVersions = (id: AgentInstructionId): ReadonlyArray<InstructedAgent> =>
  TEXT_PER_AGENT.has(id) ? INSTRUCTED_AGENTS : ["claude"];

/** The entry that keeps the text `agent` gets. The switch is always in the entry named `id`. */
export const agentInstructionTextKey = (id: AgentInstructionId, agent: InstructedAgent): string =>
  agent === "codex" && TEXT_PER_AGENT.has(id) ? `${id}.codex` : id;

/** The user's own text, null for one turned off, absent for T3 Code's text. */
export type AgentInstructions = Readonly<Partial<Record<AgentInstructionId, string | null>>>;

const OFF_BY_DEFAULT: ReadonlySet<AgentInstructionId> = new Set([
  "workspaceFolders",
  "pullRequests",
]);

export const isAgentInstructionOn = (settings: AgentInstructionSettings, id: AgentInstructionId) =>
  settings[id]?.enabled ?? !OFF_BY_DEFAULT.has(id);

export function resolveAgentInstructions(
  settings: AgentInstructionSettings,
  agent: InstructedAgent,
): AgentInstructions {
  return Object.fromEntries(
    AGENT_INSTRUCTION_IDS.flatMap((id): ReadonlyArray<readonly [string, string | null]> => {
      if (!isAgentInstructionOn(settings, id)) return [[id, null]];
      const text = settings[agentInstructionTextKey(id, agent)]?.text;
      return text ? [[id, text]] : [];
    }),
  );
}

/** The text to send for `id`, empty when it is off. */
export function agentInstruction(
  instructions: AgentInstructions | undefined,
  id: AgentInstructionId,
  original: string,
): string {
  const chosen = instructions?.[id];
  return chosen === undefined ? original : (chosen ?? "");
}

/** `agentInstruction` for an original that brings its own line breaks; the user's text gets them here. */
export function agentInstructionBlock(
  instructions: AgentInstructions | undefined,
  id: AgentInstructionId,
  original: string,
): string {
  const chosen = instructions?.[id];
  if (chosen === undefined) return original;
  return chosen ? `\n${chosen}\n` : "";
}

/** Stands for the agent's name, and for Codex its model, in the runtime text. */
export const RUNTIME_PLACEHOLDER = "{runtime}";

/**
 * Leaves the repositories inside the project out of the folder list when that list is off.
 * Folders outside it stay: the agent can reach them but would not find them.
 */
export function listedWorkspace<
  Workspace extends NonNullable<ProviderAdapterRuntimePolicy["workspace"]>,
>(workspace: Workspace, settings: AgentInstructionSettings): Workspace {
  if (isAgentInstructionOn(settings, "workspaceFolders")) return workspace;
  const outside = new Set(workspace.extraRoots);
  return { ...workspace, folders: workspace.folders.filter((folder) => outside.has(folder.path)) };
}

const encoder = new TextEncoder();

/** Cuts `text` into parts of at most `maxBytes` UTF-8 bytes, between lines where it can. */
export function splitByBytes(text: string, maxBytes: number): ReadonlyArray<string> {
  if (encoder.encode(text).length <= maxBytes) return [text];
  const parts: Array<string> = [];
  let part = "";
  let size = 0;
  const add = (piece: string) => {
    const bytes = encoder.encode(piece).length;
    if (size > 0 && size + bytes > maxBytes) {
      parts.push(part);
      part = "";
      size = 0;
    }
    part += piece;
    size += bytes;
  };
  for (const line of text.split(/(?<=\n)/)) {
    if (encoder.encode(line).length <= maxBytes) add(line);
    else for (const character of line) add(character);
  }
  parts.push(part);
  return parts;
}
