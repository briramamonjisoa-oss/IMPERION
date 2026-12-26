# IMPERION — Plan de finalisation

## Décision de production

La priorité passe de l'ajout de systèmes isolés à la livraison d'un jeu réellement jouable.
Le client final sera développé sous **Unity**, avec une présentation stratégique 2D,
des reliefs 3D visibles et une simulation autoritaire conservée côté serveur Node.js.
Le prototype navigateur reste un outil de référence et de test, pas le client final.

Les pays, frontières et territoires réels restent la base du monde. Les jeux de données
géographiques protégés et leurs empreintes ne doivent jamais être modifiés dans les
travaux de finalisation.

## Étape 1 — Stabiliser la base existante

- [ ] Réunir les branches de fonctionnalités dans un ordre maîtrisé, après revue et validation.
- [ ] Faire exécuter automatiquement les tests pour toutes les pull requests, y compris les PR empilées.
- [ ] Ajouter des tests d'intégration pour économie, construction, recrutement, déplacements,
      diplomatie, commerce, combats, conquêtes et sauvegarde.
- [ ] Vérifier les migrations SQLite sur une base neuve et une base existante.
- [ ] Corriger les incohérences, doublons et erreurs révélés par les tests.
- [ ] Vérifier les performances de la simulation après une longue période hors ligne.

**Critère de sortie :** les fonctionnalités serveur existantes passent une suite de tests
reproductible et les données géographiques protégées restent intactes.

## Étape 2 — Construire le vrai client Unity

- [ ] Créer le projet Unity et sa structure de scènes.
- [ ] Créer la carte du monde 2D avec zoom, déplacement de caméra et sélection des pays/provinces.
- [ ] Ajouter les reliefs 3D (montagnes, vallées, plateaux) sans remplacer les frontières officielles.
- [ ] Connecter le client au serveur Node.js par HTTP et WebSocket.
- [ ] Afficher l'état réel du serveur : pays, villes, ressources, bâtiments, armées, flottes et événements.
- [ ] Ajouter une interface lisible : sélection, panneaux contextuels, notifications et menus.
- [ ] Prévoir les contrôles souris/clavier et une adaptation tactile ultérieure.

**Critère de sortie :** le joueur peut ouvrir le client Unity, rejoindre le monde partagé,
sélectionner son pays et voir les mises à jour autoritaires du serveur.

## Étape 3 — Terminer la boucle de jeu jouable

- [ ] Démarrer une partie en choisissant un pays encore disponible.
- [ ] Gérer les ressources, la population, les impôts et la trésorerie.
- [ ] Construire et améliorer des bâtiments, villes et infrastructures.
- [ ] Produire des ressources, rechercher des technologies et progresser entre les époques.
- [ ] Recruter, sélectionner et déplacer des unités et des flottes.
- [ ] Déclencher et résoudre des combats, défendre les villes et conquérir des provinces.
- [ ] Négocier, commercer, former des alliances et déclarer la guerre.
- [ ] Sauvegarder automatiquement et retrouver sa partie après reconnexion.

**Critère de sortie :** un nouveau joueur peut accomplir une partie cohérente sans utiliser
les outils de développement ni appeler manuellement les API.

## Étape 4 — IA, équilibre et monde persistant

- [ ] Vérifier que les pays sans joueur prennent des décisions économiques, diplomatiques et militaires.
- [ ] Équilibrer les coûts, productions, temps, combats et progression historique.
- [ ] Tester plusieurs joueurs simultanés et les conflits d'actions.
- [ ] Ajouter visibilité, reconnaissance et informations réellement accessibles au joueur.
- [ ] Vérifier les longues absences, les événements et les limites de rattrapage.
- [ ] Prévoir journaux, métriques, sauvegardes et restauration.

**Critère de sortie :** le monde évolue de manière cohérente et résiste aux déconnexions
et aux actions concurrentes.

## Étape 5 — Préparer la sortie

- [ ] Déployer le serveur sur une infrastructure persistante avec base de données sauvegardée.
- [ ] Durcir les comptes : vérification e-mail, récupération, limitation distribuée, HTTPS et protection CSRF/origines.
- [ ] Ajouter une procédure de migration et de restauration de base de données.
- [ ] Réaliser les tests de sécurité, charge, compatibilité et stabilité.
- [ ] Finaliser tutoriel, sons, musique, options, accessibilité et performances.
- [ ] Générer les builds de test, puis la version de lancement.

**Critère de sortie :** une version installable et exploitable peut accueillir des joueurs
sans dépendre d'un serveur de développement local.

## Règles de finalisation

- Ne pas ajouter de nouvelles grandes familles de fonctionnalités tant qu'une étape de
  finalisation bloque la livraison.
- Ne pas présenter le prototype HTML comme le jeu final.
- Ne jamais faire confiance au client pour les ressources, déplacements, combats ou résultats.
- Ne pas modifier les fichiers géographiques officiels protégés.
- Les pull requests restent séparées et ne sont jamais fusionnées sans autorisation explicite.
