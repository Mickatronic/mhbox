/* Modèles de départ. Tout reste modifiable ensuite dans les réglages. */
window.Modeles = (function () {
  const uid = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), b => 'abcdefghjkmnpqrstuvwxyz23456789'[b % 31]).join('');
  const jour = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

  const INTERDITS = { tel: 'Téléphone', montre: 'Montre connectée', sac: 'Sac près de la table', parler: 'Bavardage', preter: 'Échange de matériel', ia: 'Assistance d’une IA' };

  const ecrites = () => [
    { img: 'papiers', t: 'Sortez votre convocation et votre pièce d’identité', d: 'Posez-les en évidence sur le coin de la table. Elles y restent jusqu’au contrôle et à l’émargement.' },
    { img: 'tel', t: 'Éteignez téléphone et montre connectée', d: 'Rangez-les dans votre sac, et le sac à l’endroit indiqué par les surveillants.' },
    { img: 'table', t: 'Ne gardez que le matériel autorisé', d: 'Stylos, règle, et calculatrice seulement si le sujet l’autorise. Les brouillons vous sont fournis.' },
    { img: 'entete', t: 'Remplissez l’en-tête de chaque copie', d: 'En majuscules, avec le nom et le numéro de candidat qui figurent sur votre convocation.' },
    { img: 'pages', t: 'Numérotez toutes les pages', d: 'Dans le cadre en bas de page : numéro de la page / nombre total de pages. Deux copies doubles font 8 pages, de 1/8 à 8/8.' },
    { img: 'encre', t: 'Écrivez à l’encre foncée, sans signe distinctif', d: 'Ni nom, ni signature, ni initiales en dehors de l’en-tête. Ne joignez aucun brouillon.' },
    { img: 'porte', t: 'Attendez le signal pour retourner le sujet', d: 'Vérifiez ensuite que le sujet est complet. Levez la main pour toute question.' }
  ];

  const orales = () => [
    { img: 'papiers', t: 'Sortez votre convocation et votre pièce d’identité', d: 'La commission les contrôle et vous fait émarger avant le début de l’épreuve.' },
    { img: 'tel', t: 'Éteignez téléphone et montre connectée', d: 'Ils restent dans votre sac pendant toute l’épreuve, préparations comprises.' },
    { img: 'poste', t: 'Vérifiez que votre environnement démarre', d: 'Signalez tout problème technique maintenant, avant le premier temps.' },
    { img: 'temps', t: 'L’épreuve se déroule en plusieurs temps', d: '' },
    { img: 'porte', t: 'Attendez que la commission vous appelle', d: 'Chaque temps commence à l’heure affichée. Restez silencieux près de la salle.' }
  ];

  const phasesE6 = () => [
    { nom: 'Analyse sur table', min: 30, marge: 0, jury: false, poste: false,
      oui: ['Lire et annoter l’expression des besoins', 'Préparer sa solution au brouillon'],
      non: ['Commencer la réalisation', 'Communiquer avec un tiers'] },
    { nom: 'Premier entretien', min: 20, marge: 0, jury: true, poste: true,
      oui: ['Expliquer son analyse et sa solution', 'Noter les ajustements demandés'],
      non: ['Se faire aider par un tiers'] },
    { nom: 'Réalisation', min: 60, marge: 10, jury: false, poste: true,
      oui: ['Travailler sur son environnement', 'Consulter les ressources en ligne'],
      non: ['Messagerie, forum, appel ou partage d’écran', 'Aide d’un autre candidat'] },
    { nom: 'Entretien de recette', min: 20, marge: 0, jury: true, poste: true,
      oui: ['Démontrer que la solution répond au besoin', 'Exécuter les tests demandés'],
      non: ['Poursuivre la réalisation sans accord', 'Demander sa note'] }
  ];

  const base = o => Object.assign({ id: uid(), rev: 0, date: jour(), centre: '', salle: '', consignes: [], consigne: 0, auto: 15, vue: 'auto', message: '', sons: true, voix: false, journal: [] }, o);

  const ecrit = () => base({
    type: 'ecrit', titre: 'Nouvelle épreuve écrite', consignes: ecrites(), sortie: 60,
    epreuves: [{ nom: 'Épreuve', debut: 480, min: 240, tt: true }],
    interdits: ['tel', 'montre', 'sac', 'parler'],
    copie: { 'Examen': '', 'Spécialité ou option': '', 'Épreuve': '', 'Matière': '', 'Session': String(new Date().getFullYear() + (new Date().getMonth() > 8 ? 1 : 0)), 'Repère': '', 'Académie': '' }
  });

  const e6 = option => base({
    type: 'temps', titre: 'BTS SIO, épreuve E6 ' + option, consignes: orales(), phases: phasesE6(),
    cands: [1, 2, 3].map(n => ({ nom: 'Candidat ' + n, maj: '' })), debut: 480, postes: 3, pause: null, limite: 720, deroge: true, plans: null, choix: 0,
    ref: { min: [30, 20, 60, 20], marge: [0, 0, 10, 0] }
  });

  const libre = () => Object.assign(e6(''), {
    titre: 'Oral avec préparation', ref: null,
    phases: [
      { nom: 'Préparation', min: 20, marge: 0, jury: false, poste: false, oui: ['Prendre des notes au brouillon'], non: ['Communiquer avec un tiers'] },
      { nom: 'Oral', min: 20, marge: 0, jury: true, poste: false, oui: ['Consulter ses notes'], non: ['Lire un texte entièrement rédigé'] }]
  });

  return { uid, jour, INTERDITS, ecrit, e6, libre };
})();
