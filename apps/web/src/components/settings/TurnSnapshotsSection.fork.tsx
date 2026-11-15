import { DEFAULT_UNIFIED_SETTINGS } from "@t3tools/contracts/settings";
import { useAtomValue } from "@effect/atom-react";
import {
  atomCommandFailureMessage,
  isAtomCommandInterrupted,
} from "@t3tools/client-runtime/state/runtime";
import { getMessages, part, plural, T, useGT } from "gt-react";
import { useState } from "react";

import { environmentAtomList, environmentIdsKey } from "../../state/environmentAtomList";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "../ui/alert-dialog";
import { Button } from "../ui/button";
import { toastManager } from "../ui/toast";
import { ScopedSwitch } from "./ScopedSwitch";
import { SettingResetButton, SettingsRow, SettingsSection } from "./settingsLayout";
import { useSettingsScope } from "./SettingsScopeContext";
import { useSearchableSetting } from "./settingsSearch";
import { useScopedSettings, useUpdateScopedSettings } from "./useScopedSettings";

const turnSnapshotDeletePermissionsAtom = environmentAtomList(
  "web-turn-snapshot-delete-permissions",
  serverEnvironment.deleteTurnSnapshots.permissionAtom,
);

export function TurnSnapshotsSection() {
  const setting = useSearchableSetting();
  const gt = useGT();
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();
  const { connectedEnvironments } = useSettingsScope();
  const permissions = useAtomValue(
    turnSnapshotDeletePermissionsAtom(
      environmentIdsKey(connectedEnvironments.map(({ environmentId }) => environmentId)),
    ),
  );
  const allowed = connectedEnvironments.filter((_, index) => permissions[index] === true);
  const run = useAtomCommand(serverEnvironment.deleteTurnSnapshots);
  const [confirming, setConfirming] = useState(false);
  const [pending, setPending] = useState(false);

  const deleteAll = async () => {
    setConfirming(false);
    setPending(true);
    const deleted = await Promise.all(
      allowed.map(async (environment) => {
        const result = await run({ environmentId: environment.environmentId, input: {} });
        if (result._tag === "Success") {
          const [failure] = result.value.failures;
          if (failure !== undefined) {
            toastManager.add({
              type: "error",
              title: gt`Some turn snapshots on ${{ label: environment.label }} weren't deleted`,
              description: `${failure.path}: ${failure.reason}`,
            });
          }
          return result.value.refsDeleted;
        }
        if (!isAtomCommandInterrupted(result)) {
          toastManager.add({
            type: "error",
            title: gt`Could not delete turn snapshots on ${{ label: environment.label }}`,
            description: atomCommandFailureMessage(result, await getMessages()),
          });
        }
        return null;
      }),
    ).finally(() => setPending(false));
    const succeeded = deleted.filter((count) => count !== null);
    if (succeeded.length === 0) return;
    const total = succeeded.reduce((sum, count) => sum + count, 0);
    toastManager.add({
      type: "success",
      title: gt`Turn snapshots deleted`,
      description: gt`${plural(
        { count: total },
        {
          one: part`Removed ${{ count: total }} snapshot.`,
          other: part`Removed ${{ count: total }} snapshots.`,
        },
      )}`,
    });
  };

  return (
    <SettingsSection id="storage-turn-snapshots" title={gt`Turn snapshots`}>
      <SettingsRow
        serverScoped
        settingKeys={["recordTurnSnapshots"]}
        {...setting("storage-turn-snapshots-record")}
        description={gt`Save a hidden Git snapshot in the project's repository after each turn. Snapshots power changed-file lists, turn diffs and reverting files. When off, new turns have none of these.`}
        resetAction={
          settings.recordTurnSnapshots !== DEFAULT_UNIFIED_SETTINGS.recordTurnSnapshots ? (
            <SettingResetButton
              ariaLabel={gt`Reset record turn snapshots to default`}
              onClick={() =>
                updateSettings({
                  recordTurnSnapshots: DEFAULT_UNIFIED_SETTINGS.recordTurnSnapshots,
                })
              }
            />
          ) : null
        }
        control={
          <ScopedSwitch
            settingKeys={["recordTurnSnapshots"]}
            checked={settings.recordTurnSnapshots}
            onCheckedChange={(checked) => updateSettings({ recordTurnSnapshots: Boolean(checked) })}
            aria-label={gt`Record turn snapshots`}
          />
        }
      />
      <SettingsRow
        {...setting("storage-turn-snapshots-delete")}
        description={gt`Remove the snapshots saved so far from every project's repository.`}
        control={
          <>
            <Button
              variant="outline"
              size="sm"
              disabled={pending || allowed.length === 0}
              onClick={() => setConfirming(true)}
            >
              {pending ? gt`Deleting…` : <T>Delete…</T>}
            </Button>
            <AlertDialog open={confirming} onOpenChange={setConfirming}>
              <AlertDialogPopup>
                <AlertDialogHeader>
                  <AlertDialogTitle>
                    <T>Delete turn snapshots?</T>
                  </AlertDialogTitle>
                  <AlertDialogDescription>
                    <T>
                      Earlier turns lose their changed-file list, turn diff and file revert.
                      Reverting the conversation still works. This can&apos;t be undone.
                    </T>
                  </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogClose render={<Button variant="outline" />}>
                    <T>Cancel</T>
                  </AlertDialogClose>
                  <Button variant="destructive" onClick={() => void deleteAll()}>
                    <T>Delete snapshots</T>
                  </Button>
                </AlertDialogFooter>
              </AlertDialogPopup>
            </AlertDialog>
          </>
        }
      />
    </SettingsSection>
  );
}
