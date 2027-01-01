const quiplash = require('./quiplash');
const undercover = require('./undercover');
const quizduel = require('./quizduel');
const headsup = require('./headsup');
const drawchain = require('./drawchain');
const dixit = require('./dixit');
const timesup = require('./timesup');
const blancmanger = require('./blancmanger');
const cagnotte = require('./cagnotte');
const bluff = require('./bluff');
const pousselettres = require('./pousselettres');
const estimation = require('./estimation');
const plaidoirie = require('./plaidoirie');
const plusmoins = require('./plusmoins');
const intrus = require('./intrus');
const motinterdit = require('./motinterdit');
const geo = require('./geo');
const anagram = require('./anagram');
const pari = require('./pari');
const thermo = require('./thermo');
const verites = require('./verites');
const buzzer = require('./buzzer');
const rebus = require('./rebus');
const revision = require('./revision');
const english = require('./english');
const eclair = require('./eclair');
const sondage = require('./sondage');
const quiadit = require('./quiadit');
const frise = require('./frise');
const quatre = require('./quatre');

// Chaque module doit exposer : start(room, io, config), onPlayerAction(room, io, playerId, action, payload), onHostAction(room, io, socket, action, payload)
// desc : ce qu'est le jeu et comment on y joue ; kind : son genre ; duration : durée indicative.
const registry = {
  quiplash:    { label: '🗯️ Quiplash', kind: '😂 Rire', duration: '15-20 min', minPlayers: 3, mod: quiplash,
    desc: 'Chacun répond sur son téléphone à des questions loufoques, puis les réponses s\'affrontent deux par deux : tout le monde vote pour la plus drôle.' },
  undercover:  { label: '🕵️ Undercover', kind: '🕵️ Déduction', duration: '10-15 min', minPlayers: 3, mod: undercover,
    desc: 'Tout le monde reçoit le même mot secret, sauf l\'imposteur qui a un mot proche. Chacun donne un indice à l\'oral, puis on vote pour démasquer l\'intrus.' },
  quizduel:    { label: '⚡ Quiz Duel', kind: '🧠 Quiz', duration: '15-30 min', minPlayers: 2, mod: quizduel,
    desc: 'Quiz de culture générale par thèmes (37 thèmes) : un joueur choisit le thème, tout le monde répond sur son téléphone. Rapidité, équipes et niveau réglables.' },
  headsup:     { label: '🤳 Tête en l\'air', kind: '🗣️ Oral', duration: '10 min', minPlayers: 3, mod: headsup,
    desc: 'Pose ton téléphone sur ton front : le mot s\'affiche, tu ne le vois pas. Les autres te le font deviner à l\'oral avant la fin du chrono.' },
  timesup:     { label: '⏱️ Time\'s Up', kind: '🗣️ Oral', duration: '20-30 min', minPlayers: 2, mod: timesup,
    desc: 'Par équipes, faites deviner les mêmes mots en 3 manches : description libre, puis un seul mot, puis mime. Jouable aussi sur un seul écran.' },
  drawchain:   { label: '🎨 Dessine & Passe', kind: '🎨 Dessin', duration: '15 min', minPlayers: 3, mod: drawchain,
    desc: 'Téléphone arabe en dessins : on dessine un mot, le suivant devine le dessin, le suivant dessine la devinette… On découvre à la fin comment tout a dérapé.' },
  dixit:       { label: '🃏 Conteur', kind: '🎭 Bluff', duration: '15-20 min', minPlayers: 3, mod: dixit,
    desc: 'Le conteur donne un indice mystérieux sur une carte illustrée ; les autres glissent une carte qui colle à l\'indice. Retrouvez la carte du conteur !' },
  blancmanger: { label: '🍮 Blanc-Manger Coco', kind: '😂 Rire', duration: '15-20 min', minPlayers: 3, mod: blancmanger,
    desc: 'Une phrase à trou s\'affiche : chacun la complète avec la carte la plus drôle de sa main, et le juge du tour choisit sa préférée.' },
  cagnotte:    { label: '💰 La Cagnotte', kind: '🧠 Quiz', duration: '15-25 min', minPlayers: 3, mod: cagnotte,
    desc: 'Quiz à élimination, chacun son tour : enchaînez les bonnes réponses, mettez les gains à l\'abri, puis votez pour écarter un joueur à chaque manche. Duel final pour la cagnotte.' },
  bluff:       { label: '🎭 Faux-Semblant', kind: '🎭 Bluff', duration: '10-20 min', minPlayers: 3, mod: bluff,
    desc: 'Un mot rare et plusieurs définitions : une seule est vraie. Invente une fausse définition crédible pour piéger les autres, puis retrouve la bonne.' },
  pousselettres: { label: '🔤 Pousse-Lettres', kind: '🔤 Lettres', duration: '15-20 min', minPlayers: 2, mod: pousselettres,
    desc: 'Deux équipes, une piste de lettres et une catégorie par tour : trouvez un mot, et chacune de ses lettres glisse vers le camp adverse. La première équipe à sortir 5 lettres gagne.' },
  estimation:  { label: '📏 À Vue de Nez', kind: '🎯 Estimation', duration: '10-20 min', minPlayers: 2, mod: estimation,
    desc: 'Combien de marches compte la tour Eiffel ? Chacun donne son estimation sur son téléphone : le plus proche gagne. Variantes : sans dépasser, fourchette, plus ou moins.' },
  quatre:      { label: '🔗 Quatre à Quatre', kind: '🧩 Réflexion', duration: '10-15 min', minPlayers: 1, mod: quatre,
    desc: '16 mots, 4 groupes cachés de 4. Sur ton téléphone, retrouve ce qui relie les mots avant les autres… en évitant les pièges et sans dépasser 4 erreurs.' },
  frise:       { label: '📅 Frise Express', kind: '🧠 Quiz', duration: '10-15 min', minPlayers: 1, mod: frise,
    desc: 'Des événements, inventions et films arrivent en vrac : remets-les dans l\'ordre chronologique sur ton téléphone. La TV révèle la frise, date par date.' },
  quiadit:     { label: '🗣️ Qui a dit ça ?', kind: '😂 Rire', duration: '10-20 min', minPlayers: 3, mod: quiadit,
    desc: 'Chacun répond en secret à des questions sur lui-même. Les réponses s\'affichent sans nom à la TV : à toi de deviner qui a écrit quoi… Variante ⭐ Célébrités : retrouve qui a dit une citation ou une réplique culte parmi 6 noms.' },
  sondage:     { label: '🔥 Sondage Maison', kind: '😂 Rire', duration: '5-10 min', minPlayers: 3, mod: sondage,
    desc: '« Qui serait le premier à… ? » Chacun vote en secret pour un joueur, la TV dévoile les barres. Vote comme la majorité pour marquer des points !' },
  eclair:      { label: '🚦 Vrai ou Faux Éclair', kind: '🧠 Quiz', duration: '5 min', minPlayers: 1, mod: eclair,
    desc: 'Des affirmations à la chaîne, quelques secondes pour trancher : VRAI ou FAUX ? Plus tu es rapide, plus tu marques… mais une erreur coûte des points.' },
  english:     { label: '🎩 So British !', kind: '🧠 Quiz', duration: '5 min', minPlayers: 1, mod: english,
    desc: 'Une phrase en français, quatre versions en anglais : une seule est juste, les autres sont des pièges (faux amis, mot-à-mot, fautes classiques). Trouve la bonne, et vite !' },
  revision:    { label: '🎓 Révisions Flash', kind: '📚 Révisions', duration: '5-10 min', minPlayers: 1, mod: revision,
    desc: 'Des fiches à mémoriser (théories économiques, management, SI, rhétorique, manipulation) : idée, auteur, exemple… Quatre réponses, une seule juste, puis la fiche complète. Les fiches ratées reviennent plus tard.' },
  rebus:       { label: '🧩 Rébus Emoji', kind: '🧠 Quiz', duration: '5 min', minPlayers: 1, mod: rebus,
    desc: 'Une suite d\'emojis s\'affiche : quel film, quelle série, quelle expression ou quel pays se cache derrière ? Quatre propositions, ou la réponse à taper pour les plus forts.' },
  buzzer:      { label: '🔔 Buzzer', kind: '🧠 Quiz', duration: '5-10 min', minPlayers: 2, mod: buzzer,
    desc: 'Comme sur un plateau télé : la question s\'affiche, le premier qui buzze sur son téléphone voit les réponses et doit trouver. Une erreur et il est bloqué : aux autres de tenter leur chance !' },
  verites:     { label: '🤥 Deux vérités, un mensonge', kind: '🎭 Ambiance', duration: '10 min', minPlayers: 3, mod: verites,
    desc: 'Chacun écrit trois affirmations sur lui, dont une fausse. À tour de rôle, les autres doivent démasquer le mensonge. On marque en trouvant… et en bernant les autres !' },
  thermo:      { label: '🌡️ Thermomètre', kind: '🎭 Ambiance', duration: '5-10 min', minPlayers: 3, mod: thermo,
    desc: 'De 0 à 10, la pizza à l\'ananas, c\'est acceptable ? Donne ton avis… puis devine la moyenne du groupe. Celui qui connaît le mieux ses amis gagne !' },
  pari:        { label: '🎯 Pari tenu', kind: '🗣️ Oral', duration: '10 min', minPlayers: 3, mod: pari,
    desc: 'Une catégorie, des paris secrets : combien pouvez-vous en citer ? Le plus gros pari doit tenir parole à voix haute avant la fin du chrono… et ce sont les autres qui jugent !' },
  anagram:     { label: '🔀 Anagrammes Express', kind: '🔤 Lettres', duration: '5 min', minPlayers: 1, mod: anagram,
    desc: 'Les lettres d\'un mot sont mélangées, le thème est donné : le premier qui retrouve le mot marque le plus. Une lettre se dévoile régulièrement pour aider.' },
  geo:         { label: '🌍 Où est-ce ?', kind: '🧠 Quiz', duration: '5-10 min', minPlayers: 1, mod: geo,
    desc: 'Une ville, un monument, un pays : pose ton épingle sur la carte du monde de ton téléphone (zoom, frontières, villes en option). Le plus proche gagne !' },
  motinterdit: { label: '🚫 Mot interdit', kind: '🗣️ Oral', duration: '10-15 min', minPlayers: 3, mod: motinterdit,
    desc: 'Fais deviner un maximum de mots en 60 s… sans prononcer les 5 mots interdits ! L\'arbitre voit la carte et buzze à la moindre faute.' },
  intrus:      { label: '🕵️ L\'Intrus caché', kind: '🕵️ Déduction', duration: '10-15 min', minPlayers: 3, mod: intrus,
    desc: 'Tout le monde connaît le lieu secret… sauf l\'intrus. Posez-vous des questions pour le démasquer, sans trop en dire. L\'intrus, lui, doit bluffer et deviner le lieu !' },
  plusmoins:   { label: '⚖️ Plus ou moins', kind: '🧠 Quiz', duration: '5 min', minPlayers: 1, mod: plusmoins,
    desc: 'Deux éléments face à face : lequel est le plus haut, le plus peuplé, sorti en premier ? Enchaîne les bonnes réponses pour faire grimper ta série !' },
  plaidoirie:  { label: '⚖️ Plaidoirie', kind: '🗣️ Oral', duration: '10-20 min', minPlayers: 3, mod: plaidoirie,
    desc: 'Deux avocats, une motion (sérieuse ou absurde) : l\'un plaide pour, l\'autre contre, avec un procédé rhétorique imposé à placer. Le public tranche !' },
};

module.exports = { registry };
