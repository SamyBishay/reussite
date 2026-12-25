// How a line opens. Three questions Home's parser asks: what is said to the list ("add a card to…", "ajoute à ma liste :"), what is
// said before the thing itself ("so I also need to…", "n'oublie pas de…"), which both come off the title, and whether what is left opens
// with a verb, as a thing to do does ("call the bank", "payer le loyer").
// The last is asked before "A and B" or "A, B" is cut into two cards: both pieces must be things to do of their own, or the line
// stays one card ("buy milk and eggs", "call Anna and Tom"). Pure; English and French; `f` is always folded text (`fold`).
import { fold } from './names';

const EN = new Set(('add answer apply arrange ask assemble attend back backup bake book borrow bring build buy call cancel change charge check choose clean clear close collect '
  + 'compare complete confirm contact cook copy correct create cut decide declare delete deliver do download draft drive drop edit email empty enroll export fax feed fetch file fill find finish fix fold '
  + 'follow forward gather get give go hang help install invite iron join learn list look mail make measure meet message mow move open order organise organize pack paint pay phone pick plan '
  + 'plant post practise practice prepare print proofread publish put read record register remind remove renew repair replace reply report request research reserve return review revise ring run '
  + 'save scan schedule search see sell send set sew share shop sign sort speak start study submit subscribe sweep take talk tell test text thank throw tidy transfer translate try unpack update upload '
  + 'vacuum visit walk wash watch water wire withdraw wrap write').split(' '));
// French verbs that do not end like an infinitive of the common kind, or are worth naming.
const FR = new Set(('faire prendre mettre dire ecrire lire voir aller venir tenir ouvrir rendre vendre repondre attendre descendre suivre conduire peindre eteindre joindre inscrire '
  + 'envoyer payer appeler acheter ranger nettoyer laver trier reserver annuler resilier renouveler declarer deposer telecharger imprimer signer scanner poster remplir finir choisir').split(' '));
// Words that end like a French infinitive and are not one.
const NOT_FR = new Set(('dossier papier loyer courrier premier dernier janvier fevrier hier cahier atelier quartier metier calendrier escalier panier clavier fichier chantier '
  + 'diner dejeuner gouter souvenir avenir plaisir desir loisir soir devoir pouvoir espoir trottoir couloir miroir tiroir comptoir histoire memoire notaire horaire salaire '
  + 'libraire secretaire formulaire inventaire itineraire anniversaire verre terre guerre pierre lettre fenetre chambre livre litre titre centre theatre beurre sucre offre arbre membre '
  + 'octobre novembre decembre septembre ordre cadre chiffre filtre montre pere mere frere affaire grammaire culture voiture facture ouverture lecture peinture nature heure demeure '
  + 'ordinateur '
  // And English words that end like one.
  + 'dinner supper letter paper number summer winter computer printer charger shower flower chapter teacher mother father brother sister plumber folder power weather corner picture '
  + 'store future chair stair there where never other another rather either after under').split(' '));

