// What a clock time beside a title means, from the title's own words: an appointment (it happens then), work time (a slot), or nothing
// said, and then Home asks (src/domain/parse.ts, `meaning`). Pure; English and French; folded text (`fold`, names.ts).
import { opensWithVerb } from './verbs';

/** A title that opens with one of these is an appointment. */
export const APPOINTMENT = /^(?:appointment|meeting|meet|dentist|doctor|lunch|dinner|breakfast|drinks|visit|interview|train|flight|choir|rehearsal|standup|class|lesson|session|concert|conference|webinar|call with|call the|rendez[- ]vous|rdv|reunion|entretien|dentiste|medecin|dejeuner|diner|petit dejeuner|verre|visite|vol|chorale|repetition|cours|seance|appel avec|appeler (?:la|le|les))\b/u;
/** A title that opens with one of these is something to work on. It wins over every event named further on. */
export const WORK = /^(?:work(?: on)?|focus on|do|write|draft|read|study|revise|prepare|review|edit|clean|tidy|pay|file|submit|send|finish|plan|research|code|practice|practise|sort|complete|travailler|faire|rediger|ecrire|lire|relire|etudier|reviser|preparer|corriger|ranger|payer|envoyer|finir|terminer|remplir|trier|declarer)\b/u;

const E = '(?![\\p{L}\\p{N}])', B = '(?<![\\p{L}\\p{N}])';
const any = (words: string[]) => '(?:' + words.join('|') + ')';

/** Going somewhere, fetching or meeting someone, or taking part in something: at the start of the title. */
const GOING = new RegExp('^' + any([
  'go(?! (?:through|over)' + E + ')', 'going', 'leave(?! an? )', 'catch', 'pick up', 'drop off', 'meet up', 'attend', 'host', 'join', 'watch', 'have',
  'see(?! (?:if|whether|what|how|about|to)' + E + ')', 'be (?:at|in|there|home|back|ready)', 'take (?:\\p{L}+ ){1,3}to',
  'aller', 'partir', 'recuperer', 'emmener', 'accompagner', 'regarder', 'voir(?! (?:si|comment|avec|ce que)' + E + ')', 'etre (?:a|au|aux|chez|la|en)',
  'passer (?:a|au|aux|chez|par|prendre|voir|chercher)', "prendre (?:le |un |l')?(?:train|vol|avion|bus|car|taxi|metro)",
]) + E, 'u');

/** Someone on the move, or something arranged with them: anywhere in the title. */
const COMING = new RegExp(B + any([
  "(?:is|are|am|i'm|we're|they're|he's|she's) (?:coming|going|leaving|arriving|landing|flying|meeting|seeing|having|visiting|invited)",
  '(?<!(?:the|these|dead|dry|tea) )(?:comes|goes|leaves|arrives|lands)', '(?:we|i|they) (?:leave|arrive|land|meet)', 'booked',
  'vient', 'viennent', 'arrive(?:nt)?', '(?:part|partent|passe|passent|rentre|rentrent) (?:a|au|aux|de|du|pour|en|chez|nous|me|vers)', 'atterrit', "(?<=^\\p{L}+ )part$",
]) + E, 'u');

/** Things made or bought for an event: "wedding speech", "party invitations", "a cake for the birthday" are not the event. */
const FOR_IT = any(['speech', 'cards?', 'cakes?', 'gifts?', 'presents?', 'tickets?', 'notes?', 'prep', 'dress', 'outfit', 'list', 'invitations?', 'invites?', 'slides?', 'photos?', 'pictures?', 'report', 'minutes', 'agenda',
  'menu', 'flowers', 'shopping', 'planning', 'budget', 'playlist', 'project', 'application', 'cadeaux?', 'gateaux?', 'discours', 'billets?', 'places', 'robe', 'costume', 'cartes?', 'fleurs', 'courses', 'liste', 'compte[- ]rendu']);
