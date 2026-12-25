# IMPERION

**IMPERION** est un jeu de stratégie en temps réel (RTS) à monde persistant, inspiré des grands jeux de stratégie historiques. Les joueurs développent un pays réel, son économie et ses infrastructures, commandent des armées et des flottes, et interagissent avec les autres nations.

## Vision du jeu

- Stratégie principalement en **2D avec relief visuel**.
- Carte fondée sur les vrais pays, territoires et éléments géographiques.
- Pays dirigés par des joueurs ou, en l'absence de joueur, par une IA.
- Monde partagé et persistant : la simulation doit continuer pendant les absences.
- Aucun bouton de pause ni réglage de vitesse destiné aux joueurs.
- Déplacements, batailles terrestres et navales, économie, commerce, diplomatie et conquêtes.
- Progression historique prévue de l'Antiquité aux périodes futures.

## État actuel du développement

IMPERION est en cours de développement. Le dépôt contient deux éléments complémentaires :

### Prototype navigateur
Le prototype de `prototype/index.html` permet d'expérimenter la carte, les terrains avec relief visuel, un village, des ressources et le déplacement d'un villageois. Le relief dessiné sur Canvas est une représentation visuelle 2.5D ; il ne constitue pas à lui seul un modèle géographique 3D précis.

### Serveur de simulation
Le serveur Node.js de `server/` comprend déjà une base technique autoritaire et persistante, notamment :

- comptes et sessions (inscription, connexion et sessions invitées) ;
- stockage du monde dans SQLite ;
- simulation basée sur les horodatages et rattrapage d'événements à la reconnexion ;
- contrôle des pays et provinces, économie initiale et files de construction/recrutement ;
- ordres de déplacement et premier routage terrestre A* ;
- combats persistants et conquête de provinces ;
- développement économique, militaire et diplomatique de pays contrôlés par l'IA ;
- villes, routes commerciales, caravanes, ports, navires et premiers systèmes de combat naval ;
- synchronisation de l'état du monde par WebSocket.

Ces systèmes sont encore en développement et nécessitent des tests, de l'équilibrage et du durcissement. Le canal WebSocket actuel fournit notamment des instantanés du monde ; il ne faut pas le confondre avec un client multijoueur finalisé.

## Géographie et données officielles

La carte doit conserver les identités et territoires géographiques réels. Les sources retenues pour les prochaines intégrations comprennent :

- **Natural Earth** pour les contours cartographiques ;
- **Copernicus DEM GLO-90** pour les données d'altitude ;
- **HydroSHEDS / HydroRIVERS** pour l'hydrographie.

Les outils de préparation et l'architecture d'intégration sont documentés dans [GEOGRAPHY_DATA.md](docs/GEOGRAPHY_DATA.md). La première grille d'altitude réelle doit encore être téléchargée, traitée et validée avant d'être utilisée comme donnée de terrain. Les anciens tracés manuels de montagnes et de cols sont des approximations de prototype et ne sont pas activés dans le routage live. Les tracés schématiques de rivières doivent également être remplacés par des données hydrographiques vérifiées.

## Installation du serveur

Prérequis : **Node.js 20 ou supérieur**.

Depuis la racine du dépôt :

```bash
npm install
npm test
npm start
```

Consultez les scripts disponibles dans `package.json` et les instructions de configuration du serveur avant un déploiement. Le serveur actuel est une base de développement : il n'est pas présenté comme une infrastructure de production prête à accueillir un grand nombre de joueurs.

## Documentation

- [Conception du jeu](docs/GAME_DESIGN.md)
- [Feuille de route](docs/ROADMAP.md)
- [Architecture en ligne](docs/ONLINE_ARCHITECTURE.md)
- [Données géographiques](docs/GEOGRAPHY_DATA.md)

## Principes de développement

Le développement avance par étapes testables. Les données géographiques approximatives ne doivent jamais être présentées comme officielles. Les règles de jeu et les résultats importants doivent être validés par le serveur, et non décidés par le navigateur. Le moteur client final, l'hébergement de production et le déploiement à grande échelle restent à définir.
