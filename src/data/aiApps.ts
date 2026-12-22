// How to add Réussite's connector in each AI app, and how to get a key: the words of the vendors' own pages, in one file so they can be
// fixed without touching any screen (src/flows/connect.tsx, src/flows/keySetup.tsx read it). Both languages live here, side by side.
//
// Rules for editing it:
// - `checked` is the day the vendor's page was last read. Move it only after reading the page again.
// - Say only what the page says. What could not be confirmed goes in `verify`, as a line starting with TODO-VERIFY (not shown in the app),
//   and the step on screen says plainly that it is not confirmed.
// - No app is favoured: the order is alphabetical, then "another app".

export interface Words { en: string; fr: string }
/** The apps offered in set-up and in Settings. */
export type AiApp = 'chatgpt' | 'claude' | 'other';
export const AI_APPS: AiApp[] = ['chatgpt', 'claude', 'other'];

export interface Guide {
  name: Words;
  checked: string;
  sources: string[];
  /** Said before the steps: who cannot do this, and where it must be done. */
  first: Words[];
  address: Words[];
  pair: Words;
  test?: Words;
  open?: string;
  /** Other named apps, under "another app": one line each. */
  also?: { id: string; checked: string; line: Words }[];
  verify: string[];
}

export const GUIDES: Record<AiApp, Guide> = {
  chatgpt: {
    name: { en: 'ChatGPT', fr: 'ChatGPT' },
    checked: '2026-12-14',
    sources: ['https://help.openai.com/en/articles/12584461-developer-mode-apps-and-full-mcp-connectors-in-chatgpt-beta', 'https://developers.openai.com/api/docs/guides/developer-mode'],
    first: [
      { en: 'Use chatgpt.com, not the phone app.', fr: 'Ouvrez chatgpt.com dans un navigateur.' },
      { en: 'Business, Enterprise or Edu accounts only.', fr: 'Comptes Business, Enterprise ou Edu uniquement.' },
    ],
    open: 'https://chatgpt.com/plugins',
    address: [
      { en: 'Open chatgpt.com/plugins.', fr: 'Ouvrez chatgpt.com/plugins.' },
      { en: 'Tap +, then Add custom MCP server.', fr: 'Touchez +, puis Add custom MCP server.' },
      { en: 'Name it Réussite. Put the address in Server URL. Choose OAuth.', fr: 'Nommez-le Réussite. Mettez l’adresse dans Server URL. Choisissez OAuth.' },
      { en: 'Tick I understand and want to continue, then Create as a plugin.', fr: 'Cochez I understand and want to continue, puis Create as a plugin.' },
    ],
    pair: { en: 'A Réussite page asks for a code. Type the pairing code.', fr: 'Une page Réussite demande un code. Tapez le code d’appairage.' },
    test: { en: 'Install the plugin. In a new chat, type @ and pick Réussite.', fr: 'Installez le plugin. Dans une nouvelle discussion, tapez @ et choisissez Réussite.' },
    verify: [
      'TODO-VERIFY: the labels of the sign-in (OAuth) screens, and whether a connector added on the web can be used in the phone app (the page says only that adding one is web only).',
    ],
  },
  claude: {
    name: { en: 'Claude', fr: 'Claude' },
    checked: '2026-12-14',
    sources: ['https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp', 'https://support.claude.com/en/articles/11176164-use-connectors-to-extend-claude-s-capabilities'],
    first: [
      { en: 'Set up on claude.ai or desktop, not in the phone app.', fr: 'Ouvrez claude.ai dans un navigateur ou sur ordinateur.' },
      { en: 'Free allows one custom connector. On Team or Enterprise, an owner adds it first.', fr: 'Free permet un connecteur personnalisé. En Team ou Enterprise, un propriétaire l’ajoute d’abord.' },
    ],
    open: 'https://claude.ai/customize/connectors',
    address: [
      { en: 'Open Customize, then Connectors.', fr: 'Ouvrez Customize, puis Connectors.' },
      { en: 'Choose Add, then Custom → Web or Add custom connector.', fr: 'Choisissez Add, puis Custom → Web ou Add custom connector.' },
      { en: 'Put in the address. Tap Continue. Keep the sign-in it suggests, then tap Add.', fr: 'Saisissez l’adresse. Touchez Continue. Gardez la connexion proposée, puis touchez Add.' },
    ],
    pair: { en: 'A Réussite page asks for a code. Type the pairing code.', fr: 'Une page Réussite demande un code. Tapez le code d’appairage.' },
    test: { en: 'In a chat, tap +, then Connectors, and switch Réussite on.', fr: 'Dans une discussion, touchez +, puis Connectors, et activez Réussite.' },
    verify: [
      'TODO-VERIFY: a second help article gives Add, then Custom, then Web instead of + Add, then Add custom connector; check which the app shows.',
      'TODO-VERIFY: adding a custom connector from the iOS or Android app (the help page calls installing on mobile a beta).',
    ],
  },
  other: {
    name: { en: 'Another AI app', fr: 'Une autre appli d’IA' },
    checked: '2026-12-14',
    sources: [],
    first: [
      { en: 'The app must let you add your own connector. It may call it a custom or remote MCP server.', fr: 'L’appli doit permettre d’ajouter votre propre connecteur. Elle peut l’appeler serveur MCP personnalisé ou distant.' },
      { en: 'Look for this on a computer first.', fr: 'Cherchez d’abord sur un ordinateur.' },
    ],
    address: [
      { en: 'In the app’s settings, look for Connectors, Plugins or MCP.', fr: 'Dans les réglages de l’appli, cherchez Connectors, Plugins ou MCP.' },
      { en: 'Add a custom connector and put in the address. Choose OAuth if it asks.', fr: 'Ajoutez un connecteur personnalisé et saisissez l’adresse. Choisissez OAuth si on vous le demande.' },
    ],
    pair: { en: 'A Réussite page asks for a code. Type the pairing code.', fr: 'Une page Réussite demande un code. Tapez le code d’appairage.' },
    also: [
      { id: 'gemini', checked: '2026-12-14', line: { en: 'Gemini, on gemini.google.com: Settings, Connected Apps, Add a custom app. Personal accounts, 18 or over, United States, English, History on.', fr: 'Gemini, sur gemini.google.com : Settings, Connected Apps, Add a custom app. Comptes personnels, 18 ans ou plus, aux États-Unis, en anglais, avec History activé.' } },
      { id: 'lechat', checked: '2026-11-15', line: { en: 'Le Chat, on chat.mistral.ai: Connectors, + Add Connector, Custom MCP Connector. On a team plan, an administrator adds it.', fr: 'Le Chat, sur chat.mistral.ai : Connectors, + Add Connector, Custom MCP Connector. En équipe, c’est un administrateur qui l’ajoute.' } },
    ],
    verify: [
      'TODO-VERIFY: these three steps are general wording, not any one vendor’s; no single page backs them.',
      'TODO-VERIFY: Le Chat was last read on 2026-11-15; on 2026-12-14 Mistral’s help article was gone (404) and its docs page did not load.',
    ],
  },
};

