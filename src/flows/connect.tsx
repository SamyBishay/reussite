// Connect an AI app (set-up's third and fourth screens, and the same screens from Settings → How Réussite understands you):
// which app, then one screen with the address, the pairing code and that app's steps (src/data/aiApps.ts), which waits for the
// app's first real call to the relay. Sync is made first when it is off (the connector reads the synced deck), after the privacy
// cost has been said and on a tap; a space made here shows its recovery key before the person goes on (DECISIONS.md 2026-11-11).
import { useEffect, useRef, useState } from 'preact/hooks';
import { toast } from '../app/store';
import { syncOn, syncLoaded, connector, relayBase, setupSync, connectorOn, connectorNewCode, refreshConnector, recoveryKeyText, confirmKeySaved } from '../app/sync';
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

const copy = (text: string, said: string) => navigator.clipboard?.writeText(text).then(() => toast(said), () => toast(t('copyBlocked')));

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
  const [trouble, setTrouble] = useState(false);
  const base = useRef<number | null>(baseline ?? null);

  const newCode = async () => {
    setBusy(true); setErr('');
    try { setCode(await connectorNewCode()); } catch (e) { setErr(failure(e)); }
    setBusy(false);
  };
  const switchOn = async () => {
    setBusy(true); setErr('');
    try {
      // Read the key has been looked for first: making a second one over a saved one would lose the first.
      if (!syncOn.value) { await setupSync(); await onSpaceMade?.(); }
      setCode(await connectorOn());
    } catch (e) { setErr(failure(e)); }
    setBusy(false);
  };
  // Ask the relay now, then every few seconds while the screen is in view, and at once on coming back from the other app.
  // With sync on the state is asked even before the connector is: after a reload it is not known until the relay says.
  useEffect(() => {
    if (!syncOn.value || !syncLoaded.value) return;
    const ask = () => { if (document.visibilityState === 'visible') void refreshConnector().then(s => { if (s && base.current === null) base.current = s.lastUsed ?? 0; }, () => undefined); };
    ask();
    const id = setInterval(ask, 4000);
    document.addEventListener('visibilitychange', ask);
    return () => { clearInterval(id); document.removeEventListener('visibilitychange', ask); };
  }, [syncOn.value, syncLoaded.value]);
  // Already on when the screen opens (it was left and come back to): a fresh code, since a code is shown once and never kept.
  useEffect(() => { if (on && !code && !busy) void newCode(); }, [on]);

  const connected = base.current !== null && !!st?.lastUsed && st.lastUsed > base.current;
  useEffect(() => {
    if (!connected) return;
    const id = setTimeout(onConnected, 2500);
    return () => clearTimeout(id);
  }, [connected]);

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
      <p>{t('conAsk', { say: t('conSay') })}</p>
      <div class="actions ob-actions"><Back go={back} /><button class="btn primary" type="button" onClick={onConnected} data-testid="ob-link-continue">{t('obContinue')}</button></div>
    </div>
  );

  return (
    <div class="flow ob ob-connect" data-testid="ob-link">
      <h3>{t('conTitle', { app: name })}</h3>
      <p class="hint">{t('conWhat')}</p>
      <ul class="ob-first" data-testid="ob-link-first">{g.first.map(w => <li key={w.en}>{w[l]}</li>)}</ul>
      {!syncLoaded.value ? <p class="hint" role="status">{t('loading')}</p> : !on ? (
        <>
          <Privacy />
          <div class="actions ob-actions"><button class="btn primary" type="button" disabled={busy} onClick={() => void switchOn()} data-testid="ob-link-on">{t('conShow')}</button></div>
        </>
      ) : (
        <>
          <div class="ob-copy">
            <span class="ob-copy-label">{t('connectorUrlLabel')}</span>
            <p class="urlbox mono" data-testid="ob-link-url">{st!.url}</p>
            <button class="btn" type="button" disabled={!st!.url} onClick={() => void copy(st!.url, t('connectorUrlCopied'))} data-testid="ob-link-copy-url">{t('conCopyUrl')}</button>
          </div>
          <div class="ob-copy">
            <PairingCode code={code} onNew={() => void newCode()} busy={busy}
              extra={code && <button class="btn" type="button" onClick={() => void copy(code.code, t('conCodeCopied'))} data-testid="ob-link-copy-code">{t('conCopyCode')}</button>} />
          </div>
          <ol class="obsteps" data-testid="ob-link-steps">
            {g.steps.map(w => <li key={w.en}>{w[l]}</li>)}
          </ol>
          {g.also && <ul class="obapps" data-testid="ob-link-also">{g.also.map(a => <li key={a.id} data-testid={'conn-app-' + a.id}>{a.line[l]}</li>)}</ul>}
          <p class="ob-test" data-testid="ob-link-test">{t('conAsk', { say: t('conSay') })}</p>
          <p role="status" class="hint" data-testid="ob-link-state">{t('conWaiting')}</p>
        </>
      )}
      {err && <p class="err" role="alert" data-testid="ob-link-error">{err}</p>}
      {trouble && (
        <div class="ob-trouble" data-testid="ob-link-trouble">
          <ul class="obapps">{TROUBLE.map(w => <li key={w.en}>{w[l]}</li>)}</ul>
          <p class="hint">{t('conDiag')}</p>
          <DiagnosticsButton ghost={false} />
        </div>
      )}
      <div class="ob-links">
        <button class="linklike" type="button" aria-expanded={trouble} onClick={() => setTrouble(!trouble)} data-testid="ob-link-trouble-open">{t('conTrouble')}</button>
        <button class="linklike" type="button" onClick={onSkip} data-testid="ob-link-later">{t('conLater')}</button>
      </div>
      <div class="actions ob-actions"><Back go={back} label={t('conBack')} /></div>
    </div>
  );
}

/** The recovery key of a space made on the way to the connector: one tap, "I've saved it", before going on. */
export function RecoveryScreen({ onSaved, back }: { onSaved: () => void; back?: () => void }) {
  const [busy, setBusy] = useState(false);
  return (
    <div class="flow ob" data-testid="ob-recovery">
      <h3>{t('recTitle')}</h3>
      <p class="hint">{t('recHint')}</p>
      {!syncLoaded.value ? <p class="hint" role="status">{t('loading')}</p> : <KeyView text={recoveryKeyText()} />}
      <div class="actions ob-actions">
        {back && <Back go={back} />}
        <button class="btn primary" type="button" disabled={busy || !syncLoaded.value} onClick={async () => { setBusy(true); await confirmKeySaved(); onSaved(); }} data-testid="ob-link-key-saved">{t('syncKeySavedBtn')}</button>
      </div>
    </div>
  );
}

/** From Settings: the app, its screen, and the key of a space made on the way. */
export function ConnectFlow({ done }: { done: () => void }) {
  const [app, setApp] = useState<AiApp | null>(null);
  const [key, setKey] = useState(false);
  const made = useRef(false);
  const leave = () => { if (made.current) setKey(true); else done(); };
  if (key) return <RecoveryScreen onSaved={done} />;
  if (!app) return <AiPicker title={t('conPickTitle')} hint={t('conWhat')} onPick={setApp} back={done} />;
  return <ConnectScreen app={app} back={() => setApp(null)} onSpaceMade={() => { made.current = true; }} onConnected={leave} onSkip={leave} />;
}
