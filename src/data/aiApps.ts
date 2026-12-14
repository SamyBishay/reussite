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
  steps: Words[];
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
      { en: 'Do this on chatgpt.com in a web browser, not in the phone app.', fr: 'Faites-le sur chatgpt.com dans un navigateur, pas dans l’application du téléphone.' },
      { en: 'OpenAI lists this for Business, Enterprise and Edu accounts. On Free, Plus or Pro it may be missing.', fr: 'OpenAI l’annonce pour les comptes Business, Enterprise et Edu. Avec Free, Plus ou Pro, l’option peut manquer.' },
    ],
    steps: [
      { en: 'Open chatgpt.com/plugins.', fr: 'Ouvrez chatgpt.com/plugins.' },
      { en: 'Tap +, then Add custom MCP server.', fr: 'Touchez +, puis Add custom MCP server.' },
      { en: 'Name it Réussite. Put the address in Server URL. Choose OAuth.', fr: 'Nommez-le Réussite. Mettez l’adresse dans Server URL. Choisissez OAuth.' },
      { en: 'Tick I understand and want to continue, then Create as a plugin.', fr: 'Cochez I understand and want to continue, puis Create as a plugin.' },
      { en: 'A Réussite page asks for a code. Type the pairing code.', fr: 'Une page Réussite demande un code. Tapez le code d’appairage.' },
      { en: 'Install the plugin. In a new chat, type @ and pick Réussite.', fr: 'Installez le plugin. Dans une nouvelle discussion, tapez @ et choisissez Réussite.' },
    ],
    verify: [
      'TODO-VERIFY: whether Free, Go, Plus or Pro accounts can add a custom connector at all (the help page names only Business and Enterprise/Edu).',
      'TODO-VERIFY: the labels of the sign-in (OAuth) screens, and whether a connector added on the web appears in the phone app.',
    ],
  },
  claude: {
    name: { en: 'Claude', fr: 'Claude' },
    checked: '2026-12-14',
    sources: ['https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp', 'https://support.claude.com/en/articles/11176164-use-connectors-to-extend-claude-s-capabilities'],
    first: [
      { en: 'Do this on claude.ai in a web browser, or in the desktop app, not in the phone app.', fr: 'Faites-le sur claude.ai dans un navigateur, ou dans l’application de bureau, pas dans celle du téléphone.' },
      { en: 'It works on every plan; Free allows one custom connector. On Team or Enterprise, an owner adds it first.', fr: 'Possible avec tous les forfaits ; Free permet un seul connecteur personnalisé. En Team ou Enterprise, un propriétaire l’ajoute d’abord.' },
    ],
    steps: [
      { en: 'Open Customize, then Connectors.', fr: 'Ouvrez Customize, puis Connectors.' },
      { en: 'Tap + Add, then Add custom connector.', fr: 'Touchez + Add, puis Add custom connector.' },
      { en: 'Put in the address. Tap Continue. Keep the sign-in it suggests, then tap Add.', fr: 'Saisissez l’adresse. Touchez Continue. Gardez la connexion proposée, puis touchez Add.' },
      { en: 'A Réussite page asks for a code. Type the pairing code.', fr: 'Une page Réussite demande un code. Tapez le code d’appairage.' },
      { en: 'In a chat, tap +, then Connectors, and switch Réussite on.', fr: 'Dans une discussion, touchez +, puis Connectors, et activez Réussite.' },
    ],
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
    steps: [
      { en: 'In the app’s settings, look for Connectors, Plugins or MCP.', fr: 'Dans les réglages de l’appli, cherchez Connectors, Plugins ou MCP.' },
      { en: 'Add a custom connector and put in the address. Choose OAuth if it asks.', fr: 'Ajoutez un connecteur personnalisé et saisissez l’adresse. Choisissez OAuth si on vous le demande.' },
      { en: 'A Réussite page asks for a code. Type the pairing code.', fr: 'Une page Réussite demande un code. Tapez le code d’appairage.' },
    ],
    also: [
      { id: 'gemini', checked: '2026-11-15', line: { en: 'Gemini, on gemini.google.com: Settings, Connected Apps, Add a custom app. Personal accounts, 18 or over, United States, English, Keep Activity on.', fr: 'Gemini, sur gemini.google.com : Settings, Connected Apps, Add a custom app. Comptes personnels, 18 ans ou plus, aux États-Unis, en anglais, avec Keep Activity activé.' } },
      { id: 'lechat', checked: '2026-11-15', line: { en: 'Le Chat, on chat.mistral.ai: Connectors, + Add Connector, Custom MCP Connector. On a team plan, an administrator adds it.', fr: 'Le Chat, sur chat.mistral.ai : Connectors, + Add Connector, Custom MCP Connector. En équipe, c’est un administrateur qui l’ajoute.' } },
    ],
    verify: [
      'TODO-VERIFY: these three steps are general wording, not any one vendor’s; no single page backs them.',
      'TODO-VERIFY: Gemini and Le Chat were last read on 2026-11-15, not on 2026-12-14.',
    ],
  },
};

/** The troubleshooting list behind "It's not working". */
export const TROUBLE: Words[] = [
  { en: 'No “custom connector” in your app? Your account may not have it. Use another choice.', fr: 'Pas de « connecteur personnalisé » dans votre appli ? Votre compte ne l’a peut-être pas. Choisissez une autre option.' },
  { en: 'Code refused? Tap New code and type the new one.', fr: 'Code refusé ? Touchez Nouveau code et tapez le nouveau.' },
  { en: 'Check the whole address is there, ending in /mcp.', fr: 'Vérifiez que l’adresse est entière et finit par /mcp.' },
  { en: 'Added it but nothing happens? In a new chat, switch Réussite on and ask the test question.', fr: 'Ajouté, mais rien ne se passe ? Dans une nouvelle discussion, activez Réussite et posez la question test.' },
];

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
