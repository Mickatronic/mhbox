# HVLT Party 🎉 (ex-Party Clash)

> Identité « club privé » nuit & or (Fraunces + Manrope, logo losange HV). Un menu **☰ Toutes
> les applis** est présent sur l'écran hôte, la manette et les coulisses : soirée, Arcade, et
> pour les comptes prof Séance · Chronopéda, Quiz en classe et Épreuves (affichées avec un
> cadenas pour les autres, avec un lien de connexion).

Plateforme de soirée jeux façon **Jackbox Party Pack**, auto-hébergeable : un écran "host"
(TV/vidéoprojecteur) + les joueurs qui répondent/votent/dessinent depuis leur téléphone.
L'hôte compose une **playlist de mini-jeux** au lancement, le score est cumulé sur toute la soirée.

## Les 30 mini-jeux

À l'étape « Jeux » de l'assistant, chaque tuile affiche le **genre** du jeu (🧠 Quiz, 😂 Rire,
🎭 Bluff, 🔤 Lettres, 🎯 Estimation, 🗣️ Oral, 🎨 Dessin, 🕵️ Déduction, 🎭 Ambiance, 📚 Révisions), une **description** (ce que c'est, comment on joue),
le nombre de joueurs minimum et une **durée indicative** (champs `kind`, `desc`, `duration` de
`server/games/index.js`).

- **🗯️ Quiplash** — se joue en 2 temps :
  1. **Réponses (en parallèle)** : chaque joueur reçoit en privé son propre lot de prompts
     (2-3 en général) et y répond **à son rythme**, dans l'ordre qu'il veut, sans savoir avec
     qui il est en duel. Le vidéoprojecteur n'affiche qu'un tableau "qui a répondu à combien
     de questions" — jamais les prompts ni les réponses.
  2. **Votes (synchrones)** : une fois que tout le monde a fini (ou que le chrono expire), le
     jeu enchaîne les duels **un par un, affichés au vidéoprojecteur** (prompt + les 2 réponses).
     Tous les joueurs votent **en même temps** pour celle qu'ils trouvent la plus drôle — sauf
     les 2 auteurs de cette question précise, qui attendent. Dès que tout le monde a voté (ou
     que le chrono de la question expire), les résultats s'affichent et on enchaîne
     automatiquement sur la question suivante.

  Chrono configurable dans le parcours de lancement (secondes par question, séparément pour
  les réponses et pour les votes) — la durée totale de la phase de réponses est calculée
  automatiquement selon le nombre de questions envoyées à chaque joueur (défaut : 1 min ×
  nombre de questions). Le nombre de duels s'adapte au nombre de joueurs pour garantir que
  **chacun réponde au moins 3 fois** (réglable), en variant les adversaires. Score : 100
  points par vote reçu. Un bouton "Passer maintenant" côté hôte permet de forcer la suite
  sans attendre le chrono. À la fin, un récapitulatif affiche les **meilleures réponses de la
  soirée** (les plus votées) en plus du classement final.
- **🕵️ Undercover** — un mot secret commun aux civils, un mot légèrement différent pour l'imposteur
  (et éventuellement un Mr. White sans mot du tout). Indices à voix haute, votes, élimination,
  jusqu'à la victoire d'un camp. Chrono configurable pour les indices et le vote.
- **⚡ Quiz Duel** — façon "Trivial Pursuit" par thèmes, en 5 temps qui bouclent :
  1. **Choix des thèmes préférés** (optionnel) : chaque joueur (ou équipe) choisit X thèmes
     parmi ceux disponibles (X configurable ; **X=0 = tous les thèmes sont automatiquement en
     jeu**, cette étape est alors sautée). Le bassin de thèmes réellement joués est l'union des
     choix de tout le monde.
  2. **Désignation** d'un joueur (ou d'une équipe) qui propose 3 thèmes parmi le bassin —
     méthode de désignation configurable : au hasard, chacun son tour, le plus faible, ou le
     plus fort.
  3. Le joueur/l'équipe désigné(e) **choisit 1 des 3 thèmes proposés**, puis **3 questions** (nombre réglable de 1 à 10 au lancement) de
     ce thème sont posées : tout le monde répond, la question et les 4 réponses sont affichées
     au vidéoprojecteur et sur les téléphones. Points selon justesse **et vitesse**.
  4. **Résultats de la manche** affichés sur le vidéoprojecteur et sur l'écran des joueurs
     (classement général, + classement par équipe en mode équipe).
  5. On reboucle à l'étape 2 pour la manche suivante, jusqu'au nombre de manches configuré
     (par défaut : une par joueur).

  **Questions variées d'une partie à l'autre** : chaque question posée est notée en base
  (`question_history`) ; dans un thème, on pioche d'abord les questions jamais posées, puis celles
  posées il y a le plus longtemps. On ne revoit donc une question qu'après avoir fait le tour du thème.

  **Niveau des questions** (au lancement) : **Difficile** (par défaut : uniquement les
  questions 🔥, au moins 40 par thème), **Mixte** (tout le paquet) ou **Facile** (questions
  normales seulement). Si un thème n'a pas assez de questions du niveau choisi, il est
  complété avec les autres. Dans `/admin`, chaque question a un sélecteur « Normale / 🔥 Difficile »
  (champ `"niveau": "difficile"` dans les fichiers).

  **Pilotage automatique (par défaut)** : une fois lancé, l'hôte n'a plus rien à toucher —
  correction affichée N s (réglable, 10 s par défaut), puis question suivante ; **podium entre
  chaque manche** (N s) puis manche suivante ; à la fin du jeu, passage automatique au jeu
  suivant de la soirée. Un compte à rebours s'affiche avec **Pause / Reprendre / Passer**. Le
  mode **manuel** (bouton « Suivant ») reste au choix au lancement.

  **Correction visuelle** : la bonne case passe en vert, les mauvaises cases choisies en rouge
  (avec les prénoms de ceux qui les ont choisies sur la TV, « Ton choix » sur le téléphone), et
  une **explication** courte s'affiche sous la correction (champ `explication`, rédigé pour les
  2 650 questions fournies). Chaque thème a son **icône** (champ `icon` du paquet).

  **Mode équipe** activable/paramétrable au lancement (nombre d'équipes) : les équipes sont
  formées automatiquement (avec bouton pour remélanger), tout le monde répond individuellement
  aux questions mais les points s'additionnent aussi au score de l'équipe, et c'est l'équipe
  (pas un joueur isolé) qui est désignée pour choisir le thème.

  **Types de questions** (moteur partagé `server/shared/scoring.js`, prévu pour Quorio) : QCM
  (2 à 6 choix, une ou plusieurs bonnes réponses), Vrai/Faux, réponse à écrire (casse et accents
  ignorés), curseur (tolérance puis crédit dégressif), remettre dans l'ordre et associer les
  paires (crédit partiel). Un paquet sans champ `type` reste un QCM : les anciens paquets
  fonctionnent tels quels. Exemple de chaque type : paquet *Méli-mélo (tous les types)*. La bonne
  réponse n'est jamais envoyée aux téléphones avant la révélation.

  **Thèmes fournis** : 46 paquets (≈ 5 300 questions) : 37 grands thèmes (**au moins 100
  questions** dont 40 🔥 difficiles), dont *🏰 Disney & Pixar* (153 questions, avec des
  personnages secondaires, des répliques et des scènes précises) et un pour rire : *🤪 Insolite :
  vrai ou faux ?*, plus 4 thèmes **par décennie** (*📼 Années 80*, *💿 Années 90*, *📱 Années
  2000*, *🤳 Années 2010* : 24 questions chacun, moitié difficiles), et 5 thèmes **de révision**
  tirés des fiches de 🎓 Révisions Flash (*📈 Théories économiques*, *🏢 Théories du management*,
  *💻 Management des SI*, *🎤 Rhétorique & éloquence*, *🧠 Influence & manipulation* : 324
  questions, « quelle notion correspond à cette idée ? », « qui est associé à… ? », « quel
  procédé illustre cet exemple ? »). La difficulté de chaque
  question s'affiche (🟢 classique / 🔴 difficile) sur la TV et les téléphones. Les nouvelles questions restent en QCM / vrai-faux mais varient les angles :
  anecdotes, coulisses, dates et chiffres (histoire d'un groupe, d'un livre, d'un tournage…)
  plutôt que « quel est le titre / qui est l'auteur ».
  **Avis sur les questions** (option de l'hôte au lancement, désactivée par défaut) : pendant la
  correction, chaque téléphone propose 👍 *Bonne* / 👎 *À revoir* ; le compteur s'affiche sur la TV
  et les avis cumulés apparaissent dans `/admin` (questions les plus contestées en premier). L'ordre des réponses d'un QCM est **mélangé à chaque
  question** (les réponses chiffrées sont triées dans l'ordre croissant). Un test
  (`test_quizduel_types`) refuse un paquet de moins de 10 questions, avec des doublons ou dont les
  mauvaises réponses se répètent d'une question à l'autre.

  **Points selon la rapidité** (option au lancement, activée par défaut) : une bonne réponse
  rapporte 100 points + jusqu'à 100 points de bonus de vitesse. Désactivée, chaque bonne réponse
  vaut 100 points quelle que soit la vitesse : les égalités sont possibles, et les classements
  et le podium affichent les ex aequo.

  Chronos configurables séparément pour le choix des thèmes préférés, la désignation du thème,
  et chaque question. 46 thèmes fournis (cinéma, histoire, sport, sciences, mythologie, jeux
  vidéo, etc.), à compléter ou enrichir via `/admin` — le format
  est inchangé, une IA peut générer un lot de questions à coller directement dans le paquet
  JSON du thème.
  Chrono configurable par question.
- **🤳 Tête en l'air** — façon Head's Up : le nom à deviner s'affiche en grand sur le téléphone
  du joueur, qui le colle sur son front sans regarder ; les autres donnent des indices à l'oral.
  L'ajout de noms personnalisés par les joueurs est **activable/désactivable** dans les
  paramètres. Chrono par tour configurable.
- **⏱️ Time's Up** — par équipes (2 équipes formées automatiquement). Même paquet de mots
  deviné sur **3 manches successives** (activables/désactivables séparément) : manche 1 on
  décrit librement, manche 2 un seul mot autorisé, manche 3 mime uniquement en silence. Chaque
  équipe joue des tours chronométrés (chrono configurable) jusqu'à épuisement du paquet, puis
  le paquet est repioché pour la manche suivante. Deux modes de manette configurables :
  - **Chacun son tour** : le joueur dont c'est le tour utilise son propre téléphone déjà connecté.
  - **Manette unique** : un seul téléphone (en plus du vidéoprojecteur) sert de manette pour
    toute la partie, peu importe l'équipe ou la personne physiquement en train de décrire — les
    joueurs se le passent à la main autour de la table.

  L'ajout de mots personnalisés par les joueurs est également activable/désactivable (un joueur
  peut ajouter des mots interdits : « Climatisation : refroidir, ventiler »). Entre deux tours,
  le décrivant suivant lance lui-même le chrono depuis son téléphone (ou l'hôte depuis l'écran).

  **📺 Partie sur un seul écran** : l'hôte saisit lui-même les joueurs (2 minimum, aucun téléphone
  requis) ; la carte et ses mots interdits s'affichent sur l'écran hôte, qui valide les réponses.
  En mode manette unique, la carte s'affiche aussi sur l'écran hôte. À 2 ou 3 joueurs, tout le
  monde joue dans une seule équipe (coopératif). **🧈 Pour du beurre** : pas de points, on compte
  seulement les mots trouvés.

  **🚫 Mots interdits (mode difficile, activé par défaut)** : chaque carte peut avoir une liste
  de mots interdits, affichés au décrivant pendant les manches 1 et 2 (pas au mime). S'il en
  prononce un, il appuie sur « Mot interdit dit » : −5 points pour l'équipe et la carte repart
  dans la pioche. Paquets propres dans `server/content/timesup/` (ex. **Data center**, 80 cartes),
  éditables dans `/admin` ; les paquets de Tête en l'air restent aussi disponibles (sans mots interdits).
- **🎨 Dessine & Passe** — façon Telestrations/téléphone arabe : chacun dessine un mot, passe
  son dessin au voisin qui doit deviner, qui passe sa réponse à un autre qui la dessine, etc.
  Revue finale animée de chaque chaîne complète. Chrono configurable (dessin / devinette).
- **🃏 Conteur** — façon Dixit : cartes abstraites générées proceduralement (aucune image
  copyrightée, tout est dessiné en SVG à la volée), indice du conteur, les autres choisissent
  une carte qui correspond, puis votent pour retrouver celle du conteur. Scoring fidèle aux
  règles classiques (0/2/3 points + bonus votes sur les leurres). Chrono configurable pour
  chacune des 3 phases (indice / choix / vote).
- **🍮 Blanc-Manger Coco** — une carte noire à trou est affichée, chaque joueur (sauf le juge du
  tour) complète le trou avec une carte blanche depuis sa main ; le juge découvre les
  combinaisons anonymement et choisit la plus drôle, qui remporte la manche. Le rôle de juge
  tourne à chaque manche. Chrono configurable (temps pour choisir sa carte / temps du juge).
- **💰 La Cagnotte** — quiz éliminatoire à tour de rôle (3 joueurs minimum, questions des
  paquets Quiz Duel en QCM / vrai-faux, niveau Facile / Mixte / Difficile) :
  1. **Chaîne** : chacun répond à son tour, sous un chrono de manche. Chaque bonne réponse
     fait monter l'échelle (20 → 50 → 100 → … → 1 000) ; une erreur ou un temps dépassé fait
     tout retomber à zéro. Avant de répondre, le joueur peut **mettre à l'abri** la valeur
     atteinte : elle part dans la cagnotte et lui rapporte autant de points.
  2. **Vote** : à la fin de la manche, chacun vote pour écarter un joueur. Égalité ou aucun
     vote : le joueur le moins efficace de la manche part. Le meilleur de la manche commence la
     suivante, avec un chrono un peu plus court à chaque fois.
  3. **Duel final** à deux : questions en alternance (5 chacun par défaut, puis mort subite),
     +100 par bonne réponse, et le vainqueur empoche toute la cagnotte.
  Réglages : durée de la première manche, temps par réponse, temps de vote, questions du duel.
- **🎭 Faux-Semblant** — jeu de bluff sur les définitions (3 joueurs minimum). Un mot rare
  s'affiche ; chacun invente sur son téléphone une **fausse définition crédible**. Toutes les
  définitions sont mélangées : celles des joueurs (les doublons sont fusionnés), **des fausses
  définitions fournies par le jeu** (2 par défaut, réglable de 0 à 3, toujours au moins 4 choix)
  et la vraie. Chacun vote pour celle qu'il croit vraie (impossible de voter pour la sienne).
  **100 pts** pour la vraie définition trouvée, **50 pts par joueur piégé** par la sienne. La TV
  révèle qui a écrit quoi et qui s'est fait avoir ; fin de partie avec le « roi du bluff ».
  Mode **🔎 Devinette seule** : pas d'écriture, on cherche la vraie parmi les définitions du jeu.
  Contenu : `server/content/bluff/` (293 mots en 5 paquets : mots rares, mots savants, et trois
  paquets plus accessibles — 💬 expressions françaises, 📲 anglicismes & mots d'Internet,
  😄 mots rigolos —, chacun avec sa vraie définition et 3 fausses),
  éditable dans `/admin` (mot, vraie définition, fausses définitions).
- **🔤 Pousse-Lettres** — jeu de lettres en équipes (2 joueurs minimum). Deux équipes formées au
  hasard, une piste de 17 lettres (B C D F G H I L M N O P R S T U V) au milieu de l'écran. À chaque
  tour une catégorie s'affiche ; le capitaine du tour (chacun son tour dans l'équipe) écrit **un
  seul mot** sur son téléphone pendant que les autres l'aident à voix haute. Chaque lettre du mot
  présente sur la piste avance d'une case vers le camp adverse, autant de fois qu'elle apparaît
  dans le mot (les lettres glissent une à une sur la TV). Une lettre poussée depuis la dernière
  case sort et compte pour l'équipe qui l'a poussée ; l'autre équipe peut ramener une lettre vers
  le milieu. Un mot ne peut être joué qu'une fois. **Contestation** : l'équipe adverse peut
  contester un mot (orthographe, catégorie) et tout le monde vote ; majorité de « refusé » → les
  lettres reviennent et le tour est perdu, sinon l'équipe rejoue aussitôt. Fin dès qu'une équipe a
  sorti l'objectif (5 par défaut) **et** que les deux équipes ont joué autant de tours ; égalité →
  l'équipe qui a joué en second gagne. Points : 100 par lettre sortie par son équipe, +200 pour
  l'équipe gagnante. Réglages : temps par tour, objectif, longueur de la piste, contestation.
  Contenu : `server/content/pousselettres/` (268 catégories : Classiques, En famille, Pop culture).
- **📏 À Vue de Nez** — jeu d'estimation (2 joueurs minimum). Une question dont la réponse est un
  nombre (« Combien de marches compte la tour Eiffel ? ») : chacun tape son estimation sur son
  téléphone. À la révélation, les réponses de tous se placent sur une **ligne graduée** à la TV, puis
  la vraie valeur tombe dessus, avec une petite explication. Variante choisie dans les réglages :
  - 🎯 **Le plus proche** : 300 / 200 / 100 pts aux trois plus proches (égalités partagées), +200 si pile ;
  - 🚫 **Sans dépasser** : pareil, mais une réponse au-dessus de la vraie valeur ne marque rien ;
  - ↔️ **Fourchette** : chacun donne un intervalle ; parmi ceux qui contiennent la réponse, les plus
    étroits marquent 300 / 200 / 100 pts (50 pour les suivants) ;
  - ⬆️⬇️ **Plus ou moins** : un joueur (chacun son tour) estime, les autres parient « plus » ou
    « moins » : +100 par pari juste, et l'estimateur gagne 100 pts par parieur trompé (300 si pile) ;
  - 🔀 **Mélange** : les quatre variantes tournent d'une question à l'autre.
  Réglages : variante, nombre de questions, temps de réponse, durée de la révélation, et
  **difficulté globale** (🎲 tout, 🟢 facile, 🟡 moyen = facile + intermédiaire, 🔴 difficile =
  intermédiaire + difficile, 🧠 expert) : chaque question a un niveau de 1 à 3. Contenu :
  `server/content/estimation/` (262 questions en 7 paquets : histoire, sciences, géographie, sport
  et jeux, pop culture, vie quotidienne, et 🏠 « Tout le monde sait (à peu près) », des questions
  faciles et accessibles pour jouer en famille), éditable dans `/admin` (question, réponse, unité,
  note, niveau).
- **🔗 Quatre à Quatre** — jeu de réflexion (1 joueur minimum). 16 mots affichés à la TV, qui forment
  4 groupes cachés de 4 (« des fromages », « ___ de terre »…). Chacun cherche **sur son téléphone, à
  son rythme** : il sélectionne 4 mots et valide. Groupe juste = rangé (et le 4e se range tout seul
  après 3) ; « presque » si 3 mots sur 4 vont ensemble. Erreurs limitées. La TV montre la
  progression de chacun (couleurs des groupes trouvés), puis révèle les 4 liens. Points : 100 par
  groupe, +100 si la grille est complète, +50 au premier qui la termine. Réglages : nombre de
  grilles, temps par grille, erreurs autorisées. Contenu : `server/content/quatre/` (26 grilles).
- **📅 Frise Express** — quiz chronologique (1 joueur minimum). Quelques cartes (événements,
  inventions, films, exploits sportifs) arrivent en vrac : chacun les touche dans l'ordre, du plus
  ancien au plus récent. La TV révèle ensuite la frise, date par date. Points : 40 par carte bien
  placée, +100 si la frise est parfaite, +50 à la première frise parfaite. Réglages : manches,
  cartes par manche (3 à 7), temps. Contenu : `server/content/frise/` (279 événements en 6 paquets :
  histoire, inventions & sciences, pop culture, sport, 🎥 cinéma & séries, 🎵 musique), éditable
  dans `/admin` (événement, année).
- **🗣️ Qui a dit ça ?** — jeu d'ambiance (3 joueurs minimum). Chacun répond en secret à 1 à 4
  questions sur lui-même (« ton surnom quand tu étais petit »). Les réponses s'affichent ensuite une
  à une, **sans nom**, et tout le monde vote pour l'auteur (l'auteur ne vote pas, on ne vote pas pour
  soi). +100 par auteur bien deviné, l'auteur gagne +50 par joueur qui se trompe. Contenu :
  `server/content/quiadit/` (70 questions, dont un paquet « En famille »).
  Variante **⭐ Célébrités** (dans les réglages, dès 1 joueur) : une citation ou une réplique culte
  s'affiche avec **6 noms** (ou 4, au choix) ; chacun répond sur son téléphone, puis la TV révèle
  l'auteur, la source et qui a répondu quoi. +100 si on trouve, + jusqu'à 50 de bonus de rapidité.
  Contenu : `server/content/citations/` (258 citations en 8 paquets : Citations célèbres, Répliques
  cultes — cinéma, séries —, Histoire & politique, Sciences & espace, Philosophes & sagesses,
  Littérature & poésie, Cinéma français, Dessins animés & jeux vidéo), éditable dans `/admin`. On
  coche les thèmes voulus ; les citations déjà posées reviennent en dernier (historique en base).
