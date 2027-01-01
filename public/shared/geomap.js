// 🗺️ HVMap — petite carte du monde vectorielle (canvas), partagée TV / téléphone.
// Données : Natural Earth (domaine public), préparées dans /shared/geo/ :
//   world-50m.json (vue monde / continent), world-10m.json (détail fin, chargé au zoom), cities.json.
// Projection de Miller (cylindrique, zoom régional naturel). Options : frontières, noms des pays,
// villes de repère, interactions (glisser, pincer, molette, toucher pour poser une épingle).
(function () {
  const RAD = Math.PI / 180;
  const projY = (lat) => 1.25 * Math.log(Math.tan(Math.PI / 4 + 0.4 * Math.max(-89.5, Math.min(89.5, lat)) * RAD));
  const invY = (y) => (2.5 * Math.atan(Math.exp(0.8 * y)) - 0.625 * Math.PI) / RAD;
  const projX = (lon) => lon * RAD;
  const Y_TOP = projY(85), Y_BOT = projY(-62); // on ne montre pas l'Antarctique en entier

  const cache = {};
  function decodeWorld(raw) {
    const q = raw.q;
    return raw.c.map(([id, name, lx, ly, minLabel, cont, bb, rings]) => ({
      id, name, lx, ly, minLabel, cont,
      bb: [projX(bb[0]), projY(bb[1]), projX(bb[2]), projY(bb[3])], // x0, y0(bas), x1, y1(haut)
      rings: rings.map(flat => {
        const n = flat.length / 2, out = new Float32Array(flat.length);
        let x = 0, y = 0;
        for (let i = 0; i < n; i++) {
          x += flat[2 * i]; y += flat[2 * i + 1];
          out[2 * i] = projX(x * q); out[2 * i + 1] = projY(y * q);
        }
        return out;
      }),
    }));
  }
  function load(name) {
    if (!cache[name]) {
      cache[name] = fetch(`/shared/geo/${name}.json`).then(r => r.json()).then(raw => {
        if (name === 'cities') return raw.c.map(([n, lon, lat, mz, cap, adm]) => ({ n, lon, lat, x: projX(lon), y: projY(lat), mz, cap, adm }));
        return decodeWorld(raw);
      });
      cache[name].catch(() => { delete cache[name]; });
    }
    return cache[name];
  }

  const COLORS = {
    sea: '#0f1a2b', land: '#2a3447', landHi: '#34405a', border: 'rgba(232,184,74,.45)', coast: 'rgba(255,255,255,.18)',
    label: 'rgba(255,255,255,.78)', city: '#e8e8e8', cap: '#E8B84A', grid: 'rgba(255,255,255,.04)',
  };

  class HVMap {
    constructor(el, opts = {}) {
      this.el = el;
      this.opts = Object.assign({ borders: true, labels: false, cities: false, interactive: false, hideCities: [], hideLabels: false, onPick: null, pad: 20 }, opts);
      this.markers = []; this.lines = []; this.circles = [];
      this.world = null; this.fine = null; this.cities = null;
      this.cx = 0; this.cy = 0.4; this.scale = 100;
      el.classList.add('hvmap');
      this.canvas = document.createElement('canvas');
      el.appendChild(this.canvas);
      this.ctx = this.canvas.getContext('2d');
      this._raf = 0;
      this._hide = new Set(this.opts.hideCities || []);
      this.resize();
      if (window.ResizeObserver) { this._ro = new ResizeObserver(() => this.resize()); this._ro.observe(el); }
      if (this.opts.interactive) this._bind();
      if (this.opts.zoomButtons !== false && this.opts.interactive) this._buttons();
      load('world-50m').then(w => { this.world = w; this.redraw(); });
      if (this.opts.cities) load('cities').then(c => { this.cities = c; this.redraw(); });
      if (this.opts.view) this.fitBounds(this.opts.view);
    }
    destroy() { if (this._ro) this._ro.disconnect(); cancelAnimationFrame(this._raf); this._dead = true; }
    set(opts) {
      Object.assign(this.opts, opts);
      if (opts.hideCities) this._hide = new Set(opts.hideCities);
      if (this.opts.cities && !this.cities) load('cities').then(c => { this.cities = c; this.redraw(); });
      this.redraw();
    }
    resize() {
      const r = this.el.getBoundingClientRect();
      const dpr = Math.min(2.5, window.devicePixelRatio || 1);
      this.w = Math.max(50, r.width); this.h = Math.max(50, r.height);
      this.canvas.width = Math.round(this.w * dpr); this.canvas.height = Math.round(this.h * dpr);
      this.canvas.style.width = this.w + 'px'; this.canvas.style.height = this.h + 'px';
      this.dpr = dpr;
      if (this._lastFit && !this._touched) this.fitBounds(this._lastFit[0], this._lastFit[1], true, this._lastFit[2]);
      this._clamp(); this.redraw();
    }
    // [lonMin, latMin, lonMax, latMax]
    fitBounds(b, pad, auto, contain) {
      if (!b) return;
      const p = pad === undefined ? this.opts.pad : pad;
      this._lastFit = [b, p, contain];
      if (!auto) this._touched = false;
      const x0 = projX(b[0]), x1 = projX(b[2]), y0 = projY(b[1]), y1 = projY(b[3]);
      const sx = (this.w - 2 * p) / Math.max(1e-4, x1 - x0), sy = (this.h - 2 * p) / Math.max(1e-4, y1 - y0);
      // « balanced » (téléphone en portrait) : on remplit mieux l'écran, quitte à rogner les côtés (on peut glisser)
      const fit = this.opts.balanced && !contain ? Math.min(Math.sqrt(sx * sy), Math.max(sx, sy)) : Math.min(sx, sy);
      this.scale = Math.min(fit, this._maxScale());
      this.cx = (x0 + x1) / 2; this.cy = (y0 + y1) / 2;
      this._clamp(); this.redraw();
    }
    fitPoints(pts, minSpanDeg) {
      if (!pts.length) return;
      let b = [180, 90, -180, -90];
      pts.forEach(([lon, lat]) => { b = [Math.min(b[0], lon), Math.min(b[1], lat), Math.max(b[2], lon), Math.max(b[3], lat)]; });
      const m = minSpanDeg || 4;
      if (b[2] - b[0] < m) { const c = (b[0] + b[2]) / 2; b[0] = c - m / 2; b[2] = c + m / 2; }
      if (b[3] - b[1] < m * 0.6) { const c = (b[1] + b[3]) / 2; b[1] = c - m * 0.3; b[3] = c + m * 0.3; }
      const dx = (b[2] - b[0]) * 0.15, dy = (b[3] - b[1]) * 0.15;
      this.fitBounds([b[0] - dx, Math.max(-80, b[1] - dy), b[2] + dx, Math.min(84, b[3] + dy)], Math.min(40, this.w / 10), false, true);
    }
    _minScale() { return Math.min(this.w / (2 * Math.PI), this.h / (Y_TOP - Y_BOT)); }
    _maxScale() { return 9000; } // ≈ zoom web 11
    _clamp() {
      this.scale = Math.max(this._minScale(), Math.min(this._maxScale(), this.scale));
      const hw = this.w / 2 / this.scale, hh = this.h / 2 / this.scale;
      const xMin = -Math.PI + hw, xMax = Math.PI - hw;
      this.cx = xMin > xMax ? 0 : Math.max(xMin, Math.min(xMax, this.cx));
      const yMin = Y_BOT + hh, yMax = Y_TOP - hh;
      this.cy = yMin > yMax ? (Y_TOP + Y_BOT) / 2 : Math.max(yMin, Math.min(yMax, this.cy));
    }
    toScreen(lon, lat) { return [(projX(lon) - this.cx) * this.scale + this.w / 2, (this.cy - projY(lat)) * this.scale + this.h / 2]; }
    toLonLat(sx, sy) { const x = (sx - this.w / 2) / this.scale + this.cx, y = this.cy - (sy - this.h / 2) / this.scale; return [x / RAD, invY(y)]; }
    zoomLevel() { return Math.log2(this.scale * 2 * Math.PI / 256); }
    zoomAt(factor, sx, sy) {
      const [x, y] = [(sx - this.w / 2) / this.scale + this.cx, this.cy - (sy - this.h / 2) / this.scale];
      this.scale *= factor; this._clamp();
      this.cx = x - (sx - this.w / 2) / this.scale; this.cy = y + (sy - this.h / 2) / this.scale;
      this._clamp(); this.redraw();
    }
    setMarkers(m) { this.markers = m || []; this.redraw(); }
    setLines(l) { this.lines = l || []; this.redraw(); }
    redraw() { if (this._raf || this._dead) return; this._raf = requestAnimationFrame(() => { this._raf = 0; this.draw(); }); }

    draw() {
      const ctx = this.ctx, s = this.scale, W = this.w, H = this.h;
      ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      ctx.fillStyle = COLORS.sea; ctx.fillRect(0, 0, W, H);
      const z = this.zoomLevel();
      const vx0 = this.cx - W / 2 / s, vx1 = this.cx + W / 2 / s, vy0 = this.cy - H / 2 / s, vy1 = this.cy + H / 2 / s;
      // quadrillage léger (méridiens / parallèles tous les 15°)
      ctx.strokeStyle = COLORS.grid; ctx.lineWidth = 1; ctx.beginPath();
      for (let lon = -180; lon <= 180; lon += 15) { const [x] = this.toScreen(lon, 0); ctx.moveTo(x, 0); ctx.lineTo(x, H); }
      for (let lat = -60; lat <= 80; lat += 15) { const [, y] = this.toScreen(0, lat); ctx.moveTo(0, y); ctx.lineTo(W, y); }
      ctx.stroke();
      // détail fin au-delà d'un certain zoom
      const wantFine = z >= 4.2;
      if (wantFine && !this.fine && !this._fineLoading) { this._fineLoading = true; load('world-10m').then(f => { this.fine = f; this.redraw(); }).catch(() => { this._fineLoading = false; }); }
      const data = wantFine && this.fine ? this.fine : this.world;
      if (data) {
        const tx = (x) => (x - this.cx) * s + W / 2, ty = (y) => (this.cy - y) * s + H / 2;
        const visible = data.filter(c => c.bb[2] >= vx0 && c.bb[0] <= vx1 && c.bb[3] >= vy0 && c.bb[1] <= vy1);
        const minPx = 0.6; // saute les points trop proches à l'écran
        const path = new Path2D();
        visible.forEach(c => c.rings.forEach(r => {
          let lx = tx(r[0]), ly = ty(r[1]);
          path.moveTo(lx, ly);
          for (let i = 2; i < r.length; i += 2) {
            const x = tx(r[i]), y = ty(r[i + 1]);
            if (Math.abs(x - lx) + Math.abs(y - ly) < minPx && i < r.length - 2) continue;
            path.lineTo(x, y); lx = x; ly = y;
          }
          path.closePath();
        }));
        ctx.fillStyle = COLORS.land; ctx.fill(path, 'evenodd');
        ctx.lineJoin = 'round';
        if (this.opts.borders) { ctx.strokeStyle = COLORS.border; ctx.lineWidth = z > 5 ? 1.2 : 0.8; ctx.stroke(path); }
        else { ctx.strokeStyle = COLORS.land; ctx.lineWidth = 0.8; ctx.stroke(path); }
        // noms des pays
        this._boxes = [];
        if (this.opts.labels && !this.opts.hideLabels) {
          ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
          const fs = Math.max(10, Math.min(15, 9 + z * 1.3));
          ctx.font = `700 ${fs}px Manrope, system-ui, sans-serif`;
          visible.filter(c => c.minLabel <= z + 1.6).sort((a, b) => a.minLabel - b.minLabel).forEach(c => {
            const [x, y] = this.toScreen(c.lx, c.ly);
            this._label(c.name.toUpperCase().length > 18 ? c.name : c.name, x, y, fs, COLORS.label, true);
          });
        }
      }
      // villes de repère
      if (this.opts.cities && this.cities) {
        const fs = Math.max(10, Math.min(13, 8 + z));
        ctx.font = `600 ${fs}px Manrope, system-ui, sans-serif`;
        ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
        let shown = 0;
        for (const c of this.cities) {
          if (c.mz > z + 1.8) break; // triées par min_zoom
          if (this._hide.has(c.n)) continue;
          if (c.x < vx0 || c.x > vx1 || c.y < vy0 || c.y > vy1) continue;
          const [x, y] = this.toScreen(c.lon, c.lat);
          const w = ctx.measureText(c.n).width;
          if (!this._free(x - 4, y - fs / 2 - 2, w + 12, fs + 4)) continue;
          ctx.fillStyle = c.cap ? COLORS.cap : COLORS.city;
          ctx.beginPath(); ctx.arc(x, y, c.cap ? 3.2 : 2.4, 0, 7); ctx.fill();
          this._label(c.n, x + 6, y, fs, 'rgba(255,255,255,.85)', false, true);
          if (++shown > 160) break;
        }
      }
      // lignes (épingle → bonne réponse)
      this.lines.forEach(([a, b, color]) => {
        const [x1, y1] = this.toScreen(a[0], a[1]), [x2, y2] = this.toScreen(b[0], b[1]);
        ctx.strokeStyle = color || 'rgba(255,255,255,.6)'; ctx.lineWidth = 2; ctx.setLineDash([6, 5]);
        ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke(); ctx.setLineDash([]);
      });
      // surbrillance d'un pays (révélation)
      if (this.opts.highlight && data) {
        const c = data.find(k => k.id === this.opts.highlight);
        if (c) {
          const p = new Path2D();
          c.rings.forEach(r => { p.moveTo((r[0] - this.cx) * s + W / 2, (this.cy - r[1]) * s + H / 2); for (let i = 2; i < r.length; i += 2) p.lineTo((r[i] - this.cx) * s + W / 2, (this.cy - r[i + 1]) * s + H / 2); p.closePath(); });
          ctx.fillStyle = 'rgba(111,219,151,.45)'; ctx.fill(p, 'evenodd');
          ctx.strokeStyle = '#6FDB97'; ctx.lineWidth = 2; ctx.stroke(p);
        }
      }
      // épingles
      this.markers.forEach(m => {
        const [x, y] = this.toScreen(m.lon, m.lat);
        if (m.kind === 'target') {
          ctx.fillStyle = '#6FDB97'; ctx.strokeStyle = '#0b1a12'; ctx.lineWidth = 3;
          ctx.beginPath(); ctx.arc(x, y, 11, 0, 7); ctx.fill(); ctx.stroke();
          ctx.fillStyle = '#0b1a12'; ctx.font = '900 13px system-ui'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText('★', x, y + 1);
        } else {
          ctx.fillStyle = m.color || '#E8B84A'; ctx.strokeStyle = '#111'; ctx.lineWidth = 2;
          ctx.beginPath(); ctx.moveTo(x, y); ctx.arc(x, y - 16, 8, Math.PI * 0.75, Math.PI * 2.25); ctx.closePath(); ctx.fill(); ctx.stroke();
          ctx.fillStyle = '#111'; ctx.beginPath(); ctx.arc(x, y - 16, 3, 0, 7); ctx.fill();
        }
        if (m.label) {
          ctx.font = '800 13px Manrope, system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'bottom';
          const ly = m.kind === 'target' ? y - 14 : y - 27, w = ctx.measureText(m.label).width;
          ctx.fillStyle = 'rgba(10,12,20,.82)'; ctx.fillRect(x - w / 2 - 6, ly - 17, w + 12, 19);
          ctx.fillStyle = m.kind === 'target' ? '#6FDB97' : (m.color || '#fff'); ctx.fillText(m.label, x, ly);
        }
      });
    }
    _free(x, y, w, h) {
      for (const b of this._boxes) if (x < b[0] + b[2] && x + w > b[0] && y < b[1] + b[3] && y + h > b[1]) return false;
      this._boxes.push([x, y, w, h]); return true;
    }
    _label(txt, x, y, fs, color, centered, placed) {
      const ctx = this.ctx, w = ctx.measureText(txt).width;
      if (!placed && !this._free(centered ? x - w / 2 - 3 : x, y - fs / 2 - 2, w + 6, fs + 4)) return;
      ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(8,12,22,.85)'; ctx.strokeText(txt, x, y);
      ctx.fillStyle = color; ctx.fillText(txt, x, y);
    }
    _buttons() {
      const box = document.createElement('div');
      box.className = 'hvmap-zoom';
      box.innerHTML = '<button type="button" data-z="1.6">+</button><button type="button" data-z="0.625">−</button><button type="button" data-z="home" title="Vue de départ">⌂</button>';
      box.addEventListener('click', (e) => {
        const b = e.target.closest('button'); if (!b) return;
        e.stopPropagation();
        if (b.dataset.z === 'home') this.fitBounds(this.opts.view || [-170, -58, 190, 80]);
        else { this._touched = true; this.zoomAt(Number(b.dataset.z), this.w / 2, this.h / 2); }
      });
      ['pointerdown', 'pointerup'].forEach(ev => box.addEventListener(ev, e => e.stopPropagation()));
      this.el.appendChild(box);
    }
    _bind() {
      const c = this.canvas, pts = new Map();
      let start = null, pinch = null, moved = false;
      c.style.touchAction = 'none';
      c.addEventListener('pointerdown', (e) => {
        c.setPointerCapture(e.pointerId);
        this._touched = true;
        pts.set(e.pointerId, [e.offsetX, e.offsetY]);
        if (pts.size === 1) { start = { x: e.offsetX, y: e.offsetY, cx: this.cx, cy: this.cy, t: Date.now() }; moved = false; }
        if (pts.size === 2) {
          const [a, b] = [...pts.values()];
          pinch = { d: Math.hypot(a[0] - b[0], a[1] - b[1]), scale: this.scale, mx: (a[0] + b[0]) / 2, my: (a[1] + b[1]) / 2 };
          moved = true;
        }
      });
      c.addEventListener('pointermove', (e) => {
        if (!pts.has(e.pointerId)) return;
        pts.set(e.pointerId, [e.offsetX, e.offsetY]);
        if (pts.size >= 2 && pinch) {
          const [a, b] = [...pts.values()];
          const d = Math.hypot(a[0] - b[0], a[1] - b[1]);
          const target = pinch.scale * d / Math.max(10, pinch.d);
          this.zoomAt(target / this.scale, (a[0] + b[0]) / 2, (a[1] + b[1]) / 2);
        } else if (start) {
          const dx = e.offsetX - start.x, dy = e.offsetY - start.y;
          if (Math.abs(dx) + Math.abs(dy) > 8) moved = true;
          if (moved) { this.cx = start.cx - dx / this.scale; this.cy = start.cy + dy / this.scale; this._clamp(); this.redraw(); }
        }
      });
      const up = (e) => {
        if (!pts.has(e.pointerId)) return;
        pts.delete(e.pointerId);
        if (pts.size < 2) pinch = null;
        if (pts.size === 1) { const [p] = [...pts.values()]; start = { x: p[0], y: p[1], cx: this.cx, cy: this.cy, t: Date.now() }; return; }
        if (pts.size === 0 && start && !moved && e.type === 'pointerup' && this.opts.onPick) {
          const [lon, lat] = this.toLonLat(e.offsetX, e.offsetY);
          if (lat > -85 && lat < 85) this.opts.onPick(Math.round(lon * 1e4) / 1e4, Math.round(lat * 1e4) / 1e4);
        }
        if (pts.size === 0) start = null;
      };
      c.addEventListener('pointerup', up); c.addEventListener('pointercancel', up);
      c.addEventListener('wheel', (e) => { e.preventDefault(); this._touched = true; this.zoomAt(e.deltaY < 0 ? 1.25 : 0.8, e.offsetX, e.offsetY); }, { passive: false });
      c.addEventListener('dblclick', (e) => { e.preventDefault(); this.zoomAt(1.8, e.offsetX, e.offsetY); });
    }
  }
  HVMap.load = load;
  HVMap.distanceKm = (a, b) => {
    const dLat = (b[1] - a[1]) * RAD, dLon = (b[0] - a[0]) * RAD;
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(a[1] * RAD) * Math.cos(b[1] * RAD) * Math.sin(dLon / 2) ** 2;
    return 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(h)));
  };
  window.HVMap = HVMap;
})();
