import { parseDiffFromFile } from "@pierre/diffs";
import type { AgentInstructionSettingPatch, ServerSettings } from "@t3tools/contracts/settings";
import {
  AGENT_INSTRUCTION_IDS,
  type AgentInstructionId,
  agentInstructionTextKey,
  agentInstructionVersions,
  INSTRUCTED_AGENTS,
  type InstructedAgent,
  isAgentInstructionOn,
} from "@t3tools/provider-core/agentInstructions";
import {
  agentFeedbackOriginal,
  AGENT_INSTRUCTION_ORIGINALS,
} from "@t3tools/provider-core/agentInstructionOriginals";
import { msg, T, useGT, useMessages } from "gt-react";
import { ChevronRightIcon } from "lucide-react";
import { type ReactNode, useState } from "react";

import { TimelineInlineDiff } from "../chat/TimelineInlineDiff.fork";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "../ui/collapsible";
import { Switch } from "../ui/switch";
import { Textarea } from "../ui/textarea";
import { Toggle, ToggleGroup } from "../ui/toggle-group";
import {
  editInstruction,
  originalBeforeChange,
  RESTORE_INSTRUCTION,
  switchInstruction,
} from "./AgentInstructionsSection.logic.fork";
import { SettingsRow, SettingsSection, useSettingsControlLock } from "./settingsLayout";
import { useSettingsScope } from "./SettingsScopeContext";
import { useSearchableSetting } from "./settingsSearch";
import { useScopedSettings, useUpdateScopedSettings } from "./useScopedSettings";

const SETTING_KEYS = ["agentInstructions"] as const;

const AGENT_NAMES: Record<InstructedAgent, string> = { claude: "Claude", codex: "Codex" };

const ROWS: Record<AgentInstructionId, { readonly title: string; readonly description: string }> = {
  runtime: {
    title: msg("Where the agent runs"),
    description: msg(
      "Names T3 Code and says how to link files and images. {runtime} becomes the agent's name.",
    ),
  },
  workspaceFolders: {
    title: msg("Repositories in the project"),
    description: msg(
      "A list T3 Code makes when it finds repositories inside the project folder. Folders you added from elsewhere are always listed.",
    ),
  },
  delegation: {
    title: msg("Delegation"),
    description: msg("When to use subagents or delegated tasks, and how to wait for them."),
  },
  threads: {
    title: msg("Threads, machines and secrets"),
    description: msg("Which T3 Code tool handles each kind of request."),
  },
  pullRequests: {
    title: msg("Pull requests and issues"),
    description: msg("Linking them to the thread and waiting for checks and reviews."),
  },
  visuals: {
    title: msg("Charts and previews"),
    description: msg("When to show a chart or page, and when not to use the browser."),
  },
  backgroundWait: {
    title: msg("Background work"),
    description: msg("Keeps a thread working while it waits for a command. Claude only."),
  },
  backgroundMove: {
    title: msg("Commands moved to the background"),
    description: msg("Says T3 Code, not you, moved a command to the background. Claude only."),
  },
  midTurn: {
    title: msg("Messages during a turn"),
    description: msg("How to show you something before the turn ends. Claude only."),
  },
  browser: {
    title: msg("Browser tools"),
    description: msg("Sent while Agent browser access is on."),
  },
  devices: {
    title: msg("Device tools"),
    description: msg("Sent while Agent device access is on."),
  },
};

/** Texts whose tools have a switch of their own, which decides whether the text is sent. */
const TOOL_SWITCHES: Partial<
  Record<AgentInstructionId, "enableAgentBrowserAccess" | "enableAgentDeviceAccess">
> = { browser: "enableAgentBrowserAccess", devices: "enableAgentDeviceAccess" };

const toolsOn = (settings: ServerSettings, key: NonNullable<(typeof TOOL_SWITCHES)["browser"]>) =>
  (key === "enableAgentBrowserAccess" || settings.enableDeviceSupport) &&
  (settings[key] ||
    Object.values(settings.projectSettingsOverrides).some((override) => override[key] === true));

const isTextMixed = (
  targets: ReadonlyArray<{ readonly settings: ServerSettings }>,
  textKey: string,
) =>
  targets.some(
    ({ settings }) =>
      settings.agentInstructions[textKey]?.text !==
      targets[0]?.settings.agentInstructions[textKey]?.text,
  );

