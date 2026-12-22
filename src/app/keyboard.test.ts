import { describe, it, expect } from 'vitest';
import { keyboardAt, safeKeyboard, turnedHeight } from './keyboard';

describe('keyboardAt: where the keyboard is, in each way a browser says it', () => {
  it('only the visible part gets shorter (a Safari tab, Chrome on Android)', () => {
    expect(keyboardAt({ rest: 844, layout: 844, top: 0, visible: 448 }, 300)).toEqual({ seen: true, height: 396, lift: 396 });
  });
  it('the page gets shorter with it (a home-screen app): the bottom is already on the keyboard', () => {
    expect(keyboardAt({ rest: 874, layout: 471, top: 0, visible: 471 }, 300)).toEqual({ seen: true, height: 403, lift: 0 });
  });
  it('iOS has moved the page up to show the field: only what is still covered counts', () => {
    expect(keyboardAt({ rest: 844, layout: 844, top: 100, visible: 448 }, 300)).toEqual({ seen: true, height: 396, lift: 296 });
  });
  it('nothing said yet: the expected height stands in, less what the page has already lost', () => {
    expect(keyboardAt({ rest: 844, layout: 844, top: 0, visible: 844 }, 396)).toEqual({ seen: false, height: 0, lift: 396 });
    expect(keyboardAt({ rest: 844, layout: 785, top: 0, visible: 785 }, 396)).toEqual({ seen: false, height: 59, lift: 337 });
  });
});

describe('safeKeyboard: a height no keyboard reaches', () => {
  it('is above the keyboards that were measured, and leaves room for the box', () => {
    expect(safeKeyboard(844, 390)).toBeGreaterThanOrEqual(396);
    expect(safeKeyboard(874, 402)).toBeGreaterThanOrEqual(403);
    expect(safeKeyboard(568, 320)).toBeGreaterThanOrEqual(304);
    for (const [h, w] of [[844, 390], [568, 320], [390, 844], [320, 568]] as const) expect(h - safeKeyboard(h, w)).toBeGreaterThanOrEqual(112);
  });
});

it('turnedHeight: the height of a phone turned with the keyboard open, whichever way the screen gives its sides', () => {
  expect(turnedHeight(844, 390, 844)).toBe(390);
  expect(turnedHeight(390, 844, 390)).toBe(844);
});