- **🔥 Sondage Maison** — jeu d'ambiance (3 joueurs minimum). « Qui serait le premier à paniquer dans
  un film d'horreur ? » : chacun vote en secret pour un joueur (soi-même compris), puis les barres de
  votes montent à la TV. +100 à ceux qui ont voté comme la majorité (égalités : toutes les
  personnes en tête comptent), +50 aux élus. Contenu : `server/content/sondage/` (80 questions
  bienveillantes, dont un paquet « En famille »).
- **🚦 Vrai ou Faux Éclair** — quiz express (1 joueur minimum). Des affirmations à la chaîne, ~6 s
  pour répondre VRAI ou FAUX sur deux gros boutons, puis la réponse et une courte explication. Bonne
  réponse : 50 pts + jusqu'à 50 de bonus de rapidité ; erreur : −20 (jamais sous 0 sur ce jeu) ; les
  séries de bonnes réponses s'affichent. Contenu : `server/content/eclair/` (644 affirmations, 310
  vraies et 334 fausses, en 11 paquets : animaux, corps humain, géographie, histoire, sciences &
  espace, cuisine & quotidien, sport & jeux, arts & culture, insolite, idées reçues, tout et
  n'importe quoi) + en option les ~190 « vrai ou faux » des packs du Quiz Duel (activé par défaut),
  soit plus de 830 affirmations. **Tirage** : chaque partie contient entre 40 et 60 % de VRAI (tiré
  au hasard), jamais plus de 3 réponses identiques d'affilée, et les affirmations jamais posées (ou
  posées il y a le plus longtemps) passent d'abord, grâce à l'historique en base.
