import {
  createContext,
  use,
  useId,
  useLayoutEffect,
  useRef,
  type ComponentProps,
  type ReactNode,
  type Ref,
} from "react";
import { TimelineDisclosureIndicator } from "./timelineMotion.fork";
import { cn } from "../../lib/utils";

const GroupedRows = createContext(false);

/** Groups may span virtualized timeline items. Each part owns its trailing space. */
export function WorkLogBlock({
  layout = "standalone",
  continues = false,
  children,
}: {
  layout?: "standalone" | "group-header" | "group-content";
  continues?: boolean | undefined;
  children: ReactNode;
}) {
  return (
    <div className={continues ? "pb-0" : layout === "group-content" ? "pb-1" : "pb-2"}>
      {children}
    </div>
  );
}

export function WorkLogList({ children }: { children: ReactNode }) {
  return (
    <GroupedRows value>
      <div className="flex min-w-0 flex-col ps-4">{children}</div>
    </GroupedRows>
  );
}

type RowContent = {
  icon?: ReactNode;
  label: ReactNode;
  indicator?: ReactNode;
  /** Links right after the label. They sit outside a toggle, which would hide them from assistive tech. */
  beside?: ReactNode;
  trailing?: ReactNode;
  wrapLabel?: boolean;
};

const focusRingClassName =
  "rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/70";

type LineProps = Omit<ComponentProps<"div">, "className" | "style" | "children">;

export function WorkLogIcon({ children }: { children: ReactNode }) {
  return (
    <span className="relative min-w-6 shrink-0 leading-0">
      <span className="inline-block h-6 min-w-6 overflow-hidden align-[calc(0.5cap_-_0.75rem)]">
        <span className="flex size-full items-center justify-center">{children}</span>
      </span>
    </span>
  );
}

// An open row marks its line `data-sticky`, and `data-stuck` while the line covers the row's body
// at the top of the timeline. A focused row's line stays clear until it sticks, so its ring shows.
const stickyLineClassName = cn(
  "data-[sticky]:sticky data-[sticky]:top-0 data-[sticky]:z-10 data-[sticky]:bg-background group-focus-visible/timeline-row:not-data-[stuck]:bg-transparent",
  "data-[stuck]:after:pointer-events-none data-[stuck]:after:absolute data-[stuck]:after:inset-x-0 data-[stuck]:after:top-full data-[stuck]:after:h-2.5 data-[stuck]:after:bg-linear-to-b data-[stuck]:after:from-background data-[stuck]:after:to-transparent",
);

function WorkLogLine({
  icon,
  label,
  indicator,
  beside,
  trailing,
  wrapLabel,
  interactive,
  lineRef,
  ...lineProps
}: RowContent & LineProps & { interactive: boolean; lineRef?: Ref<HTMLDivElement> | undefined }) {
  const toggleRing = lineProps.role === "button" && focusRingClassName;
  return (
    <div
      {...(beside ? {} : lineProps)}
      ref={lineRef}
      className={cn(
        "flex min-h-6 min-w-0 gap-1.5 text-sm leading-relaxed select-none [&_*]:select-none",
        wrapLabel ? "items-start" : "items-center",
        !beside && toggleRing,
        stickyLineClassName,
      )}
    >
      <div
        {...(beside ? lineProps : {})}
        className={cn("flex min-w-0 items-baseline gap-1.5", beside ? toggleRing : "flex-1")}
      >
        {icon ? <WorkLogIcon>{icon}</WorkLogIcon> : null}
        <div className="flex min-w-0 items-start gap-1">
          <div
            className={cn(
              "min-w-0 text-secondary-label transition-colors in-data-[stuck]:text-foreground",
              interactive && "group-hover/timeline-row:text-foreground",
              // A wrapped label with no spaces still has to break, or the lane clips it unmarked.
              wrapLabel ? "wrap-anywhere" : "truncate [&_*]:whitespace-nowrap",
            )}
          >
            {label}
          </div>
          {indicator}
        </div>
      </div>
      {beside ? (
        <div className="mr-auto flex max-w-1/2 shrink-0 flex-wrap items-baseline gap-x-1.5">
          {beside}
        </div>
      ) : null}
      {trailing}
    </div>
  );
}