function InstructionRow({
  title,
  description,
  badge,
  control,
  settingField,
  mixed = false,
  children,
}: {
  readonly title: string;
  readonly description: string;
  readonly badge?: ReactNode;
  readonly control?: ReactNode;
  readonly settingField?: string;
  readonly mixed?: boolean;
  /** The text, folded until the title is clicked. */
  readonly children?: ReactNode;
}) {
  const row = (
    <SettingsRow
      serverScoped
      settingKeys={settingField === undefined ? [] : SETTING_KEYS}
      {...(settingField === undefined ? {} : { settingField })}
      mixed={mixed}
      title={
        children ? (
          <span className="flex min-w-0 items-center gap-1.5">
            <CollapsibleTrigger className="group flex min-w-0 items-center gap-1 rounded-md text-left outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
              {title}
              <ChevronRightIcon
                aria-hidden
                className="size-3.5 shrink-0 text-muted-foreground transition-transform duration-150 group-hover:text-foreground group-data-panel-open:rotate-90 motion-reduce:transition-none"
              />
            </CollapsibleTrigger>
            {badge}
          </span>
        ) : (
          title
        )
      }
      description={description}
      control={control}
    />
  );
  if (!children) return row;
  return (
    <Collapsible>
      {row}
      <CollapsiblePanel>
        <div className="space-y-2 px-3 pb-3.5 sm:px-4">{children}</div>
      </CollapsiblePanel>
    </Collapsible>
  );
}

/** The text kept under `textKey`, with what the user can do about it. */
function InstructionText({
  title,
  textKey,
  original,
  onSave,
}: {
  readonly title: string;
  readonly textKey: string;
  readonly original: string;
  readonly onSave: (patch: AgentInstructionSettingPatch) => void;
}) {
  const gt = useGT();
  const { targets } = useSettingsScope();
  const entry = useScopedSettings().agentInstructions[textKey];
  const { writable } = useSettingsControlLock({ serverScoped: true, settingKeys: SETTING_KEYS });
  const [draft, setDraft] = useState<string | null>(null);
  const [comparing, setComparing] = useState(false);

  const mixed = isTextMixed(targets, textKey);
  const previousOriginal = originalBeforeChange(entry, original);
  const originalChanged = previousOriginal !== undefined;

  return (
    <>
      <Textarea
        aria-label={gt`${{ title }} text`}
        dir="auto"
        rows={4}
        spellCheck={false}
        readOnly={!writable}
        value={draft ?? (mixed ? "" : (entry?.text ?? original))}
        placeholder={
          mixed ? gt`Mixed. Enter instructions to apply to all selected targets.` : undefined
        }
        onChange={(event) => setDraft(event.target.value)}
        onBlur={() => {
          if (draft === null) return;
          setDraft(null);
          const text = draft.trim();
          if (text === (mixed ? "" : entry?.text)) return;
          onSave(editInstruction(mixed ? undefined : entry, text, original));
        }}
      />
      {mixed ? null : (
        <div className="flex flex-wrap items-center gap-x-1 gap-y-1.5">
          <p className="min-w-48 flex-1 text-xs text-muted-foreground">
            {originalChanged
              ? gt`T3 Code changed its own text after your edit.`
              : entry?.text !== undefined
                ? gt`Your text. T3 Code updates do not change it.`
                : gt`T3 Code's own text. It follows updates until you edit it.`}
          </p>
          {originalChanged ? (
            <>
              <Button
                size="xs"
                variant="ghost"
                aria-expanded={comparing}
                onClick={() => setComparing(!comparing)}
              >
                {comparing ? gt`Hide changes` : gt`Show changes`}
              </Button>
              <Button
                size="xs"
                variant="ghost"
                disabled={!writable}
                onClick={() => {
                  setComparing(false);
                  onSave({ original });
                }}
              >
                <T>Keep mine</T>
              </Button>
            </>
          ) : null}
          {entry?.text !== undefined ? (
            <Button
              size="xs"
              variant="ghost"
              disabled={!writable}
              onClick={() => {
                setComparing(false);
                onSave(RESTORE_INSTRUCTION);
              }}
            >
              <T>Restore original</T>
            </Button>
          ) : null}
        </div>
      )}
      {comparing && originalChanged && !mixed ? (
        <TimelineInlineDiff
          files={[
            parseDiffFromFile(
              { name: textKey, contents: `${previousOriginal}\n` },
              { name: textKey, contents: `${original}\n` },
            ),
          ]}
          truncated={false}
          windowKey={textKey}
        />
      ) : null}
    </>
  );
}

