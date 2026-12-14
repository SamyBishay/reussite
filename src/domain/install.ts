// How this browser can put the app on the device, read from what the browser says about itself. Pure: the app passes the facts
// (src/app/install.ts), the first screen of set-up (src/flows/install.tsx) picks its words from the answer.
//
// An iPhone's home-screen app does not share storage with Safari, so set-up asks to install before anything is written.

export type InstallKind =
  | 'installed' // already running as an app: nothing to ask
  | 'inapp' // a browser inside another app (a message, a social network): it cannot install
  | 'ios-safari' | 'ios-chrome' | 'ios-edge' | 'ios-other'
  | 'android' | 'chromium' // Chrome and its relatives: an Install button when the browser offers one, else the steps
  | 'desktop'; // a computer browser that cannot install: bookmark

export interface InstallEnv {
  ua: string;
  /** `display-mode: standalone` (or minimal-ui, fullscreen), or `navigator.standalone` on iOS. */
  standalone: boolean;
  /** `navigator.maxTouchPoints`: an iPad says it is a Mac, but a Mac has no touch. */
  touchPoints: number;
}

/** Browsers inside other apps. WhatsApp and Telegram often open the phone's own browser instead, which then looks like it. */
const IN_APP = /FBAN|FBAV|FB_IAB|Instagram|Messenger|\bLine\/|MicroMessenger|Snapchat|TikTok|musical_ly|BytedanceWebview|Twitter|LinkedInApp|Pinterest|WhatsApp|GSA\//;

export const isIos = (e: InstallEnv): boolean => /iPhone|iPad|iPod/.test(e.ua) || (/Macintosh/.test(e.ua) && e.touchPoints > 1);
export const isAndroid = (e: InstallEnv): boolean => /Android/.test(e.ua);

export function installKind(e: InstallEnv): InstallKind {
  if (e.standalone) return 'installed';
  if (IN_APP.test(e.ua)) return 'inapp';
  if (isIos(e)) {
    if (/CriOS/.test(e.ua)) return 'ios-chrome';
    if (/EdgiOS/.test(e.ua)) return 'ios-edge';
    if (/FxiOS|OPiOS|OPT\/|DuckDuckGo/.test(e.ua)) return 'ios-other';
    // A web view inside an app leaves out the "Safari/" that Safari itself says.
    return /Safari\//.test(e.ua) ? 'ios-safari' : 'inapp';
  }
  if (isAndroid(e)) return /; wv\)/.test(e.ua) ? 'inapp' : 'android';
  return /Chrome\/|Chromium\/|Edg\//.test(e.ua) ? 'chromium' : 'desktop';
}