function useRowClassName(interactive: boolean, focusable = interactive) {
  const grouped = use(GroupedRows);
  return cn(
    "group/timeline-row relative w-full min-w-0 rounded-md px-0.5 text-left transition-colors",
    grouped ? "py-0" : "py-0.5",
    interactive && "cursor-pointer",
    focusable && focusRingClassName,
  );
}

export function WorkLogButton({
  icon,
  label,
  indicator,
  trailing,
  wrapLabel = false,
  ...buttonProps
}: RowContent & Omit<ComponentProps<"button">, "className" | "style" | "children">) {
  const className = useRowClassName(true);
  return (
    <button {...buttonProps} type="button" className={className}>
      <WorkLogLine
        icon={icon}
        label={label}
        indicator={indicator}
        trailing={trailing}
        wrapLabel={wrapLabel}
        interactive
      />
    </button>
  );
}

type RowProps = Omit<ComponentProps<"div">, "className" | "style"> & {
  toggle?: LineProps | undefined;
};

/**
 * Div disclosure permits selectable detail and nested actions. `toggle` goes on
 * the header line only: assistive tech hides a button's children.
 */
export function WorkLogRow({
  icon,
  label,
  indicator,
  beside,
  trailing,
  wrapLabel = false,
  toggle,
  lineRef,
  children,
  ...rowProps
}: RowContent & RowProps & { lineRef?: Ref<HTMLDivElement> | undefined }) {
  const className = useRowClassName(rowProps.onClick !== undefined, false);
  const detailsId = useId();
  return (
    <div {...rowProps} className={className}>
      <WorkLogLine
        aria-controls={toggle ? detailsId : undefined}
        {...toggle}
        icon={icon}
        label={label}
        indicator={indicator}
        beside={beside}
        trailing={trailing}
        wrapLabel={wrapLabel}
        interactive={rowProps.onClick !== undefined}
        lineRef={lineRef}
      />
      {toggle ? <div id={detailsId}>{children}</div> : children}
    </div>
  );
}

export function WorkLogDisclosureIndicator({ expanded }: { expanded: boolean }) {
  return (
    <span aria-hidden className="flex h-6 w-4 shrink-0 items-center justify-center">
      <TimelineDisclosureIndicator expanded={expanded} className="size-3 text-icon-muted" />
    </span>
  );
}

const LIVE_EDGE_PX = 4;

export function WorkLogDetails({
  children,
  kind = "text",
  followLive = false,
}: {
  children: ReactNode;
  kind?: "text" | "panel" | "compact-panel" | "media";

  followLive?: boolean;
}) {
  const scrollerRef = useRef<HTMLDivElement>(null);
  const atLiveEdgeRef = useRef(true);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- pins the scroller's scrollTop to the bottom after each commit while following live output
  useLayoutEffect(() => {
    const scroller = scrollerRef.current;
    if (followLive && atLiveEdgeRef.current && scroller) {
      scroller.scrollTop = scroller.scrollHeight;
    }
  });
  return (
    <div
      ref={scrollerRef}
      onScroll={(event) => {
        const { scrollHeight, scrollTop, clientHeight } = event.currentTarget;
        atLiveEdgeRef.current = scrollHeight - scrollTop - clientHeight <= LIVE_EDGE_PX;
      }}
      className={cn(
        "cursor-auto",
        kind === "text"
          ? "ms-7 flex min-w-0 flex-col gap-3 px-0.5 py-1 select-text"
          : kind === "panel"
            ? "mt-1 mb-1.5 ms-7.5 min-w-0 pb-2"
            : kind === "compact-panel"
              ? "my-0.5 ms-7.5 min-w-0"
              : "ms-7.5 mt-1",
      )}
      onClick={(event) => event.stopPropagation()}
      onPointerDown={(event) => event.stopPropagation()}
    >
      {children}
    </div>
  );
}
