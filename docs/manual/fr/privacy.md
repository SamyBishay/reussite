# Confidentialité

Vos données restent sur vos appareils. Cette page dit ce qui les quitte, quand vous choisissez de le permettre.

![La note de confidentialité dans Réglages → À propos](shot:privacy)

## Par défaut : rien ne sort

Sans synchronisation, sans IA et sans connecteur, et tant que vous ne touchez pas **Séparer en cartes**, tout reste sur votre appareil. Il n’y a ni compte, ni suivi, ni requête vers des tiers quand l’appli tourne.

## Avec la synchronisation

Votre paquet est d’abord brouillée sur votre appareil. **Ce que le relais peut voir :**

- votre paquet sous forme de blocs brouillés, leur taille et leur heure d’arrivée ;
- les adresses IP ;
- l’adresse de notification de chaque appareil, et les heures auxquelles ses notifications sont dues (leur texte est brouillé, donc le relais ne peut pas le lire) ;
- le flux de calendrier, seulement si vous l’activez. Avec **Les heures seulement**, il dit seulement « Heure fixe » et « Carte prévue ». Avec **Noms courts** (le choix par défaut), et avec **Noms courts, lieux et notes**, ce qu’il dit (les noms courts, puis les lieux, les notes et les liens) est stocké en clair, et celui qui fait tourner le relais peut le lire ;
- toute votre paquet, **tant que le connecteur est activé**.

Il ne voit jamais ce qu’il y a dans un bloc brouillé.

## Avec une IA

**Ce que voit un fournisseur d’IA :** exactement ce que contient chaque demande. Vous pouvez le lire d’abord avec « Montrer ce qui est envoyé ». Les notes de mémoire qui correspondent à votre demande l’accompagnent, sauf si vous les avez marquées Privées. Les proches que vous avez enregistrés n’y sont que si vous les cochez.

Votre clé d’API reste sur cet appareil. Elle n’est jamais synchronisée et jamais dans une sauvegarde.

## Avec Séparer en cartes

Quand vous touchez **Séparer en cartes** sur l’accueil, le texte tapé, la date et l’heure vont au relais, qui les passe à un modèle d’IA exécuté par Cloudflare. Ils sont lisibles en chemin. Ni le relais ni Cloudflare ne garde le texte ni ne s’en sert pour entraîner un modèle. Il peut être traité hors d’Europe. Pour tenir la limite par jour, le relais garde une marque brouillée de votre adresse IP jusqu’au lendemain. Rien n’est envoyé avant que vous touchiez le bouton, et la première fois vous voyez exactement ce qui part. Évitez-le pour ce que vous ne voudriez pas voir quitter votre appareil.

## Ce qui n’est jamais envoyé

- **Les notes privées** de la mémoire : jamais envoyées à une IA, même par le connecteur.
- **Comment joindre une personne :** jamais dans un paquet de voyage.
- **Le diagnostic :** il n’inclut jamais vos cartes, notes, noms, lieux ou clés.

## Oublier et supprimer

- **Oubliez** une note de mémoire, et les mots disparaissent, y compris de l’Historique et de votre copie synchronisée.
- **Supprimer partout** retire votre copie synchronisée du relais.
- Ce que le connecteur ou une IA a déjà lu ne peut pas être dé-lu.

## Si vous perdez tout

Si vous perdez tous vos appareils et la clé de récupération, le paquet est perdu pour de bon. Voir [Synchronisation et appareil perdu](sync-and-recovery.md).
