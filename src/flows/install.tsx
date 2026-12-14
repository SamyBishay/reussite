// Set-up's first screen: install the app before anything is written, because an iPhone's home-screen app has its own storage
// (nothing made in Safari follows it). The browser is detected (src/domain/install.ts), never asked about. Skipped when the app
// already runs installed.
import { useEffect } from 'preact/hooks';
import { toast } from '../app/store';
import { canPrompt, justInstalled, promptInstall } from '../app/install';
import { registerOnce } from '../app/UpdateBanner';
import { Mark } from '../app/Mark';
import type { InstallKind } from '../domain/install';
import { isIos } from '../domain/install';
import { lang, t, type Key } from '../i18n';

const ICON = {
  share: 'M12 15V4M8 8l4-4 4 4M6 11H5v9h14v-9h-1',
  add: 'M5 5h14v14H5zM12 9v6M9 12h6',
  dots: 'M12 5h.01M12 12h.01M12 19h.01',
  more: 'M5 12h.01M12 12h.01M19 12h.01',
  install: 'M4 5h16v11H4zM12 8v5M9.5 11 12 13.5 14.5 11M8 20h8',
  home: 'M4 11 12 4l8 7M6 10v9h12v-9',
} as const;
type Step = [keyof typeof ICON, Key];
const Steps = ({ steps }: { steps: Step[] }) => (
  <ol class="ob-pictures" data-testid="ob-install-steps">
    {steps.map(([icon, key]) => (
      <li key={key}>
        <svg viewBox="0 0 24 24" width="28" height="28" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d={ICON[icon]} /></svg>
        <span>{t(key)}</span>
      </li>
    ))}
  </ol>
);

const STEPS: Partial<Record<InstallKind, Step[]>> = {
  'ios-safari': [['share', 'insSafariShare'], ['add', 'insAdd'], ['home', 'insWebApp']],
  'ios-chrome': [['share', 'insChromeShare'], ['add', 'insAdd'], ['home', 'insConfirmAdd']],
  // TODO-VERIFY: Microsoft has no page for these steps (searched 2026-12-14); the screen says they are not confirmed.
  'ios-edge': [['more', 'insEdgeMenu'], ['share', 'insEdgeShare'], ['add', 'insAdd']],
  android: [['dots', 'insAndroidMenu'], ['add', 'insAndroidInstall']],
  chromium: [['install', 'insDesktopIcon'], ['add', 'insDesktopConfirm']],
};

export function InstallScreen({ kind, next }: { kind: InstallKind; next: () => void }) {
  // The worker serves the installed app offline; it stores the app's own files, nothing of the person's.
  useEffect(registerOnce, []);
  const ios = kind.startsWith('ios');
  const link = location.origin + location.pathname;
  const copy = () => navigator.clipboard?.writeText(link).then(() => toast(t('insLinkCopied')), () => toast(t('copyBlocked')));
  const elsewhere = kind === 'inapp' || kind === 'ios-other';
  const prompt = canPrompt.value && (kind === 'android' || kind === 'chromium');
  const desktop = kind === 'desktop';
  const onIosDevice = isIos({ ua: navigator.userAgent, touchPoints: navigator.maxTouchPoints ?? 0, standalone: false });

  return (
    <div class="flow ob ob-install" data-testid="ob-install" data-kind={kind}>
      <div class="seg small ob-lang" role="group" aria-label={t('language')}>
        {([['en', 'English'], ['fr', 'Français']] as const).map(([l, name]) => (
          <button type="button" lang={l} key={l} aria-pressed={lang.value === l} data-testid={'ob-lang-' + l} onClick={() => { lang.value = l; }}>{name}</button>
        ))}
      </div>
      <Mark size={72} class="ob-mark" />
      <p class="ob-pitch">{t('insWhat')}</p>
      <div class="ob-links"><a class="linklike" href={lang.value === 'fr' ? '/hello/fr/' : '/hello/'} target="_blank" rel="noopener noreferrer" data-testid="ob-more">{t('obMore')}</a></div>
      {justInstalled.value ? (
        <>
          <h3>{t('insDone')}</h3>
          <p data-testid="ob-install-done">{t('insOpenFrom')}</p>
        </>
      ) : elsewhere ? (
        <>
          <h3 data-testid="ob-install-open">{t(onIosDevice ? 'insUseSafari' : 'insUseChrome')}</h3>
          <p>{t(kind === 'inapp' ? 'insInApp' : 'insNotHere')}</p>
          <p class="urlbox mono" data-testid="ob-install-link">{link}</p>
          <div class="actions ob-actions"><button class="btn primary" type="button" onClick={() => void copy()} data-testid="ob-install-copy">{t('insCopyLink')}</button></div>
        </>
      ) : desktop ? (
        <>
          <h3>{t('insBookmark')}</h3>
          <p>{t('insBookmarkHow')}</p>
          <div class="actions ob-actions"><button class="btn primary" type="button" onClick={next} data-testid="ob-next">{t('obContinue')}</button></div>
        </>
      ) : (
        <>
          <h3>{t(kind === 'chromium' ? 'insTitleComputer' : 'insTitle')}</h3>
          {prompt
            ? <div class="actions ob-actions"><button class="btn primary" type="button" onClick={() => void promptInstall()} data-testid="ob-install-button">{t('insButton')}</button></div>
            : <Steps steps={STEPS[kind] ?? []} />}
          {kind === 'ios-edge' && <p class="hint" data-testid="ob-install-unsure">{t('insEdgeUnsure')}</p>}
          <p class="hint">{t('insOpenFrom')}</p>
        </>
      )}
      {!desktop && (
        <div class="ob-links">
          <button class="linklike" type="button" onClick={next} data-testid="ob-install-skip">{t('insSkip')}</button>
          {onIosDevice && <p class="hint" data-testid="ob-install-ioswarn">{t('insSkipIos')}</p>}
        </div>
      )}
      <p class="hint ob-notherapy" data-testid="ob-not-therapy">{t('notTherapy')}</p>
    </div>
  );
}
