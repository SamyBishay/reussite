import { describe, it, expect } from 'vitest';
import { HOUR_PX, HOUR_PX_DEFAULT, readHourPx, zoomStep, wheelZoom, pinchZoom } from './calZoom';

describe('the hour grid zoom', () => {
  it('reads a stored level and falls back to the default', () => {
    expect(readHourPx('144')).toBe(144);
    for (const raw of [null, '', '100', 'x']) expect(readHourPx(raw)).toBe(HOUR_PX_DEFAULT);
  });
  it('steps one level and stops at the ends', () => {
    expect(zoomStep(96, 1)).toBe(144);
    expect(zoomStep(96, -1)).toBe(72);
    expect(zoomStep(HOUR_PX[0], -1)).toBe(48);
    expect(zoomStep(192, 1)).toBe(192);
  });
  it('makes a wheel notch one step and adds up a trackpad pinch', () => {
    expect(wheelZoom(0, -120, 0)).toEqual({ built: 0, step: 1 });
    expect(wheelZoom(0, 3, 1)).toEqual({ built: 0, step: -1 });
    expect(wheelZoom(0, -15, 0)).toEqual({ built: -15, step: 0 });
    expect(wheelZoom(-30, -15, 0)).toEqual({ built: 0, step: 1 });
  });
  it('steps when two fingers move far enough', () => {
    expect(pinchZoom(100, 110)).toBe(0);
    expect(pinchZoom(100, 130)).toBe(1);
    expect(pinchZoom(100, 75)).toBe(-1);
    expect(pinchZoom(0, 75)).toBe(0);
  });
});
