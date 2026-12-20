import {
  Component,
  createContext,
  createRef,
  use,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { ChevronRightIcon } from "lucide-react";
import { cn } from "~/lib/utils";
import { useStableCallback } from "~/hooks/useStableCallback";
import type { MessagesTimelineRow } from "./MessagesTimeline.logic";
import { createTimelineLayout } from "./timelineLayout.fork";

type TimelineMotion = ReturnType<typeof createTimelineLayout>;
const MotionRowContext = createContext<{
  motion: TimelineMotion;
  id: string;
  presentationPending: boolean;
} | null>(null);

const NO_EXITS: ReadonlySet<string> = new Set();

function retainDepartures(
  previous: readonly MessagesTimelineRow[],
  previousExits: ReadonlySet<string>,
  next: readonly MessagesTimelineRow[],
) {
  const nextIds = new Set(next.map((row) => row.id));
  const exits = new Set<string>();
  // Departures stay right after the surviving row above them, ahead of rows arriving there.
  const after = new Map<string | null, MessagesTimelineRow[]>();
  let anchor: string | null = null;
  for (const row of previous) {
    if (nextIds.has(row.id)) {
      anchor = row.id;
      continue;
    }
    exits.add(row.id);
    // The list renders only rows with a new identity, so a row gets one as its exit starts.
    const exiting = previousExits.has(row.id) ? row : { ...row };
    const departing = after.get(anchor);
    if (departing) departing.push(exiting);
    else after.set(anchor, [exiting]);
  }
  return {
    rows: [
      ...(after.get(null) ?? []),
      ...next.flatMap((row) => [row, ...(after.get(row.id) ?? [])]),
    ],
    exits: exits.size > 0 ? exits : NO_EXITS,
  };
}

function keepsAnyRow(
  previous: readonly MessagesTimelineRow[],
  next: readonly MessagesTimelineRow[],
) {
  const nextIds = new Set(next.map((row) => row.id));
  return previous.some((row) => nextIds.has(row.id));
}

export function useTimelineMotionRows(
  source: MessagesTimelineRow[],
  identity: string,
  animate: boolean,
) {
  const [state, setState] = useState({
    identity,
    source,
    rows: source,
    exits: NO_EXITS,
    prepended: false,
  });
  if (
    state.identity !== identity ||
    state.source !== source ||
    (!animate && state.exits.size > 0)
  ) {
    const first = state.source[0]?.id;
    // Loading earlier history can re-key or fold the old leading rows, so any kept row counts.
    const prepended =
      state.identity === identity &&
      first !== undefined &&
      source[0]?.id !== first &&
      keepsAnyRow(state.source, source);
    const retained =
      state.identity === identity && animate && !prepended
        ? retainDepartures(state.rows, state.exits, source)
        : { rows: source, exits: NO_EXITS };
    setState({ identity, source, ...retained, prepended });
  }
  const [pins, setPins] = useState<ReadonlySet<string>>(() => new Set());
  const isEnabled = useStableCallback(
    () => animate && !state.prepended && document.visibilityState === "visible",
  );
  const onExited = useStableCallback((ids: ReadonlySet<string>) => {
    setState((current) => {
      if (![...ids].some((id) => current.exits.has(id))) return current;
      const exits = new Set([...current.exits].filter((id) => !ids.has(id)));
      return {
        ...current,
        rows: current.rows.filter((row) => !ids.has(row.id) || !current.exits.has(row.id)),
        exits: exits.size > 0 ? exits : NO_EXITS,
      };
    });
  });
  const onPins = useStableCallback((ids: ReadonlySet<string>) =>
    setPins((current) =>
      current.size === ids.size && [...current].every((id) => ids.has(id)) ? current : ids,
    ),
  );
  const [motion] = useState(() => createTimelineLayout({ animate: isEnabled, onExited, onPins }));
  const committedIdentity = useRef(identity);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- publishes the committed virtual row structure to the DOM layout coordinator
  useLayoutEffect(() => {
    const changed = committedIdentity.current !== identity;
    committedIdentity.current = identity;
    motion.setRows(state.rows, source, state.exits, changed);
  }, [motion, state.rows, state.exits, source, identity]);
  return {
    motion,
    rows: state.rows,
    exits: state.exits,
    pins,
    prepended: state.prepended,
  };
}

type RowProps = {
  entry: MessagesTimelineRow;
  motion: TimelineMotion;
  exiting: boolean;
  presentationPending: boolean;
  children: ReactNode;
};

export class TimelineMotionRow extends Component<RowProps> {
  private readonly element = createRef<HTMLDivElement>();
  private readonly content = createRef<HTMLDivElement>();
  private detach: (() => void) | undefined;
  /** Kept while its fields hold, so a row's consumers render only for their own changes. */
  private rowContext = {
    motion: this.props.motion,
    id: this.props.entry.id,
    presentationPending: this.props.presentationPending,
  };

  override componentDidMount() {
    this.register();
  }
  override getSnapshotBeforeUpdate(previous: RowProps) {
    if (
      previous.entry !== this.props.entry ||
      previous.presentationPending !== this.props.presentationPending
    )
      this.props.motion.capture(this.streaming() ? undefined : this.props.entry.id);
    return null;
  }
  override componentDidUpdate(previous: RowProps) {
    if (previous.entry.id !== this.props.entry.id || previous.motion !== this.props.motion) {
      this.detach?.();
      this.register();
    }
    this.props.motion.layoutChanged();
  }
  override componentWillUnmount() {
    this.detach?.();
  }
  private register() {
    if (this.element.current && this.content.current)
      this.detach = this.props.motion.register(
        this.props.entry.id,
        this.element.current,
        this.content.current,
      );
  }
  private streaming() {
    const { entry, presentationPending } = this.props;
    return presentationPending || (entry.kind === "message" && Boolean(entry.message.streaming));
  }
  override render() {
    const { entry, motion, exiting, presentationPending, children } = this.props;
    const { id } = entry;
    if (
      this.rowContext.motion !== motion ||
      this.rowContext.id !== id ||
      this.rowContext.presentationPending !== presentationPending
    )
      this.rowContext = { motion, id, presentationPending };
    return (
      <MotionRowContext value={this.rowContext}>
        <div
          ref={this.element}
          data-timeline-motion-row={id}
          data-timeline-streaming={this.streaming()}
          inert={exiting || undefined}
          aria-hidden={exiting || undefined}
        >
          <div ref={this.content} className="flow-root">
            {children}
          </div>
        </div>
      </MotionRowContext>
    );
  }
}

const subscribeNothing = () => () => {};

/** Whether the row's reply is still revealing after its source ended. */
export function useRowPresentationPending() {
  return use(MotionRowContext)?.presentationPending === true;
}

/** Measures the row after its streamed text grew, and returns what makes the timeline follow. */
export function useRowGrowth() {
  const row = use(MotionRowContext);
  return useStableCallback(() => row?.motion.grow(row.id));
}

/** Whether row heights are animating or have just settled; rows that pass `false` never rerender for it. */
export function useTimelineSettling(enabled: boolean) {
  const motion = use(MotionRowContext)?.motion;
  return useSyncExternalStore(
    enabled && motion ? motion.subscribeSettling : subscribeNothing,
    () => enabled && motion !== undefined && motion.isSettling(),
  );
}

export function TimelineDisclosureIndicator({
  expanded,
  className,
}: {
  expanded: boolean;
  className?: string;
}) {
  const motion = use(MotionRowContext)?.motion;
  const element = useRef<SVGSVGElement | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- registers the mounted SVG with the imperative region animator
  useLayoutEffect(() => {
    if (element.current) return motion?.registerIndicator(element.current);
  }, [motion]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- shares the region animator's clock and interruption point with its disclosure indicator
  useLayoutEffect(() => {
    if (element.current) motion?.setIndicatorExpanded(element.current, expanded);
  }, [motion, expanded]);
  return (
    <ChevronRightIcon
      ref={element}
      aria-hidden
      data-expanded={expanded}
      className={cn("shrink-0 origin-center", className)}
      style={!motion ? { transform: `rotate(${expanded ? 90 : 0}deg)` } : undefined}
    />
  );
}

/** Content that rolls out from under what sits above it as it opens, and back as it closes. */
export function TimelineDisclosure({
  open,
  children,
  retainOnClose = true,
}: {
  open: boolean;
  children: ReactNode;
  retainOnClose?: boolean;
}) {
  const row = use(MotionRowContext);
  const root = useRef<HTMLDivElement>(null);
  const wasOpen = useRef(open);
  const [state, setState] = useState({ content: open ? children : null, present: open });
  if (open && (!state.present || state.content !== children))
    setState({ content: children, present: true });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- an opened disclosure must hide before it paints, so the region animator rolls it out
  useLayoutEffect(() => {
    if (open && !wasOpen.current && root.current) row?.motion.openDisclosure(row.id, root.current);
    wasOpen.current = open;
  }, [open, row]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- removes retained disclosure content only after the enclosing region reaches its collapsed geometry
  useLayoutEffect(() => {
    if (open || !state.present) return;
    const clear = () => setState({ content: null, present: false });
    if (!row || !retainOnClose) {
      clear();
      return;
    }
    return row.motion.afterSettled(clear);
  }, [open, state.present, row, retainOnClose]);
  if (!state.present || (!open && !retainOnClose)) return null;
  return (
    <div ref={root} className="relative" data-motion-closing={!open ? "" : undefined}>
      <div
        className="flow-root"
        data-motion-disclosure=""
        data-motion-closing-body={!open ? "" : undefined}
        inert={!open || undefined}
        aria-hidden={!open || undefined}
      >
        {open ? children : state.content}
      </div>
    </div>
  );
}