function EditableInstruction({ id }: { readonly id: AgentInstructionId }) {
  const gt = useGT();
  const m = useMessages();
  const { targets } = useSettingsScope();
  const entries = useScopedSettings().agentInstructions;
  const updateSettings = useUpdateScopedSettings();
  const [pickedAgent, setPickedAgent] = useState<InstructedAgent | null>(null);

  const versions = agentInstructionVersions(id).flatMap((agent) => {
    const textKey = agentInstructionTextKey(id, agent);
    const original = AGENT_INSTRUCTION_ORIGINALS[textKey];
    if (original === undefined) return [];
    const mixed = isTextMixed(targets, textKey);
    const entry = mixed ? undefined : entries[textKey];
    return [
      {
        agent,
        textKey,
        original,
        mixed,
        edited: entry?.text !== undefined,
        originalChanged: originalBeforeChange(entry, original) !== undefined,
      },
    ];
  });
  const originalChanged = versions.find((version) => version.originalChanged);
  // Opens on the version the badge is about.
  const shown =
    versions.find((version) => version.agent === pickedAgent) ??
    originalChanged ??
    versions.find((version) => version.edited) ??
    versions[0];

  const on = isAgentInstructionOn(entries, id);
  const switchMixed = targets.some(
    (target) => isAgentInstructionOn(target.settings.agentInstructions, id) !== on,
  );
  const title = m(ROWS[id].title);

  return (
    <InstructionRow
      title={title}
      description={m(ROWS[id].description)}
      settingField={id}
      mixed={switchMixed || versions.some((version) => version.mixed)}
      badge={
        versions.some((version) => version.edited) ? (
          <Badge size="sm" variant={originalChanged ? "warning" : "secondary"}>
            {originalChanged ? gt`Original changed` : gt`Edited`}
          </Badge>
        ) : null
      }
      control={
        TOOL_SWITCHES[id] === undefined ? (
          <Switch
            aria-label={title}
            mixed={switchMixed}
            checked={!switchMixed && on}
            onCheckedChange={(enabled) =>
              updateSettings({ agentInstructions: { [id]: switchInstruction(id, enabled) } })
            }
          />
        ) : undefined
      }
    >
      {shown === undefined ? null : (
        <>
          {versions.length > 1 ? (
            <ToggleGroup
              aria-label={gt`Agent`}
              value={[shown.agent]}
              onValueChange={(next) => {
                const agent = INSTRUCTED_AGENTS.find((name) => name === next[0]);
                if (agent) setPickedAgent(agent);
              }}
            >
              {versions.map(({ agent }) => (
                <Toggle key={agent} value={agent}>
                  {AGENT_NAMES[agent]}
                </Toggle>
              ))}
            </ToggleGroup>
          ) : null}
          <InstructionText
            key={shown.textKey}
            title={title}
            textKey={shown.textKey}
            original={shown.original}
            onSave={(patch) => {
              setPickedAgent(shown.agent);
              updateSettings({ agentInstructions: { [shown.textKey]: patch } });
            }}
          />
        </>
      )}
    </InstructionRow>
  );
}

/** The texts T3 Code adds to agent sessions, each shown as it is sent. */
export function AgentInstructionsSection() {
  const gt = useGT();
  const setting = useSearchableSetting();
  const { scope } = useSettingsScope();
  const settings = useScopedSettings();
  if (scope.kind === "project" || scope.kind === "checkout") return null;
  const feedback = agentFeedbackOriginal(settings.agentFeedback.mode);
  const feedbackTitle = gt`Feedback`;
  return (
    <SettingsSection
      {...setting("agent-instructions")}
      description={gt`Text T3 Code adds to Claude and Codex sessions. Turning one off keeps its tools. Claude follows a change when its session next starts. Codex follows it from your next message, but an open thread keeps the text it already received.`}
    >
      {AGENT_INSTRUCTION_IDS.map((id) => {
        const toolSwitch = TOOL_SWITCHES[id];
        return toolSwitch === undefined || toolsOn(settings, toolSwitch) ? (
          <EditableInstruction key={id} id={id} />
        ) : null;
      })}
      {feedback === "" ? null : (
        <InstructionRow
          title={feedbackTitle}
          description={gt`Follows Agent feedback in Maintenance.`}
        >
          <Textarea aria-label={gt`${{ title: feedbackTitle }} text`} readOnly value={feedback} />
        </InstructionRow>
      )}
    </SettingsSection>
  );
}