const ABOUT_IT = new RegExp("^(?:(?:the|an?|my|our|le|la|les|une?|des|mon|ma|mes|notre) |l')?" + FOR_IT + E, 'u');
/** Something that happens at a time: anywhere in the title, unless it only names what is made for it, after it ("party dress") or before ("gâteau d'anniversaire"). */
const HAPPENS = new RegExp("(?<![\\p{L}\\p{N}]|(?<![\\p{L}\\p{N}])d'|(?<![\\p{L}\\p{N}])(?:de|du) )" + any([
  'appointment', 'meeting', 'birthday', 'bday', 'party', 'wedding', 'funeral', 'ceremony', 'graduation', 'brunch', 'lunch', 'dinner', 'breakfast', 'concert', 'gig', 'opera', 'theatre', 'cinema', 'movie', 'film', 'exhibit(?:ion)?', 'expo', 'vernissage',
  'match', 'game night', 'fitting', 'audition', 'rehearsal', 'interview', 'scan', 'mri', 'irm', 'assembly', 'lesson', 'class', 'visio', '(?:call|zoom|coffee|drinks) with',
  'anniversaire', 'fete', 'soiree', 'mariage', 'enterrement', 'ceremonie', 'essayage', 'entretien', 'reunion', 'assemblee', 'spectacle', 'repetition', 'rendez[- ]vous', 'rdv', 'dejeuner', 'diner', '(?:appel|cafe|verre) avec',
]) + E + '(?! ' + FOR_IT + E + ')', 'u');

const event = (f: string) => APPOINTMENT.test(f) || (!ABOUT_IT.test(f) && HAPPENS.test(f));

/** What the words of a title say of its time, or null when they say nothing. */
export function timeRole(f: string): 'appointment' | 'slot' | null {
  if (APPOINTMENT.test(f)) return 'appointment';
  if (WORK.test(f)) return 'slot';
  if (GOING.test(f)) return 'appointment';
  // "Book the concert tickets", "call Anna about the wedding": what is done about an event, not the event.
  if (opensWithVerb(f)) return null;
  return COMING.test(f) || event(f) ? 'appointment' : null;
}

/** Not the departure itself: a call about it, what is bought for it. */
const NOT_OF = '(?<!' + B + '(?:' + any(['call', 'phone', 'ring', 'text', 'email', 'message', 'ask', 'tell', 'pay', 'wash', 'clean', 'fix', 'repair', 'about', 'appeler', 'payer', 'laver', 'nettoyer', 'reparer', 'declarer'])
  + ' |' + FOR_IT + " (?:for |of |de |du |des |pour |d'))(?:(?:the|my|our|an?|le|la|les|une?|mon|ma) |l')?)";
/** A departure or a waking: tickets and alarms are written on the 24-hour clock. "Car" is the French coach only, "coach" a trainer unless one takes it somewhere, and a hotel's check-in is no flight's. */
const DEPARTURE = new RegExp(B + NOT_OF + any([
  'train(?! (?:the|my|our|an?|for the) )', 'flight', 'plane', 'bus', 'ferry', 'boarding(?! school)', 'airport', '(?<!(?:hotel|hostel|airbnb) )check[- ]?in(?! (?:with|(?:at|to) the hotel|hotel))', 'alarm', 'wake up', 'get up(?! to )',
  '(?<=(?:take|catch|get|board) (?:the |an? )?|^)coach(?! (?:meeting|call|session|sportif))', 'coach(?= (?:to|from|station) )',
  'vol', 'avion', '(?<=(?:le|un|en|du) )car', 'embarquement', 'aeroport', 'reveil', '(?:me|se|nous) (?:reveiller|lever)',
]) + E + '(?! ' + FOR_IT + E + ')', 'u');
/** The line names a departure or a waking, so "3:30" in it is 03:30. */
export const byTimetable = (f: string): boolean => DEPARTURE.test(f);

/** "I have a call with Anna", "there's a concert", "j'ai un entretien": what stands before the event itself. */
const HAVE = /^(?:(?:i|we) have(?: got)?|(?:i|we)'ve got|there's|there is|there are|j'ai|on a|nous avons|il y a|y a)(?: (?:an?|the|my|our|une?|le|la|les|des|mon|ma|notre)(?= )| (?=l'))? (?:l')?/u;

/** How many characters of "I have a…" stand before an event at the start of a title with a day or a time; 0 when there are none. With a time, whatever is had is an event. */
export function haveLength(f: string, timed: boolean): number {
  const m = HAVE.exec(f);
  if (!m) return 0;
  const rest = f.slice(m[0].length), named = /(?:an?|the|my|our|une?|le|la|les|des|mon|ma|notre) $|l'$/u.test(m[0]);
  return rest && ((timed && named) || event(rest)) ? m[0].length : 0;
}
