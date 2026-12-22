import {
  type AgentInstructionSettingPatch,
  DEFAULT_SERVER_SETTINGS,
  type ServerSettings,
} from "@t3tools/contracts/settings";
import { applyServerSettingsPatch } from "@t3tools/shared/serverSettings";
import { expect, it } from "vite-plus/test";

import {
  editInstruction,
  originalBeforeChange,
  RESTORE_INSTRUCTION,
  switchInstruction,
} from "./AgentInstructionsSection.logic.fork";

const save = (
  agentInstructions: ServerSettings["agentInstructions"],
  id: string,
  patch: AgentInstructionSettingPatch,
) =>
  applyServerSettingsPatch(
    { ...DEFAULT_SERVER_SETTINGS, agentInstructions },
    { agentInstructions: { [id]: patch } },
  ).agentInstructions;

it("saves only what differs from T3 Code's text and its default switch", () => {
  const off = save({}, "delegation", switchInstruction("delegation", false));
  expect(off).toEqual({ delegation: { enabled: false } });
  expect(save(off, "delegation", switchInstruction("delegation", true))).toEqual({});
  expect(save({}, "pullRequests", switchInstruction("pullRequests", true))).toEqual({
    pullRequests: { enabled: true },
  });
  const edited = save({}, "delegation", editInstruction(undefined, " Mine\n", "Original"));
  expect(edited).toEqual({ delegation: { text: "Mine", original: "Original" } });
  for (const text of ["", "  ", "Original"])
    expect(
      save(edited, "delegation", editInstruction(edited.delegation, text, "Original")),
    ).toEqual({});
});

it("keeps each machine's text when one switch goes to several, and its switch when one text does", () => {
  const machines = [
    { delegation: { text: "Laptop", original: "Original" } },
    { delegation: { enabled: false, text: "Desktop", original: "Original" } },
  ];
  const off = switchInstruction("delegation", false);
  expect(machines.map((machine) => save(machine, "delegation", off).delegation)).toEqual([
    { enabled: false, text: "Laptop", original: "Original" },
    { enabled: false, text: "Desktop", original: "Original" },
  ]);
  const text = editInstruction(undefined, "Shared", "Original");
  expect(machines.map((machine) => save(machine, "delegation", text).delegation)).toEqual([
    { text: "Shared", original: "Original" },
    { enabled: false, text: "Shared", original: "Original" },
  ]);
  expect(save(machines[1]!, "delegation", RESTORE_INSTRUCTION)).toEqual({
    delegation: { enabled: false },
  });
});

it("reports a changed original through further edits, until the user keeps their text", () => {
  const mine = { text: "Mine", original: "Old" };
  const edited = save({ threads: mine }, "threads", editInstruction(mine, "Mine again", "New"));
  expect(originalBeforeChange(edited.threads, "New")).toBe("Old");
  const kept = save(edited, "threads", { original: "New" });
  expect(originalBeforeChange(kept.threads, "New")).toBeUndefined();
  expect(originalBeforeChange({ enabled: false }, "New")).toBeUndefined();
});
