/**
 * ToastStack, from https://motion-brew.com/components/toast-stack
 *
 * MIT License, Copyright (c) 2026 Md Eftakher. Free for personal and
 * commercial use: copy it, change it, ship it.
 *
 * Changed for PostPilot: it sits in the corner of the screen and takes no room while empty, and the samples are gone.
 */

import * as React from "react";
import { CircleCheck, Info, TriangleAlert, X } from "lucide-react";
import { animate, AnimatePresence, motion, type Transition, useMotionValue, useReducedMotion, useTransform } from "motion/react";
import { cn } from "cn";

/**
 * ToastStack
 *
 * Trigger: drag (plus hover and press). Notifications gather in a neat stack in
 * the middle of their container instead of a screen corner: the newest sits in
 * front and up to two older ones peek out behind it, smaller and quieter. A new
 * toast rises in from below out of a blur, while the rest step back. Hover or
 * focus the stack and it fans open into a list, pausing every timer; leave and
 * it folds back. Swipe a toast left or right and it tilts and fades with your
 * finger, then flies off past a threshold (or springs back); the close button
 * or Delete key works too. Toasts with a timer show a thin line that runs down
 * at their foot. Reduced motion keeps the states without the movement.
 *
 * Engine: motion/react (springs for the stack positions and heights, drag with
 * transforms for the swipe, AnimatePresence for enter and exit, a motion value
 * for each timer line).
 */

export type ToastKind = "success" | "error" | "info";

export interface ToastItem {
  id?: string;
  kind: ToastKind;
  title: string;
  description?: string;
  /** A button in the toast, such as Undo. The toast closes after it runs. */
  action?: { label: string; onClick?: () => void };
  /** Milliseconds before it leaves on its own; 0 keeps it. Default: the stack's `duration`. */
  duration?: number;
}

export interface ToastStackHandle {
  /** Add a toast to the front. Returns its id. */
  push: (toast: ToastItem) => string;
  dismiss: (id: string) => void;
  clear: () => void;
}

export interface ToastStackProps {
  /** Default time on screen for new toasts, in ms; 0 keeps them. Default `6000`. */
  duration?: number;
  /** How many toasts the folded stack shows. Default `3`. */
  visible?: number;
  /** Called when a toast leaves, for any reason. */
  onDismiss?: (toast: ToastItem & { id: string }) => void;
  className?: string;
}

type Live = ToastItem & { id: string; duration: number };

const SPRING: Transition = {
  type: "spring",
  stiffness: 380,
  damping: 34,
  mass: 0.9,
};
const POP: Transition = { type: "spring", stiffness: 520, damping: 30 };
const PEEK = 12;
const GAP = 10;
const MAX = 6;
const SWIPE = 90;

const KINDS: Record<ToastKind, { color: string; label: string; Icon: React.ComponentType<{ className?: string }> }> = {
  success: { color: "var(--stamp)", label: "Done", Icon: CircleCheck },
  error: { color: "var(--stop)", label: "Problem", Icon: TriangleAlert },
  info: { color: "var(--ink)", label: "Note", Icon: Info },
};

interface ToastProps {
  toast: Live;
  index: number;
  count: number;
  open: boolean;
  visible: number;
  y: number;
  height: number | undefined;
  frontHeight: number;
  still: boolean;
  paused: boolean;
  onMeasure: (id: string, h: number) => void;
  onDismiss: (id: string) => void;
  onDrag: (dragging: boolean) => void;
}

