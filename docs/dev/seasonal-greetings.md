# A small almanac for Home

Proposed copy. The two columns are alternatives for the app language. Show just one. The place is the setting of a line, never a claim about what someone sees from their window.

| Occasion | English | Français |
| --- | --- | --- |
| March equinox | Spring begins with a word for equal night. | Le printemps commence par un mot qui veut dire « nuit égale ». |
| June solstice | The longest day of the year. The usual number of hours. | Le jour le plus long de l’année. Toujours vingt-quatre heures. |
| September equinox | Day and night are almost even. Almost is a lovely word. | Le jour et la nuit font presque jeu égal. Joli mot, presque. |
| December solstice | The longest night. A little more daylight from here on. | La plus longue nuit. Tout doucement, les jours vont rallonger. |
| France, February | A mimosa in flower is a very local sun. | Un mimosa en fleurs, c’est un soleil de quartier. |
| Cairo, March | A whole orange grove can fit through an open window. | Toute une orangeraie passe par la fenêtre ouverte. |
| Egypt, April–May | The wheat is coming in. Somewhere in that gold is a loaf of baladi bread. | On récolte le blé. Dans tout cet or, il y a du pain baladi. |
| Cairo, May–June | A jacaranda keeps a second sky on the pavement. | Sous le jacaranda, un deuxième ciel à même le trottoir. |
| France, June | Cherry season. Two earrings on a single stem. | Le temps des cerises. Deux boucles d’oreilles sur une seule tige. |
| Cairo, July–August | In mango season the kitchen sink is a fine place for dessert. | À la saison des mangues, le dessert se prend aussi au-dessus de l’évier. |
| France, August–September | At grape harvest, a whole summer fits in the palm of a hand. | Aux vendanges, tout un été tient dans le creux de la main. |
| Egypt, September–October | A date palm carries autumn high above the street. | Le dattier porte l’automne bien au-dessus de la rue. |
| France, October | A chestnut in a coat pocket. A little polished piece of October. | Un marron au fond d’une poche. Un petit bout d’octobre bien poli. |
| Both, November | The first oil of the season still tastes of the leaf. | L’huile nouvelle a encore le goût de la feuille. |
| Both, winter | A peeled mandarin leaves a little daylight on the fingers. | Une mandarine épluchée laisse un peu de jour sur les doigts. |
| Both, summer | The quiet side of the street is the one with the shade. | En été, l’ombre aussi dessine le plan de la ville. |

## Proposed selection

Keep the copy in the two home dictionaries when adopted. Pass the local civil date, time zone and a random draw into the existing pure greeting picker. Use the clock zone already resolved for the current place, falling back to the device. Europe/Paris and Africa/Cairo are editorial hints only. Never infer location from language or request GPS. Elsewhere keep ordinary greetings.

Bundle a small reviewed table of equinox and solstice UTC instants by year. Convert each instant to a civil date in the selected zone with Intl.DateTimeFormat and formatToParts. Skip missing years. Use broad month windows for crops and flowers, with December through February for winter and June through August for summer. These are editorial windows, independent of weather and personal calendar entries.

```ts
// In greetingLine, before the ordinary draw. Keep the existing planning-day history.
if (clock >= dayStart && region && !shown.some(isAlmanacKey)) {
  const event = eventOn(localDate, zone)
  if (event) return lineFor(event)
  const pool = inSeason(region, localDate.month)
  if (pool.length && draw < 0.2) return lineFor(pool[Math.floor(draw * 5 * pool.length)])
}
```

Use a uniform draw in [0, 1). Give the exact event the first fresh greeting of its date. On other dates each fresh visit has a one-in-five chance until a seasonal line appears. Keep seasonal keys out of the ordinary pool. Include them in the mounted line’s eligibility only while the date and region still match. Preserve the existing greeting through typing. Keep the planning day’s no-repeat history and avoid repeating an event across the early morning reset by allowing these lines only after day start.

Test a UTC instant falling on different local dates, the early morning boundary, a French interface in Cairo, an unknown zone, a missing year, an overlapping harvest and equinox, and a second visit after a seasonal greeting.
