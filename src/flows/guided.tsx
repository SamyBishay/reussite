import { useEffect, useState } from 'preact/hooks';
import { saveSettings, toast } from '../app/store';
import { closeSheet } from '../app/sheet';
import { draftProvider } from '../ai/ask';
import { ConnectFlow } from './connect';
import { KeyScreen } from './keySetup';
import { SetupChat } from './setupChat';
import { lang, t } from '../i18n';
import type { Entry, Provider } from './guidedAi';

/** The key, then the conversation; the provider is saved once what the AI proposed is accepted. */
function GuidedKey() {
  const [provider, setProvider] = useState<Provider | null>(null);
  useEffect(() => { if (!provider) return; draftProvider.value = provider; return () => { draftProvider.value = null; }; }, [provider]);
  if (!provider) return <KeyScreen choose back={closeSheet} next={setProvider} nextLabel={t('obStartTalking')} />;
  return <SetupChat back={() => setProvider(null)} reviewed={async n => {
    if (n <= 0) return;
    await saveSettings({ language: lang.value, aiProvider: provider }, 'onboarding');
    toast(t('obAiDone'));
    closeSheet();
  }} />;
}

export const Guided = ({ entry }: { entry: Entry }) => (entry === 'key' ? <GuidedKey /> : <ConnectFlow done={closeSheet} />);
