// Comparaison tolérante d'une réponse tapée : sans accents, casse, ponctuation ni article de tête,
// avec une petite marge de fautes de frappe (distance de Levenshtein).
function fuzzyNorm(s) {
  return String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/œ/g, 'oe').replace(/æ/g, 'ae').replace(/&/g, ' et ')
    .replace(/[^a-z0-9]+/g, ' ').trim()
    .replace(/^(le|la|les|l|un|une|des|the|a|an) /, '').replace(/\s+/g, ' ');
}
function levenshtein(a, b) {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length];
}
// Vrai si `input` correspond à l'une des réponses acceptées (1 faute tolérée dès 5 lettres, 2 dès 10, 3 dès 16).
function fuzzyMatch(input, answers) {
  const x = fuzzyNorm(input);
  if (!x) return false;
  return answers.some((ans) => {
    const y = fuzzyNorm(ans);
    if (!y) return false;
    if (x.replace(/ /g, '') === y.replace(/ /g, '')) return true;
    const tol = y.length >= 16 ? 3 : y.length >= 10 ? 2 : y.length >= 5 ? 1 : 0;
    return levenshtein(x, y) <= tol;
  });
}
module.exports = { fuzzyNorm, fuzzyMatch, levenshtein };
