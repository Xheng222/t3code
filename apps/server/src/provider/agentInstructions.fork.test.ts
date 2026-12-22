import {
  AGENT_INSTRUCTION_IDS,
  resolveAgentInstructions,
  splitByBytes,
} from "@t3tools/provider-core/agentInstructions";
import { AGENT_INSTRUCTION_ORIGINALS } from "@t3tools/provider-core/agentInstructionOriginals";
import { t3CodeOrchestrationSections } from "@t3tools/provider-core/server/orchestrationInstructions";
import { describe, expect, it } from "vite-plus/test";

import {
  buildCodexAdditionalContext,
  CODEX_ADDITIONAL_CONTEXT_VALUE_MAX_BYTES,
} from "./CodexDeveloperInstructions.ts";

const codex = (settings: Parameters<typeof resolveAgentInstructions>[0]) =>
  Object.fromEntries(
    Object.entries(
      buildCodexAdditionalContext(
        {
          model: "gpt",
          reasoningEffort: "high",
          instructions: resolveAgentInstructions(settings, "codex"),
        },
        { browser: true, device: true },
      ),
    ).map(([key, entry]) => [key, entry.value]),
  );

describe("agent instructions", () => {
  it("has a choice for each of upstream's orchestration sections", () => {
    expect(t3CodeOrchestrationSections()).toEqual([
      AGENT_INSTRUCTION_ORIGINALS.delegation,
      AGENT_INSTRUCTION_ORIGINALS.threads,
      AGENT_INSTRUCTION_ORIGINALS.visuals,
    ]);
  });

  it("shows every text as it is sent, with the agent's name left open", () => {
    const sent = Object.values(codex({ pullRequests: { enabled: true } })).join("\n");
    for (const id of [
      "delegation",
      "threads.codex",
      "visuals",
      "pullRequests",
      "browser.codex",
      "devices.codex",
    ])
      expect(sent).toContain(AGENT_INSTRUCTION_ORIGINALS[id]);
    expect(sent).toContain(
      AGENT_INSTRUCTION_ORIGINALS.runtime.replace(
        "{runtime}",
        "Codex harness, as gpt with high reasoning effort",
      ),
    );
    expect(AGENT_INSTRUCTION_ORIGINALS.runtime.split("{runtime}")).toHaveLength(2);
  });

  it("sends the user's text, leaves out what is off, and keeps the other keys", () => {
    const sent = codex({
      delegation: { enabled: false, text: "Kept for later" },
      threads: { text: "Claude's threads" },
      "threads.codex": { text: "My threads" },
      runtime: { text: "Inside the {runtime}." },
      "devices.codex": { text: "My devices" },
    });
    expect(Object.keys(sent)).toEqual([
      "t3_code_orchestration_02",
      "t3_code_orchestration_03",
      "t3_code_runtime",
      "t3_code_tools",
    ]);
    expect(sent.t3_code_orchestration_02).toBe("My threads");
    expect(sent.t3_code_runtime).toBe(
      "Inside the Codex harness, as gpt with high reasoning effort.",
    );
    expect(sent.t3_code_tools).toMatch(/My devices$/);
  });

  it("sends nothing when everything is off", () => {
    const off = Object.fromEntries(AGENT_INSTRUCTION_IDS.map((id) => [id, { enabled: false }]));
    expect(codex(off)).toEqual({});
  });

  it("continues a long text in further entries that keep Codex's order and cap", () => {
    const text = Array.from({ length: 4_000 }, (_, line) => `  第 ${line} 行 🦊\n`).join("\n");
    const sent = codex({ delegation: { text } });
    const keys = Object.keys(sent).filter((key) => key.startsWith("t3_code_orchestration_01"));
    expect(keys.length).toBeGreaterThan(10);
    expect(Object.keys(sent)).toEqual(Object.keys(sent).toSorted());
    expect(keys.map((key) => sent[key]).join("")).toBe(text);
    for (const value of Object.values(sent))
      expect(Buffer.byteLength(value)).toBeLessThanOrEqual(
        CODEX_ADDITIONAL_CONTEXT_VALUE_MAX_BYTES,
      );
  });

  it("cuts a line only when it is over the limit, between characters", () => {
    expect(splitByBytes("ab\ncd\n🦊🦊", 5)).toEqual(["ab\n", "cd\n", "🦊", "🦊"]);
  });
});
