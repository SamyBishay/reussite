// The connector hand is shared by Settings, the quick deal and interrupted first runs.
import { guide, guiding, rememberGuide, type Move } from '../app/connectorGuide';
import { SetupCard } from './SetupCard';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { toast } from '../app/store';
import { syncOn, syncLoaded, keySaved, connector, relayBase, setupSync, connectorOn, connectorNewCode, refreshConnector, recoveryKeyText, confirmKeySaved } from '../app/sync';
import { Privacy, PairingCode, failure, type Code } from '../app/ConnectorSettings';
import { KeyView } from '../app/SyncSettings';
import { DiagnosticsButton } from '../app/Diagnostics';
import { AI_APPS, GUIDES, TROUBLE, type AiApp } from '../data/aiApps';
import { lang, t } from '../i18n';

const Back = ({ go, label }: { go: () => void; label?: string }) =>
  <button class="btn ghost" type="button" onClick={go} data-testid="ob-back">{label ?? t('back')}</button>;

/** Which AI app. `extra`: set-up's two other answers, under the three apps. */
export function AiPicker({ title, hint, onPick, back, extra }: { title: string; hint: string; onPick: (a: AiApp) => void; back?: () => void; extra?: preact.ComponentChildren }) {
  return (
    <div class="flow ob" data-testid="ob-ai">
      <h3>{title}</h3>
      <p class="hint">{hint}</p>
      <div class="ob-big">
        {AI_APPS.map(a => <button type="button" class="btn" key={a} onClick={() => onPick(a)} data-testid={'ob-app-' + a}>{GUIDES[a].name[lang.value]}</button>)}
        {extra}
      </div>
      {back && <div class="actions ob-actions"><Back go={back} /></div>}
    </div>
  );
}

async function copy(text: string, said: string) {
  try { await navigator.clipboard.writeText(text); toast(said); return true; }
  catch { toast(t('copyBlocked')); return false; }
}

/**
 * One app's screen. `baseline`: the connector's last call before this screen (0 for a space made in set-up), so that only a new
 * call counts; left out, it is read when the screen opens. `onSpaceMade`: sync was off and this screen switched it on.
 */