- **🎩 So British !** — quiz d'anglais (1 joueur minimum). Une phrase en français s'affiche
  (« J'ai 20 ans », « Il pleut des cordes »…) avec **quatre versions en anglais** : une seule est
  juste, les autres sont des pièges classiques — faux amis (*actually*, *library*…), mot-à-mot
  (*I have 20 years*), fautes de grammaire typiques. Chacun choisit sur son téléphone ; la TV
  révèle la bonne version, qui a voté quoi et une explication. 100 pts + jusqu'à 50 de bonus de
  rapidité, pas de pénalité. Réglages : nombre de phrases, temps, difficulté (comme À Vue de Nez).
  Contenu : `server/content/english/` (284 phrases en 12 paquets, à tous les niveaux : les bases,
  faux amis, expressions imagées, grammaire piège, et des **ambiances** : ✈️ en voyage,
  🍽️ au restaurant, 🍻 au bar & en soirée, 💼 au travail, 🛍️ shopping & services, 🏥 santé &
  imprévus, 💬 small talk & rencontres, 🤙 anglais familier), éditable dans `/admin` (phrase,
  bonne version, 3 pièges, explication, niveau).
- **🎓 Révisions Flash** — pour **mémoriser des fiches** (1 joueur minimum, idéal aussi en solo).
  Chaque question interroge une fiche sous un angle tiré au sort : l'idée → la notion, la notion →
  l'auteur, l'exemple → la notion, la notion → l'idée (ou un seul angle, au choix). Quatre
  réponses, une seule juste ; la révélation affiche **la fiche complète** (notion, auteur, année,
  idée clé, exemple) sur la TV et sur chaque téléphone. Une fiche ratée par au moins la moitié des
  joueurs **revient trois questions plus tard sous un autre angle** (« 🔁 Rappel », désactivable) :
  la répétition aide à retenir. En fin de partie : les **fiches à revoir** (sur la TV) et la liste
  personnelle de chacun (sur son téléphone). 100 pts + jusqu'à 50 de rapidité. Réglages : nombre de
  questions, temps de réponse et de lecture, angle, difficulté. Contenu :
  `server/content/revision/` (150 fiches : 📈 théories économiques, 🏢 théories du management,
  💻 management des systèmes d'information, 🎤 rhétorique, 🧠 influence & manipulation — biais
  cognitifs, techniques d'influence, sophismes), éditable dans `/admin`. Ces fiches alimentent
  aussi 5 thèmes du Quiz Duel (donc de La Cagnotte et du Buzzer).
- **🧩 Rébus Emoji** — une suite d'emojis s'affiche en grand sur la TV (🦁👑 → *Le Roi lion*) :
  quel film, quelle série, quelle expression ou quel pays ? Deux façons de répondre : **4
  propositions** (100 pts + jusqu'à 50 de rapidité) ou **réponse tapée** (150 pts + rapidité ;
  accents, majuscules, article et petites fautes de frappe tolérés ; 3 essais ; l'indice des
  premières lettres apparaît à mi-temps). Contenu : `server/content/rebus/` (132 rébus : 🎬 films,
  📺 séries & émissions, 💬 expressions françaises, 🌍 pays & villes), éditable dans `/admin`.
- **🔔 Buzzer** — l'ambiance plateau télé (2 joueurs minimum). La question s'affiche **sans les
  réponses** ; le premier qui appuie sur le gros bouton rouge de son téléphone voit les
  propositions et a quelques secondes pour répondre. Juste : +100. Faux ou trop lent : −50
  (désactivable) et il est **bloqué** pour la question ; les buzzers se rouvrent pour les autres
  sur le temps restant. Questions : les thèmes du Quiz Duel (QCM, niveau mixte / classique /
  difficile).
- **🤥 Deux vérités, un mensonge** — aucun contenu à préparer (3 joueurs minimum). Chacun écrit
  sur son téléphone trois affirmations sur lui, dont une fausse. Puis, joueur par joueur, la TV
  les affiche et les autres votent pour le mensonge. Mensonge trouvé : +100 ; le menteur gagne
  +50 par joueur berné. Distinctions de fin : 😈 meilleur menteur et 🕵️ détecteur de mensonges.
- **🌡️ Thermomètre** — « De 0 à 10, la pizza à l'ananas, c'est acceptable ? » (3 joueurs
  minimum). Chacun donne son avis avec un curseur, puis **parie sur la moyenne du groupe**. La TV
  révèle la répartition des avis (histogramme) et la moyenne. Pari exact : 100 pts, −25 par point
  d'écart. Contenu : `server/content/thermo/` (80 questions : goûts & dégoûts, débats de soirée,
  « et toi ? », petits plaisirs du quotidien ; chaque question a les libellés de ses extrémités),
  éditable dans `/admin`.
- **🎯 Pari tenu** — une catégorie (« des marques de voiture »), des **paris secrets** : combien
  pouvez-vous en citer ? Le plus gros pari (à égalité : le premier arrivé) doit les citer **à voix
  haute** avant la fin du chrono (il peut dire « j'ai fini » plus tôt) ; les autres jugent ensuite
  sur leur téléphone. Tenu (ou égalité des votes) : +50 + 25 par réponse annoncée ; raté : +50
  pour chacun des autres. Contenu : `server/content/pari/` (90 catégories en 4 paquets, du
  classique à l'expert).
- **🔀 Anagrammes Express** — les lettres d'un mot sont mélangées, le thème est donné : le premier
  qui tape le bon mot marque le plus (150, 120, 90, puis 60). Une lettre de plus se dévoile à sa
  place à chaque quart du temps ; essais illimités, accents ignorés. Difficulté selon la longueur
  du mot. Contenu : `server/content/anagram/` (202 mots : animaux, pays, métiers, cuisine, objets,
  sports).
- **🌍 Où est-ce ?** — une ville, un monument, un site naturel ou un pays s'affiche : chacun pose
  son **épingle sur la carte du monde de son téléphone** (pincer pour zoomer, glisser pour se
  déplacer, toucher pour placer). La TV révèle la bonne position, toutes les épingles et les
  distances. Points : 150 × e^(−distance / échelle du paquet), 150 dans le mille ou si l'on touche
  le bon pays. Réglages : **tracé des frontières** (sans = on ne voit que les côtes), **noms des
  pays** (selon le zoom ; masqués quand il faut trouver un pays), **grandes villes en repère**
  (plus nombreuses en zoomant ; celles qui donneraient la réponse sont masquées), difficulté.
  **Plusieurs paquets cochés** : les lieux sont piochés à tour de rôle dans chaque paquet (un gros
  paquet n'écrase plus les petits), les lieux déjà joués reviennent en dernier. Option **🎯 les
  joueurs choisissent le thème** : à tour de rôle, un joueur choisit sur son téléphone parmi 3
  paquets cochés le thème des 1 à 5 prochains lieux (20 s, sinon tirage au hasard ; l'hôte peut
  aussi tirer au hasard). Chaque paquet démarre sur sa zone (monde, Europe, Amériques, France). Contenu :
  `server/content/geo/` (584 lieux en 13 paquets : capitales d'Europe, du monde et niveau expert,
  villes de France, d'Europe, des Amériques et grandes villes du monde, monuments, merveilles de la
  nature, îles, patrimoine de France, pays, et **55 événements historiques** — « Où a eu lieu la
  bataille de Waterloo ? » : l'année sert d'indice, le lieu précis s'affiche à la révélation). Carte : données **Natural Earth** (domaine public),
  préparées dans `public/shared/geo/` (vue monde 0,24 Mo, détail fin 1,5 Mo chargé seulement au
  zoom, 7 100 villes) et dessinées par `public/shared/geomap.js` (canvas, projection de Miller).
- **🚫 Mot interdit** — (3 joueurs minimum) à tour de rôle, un joueur fait deviner un maximum de
  mots en 60 s (30 à 120) **sans prononcer les 5 mots interdits** de la carte. Le joueur suivant
  est **arbitre** : il voit la carte sur son téléphone et buzze à la moindre faute (carte perdue).
  Les autres crient leurs réponses ; l'orateur touche « Trouvé » puis dit qui a trouvé, ou
  « Passer ». Le mot n'apparaît **jamais sur la TV** (les devineurs la regardent). Orateur +100
  par mot, devineur +50 ; 1 à 3 tours chacun. Contenu : `server/content/motinterdit/` (140 cartes :
  quotidien, loisirs, monde, travail & école).
- **🕵️ L'Intrus caché** — (3 joueurs minimum) tout le monde reçoit le même **lieu secret**… sauf
  l'intrus, qui reçoit la liste des 16 lieux possibles. Un joueur en interroge un autre à voix haute
  (choisi sur son téléphone), qui interroge ensuite quelqu'un d'autre (pas de retour immédiat). À
  la majorité des demandes (ou au chrono), on **vote** ; égalité = personne n'est accusé. Démasqué
  ou pas, l'intrus a une **dernière chance : deviner le lieu**. Points : civil qui vote pour
  l'intrus +100, intrus pas démasqué +200, lieu deviné +150. Contenu : `server/content/intrus/`
  (80 lieux : quotidien, loisirs, voyage, insolite).
- **⚖️ Plus ou moins** — deux éléments face à face : lequel est le plus grand, le plus peuplé, le
  plus haut, sorti en premier ? Chacun répond A ou B ; la TV révèle les deux valeurs. 100 pts +
  jusqu'à 50 de rapidité + **bonus de série** (+10 par bonne réponse d'affilée, jusqu'à +50). Les
  duels trop serrés sont écartés (écart minimal par paquet). Contenu : `server/content/plusmoins/`
  (224 éléments en 7 paquets : superficie et population des pays, hauteur des monuments, altitude
  des sommets, années de sortie de films, dates d'histoire, années de naissance de personnalités).
- **⚖️ Plaidoirie** — (3 joueurs minimum) une motion, sérieuse ou absurde (« Le lundi devrait être
  férié ») : un avocat plaide **pour**, l'autre **contre**, chacun avec un **procédé rhétorique
  imposé** à glisser (anaphore, prétérition, chiasme, question rhétorique, gradation…, avec
  définition et exemple sur son téléphone). Préparation, 60 s de plaidoirie chacun, puis le public
  vote pour le plus convaincant et dit si chaque procédé a été bien placé. +50 par vote, +50 si la
  majorité valide le procédé. Par défaut, chacun plaide au moins une fois. Contenu :
  `server/content/plaidoirie/` (80 motions : absurde, société, entreprise, philo).

Podium animé + confettis à la fin de soirée. 2 à 10 joueurs selon les jeux choisis.

## 🧠 Quorio : quiz en classe et arcade communautaire

Tout le hub (hors jeux de soirée, qui gardent leur style festif) suit la charte **MHBox Studio**,
visible et testable sur **`/charte`** (feuille de style `public/hub/hub.css`, outils `public/hub/hub.js`).

### Comptes et rôles (`/connexion`, `/compte`)

Un seul compte MHBox pour tout le hub, avec trois rôles :

| Rôle | Obtenu comment | Accès |
|---|---|---|
| **joueur** | inscription libre sur `/connexion` | arcade Quorio, rejoindre une partie |
| **prof** | créé par l'admin (ou rôle changé par l'admin) | + quiz en classe, séances, soirées jeux, modération de l'arcade |
| **admin** | compte `admin` créé au premier démarrage | + gestion des comptes et des rôles, `/admin` |

Chaque compte a un avatar, une couleur, une bio et un e-mail facultatif (connexion par pseudo ou
e-mail). Un changement de rôle ou une suppression déconnecte immédiatement le compte concerné.
Les connexions ratées sont limitées (10 par quart d'heure et par adresse IP).

### Quiz en classe (`/quiz`, rôle prof)

- **Bibliothèque** : éditeur des 8 types de questions (QCM, vrai/faux, réponse libre, curseur,
  remise dans l'ordre, association, nuage de mots, question ouverte), duplication,
  **import/export JSON et CSV** (tableur, séparateur `;`), import des exports de l'ancien Quorio.
- **Lancement** : PIN à 6 chiffres + QR code. Trois façons de jouer :
  - *en direct, rythme piloté* : la projection (`/quiz/projection`) affiche les questions, la
    révélation (histogramme, nuage, valeurs du curseur…) et le classement avec les gains ;
  - *en direct, rythme autonome* : chacun avance seul, la projection montre la progression ;
  - *devoir maison* : rythme autonome avec date limite, fermeture automatique.
- **Options** : points selon la rapidité ou points fixes (ex aequo possibles), correction après
  chaque question ou à la fin, corrigé montré ou non en fin de partie.
- **Élèves** : sans compte, sur `/` (un code à 6 chiffres redirige vers `/quiz/jouer`). Un jeton
  permet de reprendre après une coupure.
- **Pour une classe** : au lancement, « Qui joue ? » propose les classes du module Séance
  (*Classes & étudiants*). L'élève choisit alors son nom dans la liste au lieu d'un pseudo ; un nom
  déjà connecté est indisponible, un élève déconnecté peut reprendre sa place. Les résultats
  signalent les absents (ou, pour un devoir, ceux qui n'ont pas commencé).
- **Suivi des classes** (`/quiz#/classes`) : tableau élèves × quiz (taux de réussite, score et
  rang au survol), participation, moyennes par élève et par quiz, export CSV. Chaque prof y voit
  ses propres quiz (l'admin voit tout).
- **Historique et résultats** : réussite par question, tableau élève × question, réponses libres,
  export CSV.

### Arcade (`/arcade`, comptes joueurs)

- **Thèmes** créés par la communauté, avec une identité visuelle : icône, couleur, **catégorie**
  (Sciences, Histoire & géo, Sport…, filtre sur l'accueil et la liste des thèmes) et **motif** de
  bannière (pois, quadrillage, rayures, vagues, icône, confettis). Ils sont alimentés par des
  **questionnaires** (types notés uniquement) ; un prof peut officialiser un questionnaire, désigner
  des experts et modérer.
- **Validation des contributions** : le questionnaire d'un joueur (et chacune de ses
  modifications) attend la relecture d'un prof avant d'entrer dans les défis et les duels
  (`/arcade#/moderation`, compteur sur l'accueil). Un refus doit être motivé : l'auteur voit le
  message, corrige et renvoie. Validé, l'auteur devient *expert* du thème. Les questionnaires des
  profs et de l'admin sont validés d'office.
- **Import / export** : bouton « ⬆ Importer » d'un thème (JSON MHBox ou ancien Quorio, CSV du
  tableur, mêmes formats que la bibliothèque de quiz). Au-delà de 50 questions le fichier est
  découpé en plusieurs questionnaires ; les types non notés sont ignorés. Chaque questionnaire
  s'exporte en JSON (ou CSV avec `?format=csv`) par son auteur ou un prof.
- **Défis** de 5 à 15 questions (ou un questionnaire précis) : les questions jamais vues passent
  en premier. Points en ligne = 100 + bonus de rapidité jusqu'à 100, **×0,5 si la question a déjà
  été vue** ; une réponse hors délai vaut 0. Recharger la page ne relance pas le chrono.
- **Progression** : XP (somme des points, défis et duels), niveau général (Curieux → Légende),
  **niveau par thème** façon QuizUp (Novice → Légende du thème, affiché en duel), série de jours,
  couverture de chaque thème, record perso.
- **Succès** (16) : premier défi, sans-faute, éclair, duels gagnés, fantômes battus, explorateur
  d'un thème, auteur, questionnaire officialisé, niveaux… Calculés depuis l'historique (donc
  rétroactifs), annoncés en fin de défi ou de duel, grille avec progression sur le profil.
- **Classements** : général (semaine, mois, tout temps), par thème (dont *niveaux* : XP cumulée
  dans le thème), et *fast run* (défis sans
  faute d'au moins 5 questions, classés au temps cumulé).
- **Communauté** : fil d'activité, profils publics (`#/joueur/<pseudo>`).
- **Duel ⚔️** (façon QuizUp) : 1 contre 1 sur un thème, 7 questions (20 s au plus chacune),
  100 points + bonus de rapidité jusqu'à 100, **dernière question doublée**. Adversaire en direct
  si quelqu'un cherche un duel sur le même thème ; sinon, après quelques secondes, le **fantôme**
  d'un joueur (une de ses parties, rejouée avec ses vrais temps de réponse), ou un **robot** dont le
  niveau suit ta réussite sur le thème. **Défi entre amis** par code ou lien
  (`/arcade#/duel?code=XXXXX`), **revanche** à la fin. L'XP gagnée suit le barème en ligne (×0,5
  pour une question déjà vue) ; chaque duel compte comme un défi (niveau, série, fast run) et peut
  servir de fantôme. Bilan victoires-nuls-défaites sur le thème et le profil.
- **Ambiance** : écran VS animé avec compte à rebours 3-2-1, scores qui défilent et points qui
  s'envolent, meneur mis en couleur, couronne du vainqueur, **sons** synthétisés dans le navigateur
  (bonne/mauvaise réponse, tic-tac des 3 dernières secondes, victoire, niveau gagné), aucun fichier
  audio. Bouton 🔊/🔇 dans la barre de l'arcade, choix mémorisé.

## ⏱️ Séance de cours (ex-Chronopeda)

MHBox embarque aussi un outil pour piloter une séance de TP ou une épreuve, accessible depuis
**`/espace`** (portail organisateur) ou directement sur **`/seance`**.

- **Minuteur projetable** (`/seance/display`) : compte à rebours ou chronomètre, heure de fin,
  pause/reprise, ajout/retrait de minutes, alertes à 50/25/10/5 % du temps restant.
- **Badges de contraintes** (sans Internet, sans IA, calculatrice autorisée…) : catalogue
  modifiable, activés séance par séance.
- **TP réutilisables** avec checklist d'étapes, **classes & élèves** (import CSV `Nom;Prénom`).
- **Suivi en direct** : l'élève rejoint avec le code à 6 caractères (ou QR code / lien), coche
  ses étapes, peut se dire bloqué, lever la main, commenter, indiquer qu'il a terminé. Le prof voit
  tout en temps réel (avec un indicateur en ligne/hors ligne) ; la projection peut afficher une
  synthèse de classe en mode nominatif, anonymisé ou statistique.
- **File des mains levées** : ordre d'arrivée et temps d'attente en direct, l'élève bloqué et son
  commentaire mis en avant. « 👀 Je passe voir » prévient l'élève sur son téléphone (« ton
  enseignant arrive »), « ✓ Résolu » baisse sa main. Une main relevée repasse en fin de file.
- **Tiers-temps** (PAP, PAI, aménagement d'examen) : bouton « + ⅓ temps » par élève dans le tableau
  de bord. L'élève voit son propre compte à rebours et son heure de fin ; le minuteur continue
  jusqu'à la fin du plus long tiers-temps (alerte « Fin du tiers-temps »). Le réglage est mémorisé
  sur l'élève de la classe et repris aux séances suivantes.
- **Message à la classe** : bandeau sur la projection et notification (vibration) sur les
  téléphones, messages rapides (« Pensez à sauvegarder »…), bouton pour retirer le bandeau.
- **Export CSV** des résultats (détail par étape).

**Rejoindre** : les élèves vont sur la même page que les joueurs (`/`). Un code à **4 lettres**
= soirée jeux, un code à **6 caractères** = séance de cours (redirection automatique vers
`/seance/join`).

**Comptes** : au premier démarrage, un compte `admin` est créé avec le mot de passe
`ADMIN_PASSWORD` (ou `changeme123`, avec changement obligatoire à la première connexion). Les
comptes prof se créent dans l'onglet *Compte* de la séance ou sur `/compte` (voir
[Comptes et rôles](#comptes-et-rôles-connexion-compte)). La connexion se fait sur `/connexion`. **Un compte connecté peut aussi lancer une soirée jeux**
sur `/host` sans ressaisir `HOST_PASSWORD`.

**Sécurité** (renforcée lors de l'intégration) : les commandes du minuteur/badges exigent une
session enseignant ; chaque élève agit uniquement sous l'identité attachée à son socket (jeton de
reconnexion privé, impossible de cocher pour un autre ni de reprendre le nom d'un élève connecté) ;
la projection et les élèves ne reçoivent jamais la liste nominative complète ; tout texte saisi par
un élève est échappé ; l'export CSV est protégé contre l'injection de formules.

**Données** : base **PostgreSQL** (service `postgres` du `docker-compose.yml`, volume
`mhbox_pgdata`), configurée par `DATABASE_URL`. Les sessions de connexion y sont aussi stockées :
un redémarrage ne déconnecte plus personne. Variables utiles : `PUBLIC_URL` (lien encodé dans les
QR codes), `SESSION_SECRET` (sinon généré et conservé en base). Voir
[Base de données](#base-de-données-postgresql).

> Les soirées jeux, elles, restent entièrement en mémoire comme avant.

## 📋 Épreuves (ex-Top épreuve)

Outil prof (`/epreuve`, compte prof ou admin) : consignes, chronomètre et planning de passage
projetés en salle d'examen, pilotés depuis le téléphone. Chaque prof voit ses épreuves, l'admin voit
tout. L'écran de projection (`/epreuve/#ecran-IDENTIFIANT`) s'ouvre sans compte avec son lien, sans
le journal des incidents ; il montre les noms saisis : préférez des numéros si la salle est ouverte.

- **Écrit sur table** : une carte par épreuve (cadran qui se vide, couleur selon l'état : en cours,
  dernier quart d'heure, dernières minutes, tiers temps, terminé), jalons (début, sortie autorisée,
  fin, fin du tiers temps), règle graduée et interdits illustrés. **En-tête de copie** dessiné
  d'après le modèle national (CCYC ©DNE) : zones personnelles numérotées (nom, prénoms, numéros
  de la convocation, date de naissance), zones de l'épreuve pré-remplies une lettre par case
  (examen, spécialité, épreuve, matière, session, repère, académie). Il s'affiche en grand, avec sa
  légende, pendant la consigne « Remplissez l'en-tête de chaque copie », et en aperçu dans les réglages.
  Pilotage : démarrer maintenant, ±1 / ±5 min, **suspendre** (alarme, incident) : la durée perdue
  est rendue à la reprise.
- **Oraux en plusieurs temps** (BTS SIO E6 SISR/SLAM, ou temps libres) : le planning conseillé est
  posé à l'ouverture du pilotage, sans passer par les réglages. **Chaque candidat peut être démarré à
  tout moment**, même si un autre est déjà lancé : si la commission est occupée, son entretien attend
  qu'elle se libère (jamais deux entretiens en même temps). Ajustements à la volée : temps suivant,
  ±1 / ±5 min, **pause** d'un candidat (temps figé puis rendu), absent, ajout d'un candidat, annuler
  la dernière action ; réglage fin d'un créneau dans « Ajuster un créneau précisément ». Le bandeau
  « Commission » dit qui est devant le jury et qui suit.
- Tiers temps (écrit et pratique, oral, ou les deux), écarts à la circulaire signalés, journal
  horodaté à copier pour le procès-verbal, message affiché en bas de l'écran, fond sombre, plein écran.
- Données : table `epreuves` (document JSON + révision, contre les modifications concurrentes) ;
  temps réel par le namespace Socket.IO `/epreuve`. Le calcul des créneaux est dans
  `public/epreuve/scheduler.js` (testé par `tests/test_epreuve.js`).

## Base de données (PostgreSQL)

- **Connexion** : variable `DATABASE_URL` (ex. `postgres://mhbox:motdepasse@localhost:5432/mhbox`).
  Le mot de passe peut aussi être fourni à part dans `PGPASSWORD` (c'est ce que fait le
  `docker-compose.yml`, ce qui évite d'encoder les caractères spéciaux dans l'URL).
  Taille du pool : `PG_POOL_MAX` (10 par défaut).
- **Migrations versionnées** : fichiers `server/migrations/NNN_nom.sql`, appliqués automatiquement
  au démarrage dans l'ordre, chacun dans une transaction, et notés dans la table
  `schema_migrations`. Un verrou PostgreSQL empêche deux instances de migrer en même temps.
  Pour faire évoluer le schéma : ajouter `004_ma_modif.sql` (ne jamais modifier une migration
  déjà déployée).
- **Historique des questions** (`question_history`, module `server/seenHistory.js`) : Quiz Duel,
  Vrai ou Faux Éclair, Où est-ce ? et Qui a dit ça ? (célébrités) notent chaque question posée
  avec sa date. Le tirage propose d'abord les questions jamais posées, puis les moins récentes :
  on ne retombe sur une question qu'après avoir fait le tour des autres, même après un
  redémarrage. Pour repartir de zéro : `DELETE FROM question_history;`.
- **Démarrage** : le serveur attend PostgreSQL (jusqu'à ~30 s), applique les migrations, crée le
  compte `admin` et les badges par défaut si la base est vide, puis ouvre le port.
- **Sauvegarde** : `docker exec mhbox-postgres pg_dump -U mhbox mhbox > sauvegarde.sql`.

## Tester

Des tests automatisés simulent un hôte + plusieurs joueurs via Socket.IO pour vérifier
que chaque mini-jeu fonctionne de bout en bout (rôles, votes, scoring, transitions), ainsi que
le module Séance (REST, temps réel, contrôles d'accès). Ils tournent sur un **PostgreSQL de test
jetable** : `npm test` crée une base vide, démarre le serveur dessus (port 3000), lance tous les
fichiers de test puis supprime la base.

```bash
npm install                                        # installe aussi socket.io-client et pg
docker compose -f docker-compose.test.yml up -d    # PostgreSQL de test (en RAM, port 15432)
npm test                                           # toute la suite
node tests/run.js test_seance                      # un seul fichier
docker compose -f docker-compose.test.yml down     # arrêter le PostgreSQL de test
```

Autre serveur PostgreSQL : `TEST_DATABASE_URL=postgres://user:mdp@hote:port/postgres` (le compte
doit pouvoir créer des bases). `KEEP_TEST_DB=1` conserve la base après les tests pour l'inspecter.

## Lancer une soirée : le parcours

1. **Connexion hôte** : `/host` demande un mot de passe (variable d'environnement
   `HOST_PASSWORD`, voir plus bas). Ça évite qu'un inconnu tombant sur ton domaine
   puisse lancer/piloter une partie à ta place.
2. **Étape 1 — Choix des jeux** : coche un ou plusieurs mini-jeux (dans l'ordre de clic
   = ordre de jeu dans la soirée), ou **⚡ Soirée express** (Quiz Duel automatique sur tous les
   paquets, direct au récapitulatif). Le salon est créé dès l'ouverture : le code et la liste
   des joueurs restent visibles à droite pendant tout l'assistant.
3. **Étape 2 — Paramètres & filtres par tag** : pour chaque jeu sélectionné, choisis
   les paquets de contenu à utiliser (des boutons "Tout cocher"/"Tout décocher" permettent
   d'aller vite). S'il y a plusieurs tags disponibles (définis dans `/admin`), des puces de
   filtre apparaissent pour ne montrer que les paquets pertinents. Pour Quiz Duel, chaque
   paquet coché devient un **thème** jouable au sens du jeu (voir ci-dessus) ; le nombre de
   manches et tous les autres réglages (auto/manuel, chronos, vote 👍/👎, mode équipe,
   thèmes par joueur, méthode de désignation) sont regroupés en blocs repliables, avec une
   recherche de paquets.
4. **Étape 3 — Récapitulatif** : résumé de la soirée, durée de la **🎬 présentation avant
   chaque jeu** (aucune, 5, 8 — par défaut — ou 12 s), puis le gros bouton de lancement.
   **💾 Enregistrer ces réglages** garde la soirée (jeux dans l'ordre, paquets, réglages de chaque
   jeu, présentation) sous un nom ; elle réapparaît à l'étape 1 dans **⭐ Mes soirées
   enregistrées** : « Charger » mène directement au récapitulatif (les paquets ajoutés depuis sont
   cochés, ceux supprimés retirés). Stockage : `localStorage` de l'appareil hôte (30 soirées max).
5. **Avant chaque jeu**, la TV et les téléphones affichent le nom du jeu, son genre, sa règle
   en une phrase et un compte à rebours (l'hôte peut le passer). Côté serveur : phase `INTRO`,
   événement `game:intro`, rejoué aux joueurs qui se reconnectent ; `HV_INTRO_SECONDS` change la
   durée par défaut (les tests la mettent à 0).

### ⏱️ Minuteurs, tours de jeu et écrans de fin

- **Minuteurs synchronisés** (`public/shared/hvtime.js`) : chaque écran se cale sur l'heure du
  serveur (`GET /api/time`) ; les barres de temps se vident en continu (animation `transform`,
  fluide même sur une box TV) et les chronos ronds dessinent un anneau qui se vide. Ils ne
  repartent plus de zéro quand l'écran est redessiné (vote reçu, reconnexion…) : un minuteur
  inséré démarre avant l'affichage (`MutationObserver`), et les jeux envoient la durée totale
  (`data-hv-total`, `totalMs` pour Quiz Duel). Sur les navigateurs de TV sans Web Animations ni
  `CSS.registerProperty`, barres et anneaux sont mis à jour à chaque tick (200 ms) au lieu de rester figés.
- **Sur les téléphones**, tout jeu avec une échéance affiche une barre en haut de l'écran et les
  secondes restantes (sauf si le jeu a déjà son propre chrono).
- **À qui de jouer ?** Quand un seul joueur agit (capitaine de Pousse-Lettres, conteur, juge,
  devineur, estimateur, joueur qui répond à La Cagnotte, tour de parole d'Undercover…), la TV
  affiche un bandeau « 🎯 À *Prénom* de jouer » et le téléphone concerné « C'est à toi ! » (avec
  une vibration), les autres « À *Prénom* de jouer ».
- **Écrans de fin harmonisés** : même podium (ex aequo partagés) à la fin de chaque jeu, entre
  deux jeux (« Classement général ») et en fin de soirée, suivi du même tableau de statistiques.
- **Animations** : un écran réaffiché à l'identique ne rejoue plus ses animations d'entrée ; les
  apparitions n'utilisent plus de flou animé (coûteux sur les TV) ; pas de flou d'arrière-plan en
  mode `/tv`.

### 🎛️ Ambiance : bruitages et animations

L'écran hôte / TV joue de petits sons synthétisés (aucun fichier audio, volume bas, sons
feutrés) aux moments clés : un joueur rejoint, début d'un jeu ou d'une manche, nouvelle question,
réponse reçue (clic discret), tout le monde a répondu, révélation, 3 dernières secondes d'un
chrono, et pour La Cagnotte bonne / mauvaise réponse, mise à l'abri et élimination ; petit arpège
en fin de jeu. Des **animations** légères accompagnent la partie (apparitions en cascade, halo sur la
bonne réponse, lettres qui glissent…), désactivées si l'appareil demande moins de mouvement.

L'hôte active ou coupe **🔊 Bruitages**, **✨ Animations** et **🎉 Confettis** (pluie de
confettis des podiums et fins de jeu ; coupés aussi quand les animations le sont) dans l'étape
« Réglages » (bloc « Ambiance de l'écran TV ») ou à tout moment avec les boutons 🔊, ✨ et 🎉 en bas
à droite. Le choix est
mémorisé sur l'appareil de l'hôte et relayé par le serveur à la TV (`/tv`) et aux téléphones
(événements `host:prefs` → `room:prefs`). Code : `public/shared/sfx.js`, `applyAmbiance()` dans
`public/host/host.js`.

### 📺 Afficher la soirée sur la TV (`/tv`)

Crée et pilote la soirée depuis ton PC (`/host`), puis ouvre **`/tv`** sur le navigateur de la
box (Freebox…), d'une TV connectée ou de n'importe quel écran, et tape le code à 4 lettres
(ou ouvre directement `/tv?code=ABCD`). La TV affiche en direct exactement l'écran de l'hôte,
pour **tous les jeux**, mais **sans aucun bouton** : elle ne pilote rien. Pas de mot de passe :
le code suffit, cet écran étant de toute façon fait pour être vu par tous (les infos secrètes
partent sur les téléphones ; en Time's Up joué sur un seul écran, la carte reste masquée sur la
TV). La TV retient le code et se reconnecte seule après une coupure ; si le serveur a été mis à
jour entre-temps, elle **se recharge d'elle-même** pour ne pas garder l'ancienne version en mémoire. En Quiz Duel automatique,
l'enchaînement vers le jeu suivant est fait par le serveur : la soirée va jusqu'au bout même si
l'onglet du PC est fermé. Les autres jeux se pilotent toujours depuis le PC.
L'écran de l'hôte comme celui de la TV se **mettent à l'échelle de la fenêtre** pendant le jeu :
tout tient à l'écran, sans avoir à faire défiler.

Un bouton **🛑 Terminer la soirée** reste accessible en permanence (coin bas-droit de l'écran
host) une fois la soirée lancée — il affiche immédiatement le classement final, à n'importe
quel moment, sans attendre la fin du jeu en cours. Pratique pour arrêter et relancer une
nouvelle soirée sans redémarrer le serveur. À l'écran final, **🔁 Nouvelle soirée · même code**
remet la salle au lobby en gardant le code : les joueurs et la TV restent connectés (scores
remis à zéro, joueurs déconnectés retirés), et le parcours de lancement repart avec les
réglages de la soirée précédente.

**Un refresh de la page host (ou une coupure réseau) ne fait plus perdre la partie** :
l'hôte se reconnecte automatiquement à son salon (token stocké dans le navigateur) et
retrouve exactement l'écran où il en était — même chose côté joueurs, y compris si leur
téléphone se met en veille ou change de réseau en pleine partie (c'était la cause la
plus probable de "ça ne marche pas quand je teste" : Socket.IO reconnecte silencieusement
avec un nouvel identifiant réseau, et sans identité stable le joueur devenait invisible
pour le serveur). Chaque joueur a maintenant un identifiant stable indépendant de sa
connexion réseau, donc ses votes/réponses continuent d'être comptés après une coupure.

**Code + pseudo dans l'URL du joueur** : après avoir rejoint, l'URL du navigateur du joueur
se met à jour automatiquement en `?code=XXXX&name=Pseudo`. Un lien du type
`https://party.hvlt.fr/?code=XXXX&name=Alice` permet de rejoindre directement sans ressaisir
le code ni le pseudo (pratique pour un lien partagé ou un favori) — ce n'est pas un mécanisme
sécurisé (n'importe qui avec ce lien peut se faire passer pour "Alice"), mais ce n'est pas
l'objectif ici : la reconnexion fiable en cours de partie repose elle sur le token privé
stocké dans le navigateur, pas sur l'URL.

## Sécurité : mots de passe hôte et admin

Deux mots de passe séparés, tous deux via variables d'environnement (fichier `.env` non
versionné en local, onglet *Environment* sur Dokploy) :

- `HOST_PASSWORD` — pour lancer/piloter une soirée sur `/host`.
- `ADMIN_PASSWORD` — pour gérer le contenu sur `/admin`.

Avec le `docker-compose.yml` fourni, elles sont **obligatoires** (le déploiement échoue si
elles manquent dans `.env`), tout comme `POSTGRES_PASSWORD`. Hors Docker, si l'une n'est pas
définie, une valeur par défaut `changeme123` est utilisée avec un avertissement dans les logs.

## Lancer en local (test rapide)

Avec Docker (application + PostgreSQL) :

```bash
cp .env.example .env      # puis remplir les mots de passe
# décommenter "ports: - 3000:3000" dans docker-compose.yml
docker compose up -d --build
```

Sans Docker pour l'application (PostgreSQL déjà disponible quelque part) :

```bash
npm install
DATABASE_URL=postgres://mhbox:motdepasse@localhost:5432/mhbox npm start
# Écran host  : http://localhost:3000/host
# Manette     : http://localhost:3000/
```

## Déploiement sur Dokploy

1. Pousse ce dossier dans un repo Git (GitHub/Gitea/GitLab...).
2. Dans Dokploy : **Create Application → Docker Compose** (pas "Application" simple,
   pour bien utiliser le `docker-compose.yml` fourni).
3. Renseigne l'URL du repo, branche, et le chemin du `docker-compose.yml` à la racine.
4. Dans l'onglet **Environment**, renseigne les variables de `.env.example`
   (`POSTGRES_PASSWORD`, `HOST_PASSWORD`, `ADMIN_PASSWORD`, éventuellement `PUBLIC_URL`).
   Dokploy les écrit dans le `.env` lu par `docker-compose.yml`.
5. Dokploy détecte le service `party-clash` exposé sur le port interne `3000` ; le service
   `postgres` n'est pas exposé (réseau interne uniquement, données dans le volume `mhbox_pgdata`).
6. Configure ton domaine (ex : `party.hvlt.fr`) dans l'onglet **Domains**, avec le port `3000`
   — Dokploy/Traefik gère le HTTPS automatiquement.
7. Déploie. L'écran host est sur `https://party.hvlt.fr/host`, les joueurs rejoignent sur
   `https://party.hvlt.fr/`.

> ⚠️ Le jeu utilise Socket.IO en WebSocket : vérifie juste que le proxy (Traefik, géré par
> Dokploy) autorise les upgrades WebSocket — c'est le comportement par défaut.

## Interface d'administration du contenu

Accessible sur `/admin` (ex : `https://party.hvlt.fr/admin`), protégée par un mot de passe.

- **Mot de passe** : défini via la variable d'environnement `ADMIN_PASSWORD` (à ajouter dans
  Dokploy, onglet *Environment*). Si elle n'est pas définie, le mot de passe par défaut
  `changeme123` est utilisé — un avertissement s'affiche dans les logs du conteneur pour te le
  rappeler. **Change-le avant de mettre le site en public.**
- Une fois connecté, tu vois chaque mini-jeu qui a du contenu (Quiplash, Undercover, Quiz Duel,
  Tête en l'air (partagé avec Time's Up), Dessine & Passe, Blanc-Manger Coco — Conteur n'a pas
  besoin de contenu, ses cartes sont générées) :
  - **Créer** un nouveau paquet (ex : "Soirée BTS SIO 2027")
  - **Éditer** un paquet existant avec un formulaire adapté au type de contenu :
    - Quiplash / Tête en l'air / Dessine & Passe : une liste de textes simples (prompts / noms / mots)
    - Undercover : des paires de mots (mot civil / mot imposteur)
    - Quiz Duel : icône du thème, puis des blocs question + choix + bonne réponse + **explication**,
      avec une recherche dans les questions et une barre Enregistrer toujours visible
    - Onglet **👍/👎 Avis des joueurs** : les questions les moins bien notées, à revoir
    - Blanc-Manger Coco : deux listes séparées (cartes noires à trou, cartes blanches)
    - Chaque paquet a aussi un champ **thèmes/tags** (ex : "culture générale, sport, facile") —
      ce sont ces tags qui alimentent les filtres proposés à l'hôte à l'étape 2 du parcours de
      lancement, pour retrouver plus vite le bon paquet quand il y en a beaucoup.
  - **Supprimer** un paquet
- Les modifications écrivent directement les fichiers `.json` dans `server/content/`, donc
  elles sont immédiatement visibles côté hôte au prochain lancement de partie — pas besoin de
  redéployer.

## Ajouter facilement du contenu (questions, mots, paires…)

Le plus simple est d'utiliser l'interface `/admin` ci-dessus. Si tu préfères éditer les
fichiers à la main (ou scripter un import en masse), chaque jeu lit tous les fichiers
`.json` présents dans son dossier `server/content/<jeu>/` :

| Jeu | Dossier | Format |
|---|---|---|
| Quiplash | `server/content/quiplash/` | `{ "name": "...", "prompts": ["...", ...] }` |
| Undercover | `server/content/undercover/` | `{ "name": "...", "pairs": [["MotCivil","MotImposteur"], ...] }` |
| À Vue de Nez | `server/content/estimation/` | `{ "name": "...", "icon": "📏", "questions": [{ "q": "...", "answer": 1665, "unit": "marches", "note": "...", "level": 2 }] }` (niveau 1 facile, 2 moyen, 3 difficile) |
| Révisions Flash | `server/content/revision/` | `{ "name": "...", "icon": "📈", "cards": [{ "concept": "La main invisible", "author": "Adam Smith", "year": "1776", "idea": "...", "example": "...", "level": 1 }] }` (auteur, année et exemple facultatifs) |
| Rébus Emoji | `server/content/rebus/` | `{ "name": "...", "icon": "🎬", "hint": "Un film", "items": [{ "emoji": "🦁👑", "answer": "Le Roi lion", "alts": ["..."], "level": 1 }] }` |
| Thermomètre | `server/content/thermo/` | `{ "name": "...", "icon": "🍕", "questions": [{ "q": "La pizza à l'ananas, c'est acceptable ?", "low": "Crime culinaire", "high": "Chef-d'œuvre" }] }` |
| Pari tenu | `server/content/pari/` | `{ "name": "...", "icon": "🎯", "categories": ["des marques de voiture", ...] }` |
| Anagrammes Express | `server/content/anagram/` | `{ "name": "...", "icon": "🐾", "words": ["girafe", ...] }` (4 à 14 lettres) |
| Où est-ce ? | `server/content/geo/` | `{ "name": "...", "icon": "🏛️", "view": [-25, 34, 45, 71], "scale": 350, "ask": "la capitale", "hintAt": "question", "items": [{ "name": "Lisbonne", "lat": 38.72, "lon": -9.14, "level": "facile", "hint": "Portugal" }, { "name": "la France", "country": "FRA", "level": "facile" }] }` (`view` = zone de départ [lonMin, latMin, lonMax, latMax] ; `scale` en km ; `country` = code ISO à 3 lettres de Natural Earth ; `hintAt` : `question` ou `reveal` ; facultatifs : `prompt` = formule de la question, ex. « Où a eu lieu », et `note` par lieu = précision affichée à la révélation) |
| Mot interdit | `server/content/motinterdit/` | `{ "name": "...", "icon": "🏠", "cards": [{ "word": "Parapluie", "forbidden": ["pluie", "ouvrir", "mouillé", "baleines", "averse"] }] }` (exactement 5 mots interdits) |
| L'Intrus caché | `server/content/intrus/` | `{ "name": "...", "icon": "🏙️", "places": [{ "name": "Une boulangerie", "icon": "🥖" }] }` |
| Plus ou moins | `server/content/plusmoins/` | `{ "name": "...", "icon": "🗺️", "question": "Lequel est le plus grand ?", "unit": "km²", "more": true, "kind": "number", "minRatio": 1.15, "note": "...", "items": [{ "name": "la France", "value": 551695, "note": "..." }] }` (`more: false` = le plus petit gagne, ex. le plus ancien ; `kind: "year"` accepte les années négatives = av. J.-C. ; `minRatio` ou `minGap` = écart minimal pour former un duel) |
| Plaidoirie | `server/content/plaidoirie/` | `{ "name": "...", "icon": "🤪", "motions": ["Le lundi devrait être férié.", ...] }` |
| So British ! | `server/content/english/` | `{ "name": "...", "icon": "🎩", "items": [{ "fr": "J'ai 20 ans.", "en": "I am 20 years old.", "traps": ["I have 20 years.", "...", "..."], "note": "...", "level": 1 }] }` |
| Quatre à Quatre | `server/content/quatre/` | `{ "name": "...", "icon": "🔗", "puzzles": [{ "groups": [["Lien du groupe", "mot1", "mot2", "mot3", "mot4"], ... 4 groupes] }] }` (16 mots différents) |
| Frise Express | `server/content/frise/` | `{ "name": "...", "icon": "📅", "events": [{ "label": "Prise de la Bastille", "year": 1789 }] }` (année négative avant J.-C. ; pas de date dans l'intitulé) |
| Qui a dit ça ? | `server/content/quiadit/` | `{ "name": "...", "icon": "🗣️", "prompts": ["Ton surnom quand tu étais petit(e)", ...] }` |
| Qui a dit ça ? · célébrités | `server/content/citations/` | `{ "name": "...", "icon": "⭐", "quotes": [{ "q": "Je pense, donc je suis.", "author": "René Descartes", "others": ["5 faux auteurs", "..."], "source": "Discours de la méthode (1637)." }] }` |
| Sondage Maison | `server/content/sondage/` | `{ "name": "...", "icon": "🔥", "questions": ["Qui serait le meilleur espion ?", ...] }` |
| Vrai ou Faux Éclair | `server/content/eclair/` | `{ "name": "...", "icon": "🚦", "statements": [{ "q": "...", "correct": true, "explication": "..." }] }` |
| Pousse-Lettres | `server/content/pousselettres/` | `{ "name": "...", "icon": "🔤", "categories": ["Un fruit", "Un métier"] }` |
| Faux-Semblant | `server/content/bluff/` | `{ "name": "...", "icon": "📖", "words": [["Mot", "Vraie définition", "Fausse 1", "Fausse 2", "Fausse 3"]] }` |
| Quiz Duel (et La Cagnotte, le Buzzer) | `server/content/quizduel/` | `{ "name": "...", "icon": "🎬", "questions": [{ "q": "...", "choices": ["a","b","c","d"], "correct": 0, "explication": "..." }] }` (aussi `{ "type": "vrai_faux", "q": "...", "correct": true }`) — **chaque fichier = un thème jouable**, 46 fournis ; `tests/test_quizduel_contenu.js` vérifie qu'ils sont bien formés |
| Tête en l'air | `server/content/headsup/` | `{ "name": "...", "names": ["...", ...] }` (3 paquets : célébrités, 📼 années 80-90, 📱 années 2000-2010 ; aussi jouables dans Time's Up) |
| Time's Up | `server/content/timesup/` (+ les paquets `headsup/`) | `{ "name": "...", "cards": [{ "word": "Climatisation", "forbidden": ["refroidir", "ventiler"] }, ...] }` |
| Dessine & Passe | `server/content/drawchain/` | `{ "name": "...", "words": ["...", ...] }` |
| Conteur | *(aucun fichier requis — cartes procédurales)* | — |
| Blanc-Manger Coco | `server/content/blancmanger/` | `{ "name": "...", "blackCards": ["... ______ ...", ...], "whiteCards": ["...", ...] }` |

## Architecture

```
server/
  index.js          → serveur Express + Socket.IO, dispatch générique vers le jeu actif
  db.js              → pool PostgreSQL, migrations au démarrage, données initiales
  migrations/        → schéma versionné (001_initial.sql, 002_…)
  session.js         → sessions de connexion des comptes, stockées dans PostgreSQL
  seance/index.js    → module Séance de cours (REST /api/seance + namespace Socket.IO /seance)
  hostAuth.js        → API auth hôte (mot de passe pour lancer une soirée)
  admin.js           → API admin (auth + CRUD des paquets de contenu, avec tags)
  room.js            → Room générique (joueurs à identité stable, cache de resynchronisation)
  hub.js             → transitions entre mini-jeux (fin de manche → jeu suivant)
  content.js         → chargeur générique des paquets de contenu par type de jeu
  timerUtil.js       → petit helper de minuteur partagé par les modules de jeu
  games/
    index.js         → registre des mini-jeux disponibles
    quiplash.js, undercover.js, quizduel.js, headsup.js, timesup.js,
    drawchain.js, dixit.js, blancmanger.js
  content/<jeu>/*.json → paquets de contenu (extensible, voir tableau ci-dessus)
public/
  host/host.js       → auth + parcours en 3 étapes + rendu de chaque mini-jeu
  player/player.js   → identité stable + reconnexion + manette mobile
  admin/admin.js     → interface d'administration du contenu (CRUD + tags)
  shared/style.css   → thème visuel "party" (couleurs vives, animations CSS)
  shared/cards.js    → générateur procédural déterministe de cartes abstraites (Conteur)
```

### Comment marche la reconnexion (host & joueurs)

- Chaque salon a un `hostToken` secret (connu seulement du navigateur de l'hôte) et
  chaque joueur a un `playerId` stable + un `playerToken` secret, stockés dans le
  `localStorage` du navigateur — pas dans l'URL, pas dans le socket.id qui change à
  chaque reconnexion réseau.
- `room.js` mémorise le dernier événement pertinent envoyé à la salle (`lastActivate`,
  `lastReveal`, `lastFinished`, `lastPartyEnd`, et le dernier `game:privateData` par
  joueur). Quand un socket se reconnecte (`host:reconnect` / `player:reconnect`), le
  serveur rejoue simplement ces événements vers CE socket — les gestionnaires déjà
  branchés côté client (`socket.on('game:activate', ...)`, etc.) réaffichent alors le
  bon écran automatiquement, sans code de synchronisation dédié à écrire dans chaque
  mini-jeu.
- Les salons inactifs depuis plus de 6h sont nettoyés automatiquement en mémoire.

Chaque module de jeu expose 3 fonctions : `start(room, io, config)`,
`onPlayerAction(room, io, socket, action, payload)`, `onHostAction(room, io, socket, action, payload)`.
Pour ajouter un 7ᵉ mini-jeu : créer `server/games/monjeu.js` avec ces 3 fonctions, l'ajouter
au registre dans `server/games/index.js`, puis ajouter le rendu correspondant dans
`host.js`/`player.js` (fonctions `renderMonjeu`/`pMonjeuActivate` suivant le même pattern
que les jeux existants).

Les parties de soirée vivent en mémoire le temps de la soirée (comme une vraie partie
Jackbox). Seul l'espace *Séance de cours* utilise la base PostgreSQL (`server/db.js`), avec ses routes
dans `server/seance/` (REST `/api/seance/*`, namespace Socket.IO `/seance` isolé des jeux) et ses
pages dans `public/seance/`.

## Idées d'évolution

- Undercover : ajouter la "dernière chance" de Mr. White (deviner le mot civil pour gagner
  seul quand il est éliminé).
- Dessine & Passe : scoring plus fin (comparaison floue mot final / mot de départ).
- Timer serveur (plutôt que client) pour un chrono robuste même si l'écran host se recharge.
- Persister les scores multi-soirées dans PostgreSQL si besoin.
