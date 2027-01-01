const path = require('path');
const crypto = require('crypto');
const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const { GameManager } = require('./room');
const { loadPacks } = require('./content');
const { registry } = require('./games');
const { startNextGame, launchGame, endPartyNow, cancelAutoNextGame, resetRoom } = require('./hub');
const adminRouter = require('./admin');
const hostAuth = require('./hostAuth');
const db = require('./db');
const { createSessionMiddleware } = require('./session');
const { createSeanceModule } = require('./seance');
const { createAccountsRouter } = require('./accounts');
const { createQuizLibrary } = require('./quiz/library');
const { createQuizLive } = require('./quiz/live');
const { createArcade } = require('./quiz/arcade');
const { createDuel } = require('./quiz/duel');
const { createEpreuveModule } = require('./epreuve');

const app = express();
const server = http.createServer(app);
const io = new Server(server);
const games = new GameManager();
const PUBLIC_DIR = path.join(__dirname, '..', 'public');
// Empreinte de la version des écrans (TV) : si elle change après une mise à jour du serveur, la TV
// déjà ouverte se recharge d'elle-même au lieu de garder l'ancien code en mémoire.
const SCREEN_BUILD = (() => {
  const h = crypto.createHash('sha1');
  ['host/host.js', 'host/index.html', 'shared/style.css', 'shared/hvtime.js', 'shared/cards.js', 'shared/geomap.js', 'shared/sfx.js']
    .forEach(f => { try { h.update(require('fs').readFileSync(path.join(PUBLIC_DIR, f))); } catch (e) { /* fichier absent : ignoré */ } });
  return h.digest('hex').slice(0, 12);
})();
const page = (...p) => (req, res) => res.sendFile(path.join(PUBLIC_DIR, ...p));

app.set('trust proxy', 1); // derrière Traefik/Dokploy : protocole et hôte réels pour les liens/QR codes

