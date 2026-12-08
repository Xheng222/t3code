import { createContext } from "react";
import { type WorkGroupViewState, type WorkGroupViewedImage } from "./timelineRowContext";

export interface ForkTimelineRowState {
  /** Activity shows at once instead of pacing: find, citation positioning, zen, or a thread still opening. */
  activityImmediate: boolean;
  seenAssistantMessages: Set<string>;
  onPresentationPendingChange: (messageId: string, pending: boolean, textLength: number) => void;
  pendingAssistantMessages: ReadonlySet<string>;
  presentationPaused: boolean;
  onWorkEntryToggle: (anchorKey: string, toggle: WorkEntryToggle) => void;
  /** Call before the window's state changes, so motion starts from where it shows. */
  onWindowToggle: (element: HTMLElement, opening: boolean) => void;
  /** As `onWindowToggle`, for a held window closing on its own; the view stays where it is. */
  onWindowRelease: (element: HTMLElement) => void;
  workGroupViewState: WorkGroupViewState;
}

export const ForkTimelineRowCtx = createContext<ForkTimelineRowState>(null!);

export interface WorkEntryToggle {
  readonly entry: HTMLElement;
  /** The entry's header line, marked `data-stuck` while it sticks to the top of the timeline. */
  readonly line: HTMLElement;
  readonly expanding: boolean;
  /** The entry is in a collapsed live group's tail. */
  readonly live: boolean;
}

export const ForkWorkGroupViewCtx = createContext<{
  state: WorkGroupViewState;
  viewedImages: ReadonlyArray<WorkGroupViewedImage>;
  onToggleEntry: (toggle: WorkEntryToggle) => void;
} | null>(null);
