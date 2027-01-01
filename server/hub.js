// Fonctions partagées par tous les modules de jeu pour terminer une manche
// et enchaîner sur le jeu suivant de la playlist (ou finir la soirée).
// require() de ./games fait exprès en différé (dans les fonctions) pour éviter
// une dépendance circulaire avec les modules de jeux qui importent ce fichier.

// Coupe le minuteur éventuel du mini-jeu en cours : sinon il peut se déclencher
// après la fin du jeu (ex. "Terminer la soirée" en plein tour) et relancer un écran fantôme.
function stopGameTimer(room) {
  const gs = room.gameState;
  if (gs && gs.timer) { clearTimeout(gs.timer); gs.timer = null; }
  if (room.introTimer) { clearTimeout(room.introTimer); room.introTimer = null; }
  room.lastIntro = null;
}

// Présentation avant chaque jeu : nom, genre, règle courte et compte à rebours (TV + téléphones).
// Durée : config.introSeconds (réglage de l'hôte, 0 = pas de présentation), sinon HV_INTRO_SECONDS, sinon 8 s.
function introSeconds(config) {
  const v = config && config.introSeconds !== undefined ? config.introSeconds : process.env.HV_INTRO_SECONDS;
  const n = parseInt(v === undefined || v === '' ? 8 : v, 10);
  return Number.isFinite(n) ? Math.min(20, Math.max(0, n)) : 8;
}

// Enchaînement automatique vers le jeu suivant (Quiz Duel en pilotage automatique) : géré ici,
// côté serveur, pour que la soirée continue même si l'écran de l'hôte est fermé ou en veille
// (cas d'une partie lancée depuis un PC puis affichée sur la TV via /tv).
const AUTO_NEXT_GAME_MS = 12000;
function cancelAutoNextGame(room) {
  if (room.autoNextTimer) { clearTimeout(room.autoNextTimer); room.autoNextTimer = null; }
  if (room.lastFinished) room.lastFinished.autoNextAt = null;
}

function endMiniGame(room, io, extra = {}) {
  const gs = room.gameState || {};
  const auto = room.activeGameType === 'quizduel' && gs.autoMode === true;
  stopGameTimer(room);
  cancelAutoNextGame(room);
  room.phase = 'INTERMISSION';
  room.activeGameType = null;
  room.lastActivate = null;
  room.lastReveal = null;
  room.touch();
  const autoNextAt = auto ? Date.now() + AUTO_NEXT_GAME_MS : null;
  const payload = { scores: room.leaderboard(), playlistIndex: room.playlistIndex, playlistLength: room.playlist.length, autoNextAt, ...extra };
  room.lastFinished = payload;
  io.to(room.code).emit('game:finished', payload);
  if (auto) {
    room.autoNextTimer = setTimeout(() => {
      room.autoNextTimer = null;
      if (room.phase === 'INTERMISSION' && room.lastFinished === payload) startNextGame(room, io, room.partyConfig || {});
    }, AUTO_NEXT_GAME_MS);
  }
}

function startNextGame(room, io, config = {}) {
  const { registry } = require('./games');
  stopGameTimer(room);
  cancelAutoNextGame(room);
  room.lastPrivateData.clear();
  room.playlistIndex++;
  room.lastFinished = null;
  if (room.playlistIndex >= room.playlist.length) {
    room.phase = 'ENDED';
    const payload = { scores: room.leaderboard() };
    room.lastPartyEnd = payload;
    room.touch();
    io.to(room.code).emit('party:end', payload);
    return;
  }
  const type = room.playlist[room.playlistIndex];
  const entry = registry[type];
  if (!entry) return startNextGame(room, io, config); // type inconnu : on passe au suivant (startNextGame incrémente déjà l'index)
  room.activeGameType = type;
  const secs = introSeconds(config);
  if (!secs) return launchGame(room, io, config);
  room.phase = 'INTRO';
  room.gameState = {}; // l'état du jeu précédent ne doit plus recevoir d'actions
  const payload = {
    type, label: entry.label, kind: entry.kind || '', desc: entry.desc || '', duration: entry.duration || '',
    minPlayers: entry.minPlayers || 1, index: room.playlistIndex + 1, total: room.playlist.length,
    startsAt: Date.now() + secs * 1000, seconds: secs,
  };
  room.lastIntro = payload;
  room.touch();
  io.to(room.code).emit('game:intro', payload);
  room.introTimer = setTimeout(() => { room.introTimer = null; launchGame(room, io, config); }, secs * 1000);
}

// Lance vraiment le jeu courant (après la présentation, ou tout de suite si l'hôte la passe).
function launchGame(room, io, config = {}) {
  const { registry } = require('./games');
  if (room.introTimer) { clearTimeout(room.introTimer); room.introTimer = null; }
  room.lastIntro = null;
  const type = room.activeGameType;
  const entry = registry[type];
  if (!entry) return;
  room.phase = 'PLAYING';
  room.touch();
  entry.mod.start(room, io, config[type] || {});
}

// Permet à l'hôte de terminer la soirée immédiatement, quel que soit l'état du jeu en cours.
function endPartyNow(room, io) {
  stopGameTimer(room);
  cancelAutoNextGame(room);
  room.phase = 'ENDED';
  room.activeGameType = null;
  room.lastActivate = null;
  room.lastReveal = null;
  room.lastFinished = null;
  const payload = { scores: room.leaderboard() };
  room.lastPartyEnd = payload;
  room.touch();
  io.to(room.code).emit('party:end', payload);
}

function resetRoom(room, io) {
  stopGameTimer(room);
  cancelAutoNextGame(room);
  room.resetForNewParty();
  io.to(room.code).emit('room:reset', { code: room.code });
  io.to(room.code).emit('room:players', room.playerList());
}

module.exports = { endMiniGame, startNextGame, launchGame, endPartyNow, cancelAutoNextGame, resetRoom };