// Montage des routes : appelé une fois PostgreSQL prêt (migrations faites, secret de session lu).
function mountRoutes({ sessionMiddleware, sessionForHandshake }) {
  app.use(sessionMiddleware); // comptes enseignants (séances de cours) — sans effet tant qu'on n'est pas connecté
  io.engine.use(sessionForHandshake);

  app.use('/api/auth', createAccountsRouter());     // comptes MHBox (admin / prof / joueur)
  const seance = createSeanceModule(io);
  app.use('/api/seance', seance.router);
  app.use('/api/quiz', createQuizLibrary());        // Quorio mode classe : bibliothèque, parties, résultats
  createQuizLive(io);                               // Quorio mode classe : temps réel (namespace /quiz)
  app.use('/api/arcade', createArcade());           // Quorio arcade : thèmes, défis, classements, profils
  createDuel(io);                                   // Quorio arcade : duel 1 contre 1 (namespace /duel)
  createEpreuveModule(io);                          // Épreuves : consignes, chrono et passages (namespace /epreuve)
  app.use('/api/admin', adminRouter);
  app.use('/api/host', hostAuth.router);
  app.use(express.static(PUBLIC_DIR));
  app.get('/host', page('host', 'index.html'));
  app.get('/tv', page('host', 'index.html')); // écran TV en lecture seule (même page, mode affichage)
  app.get('/', page('player', 'index.html'));
  app.get('/admin', page('admin', 'index.html'));
  app.get('/espace', page('espace', 'index.html'));
  app.get('/connexion', page('hub', 'connexion.html'));
  app.get('/compte', page('hub', 'compte.html'));
  app.get('/charte', page('hub', 'charte.html'));
  app.get('/quiz', page('quiz', 'index.html'));
  app.get('/quiz/projection', page('quiz', 'projection.html'));
  app.get('/quiz/jouer', page('quiz', 'jouer.html'));
  app.get('/arcade', page('arcade', 'index.html'));
  app.get('/seance', page('seance', 'teacher.html'));
  app.get('/seance/login', (req, res) => res.redirect('/connexion?next=/seance'));
  app.get('/seance/display', page('seance', 'display.html'));
  app.get('/seance/join', page('seance', 'student.html'));
  app.get('/epreuve', page('epreuve', 'index.html'));

  app.get('/api/games', (req, res) => {
    const list = Object.entries(registry).map(([type, entry]) => ({ type, label: entry.label, desc: entry.desc, kind: entry.kind, duration: entry.duration, minPlayers: entry.minPlayers }));
    res.json(list);
  });

  // Heure du serveur : les écrans (TV, téléphones) s'y calent pour des comptes à rebours synchrones.
  app.get('/api/time', (req, res) => { res.set('Cache-Control', 'no-store'); res.json({ now: Date.now() }); });

  app.get('/api/packs/:gameType', (req, res) => {
    // Time's Up : ses propres paquets (avec mots interdits) + ceux de Tête en l'air
    if (req.params.gameType === 'timesup') {
      return res.json(require('./games/timesup').allPacks().map(p => ({ name: p.name, tags: p.tags, count: p.cards.length })));
    }
    if (!/^[a-z]+$/.test(req.params.gameType)) return res.json([]);
    // La Cagnotte et le Buzzer piochent leurs questions dans les thèmes de Quiz Duel.
    const contentType = ['cagnotte', 'buzzer'].includes(req.params.gameType) ? 'quizduel' : req.params.gameType;
    // Qui a dit ça ? : ses questions perso + les paquets de citations (variante célébrités).
    if (contentType === 'quiadit') {
      const list = (type) => loadPacks(type).map(p => ({ name: p.name, tags: p.data.tags || [], icon: p.data.icon || (type === 'citations' ? '⭐' : '🗣️'),
        count: ((type === 'citations' ? p.data.quotes : p.data.prompts) || []).length, ...(type === 'citations' ? { quotes: true } : {}) }));
      return res.json([...list('quiadit'), ...list('citations')]);
    }
    const icon = contentType === 'quizduel' ? require('./games/quizduel').themeIcon : null;
    res.json(loadPacks(contentType).map(p => ({
      name: p.name, tags: p.data.tags || [],
      ...(icon ? { icon: icon(p), count: (p.data.questions || []).length } : {}),
      ...(contentType === 'bluff' ? { icon: p.data.icon || '📖', count: (p.data.words || []).length } : {}),
      ...(contentType === 'quatre' ? { icon: p.data.icon || '🔗', count: (p.data.puzzles || []).length } : {}),
      ...(contentType === 'frise' ? { icon: p.data.icon || '📅', count: (p.data.events || []).length } : {}),
      ...(contentType === 'quiadit' ? { icon: p.data.icon || '🗣️', count: (p.data.prompts || []).length } : {}),
      ...(contentType === 'citations' ? { icon: p.data.icon || '⭐', count: (p.data.quotes || []).length, quotes: true } : {}),
      ...(contentType === 'sondage' ? { icon: p.data.icon || '🔥', count: (p.data.questions || []).length } : {}),
      ...(contentType === 'eclair' ? { icon: p.data.icon || '🚦', count: (p.data.statements || []).length } : {}),
      ...(contentType === 'english' ? { icon: p.data.icon || '🎩', count: (p.data.items || []).length } : {}),
      ...(contentType === 'revision' ? { icon: p.data.icon || '🎓', count: (p.data.cards || []).length } : {}),
      ...(contentType === 'rebus' ? { icon: p.data.icon || '🧩', count: (p.data.items || []).length } : {}),
      ...(contentType === 'thermo' ? { icon: p.data.icon || '🌡️', count: (p.data.questions || []).length } : {}),
      ...(contentType === 'pari' ? { icon: p.data.icon || '🎯', count: (p.data.categories || []).length } : {}),
      ...(contentType === 'anagram' ? { icon: p.data.icon || '🔀', count: (p.data.words || []).length } : {}),
      ...(contentType === 'geo' ? { icon: p.data.icon || '🌍', count: (p.data.items || []).length } : {}),
      ...(contentType === 'motinterdit' ? { icon: p.data.icon || '🚫', count: (p.data.cards || []).length } : {}),
      ...(contentType === 'intrus' ? { icon: p.data.icon || '🕵️', count: (p.data.places || []).length } : {}),
      ...(contentType === 'plusmoins' ? { icon: p.data.icon || '⚖️', count: (p.data.items || []).length } : {}),
      ...(contentType === 'plaidoirie' ? { icon: p.data.icon || '⚖️', count: (p.data.motions || []).length } : {}),
      ...(contentType === 'estimation' ? { icon: p.data.icon || '📏', count: (p.data.questions || []).length } : {}),
      ...(contentType === 'pousselettres' ? { icon: p.data.icon || '🔤', count: (p.data.categories || []).length } : {}),
    })));
  });

  // Erreur imprévue dans une route (ex. base indisponible) : réponse 500 propre, sans planter.
  app.use((err, req, res, next) => {
    console.error(`❌ ${req.method} ${req.originalUrl} :`, err);
    if (res.headersSent) return next(err);
    res.status(500).json({ error: 'server_error' });
  });
}

