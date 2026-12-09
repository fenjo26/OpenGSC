// Where the assistant's button lives and how the chat window is placed beside it. Pure geometry,
// so it can be tested without a browser (dockGeometry.test.ts).
//
// The button can be dragged anywhere and snaps to the nearer side edge on release; it can be
// tucked behind that edge leaving a small tab that slides out on hover. The position is one
// small object, remembered per browser — not per user on the server — because "out of my way on
// this laptop" is not a setting another machine should inherit.

export type DockSide = "left" | "right";

export interface Dock {
  side: DockSide;
  /** Pixels between the button and the bottom of the window. */
  bottom: number;
  /** Tucked behind the screen edge, a tab's width still visible. */
  hidden: boolean;
}

export const DOCK_KEY = "opengsc_assistant_dock";
/** The chat the window reopens on, or absent for a fresh one. */
export const CHAT_KEY = "opengsc_assistant_chat";

/** Button size. */
export const BTN = 52;
/** What stays on screen of a hidden button. */
export const PEEK = 12;
/** Distance from the screen edge when the button is shown. */
export const EDGE = 16;
/** Below this the button is never placed — it would sit on the window's bottom edge. */
export const MIN_BOTTOM = 8;
/**
 * Where a never-moved button starts: above the "Add note" button a site's page keeps at the
 * bottom right (32px up, about 44px tall). A default that landed on top of it would hide a
 * control the page put there first.
 */
export const DEFAULT_BOTTOM = 108;
/** On a screen narrower than this the button starts tucked: it covers too much of the content. */
export const NARROW_WIDTH = 640;

/** A chat needs this much height to be usable above the button; below it the window takes the side. */
const PANEL_MIN_ABOVE = 480;
export const PANEL_WIDTH = 420;
export const PANEL_HEIGHT = 640;

export function clampBottom(bottom: number, viewportHeight: number): number {
  if (!Number.isFinite(bottom)) return DEFAULT_BOTTOM;
  const max = Math.max(MIN_BOTTOM, viewportHeight - BTN - MIN_BOTTOM);
  return Math.min(Math.max(MIN_BOTTOM, bottom), max);
}

/** The starting position: right edge, above the page's own button — hidden on a phone. */
export function defaultDock(viewportWidth: number): Dock {
  return { side: "right", bottom: DEFAULT_BOTTOM, hidden: viewportWidth < NARROW_WIDTH };
}

/** The stored position, or null when there is none worth trusting. */
export function parseDock(raw: string | null): Dock | null {
  if (!raw) return null;
  try {
    const d = JSON.parse(raw) as Partial<Dock> | null;
    if (!d || (d.side !== "left" && d.side !== "right") || typeof d.bottom !== "number" || !Number.isFinite(d.bottom)) return null;
    return { side: d.side, bottom: d.bottom, hidden: d.hidden === true };
  } catch {
    return null;
  }
}

export function readDock(viewport: { width: number; height: number }): Dock {
  const stored = typeof window === "undefined" ? null : parseDock(window.localStorage.getItem(DOCK_KEY));
  const dock = stored ?? defaultDock(viewport.width);
  return { ...dock, bottom: clampBottom(dock.bottom, viewport.height) };
}

/** Which edge a release point belongs to. */
export function snapSide(clientX: number, viewportWidth: number): DockSide {
  return clientX < viewportWidth / 2 ? "left" : "right";
}

/** A press that moved less than this many pixels is a click, not a drag. */
export const DRAG_THRESHOLD = 6;

/**
 * The box the button lives in: the button at its place plus the gap to the screen edge. The box
 * never moves — only the button inside it slides — so a pointer that brought a tucked button out
 * stays inside the box while the button moves under it, instead of being left behind on the page.
 */
export const BOX_WIDTH = BTN + EDGE;
/**
 * The strip along the screen edge that brings a tucked button out: the visible tab and a small
 * margin around it. Narrow on purpose — it stands between the pointer and the page.
 */
export const HOT_ZONE = PEEK + 12;

/**
 * How far the button slides when tucked: from its place EDGE off the screen edge to a position
 * where PEEK of it is still on screen. Positive is to the right.
 */
export function tuckShift(side: DockSide): number {
  const px = BTN - PEEK + EDGE;
  return side === "right" ? px : -px;
}

/** The button's left edge inside its box, in pixels: at rest, or tucked. */
export function buttonLeftInBox(side: DockSide, tucked: boolean): number {
  const rest = side === "right" ? 0 : BOX_WIDTH - BTN;
  return rest + (tucked ? tuckShift(side) : 0);
}

export interface PanelBox {
  side: DockSide;
  /** From the window's bottom. */
  bottom: number;
  width: number;
  height: number;
}

/**
 * The chat window's box. Above the button when there is room for a usable chat; below it when
 * the button was dragged high and the room is under it; otherwise the full height of the
 * button's side, with the button beneath it.
 */
export function panelBox(dock: Dock, viewport: { width: number; height: number }): PanelBox {
  const width = Math.min(PANEL_WIDTH, viewport.width - 2 * EDGE);
  const overButton = dock.bottom + BTN + EDGE;
  const above = viewport.height - overButton - EDGE;
  if (above >= PANEL_MIN_ABOVE) return { side: dock.side, bottom: overButton, width, height: Math.min(PANEL_HEIGHT, above) };
  const below = dock.bottom - 2 * EDGE;
  if (below >= PANEL_MIN_ABOVE) return { side: dock.side, bottom: EDGE, width, height: Math.min(PANEL_HEIGHT, below) };
  return { side: dock.side, bottom: EDGE, width, height: Math.min(PANEL_HEIGHT, viewport.height - 2 * EDGE) };
}
