import type { AgentFeedbackMode } from "@t3tools/contracts/settings";
import {
  agentInstruction,
  type AgentInstructions,
  splitByBytes,
} from "@t3tools/provider-core/agentInstructions";
import type { V2AdditionalContextEntry } from "effect-codex-app-server/schema";
import { buildRuntimeInstructions } from "@t3tools/provider-core/server/runtimeInstructions";

import {
  T3_CODE_BROWSER_TOOL_INSTRUCTIONS,
  T3_CODE_DEVICE_TOOL_INSTRUCTIONS,
  chosenOrchestrationSections,
} from "@t3tools/provider-core/server/orchestrationInstructions";

/** Codex silently truncates additionalContext values over 1,000 tokens, counted as UTF-8 bytes / 4. */
export const CODEX_ADDITIONAL_CONTEXT_VALUE_MAX_BYTES = 4_000;

export interface T3CodeToolAvailability {
  readonly browser: boolean;
  readonly device: boolean;
  readonly nativeSubagents?: boolean;
  readonly homeWidgets?: boolean;
}

const normalizeAvailability = (
  availability: boolean | T3CodeToolAvailability,
): T3CodeToolAvailability =>
  typeof availability === "boolean" ? { browser: availability, device: false } : availability;

/** Instructions for unavailable tools would steer the model away from its remaining automation. */
const toolInstructions = (
  tools: T3CodeToolAvailability,
  instructions: AgentInstructions | undefined,
): string =>
  [
    tools.browser
      ? agentInstruction(instructions, "browser", T3_CODE_BROWSER_TOOL_INSTRUCTIONS)
      : "",
    tools.device ? agentInstruction(instructions, "devices", T3_CODE_DEVICE_TOOL_INSTRUCTIONS) : "",
  ]
    .filter(Boolean)
    .join("\n\n");

export interface CodexRuntimeInfo {
  readonly agentFeedback?: AgentFeedbackMode;
  readonly model: string;
  readonly modelName?: string | undefined;
  readonly reasoningEffort?: string | undefined;
  readonly instructions?: AgentInstructions | undefined;
}

/** `value` under `key`, continued under `key_02` and on when it is over the cap. */
const contextEntries = (
  key: string,
  value: string,
): ReadonlyArray<readonly [string, V2AdditionalContextEntry]> =>
  value === ""
    ? []
    : splitByBytes(value, CODEX_ADDITIONAL_CONTEXT_VALUE_MAX_BYTES).map((part, index) => [
        index === 0 ? key : `${key}_${String(index + 1).padStart(2, "0")}`,
        { kind: "application", value: part },
      ]);

/** Keep this outside collaboration mode; model-catalog mode text overrides client developer_instructions. */
export function buildCodexAdditionalContext(
  runtime: CodexRuntimeInfo,
  toolsAvailable: boolean | T3CodeToolAvailability = true,
): Record<string, V2AdditionalContextEntry> {
  const availability = normalizeAvailability(toolsAvailable);
  // Split values to fit per-entry caps; number keys because Codex emits them in key order.
  return Object.fromEntries([
    ...chosenOrchestrationSections(availability.nativeSubagents, {
      themeRouting: true,
      widgetRouting: availability.homeWidgets === true,
      instructions: runtime.instructions,
    }).flatMap((section, index) =>
      contextEntries(`t3_code_orchestration_${String(index + 1).padStart(2, "0")}`, section),
    ),
    ...contextEntries(
      "t3_code_runtime",
      buildRuntimeInstructions({ harness: "Codex", ...runtime }),
    ),
    ...contextEntries("t3_code_tools", toolInstructions(availability, runtime.instructions)),
  ]);
}
