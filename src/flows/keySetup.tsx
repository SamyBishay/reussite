// A key, step by step: where to get one, a box to paste it in, and "Test key", which saves it on this device and makes one cheap
// call. Set-up offers OpenRouter only (KEY_GUIDE, src/data/aiApps.ts); from Settings the person can choose Anthropic too.
import { useEffect, useState } from 'preact/hooks';
import { z } from 'zod';
import { ask, draftProvider, getKey, setKey } from '../ai/ask';
import { KEY_GUIDE } from '../data/aiApps';
import type { AiProvider } from '../data/settings';
import { lang, t, type Key } from '../i18n';

type Provider = Exclude<AiProvider, 'none'>;
const ANTHROPIC: [Key, Key, Key] = ['obKeyStepsAnthropic1', 'obKeyStepsAnthropic2', 'obKeyStepsAnthropic3'];
/** The errors in words that fit this screen: there is no Settings to send the person to yet. */
const PLAIN: Partial<Record<string, Key>> = { auth: 'keyErrAuth', noCredit: 'keyErrCredit', network: 'keyErrNetwork' };

export function KeyScreen({ choose, back, next, nextLabel, skip }: {
  /** Offer Anthropic's own key as well (Settings). */
  choose?: boolean; back: () => void; next: (p: Provider) => void; nextLabel: string; skip?: () => void;
}) {
  const [provider, setProvider] = useState<Provider>('openai');
  const [draft, setDraft] = useState('');
  const [saved, setSaved] = useState(false);
  const [state, setState] = useState<{ busy: boolean; ok: boolean; msg: string } | null>(null);
  const l = lang.value;
  useEffect(() => { draftProvider.value = provider; setDraft(''); setState(null); void getKey(provider).then(k => setSaved(!!k)); return () => { draftProvider.value = null; }; }, [provider]);

  const test = async (e?: Event) => {
    e?.preventDefault();
    if (!draft.trim() && !saved) return;
    setState({ busy: true, ok: false, msg: '' });
    if (draft.trim()) { await setKey(provider, draft); setSaved(true); }
    draftProvider.value = provider;
    const r = await ask('test', 'quick', 'Reply with exactly this JSON and nothing else: {"ok": true}', 'Connection test.', z.object({ ok: z.literal(true) }), { noPreview: true, maxTokens: 2000 });
    setState({ busy: false, ok: r.ok, msg: r.ok ? t('obKeyWorks') : PLAIN[r.error] ? t(PLAIN[r.error]!) : r.message });
  };

  return (
    <div class="flow ob" data-testid="ob-key">
      <h3>{t('obKeyQ')}</h3>
      <p class="hint">{t('keyWhat')}</p>
      {choose && (
        <div class="seg" role="group" aria-label={t('aiProvider')}>
          {([['openai', 'obProviderOpenrouter'], ['anthropic', 'aiAnthropic']] as const).map(([v, k]) =>
            <button type="button" style="min-height:44px" key={v} aria-pressed={provider === v} data-testid={'ob-ai-' + v} onClick={() => setProvider(v)}>{t(k)}</button>)}
        </div>
      )}
      {choose && <p class="hint" data-testid="ob-provider-hint">{t('obProviderHint')}</p>}
      <ol class="obsteps" data-testid="ob-key-steps">
        {provider === 'openai'
          ? KEY_GUIDE.steps.map(s => <li key={s.en}>{s[l]} {s.href && <a href={s.href} target="_blank" rel="noopener noreferrer" data-testid="ob-key-link">{s.link}</a>}</li>)
          : <>
            <li>{t(ANTHROPIC[0])} <a href="https://console.anthropic.com/settings/keys" target="_blank" rel="noopener noreferrer" data-testid="ob-key-link">console.anthropic.com</a></li>
            <li>{t(ANTHROPIC[1])}</li>
            <li>{t(ANTHROPIC[2])}</li>
          </>}
      </ol>
      <form class="field" onSubmit={test}>
        <span>{t('keyPaste')}</span>
        <input type="password" value={draft} placeholder={saved ? t('aiKeyReplace') : t('aiKeyPh')} aria-label={t('keyPaste')} autocomplete="off" data-testid="ai-key"
          onInput={e => { setDraft((e.target as HTMLInputElement).value); setState(null); }} />
        <button class="btn" type="submit" disabled={state?.busy || (!draft.trim() && !saved)} data-testid="ob-key-test">{state?.busy ? t('aiTesting') : t('keyTest')}</button>
      </form>
      {state && !state.busy && <p class={state.ok ? 'ob-test' : 'err'} role="status" data-testid="ob-key-test-result">{state.msg}</p>}
      <p class="hint" data-testid="ob-key-where">{t('keyWhere')}</p>
      {skip && <div class="ob-links"><button class="linklike" type="button" onClick={skip} data-testid="ob-key-later">{t('keyLater')}</button></div>}
      <div class="actions ob-actions">
        <button class="btn ghost" type="button" onClick={back} data-testid="ob-back">{t('back')}</button>
        <button class="btn primary" type="button" disabled={!state?.ok} onClick={() => next(provider)} data-testid="ob-next">{nextLabel}</button>
      </div>
    </div>
  );
}
