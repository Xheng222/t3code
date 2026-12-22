import type {
  AgentInstructionSetting,
  AgentInstructionSettingPatch,
} from "@t3tools/contracts/settings";
import {
  type AgentInstructionId,
  isAgentInstructionOn,
} from "@t3tools/provider-core/agentInstructions";

type Entry = AgentInstructionSetting | undefined;

export const switchInstruction = (
  id: AgentInstructionId,
  enabled: boolean,
): AgentInstructionSettingPatch => ({
  enabled: enabled === isAgentInstructionOn({}, id) ? null : enabled,
});

export const RESTORE_INSTRUCTION: AgentInstructionSettingPatch = { text: null, original: null };

/** Empty text, or T3 Code's own, ends the edit. A later edit still compares with the first original. */
export function editInstruction(
  entry: Entry,
  text: string,
  original: string,
): AgentInstructionSettingPatch {
  const trimmed = text.trim();
  if (trimmed === "" || trimmed === original) return RESTORE_INSTRUCTION;
  return {
    text: trimmed,
    original: entry?.text === undefined ? original : (entry.original ?? original),
  };
}

/** T3 Code's text as it was at the edit, when it has changed since. */
export const originalBeforeChange = (entry: Entry, original: string) =>
  entry?.text !== undefined && entry.original !== undefined && entry.original !== original
    ? entry.original
    : undefined;
