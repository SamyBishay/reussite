// How tall an hour is on the Calendar's hour grid (Day and Week views): a few fixed levels, and how a wheel or pinch gesture
// moves between them. Pure: CalendarGrid.tsx draws it, src/app/nav.ts remembers it on the device.

/** Pixels an hour takes, shortest first. A quarter of an hour is 12 px at the first and 48 px at the last. */
export const HOUR_PX = [48, 72, 96, 144, 192] as const;
export const HOUR_PX_DEFAULT = 96;

/** A stored level, or the default when there is none or it is not one of ours. */
export const readHourPx = (raw: string | null): number => (HOUR_PX as readonly number[]).includes(Number(raw)) ? Number(raw) : HOUR_PX_DEFAULT;

/** One level taller (`n` = 1) or shorter (-1), stopping at the ends. */
export function zoomStep(px: number, n: 1 | -1): number {
  const i = HOUR_PX.indexOf(readHourPx(String(px)) as (typeof HOUR_PX)[number]);
  return HOUR_PX[Math.max(0, Math.min(HOUR_PX.length - 1, i + n))]!;
}

/** Wheel travel (px) that makes one step: a mouse notch is more than this, a trackpad pinch adds up to it. */
export const WHEEL_STEP = 40;
/** Add a Ctrl+wheel event to what has built up: a step once it is enough (scrolling up or pinching apart makes hours taller). */
export function wheelZoom(built: number, deltaY: number, deltaMode: number): { built: number; step: 1 | -1 | 0 } {
  const sum = built + deltaY * (deltaMode === 1 ? 40 : deltaMode === 2 ? 400 : 1);
  return Math.abs(sum) >= WHEEL_STEP ? { built: 0, step: sum < 0 ? 1 : -1 } : { built: sum, step: 0 };
}

/** How much two fingers move apart (or together) before the level changes. */
export const PINCH_STEP = 1.25;
export function pinchZoom(from: number, now: number): 1 | -1 | 0 {
  if (!from || !now) return 0;
  return now / from >= PINCH_STEP ? 1 : from / now >= PINCH_STEP ? -1 : 0;
}
