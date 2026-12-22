import { describe, it, expect } from 'vitest';
import { isIosApp, wantsFloor } from './ios';

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
const IPAD = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15';
const ANDROID = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Mobile Safari/537.36';

describe('the iPhone home-screen app', () => {
  it('is navigator.standalone on an iPhone', () => {
    expect(isIosApp({ standalone: true, userAgent: IPHONE })).toBe(true);
  });
  it('is the standalone display mode with an iPhone and iOS-only WebKit', () => {
    expect(isIosApp({ displayStandalone: true, touchCallout: true, userAgent: IPHONE })).toBe(true);
    expect(isIosApp({ displayStandalone: true, touchCallout: false, userAgent: IPHONE })).toBe(false);
  });
  it('is not Safari in a tab, an installed Android app or an iPad', () => {
    expect(isIosApp({ standalone: false, userAgent: IPHONE })).toBe(false);
    expect(isIosApp({ standalone: undefined, displayStandalone: false, touchCallout: true, userAgent: IPHONE })).toBe(false);
    expect(isIosApp({ displayStandalone: true, touchCallout: false, userAgent: ANDROID })).toBe(false);
    expect(isIosApp({ standalone: true, userAgent: IPAD })).toBe(false);
  });
});

describe('the 86px floor', () => {
  const at = (inset: number, gap: number, portrait = true) => wantsFloor(true, { inset, gap, portrait });
  it('is never used when the page starts below the status bar: shorter than the screen by the bar, inset 0', () => {
    // iPhone 13 (47), 15 Pro (59), 17 Pro (62), an older phone (20): the owner's report of 2026-12-22 was the first of these.
    for (const bar of [20, 47, 54, 59, 62]) expect(at(0, bar)).toBe(false);
  });
  it('is not used where the inset is reported, whatever the page\'s height', () => {
    expect(at(47, 0)).toBe(false);
    expect(at(62, 62)).toBe(false);
  });
  it('is for a page as tall as the screen that reads 0', () => {
    expect(at(0, 0)).toBe(true);
    expect(at(0.2, 1)).toBe(true);
  });
  it('says nothing in landscape or when the gap is too big to be the bar', () => {
    expect(at(0, 0, false)).toBeNull();
    expect(at(0, 340)).toBeNull();
  });
  it('is never used off the iPhone app', () => {
    expect(wantsFloor(false, { inset: 0, gap: 0, portrait: true })).toBe(false);
  });
});