function Toast({
  toast,
  index,
  count,
  open,
  visible,
  y,
  height,
  frontHeight,
  still,
  paused,
  onMeasure,
  onDismiss,
  onDrag,
}: ToastProps) {
  const inner = React.useRef<HTMLDivElement>(null);
  const kind = KINDS[toast.kind];
  const front = index === 0;
  const shown = open || index < visible;
  const folded = !open && !front;
  const x = useMotionValue(0);
  const rotate = useTransform(x, [-220, 220], [-7, 7]);
  const fade = useTransform(
    x,
    [-240, -SWIPE, 0, SWIPE, 240],
    [0, 0.65, 1, 0.65, 0],
  );
  const left = useMotionValue(1);
  const [gone, setGone] = React.useState(false);

  // Report the natural height, so the stack can lay out and fold to the front one.
  React.useLayoutEffect(() => {
    const el = inner.current;
    if (!el) return;
    const ro = new ResizeObserver(() => onMeasure(toast.id, el.offsetHeight));
    ro.observe(el);
    onMeasure(toast.id, el.offsetHeight);
    return () => ro.disconnect();
  }, [toast.id, onMeasure]);

  // The timer runs down unless the stack is open or a toast is being dragged.
  React.useEffect(() => {
    if (!toast.duration || paused || gone) return;
    let last = performance.now();
    let raf = 0;
    const step = (now: number) => {
      const next = left.get() - (now - last) / toast.duration;
      last = now;
      if (next <= 0) {
        left.set(0);
        onDismiss(toast.id);
        return;
      }
      left.set(next);
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [toast.duration, toast.id, paused, gone, left, onDismiss]);

  React.useEffect(() => {
    if (gone) onDismiss(toast.id);
  }, [gone, toast.id, onDismiss]);

  const fling = (dir: number) => {
    void animate(
      x,
      dir * 460,
      still
        ? { duration: 0 }
        : { type: "spring", stiffness: 260, damping: 30, velocity: dir * 900 },
    ).then(() => setGone(true));
  };

  return (
    <motion.li
      layout={false}
      initial={
        still
          ? { opacity: 0 }
          : { opacity: 0, y: y + 48, scale: 0.9, filter: "blur(6px)" }
      }
      animate={{
        opacity: shown ? 1 : 0,
        y,
        scale: open ? 1 : 1 - index * 0.05,
        filter: "blur(0px)",
        height: folded ? frontHeight : (height ?? "auto"),
      }}
      exit={
        gone
          ? { opacity: 0, transition: { duration: 0 } }
          : still
            ? { opacity: 0 }
            : {
                opacity: 0,
                scale: 0.92,
                y: y + 10,
                filter: "blur(4px)",
                transition: { duration: 0.22, ease: [0.4, 0, 1, 1] },
              }
      }
      transition={still ? { duration: 0 } : SPRING}
      style={{
        zIndex: count - index,
        transformOrigin: "50% 0%",
        pointerEvents: shown ? "auto" : "none",
      }}
      className="absolute inset-x-0 bottom-0 list-none"
    >
      <motion.div
        role="status"
        tabIndex={front || open ? 0 : -1}
        aria-label={`${kind.label}: ${toast.title}`}
        drag={front || open ? "x" : false}
        dragConstraints={{ left: 0, right: 0 }}
        dragElastic={0.9}
        dragSnapToOrigin={false}
        onDragStart={() => onDrag(true)}
        onDragEnd={(_, info) => {
          onDrag(false);
          const far =
            Math.abs(info.offset.x) > SWIPE || Math.abs(info.velocity.x) > 600;
          if (far) fling(Math.sign(info.offset.x || info.velocity.x) || 1);
          else void animate(x, 0, POP);
        }}
        onKeyDown={(e) => {
          if (e.key === "Delete" || e.key === "Backspace") {
            e.preventDefault();
            onDismiss(toast.id);
          }
        }}
        style={{ x, rotate, opacity: fade }}
        className={cn(
          "group relative h-full cursor-grab touch-pan-y overflow-hidden rounded-2xl bg-card outline-none active:cursor-grabbing",
          "shadow-[0_1px_2px_rgba(0,0,0,0.04),0_12px_32px_-16px_rgba(0,0,0,0.18)] ring-1 ring-ink/[0.05]",
          "focus-visible:ring-2 focus-visible:ring-ring",
        )}
      >
        <motion.div
          ref={inner}
          animate={{ opacity: folded ? 0 : 1 }}
          transition={{ duration: still ? 0 : 0.2 }}
          className="flex items-start gap-3 p-3.5 pr-11"
        >
          <span
            className="grid size-9 shrink-0 place-items-center rounded-full"
            style={{ backgroundColor: `color-mix(in oklab, ${kind.color} 9%, transparent)`, color: kind.color }}
          >
            <kind.Icon className="size-[18px]" />
          </span>
          <div className="min-w-0 flex-1 pt-0.5">
            <p className="text-sm font-semibold leading-5 tracking-tight text-ink">
              {toast.title}
            </p>
            {toast.description && (
              <p className="mt-0.5 text-sm leading-5 text-muted-foreground">
                {toast.description}
              </p>
            )}
            {toast.action && (
              <button
                type="button"
                onPointerDown={(e) => e.stopPropagation()}
                onClick={() => {
                  toast.action!.onClick?.();
                  onDismiss(toast.id);
                }}
                className="mt-2.5 inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full bg-ink/[0.06] px-3 text-sm font-medium text-ink outline-none transition-colors hover:bg-ink/[0.1] focus-visible:ring-2 focus-visible:ring-ring"
              >
                {toast.action.label}
              </button>
            )}
          </div>
        </motion.div>

        {/* Close: fades in on hover or focus. */}
        <button
          type="button"
          aria-label="Dismiss"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={() => onDismiss(toast.id)}
          className="absolute right-2.5 top-2.5 grid size-7 scale-75 cursor-pointer place-items-center rounded-full text-muted-foreground opacity-0 outline-none transition-[opacity,transform,background-color,color] duration-200 hover:bg-ink/[0.06] hover:text-ink focus-visible:scale-100 focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-ring group-hover:scale-100 group-hover:opacity-100 group-focus-visible:scale-100 group-focus-visible:opacity-100"
        >
          <X className="size-3.5" />
        </button>

        {/* The timer line runs down along the foot. */}
        {toast.duration > 0 && !folded && (
          <motion.span
            aria-hidden
            className="absolute inset-x-4 bottom-0 h-[2px] origin-left rounded-full"
            style={{ scaleX: left, backgroundColor: kind.color, opacity: 0.35 }}
          />
        )}
      </motion.div>
    </motion.li>
  );
}

export const ToastStack = React.forwardRef<ToastStackHandle, ToastStackProps>(
  function ToastStack(
    {
      duration = 6000,
      visible = 3,
      onDismiss,
      className,
    },
    ref,
  ) {
    const still = !!useReducedMotion();
    const seq = React.useRef(0);
    const make = React.useCallback(
      (t: ToastItem): Live => ({
        ...t,
        id: t.id ?? `toast-${++seq.current}`,
        duration: t.duration ?? duration,
      }),
      [duration],
    );
    const [toasts, setToasts] = React.useState<Live[]>([]);
    const [heights, setHeights] = React.useState<Record<string, number>>({});
    const [hover, setHover] = React.useState(false);
    const [focus, setFocus] = React.useState(false);
    const [dragging, setDragging] = React.useState(false);
    const box = React.useRef<HTMLDivElement>(null);
    const all = React.useRef(toasts);
    all.current = toasts;

    const dismiss = React.useCallback(
      (id: string) => {
        const t = all.current.find((x) => x.id === id);
        if (!t) return;
        setToasts((list) => list.filter((x) => x.id !== id));
        onDismiss?.(t);
      },
      [onDismiss],
    );
    const push = React.useCallback(
      (t: ToastItem) => {
        const live = make(t);
        setToasts((list) => [...list, live].slice(-MAX));
        return live.id;
      },
      [make],
    );
    const clear = React.useCallback(() => {
      // Front first, one after another.
      const ids = all.current.map((t) => t.id).reverse();
      ids.forEach((id, i) =>
        window.setTimeout(() => dismiss(id), still ? 0 : i * 70),
      );
    }, [dismiss, still]);
    React.useImperativeHandle(ref, () => ({ push, dismiss, clear }), [
      push,
      dismiss,
      clear,
    ]);

    // A drag holds the pointer, so the leave event can be missed; fold once the
    // pointer is seen anywhere outside the stack.
    React.useEffect(() => {
      if (!hover || dragging) return;
      const away = (e: PointerEvent) => {
        if (
          e.pointerType === "mouse" &&
          !box.current?.contains(e.target as Node)
        )
          setHover(false);
      };
      window.addEventListener("pointermove", away);
      return () => window.removeEventListener("pointermove", away);
    }, [hover, dragging]);

    const measure = React.useCallback((id: string, h: number) => {
      setHeights((m) => (m[id] === h ? m : { ...m, [id]: h }));
    }, []);

    const order = [...toasts].reverse(); // front first
    const count = order.length;
    // Dragging pauses the timers but does not fan the stack out under your finger.
    const open = (hover || focus) && count > 1;
    const sized = (id: string) => heights[id] ?? 76;
    const frontHeight = count ? sized(order[0]!.id) : 76;
    const offsets: number[] = [];
    let run = 0;
    order.forEach((t, i) => {
      offsets.push(open ? -run : -PEEK * Math.min(i, visible - 1));
      run += sized(t.id) + GAP;
    });
    const height = !count
      ? 0
      : open
        ? run - GAP
        : frontHeight + PEEK * (Math.min(count, visible) - 1);

    return (
      <div
        className={cn(
          "flex w-[380px] max-w-full flex-col items-center gap-6",
          className,
        )}
      >
        <motion.div
          ref={box}
          className="relative w-full"
          animate={{ height }}
          transition={still ? { duration: 0 } : SPRING}
          onPointerEnter={(e) => e.pointerType === "mouse" && setHover(true)}
          onPointerLeave={(e) => e.pointerType === "mouse" && setHover(false)}
          onPointerDown={(e) =>
            e.pointerType !== "mouse" && setHover((h) => !h)
          }
          // Only keyboard focus opens it; a click or drag focuses a toast too.
          onFocus={(e) =>
            (e.target as Element).matches(":focus-visible") && setFocus(true)
          }
          onBlur={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node))
              setFocus(false);
          }}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              setHover(false);
              (document.activeElement as HTMLElement | null)?.blur();
            }
          }}
        >
          <ol
            aria-label="Notifications"
            aria-live="polite"
            className="contents"
          >
            <AnimatePresence initial={false}>
              {order.map((t, i) => (
                <Toast
                  key={t.id}
                  toast={t}
                  index={i}
                  count={count}
                  open={open}
                  visible={visible}
                  y={offsets[i]!}
                  height={heights[t.id]}
                  frontHeight={frontHeight}
                  still={still}
                  paused={open || dragging}
                  onMeasure={measure}
                  onDismiss={dismiss}
                  onDrag={setDragging}
                />
              ))}
            </AnimatePresence>
          </ol>
        </motion.div>
      </div>
    );
  },
);
