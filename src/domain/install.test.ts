import { describe, expect, it } from 'vitest';
import { installKind, type InstallKind } from './install';

const IOS = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) ';
const ANDROID = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) ';
const CASES: [string, string, InstallKind, number?][] = [
  ['iPhone Safari', IOS + 'Version/18.0 Mobile/15E148 Safari/604.1', 'ios-safari'],
  ['iPad Safari, which says it is a Mac', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15', 'ios-safari', 5],
  ['Safari on a Mac', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15', 'desktop'],
  ['Chrome on iPhone', IOS + 'CriOS/129.0 Mobile/15E148 Safari/604.1', 'ios-chrome'],
  ['Edge on iPhone', IOS + 'EdgiOS/129.0 Version/18.0 Mobile/15E148 Safari/604.1', 'ios-edge'],
  ['Firefox on iPhone', IOS + 'FxiOS/131.0 Mobile/15E148 Safari/605.1.15', 'ios-other'],
  ['Instagram on iPhone', IOS + 'Mobile/15E148 Instagram 340.0.0.22.109', 'inapp'],
  ['Messenger on iPhone', IOS + 'Mobile/15E148 [FBAN/MessengerForiOS;FBAV/470.0]', 'inapp'],
  ['an unnamed web view on iPhone', IOS + 'Mobile/15E148', 'inapp'],
  ['Chrome on Android', ANDROID + 'Chrome/129.0 Mobile Safari/537.36', 'android'],
  ['Firefox on Android', 'Mozilla/5.0 (Android 14; Mobile; rv:131.0) Gecko/131.0 Firefox/131.0', 'android'],
  ['a web view on Android', 'Mozilla/5.0 (Linux; Android 14; Pixel 8; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/129.0 Mobile Safari/537.36', 'inapp'],
  ['Facebook on Android', ANDROID + 'Chrome/129.0 Mobile Safari/537.36 [FB_IAB/FB4A;FBAV/470.0]', 'inapp'],
  ['Chrome on a computer', 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/129.0 Safari/537.36', 'chromium'],
  ['Edge on a computer', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/129.0 Safari/537.36 Edg/129.0', 'chromium'],
  ['Firefox on a computer', 'Mozilla/5.0 (X11; Linux x86_64; rv:131.0) Gecko/20100101 Firefox/131.0', 'desktop'],
];

describe('how this browser can install the app', () => {
  for (const [name, ua, kind, touch] of CASES) it(name, () => expect(installKind({ ua, standalone: false, touchPoints: touch ?? 0 })).toBe(kind));
  it('running as an app, whatever the browser, asks nothing', () => {
    for (const [, ua] of CASES) expect(installKind({ ua, standalone: true, touchPoints: 0 })).toBe('installed');
  });
});