// Une erreur dans un module de jeu ne doit jamais faire tomber tout le serveur
// (une exception non rattrapée dans un handler socket.io arrête le process Node).
function safeRun(fn, label) {
  try { fn(); } catch (e) { console.error(`❌ Erreur dans ${label} :`, e); }
}

function broadcastPlayers(room) {
  io.to(room.code).emit('room:players', room.playerList());
}

// Vérifie l'auth hôte une fois à la connexion du socket (cookie posé par /api/host/login)
io.use((socket, next) => {
  // Mot de passe hôte OU compte enseignant connecté (un compte MHBox peut aussi lancer une soirée)
  const sess = socket.request.session;
  socket.data.isHostAuthed = hostAuth.isAuthenticatedFromCookieHeader(socket.handshake.headers.cookie)
    || Boolean(sess && sess.teacherId);
  next();
});

io.on('connection', (socket) => {
  // --- HOST ---
  socket.on('host:create', (cb) => {
    if (!socket.data.isHostAuthed) return cb && cb({ error: 'Non authentifié.' });
    const hostToken = crypto.randomBytes(24).toString('hex');
    const room = games.createRoom(hostToken);
    socket.join(room.code);
    socket.join(room.hostRoom());
    socket.data.roomCode = room.code;
    socket.data.isHost = true;
    cb && cb({ code: room.code, hostToken });
  });

  socket.on('host:reconnect', ({ code, hostToken }, cb) => {
    if (!socket.data.isHostAuthed) return cb && cb({ error: 'Non authentifié.' });
    const room = games.get(code);
    if (!room || room.hostToken !== hostToken) return cb && cb({ error: 'Salon introuvable ou expiré.' });
    socket.join(room.code);
    socket.join(room.hostRoom());
    socket.data.roomCode = room.code;
    socket.data.isHost = true;
    room.touch();
    room.resyncTo(io, socket.id, null);
    cb && cb({ ok: true, code: room.code, phase: room.phase });
  });

  socket.on('host:startParty', ({ code, playlist, config }) => {
    const room = games.get(code);
    if (!room || !socket.data.isHost || socket.data.roomCode !== code) return;
    room.playlist = playlist && playlist.length ? playlist : ['quiplash'];
    room.playlistIndex = -1;
    room.partyConfig = config || {};
    safeRun(() => startNextGame(room, io, room.partyConfig), 'startParty');
  });

  // Action générique host -> délègue au module du jeu actif, sauf actions de hub
  socket.on('host:action', ({ code, action, payload }) => {
    const room = games.get(code);
    if (!room || !socket.data.isHost || socket.data.roomCode !== code) return;
    room.touch();
    if (action === 'hub:next') {
      // On réutilise la config choisie au lancement (sinon les jeux suivants
      // de la playlist perdaient leurs paquets et paramètres).
      safeRun(() => startNextGame(room, io, room.partyConfig || {}), 'hub:next');
      return;
    }
    if (action === 'hub:end') {
      endPartyNow(room, io);
      return;
    }
    if (action === 'hub:reset') {
      safeRun(() => resetRoom(room, io), 'hub:reset');
      return;
    }
    if (room.phase === 'INTRO') {
      // Pendant la présentation du jeu, seule action possible : la passer.
      if (action === 'hub:skipIntro' || action === 'skipPhase') safeRun(() => launchGame(room, io, room.partyConfig || {}), 'hub:skipIntro');
      return;
    }
    if (action === 'hub:cancelAuto') {
      cancelAutoNextGame(room);
      io.to(room.code).emit('hub:autoCancelled');
      return;
    }
    const entry = registry[room.activeGameType];
    if (entry) safeRun(() => entry.mod.onHostAction(room, io, socket, action, payload || {}), `${room.activeGameType}.onHostAction(${action})`);
  });

  // Ambiance (bruitages / animations) : choisie par l'hôte, appliquée sur la TV et les téléphones.
  socket.on('host:prefs', ({ code, sound, anim, confetti } = {}) => {
    const room = games.get(code);
    if (!room || !socket.data.isHost || socket.data.roomCode !== code) return;
    if (typeof sound === 'boolean') room.prefs.sound = sound;
    if (typeof anim === 'boolean') room.prefs.anim = anim;
    if (typeof confetti === 'boolean') room.prefs.confetti = confetti;
    io.to(room.code).emit('room:prefs', room.prefs);
  });

  // --- ÉCRAN TV (lecture seule) ---
  // /tv?code=ABCD : la TV (navigateur de la box, Chromecast…) affiche exactement l'écran de
  // l'hôte, sans pouvoir le piloter. Le code de la soirée suffit : cet écran est fait pour être
  // vu par tous les joueurs, et il ne contient rien de secret (les infos privées partent sur
  // les téléphones). La partie se crée et se pilote toujours depuis /host.
  socket.on('display:join', ({ code } = {}, cb) => {
    const room = games.get(code);
    if (!room) return cb && cb({ error: 'Aucune soirée avec ce code.' });
    if (socket.data.roomCode && socket.data.roomCode !== room.code) {
      socket.leave(socket.data.roomCode);
      socket.leave(`host:${socket.data.roomCode}`);
    }
    socket.join(room.code);
    socket.join(room.hostRoom());
    socket.data.roomCode = room.code;
    socket.data.isDisplay = true;
    room.touch();
    room.resyncTo(io, socket.id, null);
    cb && cb({ ok: true, code: room.code, phase: room.phase, games: room.playlist, build: SCREEN_BUILD });
  });

  // --- PLAYERS ---
  socket.on('player:join', ({ code, name }, cb) => {
    const room = games.get(code);
    if (!room) return cb && cb({ error: 'Code de partie introuvable.' });
    if (room.phase !== 'LOBBY') return cb && cb({ error: 'La partie a déjà commencé.' });
    if (room.players.size >= 10) return cb && cb({ error: 'Salon complet (10 joueurs max).' });
    const playerId = crypto.randomUUID();
    const playerToken = crypto.randomBytes(16).toString('hex');
    room.addPlayer(playerId, (name || 'Joueur').slice(0, 16), playerToken);
    socket.join(room.code);
    socket.join(playerId);
    socket.data.roomCode = room.code;
    socket.data.playerId = playerId;
    room.touch();
    cb && cb({ ok: true, code: room.code, playerId, playerToken });
    broadcastPlayers(room);
  });

  socket.on('player:reconnect', ({ code, playerId, playerToken }, cb) => {
    const room = games.get(code);
    const player = room && room.players.get(playerId);
    if (!room || !player || player.token !== playerToken) return cb && cb({ error: 'Session expirée, rejoins avec le code.' });
    player.connected = true;
    socket.join(room.code);
    socket.join(playerId);
    socket.data.roomCode = room.code;
    socket.data.playerId = playerId;
    room.touch();
    room.resyncTo(io, socket.id, playerId);
    cb && cb({ ok: true, name: player.name, phase: room.phase });
    broadcastPlayers(room);
  });

  socket.on('player:action', ({ code, action, payload }) => {
    const room = games.get(code);
    const playerId = socket.data.playerId;
    if (!room || !playerId || socket.data.roomCode !== code) return;
    room.touch();
    if (room.phase === 'INTRO') return;
    const entry = registry[room.activeGameType];
    if (entry) safeRun(() => entry.mod.onPlayerAction(room, io, playerId, action, payload || {}), `${room.activeGameType}.onPlayerAction(${action})`);
  });

  socket.on('disconnect', () => {
    const code = socket.data.roomCode;
    if (!code) return;
    const room = games.get(code);
    if (!room) return;
    if (socket.data.isHost) return; // le salon reste vivant, l'hôte peut se reconnecter avec son token
    if (socket.data.playerId) {
      room.removePlayer(socket.data.playerId);
      broadcastPlayers(room);
    }
  });
});

const PORT = process.env.PORT || 3000;

async function start() {
  await db.init(); // attend PostgreSQL, applique les migrations versionnées, crée le compte admin
  mountRoutes(await createSessionMiddleware());
  // historique des questions déjà posées : chargé dès le départ pour que le 1er tirage en tienne compte
  ['quizduel', 'eclair', 'geo', 'citations'].forEach(t => require('./seenHistory').warm(t));
  server.listen(PORT, () => console.log(`Party Clash lancé sur le port ${PORT}`));
}

start().catch((e) => {
  console.error('❌ Démarrage impossible :', e.message);
  process.exit(1);
});

// Arrêt propre (docker stop) : on ferme le serveur HTTP puis les connexions PostgreSQL.
for (const sig of ['SIGTERM', 'SIGINT']) {
  process.once(sig, () => {
    io.close();
    server.close(() => db.pool.end().finally(() => process.exit(0)));
    setTimeout(() => process.exit(0), 5000).unref();
  });
}