export function ConnectScreen({ app, baseline, back, onSpaceMade, onConnected, onSkip }: {
  app: AiApp; baseline?: number; back: () => void; onSpaceMade?: () => void | Promise<void>; onConnected: () => void; onSkip: () => void;
}) {
  const g = GUIDES[app], l = lang.value, name = g.name[l];
  const st = connector.value;
  const on = syncOn.value && !!st?.on;
  const [code, setCode] = useState<Code | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [copied, setCopied] = useState<Move | null>(null);
  const [trouble, setTrouble] = useState(false);
  const saved = guide.value?.app === app ? guide.value : null;
  const [move, setMove] = useState<Move>(saved?.move ?? 'address');
  const base = useRef<number | null>(baseline ?? saved?.baseline ?? null);
  const copyHere = async (text: string, said: string) => {
    if (await copy(text, said)) setCopied(move);
  };
  const go = (next: Move) => {
    setMove(next); setCopied(null); setTrouble(false); setErr('');
    rememberGuide({ app, move: next, baseline: base.current ?? 0 });
  };
  const leave = () => { rememberGuide(null); onConnected(); };

  const newCode = async () => {
    setBusy(true); setErr(''); setCopied(null);
    try { setCode(await connectorNewCode()); } catch (e) { setErr(failure(e)); }
    setBusy(false);
  };
  const switchOn = async () => {
    setBusy(true); setErr(''); setCopied(null);
    try {
      // Read the key has been looked for first: making a second one over a saved one would lose the first.
      if (!syncOn.value) { await setupSync(); await onSpaceMade?.(); }
      base.current = 0;
      await connectorOn();
      go('address');
    } catch (e) { setErr(failure(e)); }
    setBusy(false);
  };
  // Ask the relay now, then every few seconds while the screen is in view, and at once on coming back from the other app.
  // With sync on the state is asked even before the connector is: after a reload it is not known until the relay says.
  useEffect(() => {
    if (!syncOn.value || !syncLoaded.value) return;
    let active = true;
    const ask = () => {
      if (document.visibilityState !== 'visible') return;
      void refreshConnector().then(s => {
        if (!active || !s || base.current !== null) return;
        base.current = s.lastUsed ?? 0;
        if (s.on) rememberGuide({ app, move, baseline: base.current });
      }, () => undefined);
    };
    ask();
    const id = setInterval(ask, 4000);
    document.addEventListener('visibilitychange', ask);
    return () => { active = false; clearInterval(id); document.removeEventListener('visibilitychange', ask); };
  }, [syncOn.value, syncLoaded.value, move]);
  const connected = on && base.current !== null && !!st?.lastUsed && st.lastUsed > base.current;
  // Activation also returns a short-lived code. Request a fresh one only when the person needs it.
  useEffect(() => {
    if (!on || connected) return;
    if (move === 'code' && (!code || code.expires <= Date.now()) && !busy) void newCode();
  }, [on, move, connected]);
  useEffect(() => {
    if (!connected) return;
    const id = setTimeout(leave, 2500);
    return () => clearTimeout(id);
  }, [connected]);

  const instructions = <ol class="obsteps" data-testid="ob-link-steps">
    {g.address.map(w => <li key={w.en}>{w[l]}</li>)}
  </ol>;
  if (!relayBase()) return (
    <div class="flow ob" data-testid="ob-link">
      <h3>{t('conTitle', { app: name })}</h3>
      <p data-testid="ob-link-norelay">{t('conNoRelay')}</p>
      <div class="actions ob-actions"><Back go={back} /><button class="btn primary" type="button" onClick={onSkip} data-testid="ob-link-continue">{t('obContinue')}</button></div>
    </div>
  );

  if (connected) return (
    <div class="flow ob ob-done" data-testid="ob-link">
      <p class="ob-connected" role="status" data-testid="ob-connected">{t('conConnected')}</p>
      <div class="actions ob-actions"><Back go={back} /><button class="btn primary" type="button" onClick={leave} data-testid="ob-link-continue">{t('obContinue')}</button></div>
    </div>
  );

  return (
    <div class="flow ob ob-connect" data-testid="ob-link">
      {!syncLoaded.value ? <p class="hint" role="status">{t('loading')}</p> : !on ? (
        <SetupCard at={1} total={4} title={t('conTitle', { app: name })}>
          <ul class="ob-first" data-testid="ob-link-first">{g.first.map(w => <li key={w.en}>{w[l]}</li>)}</ul>
          <p class="hint">{t('conWhat')}</p>
          <Privacy compact />
          <button class="btn primary" type="button" disabled={busy} onClick={() => void switchOn()} data-testid="ob-link-on">{t('conShow')}</button>
        </SetupCard>
      ) : move === 'address' ? (
        <SetupCard at={2} total={4} title={app === 'other' ? t('conOtherTitle') : t('conAddress', { app: name })}>
          <div class="ob-copy">
            <p class="urlbox mono" data-testid="ob-link-url">{st!.url || t('loading')}</p>
            <button class="btn primary" type="button" disabled={!st!.url} onClick={() => void copyHere(st!.url, t('connectorUrlCopied'))} data-testid="ob-link-copy-url">{t('conCopyUrl')}</button>
          </div>
          {g.open ? <details><summary>{t('conAddressHelp')}</summary>{instructions}</details> : instructions}
          {g.also && <details><summary>{t('conOtherSteps')}</summary><ul class="obapps" data-testid="ob-link-also">{g.also.map(a => <li key={a.id} data-testid={'conn-app-' + a.id}>{a.line[l]}</li>)}</ul></details>}
          <p class="hint">{t('conReturn')}</p>
          {g.open && <a class={copied === 'address' ? 'btn primary' : 'btn'} href={g.open} target="_blank" rel="noopener noreferrer" data-testid="ob-link-open">{t('conOpen', { app: name })}</a>}
          <button type="button" class="btn" onClick={() => go('code')} data-testid="ob-link-need-code">{t('conNeedCode')}</button>
        </SetupCard>
      ) : move === 'code' ? (
        <SetupCard at={3} total={4} title={t('conPair')}>
          <p role="status">{copied === 'code' ? t('conNext') : g.pair[l]}</p>
          <div class="ob-copy">
            <PairingCode code={code} onNew={() => void newCode()} busy={busy}
              extra={code && <button class="btn primary" type="button" onClick={() => void copyHere(code.code, t('conCodeCopied'))} data-testid="ob-link-copy-code">{t('conCopyCode')}</button>} />
          </div>
          <button type="button" class="btn" onClick={() => go('test')} data-testid="ob-link-entered">{t('conEntered')}</button>
        </SetupCard>
      ) : (
        <SetupCard at={4} total={4} title={app === 'other' ? t('conOtherTest') : t('conCheck', { app: name })}>
          {g.test && <p>{g.test[l]}</p>}
          <p class="ob-test" data-testid="ob-link-test">{t('conAsk', { say: t('conSay') })}</p>
          <button type="button" class="btn primary" onClick={() => void copyHere(t('conSay'), t('conCopiedAsk'))} data-testid="ob-link-copy-test">{t('conCopyAsk')}</button>
          <p role="status" class="hint" data-testid="ob-link-state">{t(copied === 'test' ? 'conSent' : 'conWaiting')}</p>
        </SetupCard>
      )}
      {err && <p class="err" role="alert" data-testid="ob-link-error">{err}</p>}
      {trouble && (
        <div class="ob-trouble" data-testid="ob-link-trouble">
          <p>{TROUBLE[on ? move : 'consent'][l]}</p>
          <p class="hint">{t('conDiag')}</p>
          <DiagnosticsButton ghost={false} />
        </div>
      )}
      <div class="ob-links">
        <button class="linklike" type="button" aria-expanded={trouble} onClick={() => setTrouble(!trouble)} data-testid="ob-link-trouble-open">{t('conTrouble')}</button>
        <button class="linklike" type="button" disabled={busy} onClick={onSkip} data-testid="ob-link-later">{t('conLater')}</button>
      </div>
      <div class="actions ob-actions"><Back go={() => {
        if (on && move !== 'address') go(move === 'test' ? 'code' : 'address');
        else { rememberGuide(null); back(); }
      }} label={on && move !== 'address' ? t('back') : t('conBack')} /></div>
    </div>
  );
}