// Only the check that fits the card in front of the person.
export const TROUBLE = {
  consent: { en: 'No “custom connector” in your app? Your account may not have it. Use another choice.', fr: 'Pas de « connecteur personnalisé » dans votre appli ? Votre compte ne l’a peut-être pas. Choisissez une autre option.' },
  code: { en: 'Code refused? Tap New code and type the new one.', fr: 'Code refusé ? Touchez Nouveau code et tapez le nouveau.' },
  address: { en: 'Check the whole address is there, ending in /mcp.', fr: 'Vérifiez que l’adresse est entière et finit par /mcp.' },
  test: { en: 'Added it but nothing happens? In a new chat, switch Réussite on and ask the test question.', fr: 'Ajouté, mais rien ne se passe ? Dans une nouvelle discussion, activez Réussite et posez la question test.' },
};

// ---------- an API key (OpenRouter) ----------
export const KEY_GUIDE = {
  checked: '2026-12-14',
  sources: ['https://openrouter.ai/docs/faq', 'https://openrouter.ai/docs/api/reference/authentication'],
  steps: [
    { href: 'https://openrouter.ai/settings/credits', link: 'openrouter.ai', en: 'Make an account and add a few dollars of credit (there is a small fee):', fr: 'Créez un compte et ajoutez quelques dollars de crédit (des frais s’ajoutent) :' },
    { href: 'https://openrouter.ai/keys', link: 'openrouter.ai/keys', en: 'Create a key. Give it any name. A credit limit is a good idea:', fr: 'Créez une clé. Donnez-lui un nom. Mettre une limite de crédit est prudent :' },
    { en: 'Copy the key. It starts with sk-or-.', fr: 'Copiez la clé. Elle commence par sk-or-.' },
  ] as ({ href?: string; link?: string } & Words)[],
  verify: ['TODO-VERIFY: the label of the button that creates a key, and whether the key is shown only once.'],
};
