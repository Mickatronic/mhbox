function makeCode() {
  const letters = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  let code = '';
  for (let i = 0; i < 4; i++) code += letters[Math.floor(Math.random() * letters.length)];
  return code;
}

const ROOM_TTL_MS = 6 * 60 * 60 * 1000; // 6h d'inactivité -> nettoyage

// Trie par score décroissant et ajoute `rank` : même score = même rang (classement "1, 1, 3").
function withRanks(list, scoreOf) {
  const sorted = [...list].sort((a, b) => scoreOf(b) - scoreOf(a));
  sorted.forEach((x, i) => { x.rank = i > 0 && scoreOf(x) === scoreOf(sorted[i - 1]) ? sorted[i - 1].rank : i + 1; });
  return sorted;
}

class Room {
  constructor(code, hostToken) {
    this.code = code;
    this.hostToken = hostToken;       // secret pour la reconnexion de l'hôte
    this.players = new Map();         // playerId (stable) -> {id, name, score, connected, token}
    this.phase = 'LOBBY';             // LOBBY | PLAYING | INTERMISSION | ENDED
    this.playlist = [];
    this.playlistIndex = -1;
    this.activeGameType = null;
    this.gameState = {};              // état interne propre au module de jeu actif
    this.idCounter = 0;
    this.prefs = { sound: true, anim: true, confetti: true }; // ambiance réglée par l'hôte, appliquée sur la TV et les téléphones

    // --- Cache pour la reconnexion (host & joueurs) : on rejoue simplement
    // le dernier événement pertinent au lieu de reconstruire un état complexe. ---
    this.lastActivate = null;         // dernier game:activate envoyé à la salle
    this.lastReveal = null;           // dernier game:reveal (s'il est postérieur au dernier activate)
    this.lastFinished = null;         // dernier game:finished (fin de mini-jeu, écran intermédiaire)
    this.lastPartyEnd = null;         // payload de fin de soirée
    this.lastPrivateData = new Map(); // playerId -> dernier game:privateData envoyé (prompt, main, mot...)

    this.lastActivityAt = Date.now();
  }

  touch() { this.lastActivityAt = Date.now(); }

  // Nouvelle soirée dans le MÊME salon : même code, mêmes joueurs (scores remis à zéro),
  // l'écran TV et les téléphones restent connectés. Les joueurs partis sont retirés.
  resetForNewParty() {
    for (const [id, p] of this.players) {
      if (!p.connected) this.players.delete(id);
      else p.score = 0;
    }
    this.phase = 'LOBBY';
    this.playlist = [];
    this.playlistIndex = -1;
    this.activeGameType = null;
    this.gameState = {};
    this.partyConfig = {};
    this.lastActivate = null;
    this.lastReveal = null;
    this.lastFinished = null;
    this.lastPartyEnd = null;
    this.lastPrivateData.clear();
    this.touch();
  }
  nextId() { return ++this.idCounter; }
  hostRoom() { return `host:${this.code}`; }

  addPlayer(playerId, name, token) {
    this.players.set(playerId, { id: playerId, name, score: 0, connected: true, token });
  }
  removePlayer(playerId) {
    const p = this.players.get(playerId);
    if (p) p.connected = false;
  }
  connectedPlayerIds() {
    return [...this.players.values()].filter(p => p.connected).map(p => p.id);
  }
  playerList() {
    return [...this.players.values()].map(p => ({ id: p.id, name: p.name, score: p.score, connected: p.connected }));
  }
  // Classement trié, avec un rang qui gère les ex aequo (1, 1, 3…).
  leaderboard() { return withRanks(this.playerList(), p => p.score); }
  addScore(playerId, points) { const p = this.players.get(playerId); if (p) p.score += points; }

  // --- Émissions "mémorisées" pour permettre une reconnexion propre ---
  activate(io, payload) {
    this.touch();
    this.lastActivate = payload;
    this.lastReveal = null;
    io.to(this.code).emit('game:activate', payload);
  }
  reveal(io, payload) {
    this.touch();
    this.lastReveal = payload;
    io.to(this.code).emit('game:reveal', payload);
  }
  sendPrivate(io, playerId, payload) {
    this.lastPrivateData.set(playerId, payload);
    io.to(playerId).emit('game:privateData', payload);
  }

  // Rejoue l'état courant vers UN socket qui vient de se (re)connecter
  resyncTo(io, socketId, playerId) {
    io.to(socketId).emit('room:players', this.playerList());
    io.to(socketId).emit('room:prefs', this.prefs);
    if (this.phase === 'INTRO' && this.lastIntro) {
      io.to(socketId).emit('game:intro', this.lastIntro);
    } else if (this.phase === 'PLAYING') {
      if (this.lastActivate) io.to(socketId).emit('game:activate', this.lastActivate);
      if (this.lastReveal) io.to(socketId).emit('game:reveal', this.lastReveal);
    } else if (this.phase === 'INTERMISSION' && this.lastFinished) {
      io.to(socketId).emit('game:finished', this.lastFinished);
    } else if (this.phase === 'ENDED' && this.lastPartyEnd) {
      io.to(socketId).emit('party:end', this.lastPartyEnd);
    }
    if (playerId) {
      let privatePayload = this.lastPrivateData.get(playerId) || null;
      // Un module de jeu peut fournir un état privé RECALCULÉ (ex: progression
      // dans un lot de questions) plutôt que le simple dernier envoi mémorisé.
      try {
        const { registry } = require('./games');
        const entry = this.activeGameType && registry[this.activeGameType];
        if (entry && typeof entry.mod.getPrivateResync === 'function') {
          const fresh = entry.mod.getPrivateResync(this, playerId);
          if (fresh) privatePayload = fresh;
        }
      } catch (e) { /* pas grave, on retombe sur le cache */ }
      if (privatePayload) io.to(socketId).emit('game:privateData', privatePayload);
    }
  }
}

class GameManager {
  constructor() {
    this.rooms = new Map();
    setInterval(() => this._cleanup(), 15 * 60 * 1000).unref();
  }
  createRoom(hostToken) {
    let code;
    do { code = makeCode(); } while (this.rooms.has(code));
    const room = new Room(code, hostToken);
    this.rooms.set(code, room);
    return room;
  }
  get(code) { return this.rooms.get((code || '').toUpperCase()); }
  delete(code) { this.rooms.delete(code); }
  _cleanup() {
    const now = Date.now();
    for (const [code, room] of this.rooms) {
      if (now - room.lastActivityAt > ROOM_TTL_MS) this.rooms.delete(code);
    }
  }
}

module.exports = { Room, GameManager, withRanks };