/** The recovery key of a space made on the way to the connector: one tap, "I've saved it", before going on. */
export function RecoveryScreen({ onSaved, back }: { onSaved: () => void; back?: () => void }) {
  const [busy, setBusy] = useState(false);
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    title.current?.closest('.sheet')?.scrollTo(0, 0);
    title.current?.focus({ preventScroll: true });
  }, []);
  return (
    <div class="flow ob" data-testid="ob-recovery">
      <h3 tabIndex={-1} ref={title}>{t('recTitle')}</h3>
      <p class="hint">{t('recHint')}</p>
      {!syncLoaded.value ? <p class="hint" role="status">{t('loading')}</p> : <KeyView compact text={recoveryKeyText()} />}
      <div class="actions ob-actions">
        {back && <Back go={back} />}
        <button class="btn primary" type="button" disabled={busy || !syncLoaded.value} onClick={async () => { setBusy(true); await confirmKeySaved(); onSaved(); }} data-testid="ob-link-key-saved">{t('syncKeySavedBtn')}</button>
      </div>
    </div>
  );
}

/** From Settings: the app, its screen, and the key of a space made on the way. */
export function ConnectFlow({ done }: { done: () => void }) {
  const [app, setApp] = useState<AiApp | null>(() => guide.value?.app ?? null);
  const [key, setKey] = useState(false);
  useLayoutEffect(() => {
    // Stop auto-resume as soon as Finish later opens recovery, before the key is saved.
    guiding(!!app && !key);
    return () => guiding(false);
  }, [app, key]);
  const leave = () => { if (syncOn.value && !keySaved.value) setKey(true); else done(); };
  if (key) return <RecoveryScreen onSaved={done} />;
  if (!app) return <AiPicker title={t('conPickTitle')} hint={t('conPick')} onPick={setApp} back={done} />;
  return <ConnectScreen app={app} back={() => setApp(null)} onConnected={leave} onSkip={leave} />;
}
