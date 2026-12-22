// Install, then start a new deck or recover one. Keep the AI branches for saved progress from before the change.
import { useEffect, useState } from 'preact/hooks';
import { settings, saveSettings } from '../app/store';
import { applyTheme } from '../app/theme';
import { go as show } from '../app/nav';
import { deleteEverywhere } from '../app/sync';
import { finishedOnboarding, progress, saveProgress, showSuitsLine, type Progress, type Step } from '../app/onboarding';
import { JoinPanel } from '../app/SyncSettings';
import { installKindNow } from '../app/install';
import { SetupCard, SetupLanguage, Welcome } from './SetupCard';
import { InstallScreen } from './install';
import { AiPicker, ConnectScreen, RecoveryScreen } from './connect';
import { KeyScreen } from './keySetup';
import { DEFAULT_SETTINGS, NEW_USER_START, NEW_USER_SUITS } from '../data/settings';
import { lang, t } from '../i18n';

type How = 'none' | 'key' | 'connect' | 'paired';

export function Onboarding() {
  const [kind] = useState(installKindNow);
  const [busy, setBusy] = useState(false);
  const installs = kind !== 'installed';
  const p = progress.value;
  const [intro, setIntro] = useState(!p && installs);
  const step: Step | 'install' = p?.step ?? (installs ? 'install' : 'who');

  // The language: as it was chosen, else the phone's.
  useEffect(() => { if (p) lang.value = p.lang; else if (/^fr\b/i.test(navigator.language ?? '')) lang.value = 'fr'; }, []);
  const language = lang.value; // read while rendering, so that the install screen's switch re-runs the effect
  useEffect(() => { applyTheme({ ...settings.value, language }); });

  const go = (to: Step, patch: Partial<Progress> = {}) => {
    const base = progress.value ?? { step: to, since: new Date().toISOString(), lang: lang.value };
    void saveProgress({ ...base, ...patch, step: to, lang: lang.value });
    window.scrollTo({ top: 0 });
  };
  /**
   * Another way than the connector after all: the space made for it is deleted (the relay drops its copy and the connector's key).
   * If the relay can't be reached it stays, with its key, for Settings to delete: nothing is forgotten that is still up there.
   */
  const dropSpace = async () => {
    if (!progress.value?.space) return;
    try { await deleteEverywhere(); await saveProgress({ ...progress.value!, space: false }); } catch { /* offline */ }
  };
  /** Apply what was not asked about (the four suits, the small start, the language) unless another device is the source of truth, and go Home. */
  const finish = async (how: How) => {
    if (busy) return;
    setBusy(true);
    if (how !== 'paired') {
      const untouched = JSON.stringify(settings.value.suits) === JSON.stringify(DEFAULT_SETTINGS.suits);
      await saveSettings({
        ...(untouched ? { suits: NEW_USER_SUITS } : {}), ...NEW_USER_START,
        // A new install starts small (src/domain/start.ts), from when set-up began.
        simpleSince: progress.value?.since ?? new Date().toISOString(), language: lang.value,
        ...(how === 'key' ? { aiProvider: 'openai' as const } : {}),
      }, 'onboarding');
      await showSuitsLine();
    }
    await finishedOnboarding('done', { connector: how === 'connect' });
    show('home');
  };
  /** After the connector: a space made for it shows its recovery key first. */
  const connected = () => { if (progress.value?.space) go('recovery'); else void finish('connect'); };

  if (step === 'install') return <>
    <InstallScreen kind={kind} intro={intro} next={() => go('who')} />
    {intro && <Welcome bookmark={kind === 'desktop'} done={() => setIntro(false)} />}
  </>;

  if (step === 'who') return (
    <div class="flow ob" data-testid="ob-who">
      <SetupLanguage />
      <SetupCard at={2} total={2} title={t('obDeck')}>
        <p>{t('obFirstLine')}</p>
        <div class="ob-big">
          <button type="button" class="btn primary" disabled={busy} onClick={() => void dropSpace().then(() => finish('none'))} data-testid="ob-new">{t('obNew')}</button>
          <button type="button" class="btn" disabled={busy} onClick={() => void dropSpace().then(() => go('restore'))} data-testid="ob-returning">{t('obReturning')}</button>
        </div>
      </SetupCard>
      {installs && <div class="actions ob-actions"><button class="btn ghost" type="button" onClick={() => void dropSpace().then(() => saveProgress(null))} data-testid="ob-back">{t('back')}</button></div>}
    </div>
  );

  if (step === 'restore') return (
    <div class="flow ob" data-testid="ob-pair">
      <SetupCard at={2} total={2} title={t('obRecover')}>
        <p class="hint" data-testid="ob-restore-hint">{t('restoreHint')}</p>
        <JoinPanel compact onJoined={() => void finish('paired')} />
      </SetupCard>
      <div class="actions ob-actions"><button class="btn ghost" type="button" onClick={() => go('who')} data-testid="ob-back">{t('back')}</button></div>
    </div>
  );

  if (step === 'connect' && p?.app) return (
    <ConnectScreen key={p.app} app={p.app} baseline={p.space ? 0 : undefined} back={() => go('ai')}
      onSpaceMade={() => saveProgress({ ...progress.value!, space: true })} onConnected={connected} onSkip={connected} />
  );

  if (step === 'recovery') return <RecoveryScreen onSaved={() => void finish('connect')} back={() => go('connect')} />;

  if (step === 'key') return <KeyScreen back={() => go('ai')} next={() => void dropSpace().then(() => finish('key'))} nextLabel={t('obContinue')} skip={() => void dropSpace().then(() => finish('none'))} />;

  return (
    <AiPicker title={t('obAiQ')} hint={t('obAiHint')} onPick={app => go('connect', { app })} back={() => go('who')}
      extra={<>
        <button type="button" class="btn" onClick={() => go('key')} data-testid="ob-app-key">{t('obAiKey')}</button>
        <p class="hint ob-under">{t('obAiKeyHint')}</p>
        <button type="button" class="btn" disabled={busy} onClick={() => void dropSpace().then(() => finish('none'))} data-testid="ob-app-none">{t('obAiNone')}</button>
      </>} />
  );
}