const ADV = '(?:(?:also|still|really|just|actually|eventually|finally|probably|definitely|absolutely|personn?ally|now|then|aussi|encore|vraiment|absolument|enfin|quand meme)\\s+)*';
const WE = '(?:i|we)', BE = "(?:i'm|i am|we're|we are)";
/** A verb always follows these: they come off whatever it is. */
const OPEN_EN = new RegExp('^(?:' + [
  WE + "(?:'ll|\\s+will)?\\s+" + ADV + '(?:need|have|want|ought|plan)\\s+' + ADV + 'to',
  WE + "(?:'d|\\s+would)\\s+" + ADV + '(?:like|love)\\s+to',
  WE + "(?:'ve|\\s+have)\\s+" + ADV + 'got\\s+to',
  WE + "(?:'d|\\s+had)\\s+better",
  WE + "(?:'ve)?\\s+" + ADV + '(?:must|should|gotta|wanna)',
  BE + '\\s+' + ADV + '(?:supposed\\s+to|gonna)',
  '(?:need|have|want|ought)\\s+to|gotta|wanna',
  "(?:remember|(?:don't|do\\s+not|not|never)\\s+forget)\\s+to",
].join('|') + ')\\s+' + ADV + '(?=\\S)', 'u');
/** These are followed by a thing or a name as often: they come off only before a word in lower case ("Let's Dance tickets" is a name), and "going to" only before a verb ("the library" is a place). */
const OPEN_LETS = /^let(?:'s|\s+us)\s+(?=\p{L})/u;
const OPEN_GOING = new RegExp('^' + BE + '\\s+' + ADV + 'going\\s+to\\s+(?=\\p{L})', 'u');
const OPEN_BARE = /^(?:must|should)\s+(?=\p{L})/u;
/** French: only before an infinitive, with the small words that may stand before it ("je dois lui rendre", "il faut l'appeler"). "Il faut que j'appelle" and "il faut du pain" stay whole. */
const INFINITIVE = "(?=(?:(?:me|te|se|nous|vous|le|la|les|lui|leur|y|en|ne|pas|plus|bien|tout|tous|toutes)\\s+|[mtsl]')*(?!(?:notre|votre|quatre|autre)(?!\\p{L}))\\p{L}{2,}(?:er|ir|re)(?![\\p{L}]))";
const OPEN_FR = new RegExp('^(?:(?:' + [
  '(?:je|on|nous)\\s+(?:dois|doit|devons|devrais|devrait|devrions|veux|voudrais|vais|va|allons)',
  "j'aimerais",
  '(?:il\\s+(?:(?:me|nous|te)\\s+)?)?(?:faut|faudra|faudrait)|il\\s+va\\s+falloir',
  'pense[rz]?\\s+(?:bien\\s+)?a',
].join('|') + ')\\s+' + ADV + "|(?:ne\\s+pas\\s+oublier|n'oubli(?:e|ons|ez)\\s+pas|(?:il\\s+)?(?:ne\\s+)?fau(?:t|dra)\\s+pas\\s+oublier|merci)\\s+(?:de\\s+|d'))" + INFINITIVE, 'u');
/** Joining words, which open nothing by themselves: they come off when an opening or a verb follows ("so I need to…", never "so long and thanks"). */
const JOIN = /^(?:and\s+then|and|so|also|then|but|anyways?|ok(?:ay)?|please|et\s+puis|et|puis|aussi|donc|alors|mais|bon|du\s+coup)[\s,]+(?=\S)/u;

/** How many characters of `f` one opening takes; `s` is the text as written, to tell a verb from a name. */
function oneOpening(s: string, f: string): number {
  const always = OPEN_EN.exec(f) ?? OPEN_FR.exec(f);
  if (always) return always[0].length;
  const lower = (n: number) => /\p{Ll}/u.test(s[n] ?? '');
  const lets = OPEN_LETS.exec(f)?.[0].length;
  if (lets && lower(lets)) return lets;
  const verb = (OPEN_GOING.exec(f) ?? OPEN_BARE.exec(f))?.[0].length;
  return verb && lower(verb) && startsWithVerb(f.slice(verb)) ? verb : 0;
}

/** "I need to…", "on doit…" with the one who has to, so that it can start another thing in the middle of a line; not "the books I want and need to read". */
export function opensAnew(s: string): boolean {
  const f = fold(s);
  return !/^(?:need|have|want|ought|must|should|gotta|wanna)(?!\p{L})/u.test(f) && oneOpening(s, f) > 0;
}

/** How many characters at the start of `s` are said before the thing itself: joining words and openings, in any order, until nothing more comes off. */
export function openingLength(s: string): number {
  const f = fold(s);
  let at = 0;
  for (;;) {
    const join = JOIN.exec(f.slice(at))?.[0].length ?? 0;
    const open = oneOpening(s.slice(at + join), f.slice(at + join));
    if (open) at += join + open;
    else if (join && startsWithVerb(f.slice(at + join))) at += join;
    else return at;
  }
}

// ---- what is said to the list
const POLITE = '^(?:(?:and|also|then|now|please|et|aussi)\\s+)*';
const ADD = '(?:add|ajoute[rz]?)';
export const CREATE = '(?:add|create|ajoute[rz]?|cree[rz]?)';
export const CARD = '(?:card|task|step|to-?do|reminder|carte|tache|etape|rappel)s?';
/** The list by its name. */
const LIST = '(?:to|on|in|a|dans|sur)\\s+(?:reussite|(?:my|the|our|ma|la|mes|notre)\\s+(?:to-?do\\s+)?(?:list|deck|cards|tasks|liste|cartes|taches))(?!\\p{L})';
const ONE = '(?:(?:an?|one|another|the|une?|la)\\s+)?';
const TO_LIST = new RegExp(POLITE + ADD + '\\s+' + LIST + '\\s*[:;,-]?\\s*', 'u');
/** "New task: …", "add these two cards to my list; …". */
const CARD_COLON = new RegExp(POLITE + '(?:' + CREATE + '\\s+(?:(?:a|an|one|another|these|the|following|some|few|more|two|three|four|\\d+|une?|ces|les|deux|trois|quatre|new|nouvelles?)\\s+)*|(?:new|nouvelles?)\\s+)' + CARD + '(?:\\s+suivantes?)?(?:\\s+' + LIST + ')?\\s*[:;]\\s*', 'u');
/** Before a verb: "add a card to", "create a task where I", "new task". ("New card to replace the lost one" may be the bank's: a card needs "add" or a colon.) */
const CARD_TO = new RegExp(POLITE + CREATE + '\\s+' + ONE + "(?:(?:new|nouvelle)\\s+)?" + CARD + "(?:\\s+" + LIST + ")?\\s+(?:(?:to|pour|de|where\\s+(?:i|we))\\s+|d')", 'u');
const NEW_TASK = /^(?:new|nouvelle)\s+(?:task|step|to-?do|tache|etape)\s+(?:(?:to|pour|de)\s+|d')?/u;
/** "Add a card for tomorrow to choose the paint", "ajoute une tâche pour vendredi : appeler Anna": the day whose card it is (the "for" makes no deadline of it) is read next, and the "to" goes with it. */
const CARD_FOR = new RegExp(POLITE + CREATE + '\\s+' + ONE + CARD + '\\s+(?:for|on|pour)\\s+(?=[^\\s:]+(?:\\s+[^\\s:]+){0,2}?(?:\\s*:\\s*|\\s+(?:to|de|pour)\\s+)(\\S.*)$)', 'u');
const SAYING = new RegExp(POLITE + '(?:' + ADD + '|note[rz]?|remind\\s+me|rappelle[- ]moi)\\s+', 'u');
/** After "add that": someone who does something, never a thing ("add that lamp to the order"). */
const CLAUSE = /^(?:(?:i|we|you|he|she|they|it|there)(?!\p{L})|(?:\S+\s+){1,5}?(?:is|are|was|will|has|have|needs?|wants?|comes?|starts?|ends?)\s)/u;
/** Only at the very start of a line: "add milk". */
const BARE = new RegExp(POLITE + "(?:add(?!\\s+to\\s)|ajoute[rz]?(?!\\s+(?:a|au|aux|dans|sur)\\s)|new step|todo|to-do|to do|remind me to|rappelle[- ]moi de|rappelle[- ]moi)\\s*[:\\-]?\\s+", 'u');

/** "Add … to my list", "mets … sur ma liste": what opens a line that names the list after the thing, and that name. "The cards" and "the deck" may be someone's slides. */
export const PUT = /^\s*(?:[-*•·–—]\s+)?(?:r\s*:\s*)?(?:(?:and|also|then|now|please|et|aussi)\s+)*(?:add|put|ajoute[rz]?|mets|mettre|mettez)\s+(?=\S)/u;
export const ON_LIST = /\s+(?:to|on|in|a|dans|sur)\s+(?:reussite|(?:my|our|ma|mes|notre)\s+(?:to-?do\s+)?(?:list|deck|cards|tasks|liste|cartes|taches)|(?:the|la)\s+(?:to-?do\s+)?(?:list|liste))(?!\p{L})/gu;

/** The "to" or "that" that links what was said to the list with the thing: "[to] call the vet", "[that] I need to water". */
export function linkLength(s: string): number {
  const f = fold(s), to = /^(?:(?:to|de|pour)\s+|d')/u.exec(f)?.[0].length, that = /^that\s+/u.exec(f)?.[0].length;
  if (to && startsWithVerb(f.slice(to))) return to;
  if (that && CLAUSE.test(f.slice(that))) return that;
  return /^(?:que\s+|qu')/u.exec(f)?.[0].length ?? 0;
}
/** How many characters at the start of `s` speak to the list, not about the thing. `line`: `s` is the line from its start, where a plain "add" goes too. */
export function toListLength(s: string, line = false): number {
  const f = fold(s);
  const before = (re: RegExp, ok: (rest: string) => boolean = () => true) => { const m = re.exec(f); return m && ok(m[1] ?? f.slice(m[0].length)) ? m[0].length : 0; };
  // "The list of guests" is another list.
  const named = before(TO_LIST, rest => !/^(?:(?:of|for|de|des|du|pour)\s|d')/u.test(rest) || linkLength(rest) > 0) || before(CARD_COLON);
  if (named) return named + linkLength(s.slice(named));
  const saying = before(SAYING), link = saying && linkLength(s.slice(saying));
  return before(CARD_TO, startsWithVerb) || before(NEW_TASK, startsWithVerb) || before(CARD_FOR, startsWithVerb) || (link && saying + link) || (line ? before(BARE) : 0);
}

/** The first word is a verb and something follows it. */
function startsWithVerb(f: string): boolean {
  const words = f.split(/[^\p{L}\p{N}'-]+/u).filter(Boolean);
  if (words.length < 2) return false;
  const w = words[0]!;
  if (EN.has(w) || FR.has(w)) return true;
  return w.length >= 5 && /(?<!')(?:er|ir|re|oir)$/.test(w) && !NOT_FR.has(w); // never "we're"
}

/** True when `f`, past what is said before it, opens with a verb and something follows: a thing to do that stands by itself. */
export function opensWithVerb(f: string): boolean {
  return startsWithVerb(f.slice(openingLength(f)).trim().replace(/^(?:to|de|d')\s*/u, ''));
}
