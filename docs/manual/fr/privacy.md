# Confidentialité

Vos données restent sur vos appareils. Cette page dit ce qui les quitte, quand vous choisissez de le permettre.

![La note de confidentialité dans Réglages → À propos](shot:privacy)

## Par défaut : rien ne sort

Sans synchronisation, sans IA et sans connecteur, et tant que vous ne touchez pas **Séparer en cartes**, tout reste sur votre appareil. Il n’y a ni compte, ni suivi, ni requête vers des tiers quand l’appli tourne.

## Avec la synchronisation

Votre paquet est d’abord brouillé sur votre appareil. **Ce que le relais peut voir :**

- votre paquet sous forme de blocs brouillés, leur taille et leur heure d’arrivée ;
- l’adresse IP de chaque requête. Pour tenir ses limites, le relais compte avec une marque brouillée de cette adresse, différente chaque jour, et la supprime une fois le jour passé. Cloudflare, qui fait tourner le relais, note aussi chaque requête pendant 7 jours au plus : son heure, l’adresse demandée (celle de votre calendrier aussi, si vous en utilisez un) et parfois l’adresse IP, jamais ce qui a été envoyé ;
- l’adresse de notification de chaque appareil, et les heures auxquelles ses notifications sont dues (leur texte est brouillé, donc le relais ne peut pas le lire) ;
- le flux de calendrier, seulement si vous l’activez. Avec **Les heures seulement**, il dit seulement « Heure fixe » et « Carte prévue ». Avec **Noms courts** (le choix par défaut), et avec **Noms courts, lieux et notes**, ce qu’il dit (les noms courts, puis les lieux, les notes et les liens) est stocké en clair, et celui qui fait tourner le relais peut le lire ;
- tout votre paquet, **tant que le connecteur est activé**.

Il ne voit jamais ce qu’il y a dans un bloc brouillé.

## Avec une IA

**Ce que voit un fournisseur d’IA :** exactement ce que contient chaque demande. Vous pouvez le lire d’abord avec « Montrer ce qui est envoyé ». Les notes de mémoire qui correspondent à votre demande l’accompagnent, sauf si vous les avez marquées Privées. Les proches que vous avez enregistrés n’y sont que si vous les cochez.

Votre clé d’API reste sur cet appareil. Elle n’est jamais synchronisée et jamais dans une sauvegarde.

## Avec Séparer en cartes

Quand vous touchez **Séparer en cartes** sur l’accueil, le texte tapé, la date et l’heure vont au relais, qui les passe à un modèle d’IA exécuté par Cloudflare. Ils sont lisibles en chemin. Ni le relais ni Cloudflare ne garde le texte ni ne s’en sert pour entraîner un modèle. Il peut être traité hors d’Europe. La limite par jour est comptée avec la même marque brouillée de votre adresse IP que ci-dessus. Rien n’est envoyé avant que vous touchiez le bouton, et la première fois vous voyez exactement ce qui part. Évitez-le pour ce que vous ne voudriez pas voir quitter votre appareil.

## Ce qui n’est jamais envoyé

- **Les notes privées** de la mémoire : jamais envoyées à une IA, même par le connecteur.
- **Comment joindre une personne :** jamais dans un paquet de voyage.
- **Le diagnostic :** il n’inclut jamais vos cartes, notes, noms, lieux ou clés.

## Oublier et supprimer

- **Oubliez** une note de mémoire, et les mots disparaissent tout de suite de cet appareil et de l’Historique, et de vos autres appareils quand ils se synchronisent. Sur le relais, la trace brouillée des changements passés les garde encore une semaine environ, et ce que le connecteur conserve pour annuler ses propres changements, jusqu’à 30 jours.
- **Supprimer partout** retire tout cela du relais d’un coup : votre copie synchronisée, cette trace, et ce que le connecteur gardait. Si l’adresse du calendrier ne peut pas être supprimée à ce moment-là, Réussite le dit et réessaie à la prochaine ouverture.
- Ce que le connecteur ou une IA a déjà lu ne peut pas être dé-lu.

## Si vous perdez tout

Si vous perdez tous vos appareils et la clé de récupération, le paquet est perdu pour de bon. Voir [Synchronisation et appareil perdu](sync-and-recovery.md).
