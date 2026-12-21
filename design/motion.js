/* Movimiento de ShiftGuard. Cada animación explica un cambio; con movimiento reducido no corre ninguna. */
window.Motion = (() => {
  const mq = matchMedia('(prefers-reduced-motion: reduce)');
  const calm = () => mq.matches || document.hidden;
  const OUT = 'cubic-bezier(.23,1,.32,1)', INOUT = 'cubic-bezier(.77,0,.175,1)';
  const all = (s, r = document) => [...r.querySelectorAll(s)];
  const box = (e) => e.getBoundingClientRect();

  /* Entrada: cada hallazgo recorre su carril; los que detienen chocan con el poste, los demás lo cruzan. */
  function arrive(root) {
    if (calm() || !root) return;
    all('.lane', root).forEach((lane, li) => {
      const track = box(lane.querySelector('.track')), post = lane.querySelector('.post'), start = li * 55;
      const a = all('.cells.a i', lane).map((c) => [c, box(c)]).sort((x, y) => y[1].right - x[1].right);
      const b = all('.cells.b i', lane).map((c) => [c, box(c)]).sort((x, y) => y[1].left - x[1].left);
      const step = (n) => Math.min(16, 460 / Math.max(1, n));
      const fly = (list, base, ease) => list.forEach(([c, r], i) => c.animate(
        [{ transform: `translateX(${track.left - r.left}px)`, opacity: 0 }, { opacity: 1, offset: 0.18 }, { transform: 'none', opacity: 1 }],
        { duration: 620, delay: base + i * step(list.length), easing: ease, fill: 'backwards' }));
      fly(b, start, OUT); fly(a, start + 160, 'cubic-bezier(.3,.9,.3,1)');
      if (a.length) hit(post, start + 480);
      lane.querySelector('.lane-st')?.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 260, delay: start + 520, fill: 'backwards' });
    });
  }
  const hit = (post, delay = 0) => post.animate([{ transform: 'none', filter: 'drop-shadow(0 0 0 transparent)' }, { transform: 'translateX(3px)', filter: 'drop-shadow(0 0 9px #ff8a66)', offset: 0.25 }, { transform: 'none', filter: 'drop-shadow(0 0 0 transparent)' }], { duration: 460, delay, easing: OUT });

  /* Partículas sobre una sola capa, para no crear cientos de nodos. */
  let layer, dots = [], raf = 0, last = 0;
  function burst(cells) {
    if (calm() || !cells.length) return;
    if (!layer) { layer = Object.assign(document.createElement('canvas'), { className: 'sparks' }); layer.setAttribute('aria-hidden', 'true'); document.body.append(layer); }
    const d = Math.min(2, devicePixelRatio || 1);
    if (!dots.length) { layer.width = innerWidth * d; layer.height = innerHeight * d; }
    cells.forEach((c, i) => {
      const r = box(c); if (r.bottom < 0 || r.top > innerHeight) return;
      const color = getComputedStyle(c).getPropertyValue('--c'), n = cells.length > 24 ? 3 : 6;
      for (let k = 0; k < n; k++) { const an = Math.random() * 6.283, v = 40 + Math.random() * 130; dots.push({ x: r.left + r.width / 2, y: r.top + r.height / 2, vx: Math.cos(an) * v + 50, vy: Math.sin(an) * v - 50, z: Math.max(2, r.width * (0.14 + Math.random() * 0.16)), t: -Math.min(i * 9, 300) / 1000, life: 0.45 + Math.random() * 0.35, color }); }
    });
    if (!raf) { last = performance.now(); raf = requestAnimationFrame(tick); }
  }
  function tick(now) {
    const d = Math.min(2, devicePixelRatio || 1), dt = Math.min(0.04, (now - last) / 1000), g = layer.getContext('2d'); last = now;
    g.setTransform(d, 0, 0, d, 0, 0); g.clearRect(0, 0, innerWidth, innerHeight);
    dots = dots.filter((p) => (p.t += dt) < p.life);
    for (const p of dots) { if (p.t < 0) continue; p.x += p.vx * dt; p.y += p.vy * dt; p.vy += 260 * dt; p.vx *= 0.97; g.globalAlpha = 1 - p.t / p.life; g.fillStyle = p.color; g.fillRect(p.x - p.z / 2, p.y - p.z / 2, p.z, p.z); }
    raf = dots.length ? requestAnimationFrame(tick) : 0;
  }

  addEventListener('scroll', () => { dots = []; }, { passive: true });

  /* La compuerta se abre: una luz verde cruza el carril desde el poste. */
  function sweep(lane) {
    if (calm()) return;
    const s = document.createElement('span'); s.className = 'sweep'; lane.querySelector('.track').append(s);
    s.animate([{ transform: 'scaleX(0)', opacity: 0.85 }, { transform: 'scaleX(1)', opacity: 0.5, offset: 0.6 }, { transform: 'scaleX(1)', opacity: 0 }], { duration: 850, delay: 180, easing: OUT, fill: 'backwards' }).onfinish = () => s.remove();
  }
  const pop = (e) => { if (!calm()) e?.animate([{ transform: 'translateY(8px)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 280, easing: OUT }); };

  /* Número que rueda hacia arriba o hacia abajo según cambie. */
  function roll(el, to) {
    const from = el.textContent; if (from === String(to)) return;
    el.textContent = to; if (calm()) return;
    const dir = Number(to) < Number(from) ? 1 : -1, old = Object.assign(document.createElement('span'), { className: 'roll-old', textContent: from });
    old.setAttribute('aria-hidden', 'true'); const now = document.createElement('span'); now.className = 'roll-now'; now.textContent = to; el.replaceChildren(now, old);
    const o = { duration: 420, easing: OUT };
    now.animate([{ transform: `translateY(${-70 * dir}%)`, opacity: 0 }, { transform: 'none', opacity: 1 }], o);
    old.animate([{ transform: 'none', opacity: 1 }, { transform: `translateY(${70 * dir}%)`, opacity: 0 }], { ...o, fill: 'forwards' }).onfinish = () => old.remove();
  }

  /* El simulador: cada pieza viaja de su lugar anterior al nuevo. */
  const spots = (root) => { const m = new Map(); all('.cells i', root).forEach((c) => m.set(c.dataset.id, box(c))); all('.lane', root).forEach((l) => m.set(`post ${l.dataset.lane}`, box(l.querySelector('.post')))); return m; };
  function flip(root, was) {
    if (calm()) return; const now = spots(root), move = (e, k, delay) => { const a = was.get(k), b = now.get(k); if (a && b && (a.left !== b.left || a.top !== b.top)) e.animate([{ transform: `translate(${a.left - b.left}px,${a.top - b.top}px)` }, { transform: 'none' }], { duration: 520, delay, easing: INOUT, fill: 'backwards' }); };
    all('.lane', root).forEach((l, i) => { move(l.querySelector('.post'), `post ${l.dataset.lane}`, i * 28); all('.cells i', l).forEach((c) => move(c, c.dataset.id, i * 28)); });
  }

  /* Gráficas: crecen desde su línea base la primera vez que se ven. */
  const seen = new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) { seen.unobserve(e.target); e.target._go?.(); } }), { threshold: 0.25 });
  const onView = (el, go) => { if (!el || calm()) return; el._go = go; seen.observe(el); };
  const grow = (list, from, step, duration = 620) => list.forEach((e, i) => e.animate([{ transform: from }, { transform: 'none' }], { duration, delay: i * step, easing: OUT, fill: 'backwards' }));

  /* Cambio de pantalla y de tema con View Transitions; si el navegador no las tiene, el cambio es directo. */
  function swap(fn, kind = 'page') {
    if (!document.startViewTransition || calm()) { fn(); return null; }
    const r = document.documentElement; r.dataset.vt = kind; const t = document.startViewTransition(fn);
    t.ready.catch(() => {}); t.finished.finally(() => { if (r.dataset.vt === kind) delete r.dataset.vt; }); return t;
  }
  function theme(btn, fn) {
    const b = box(btn), x = b.left + b.width / 2, y = b.top + b.height / 2, R = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
    swap(fn, 'theme')?.ready.then(() => document.documentElement.animate({ clipPath: [`circle(0 at ${x}px ${y}px)`, `circle(${R}px at ${x}px ${y}px)`] }, { duration: 620, easing: INOUT, pseudoElement: '::view-transition-new(root)' })).catch(() => {});
  }

  /* Portada: compuerta en vivo. Los datos son inventados; solo muestra cómo funciona. */
  function live(host) {
    if (mq.matches || !host) return;
    const cv = document.createElement('canvas'), g = cv.getContext('2d'); cv.className = 'live'; cv.setAttribute('aria-hidden', 'true'); host.classList.add('on'); host.prepend(cv);
    const css = getComputedStyle(host), col = Object.fromEntries(['critical', 'high', 'medium', 'low'].map((s) => [s, css.getPropertyValue(`--${s}`).trim()]));
    let W = 0, H = 0, s = 20, lanes = [], sparks = [], t0 = 0, paused = false, id = 0;
    const LN = 4, size = { critical: 1, high: 1, medium: 0.8, low: 0.62 };
    const X = () => W * (W < 700 ? 0.5 : 0.42);
    const pick = () => { const r = Math.random(); return r < 0.1 ? 'critical' : r < 0.36 ? 'high' : r < 0.74 ? 'medium' : 'low'; };
    const reset = () => { const d = Math.min(2, devicePixelRatio || 1); W = host.clientWidth; H = host.clientHeight; cv.width = W * d; cv.height = H * d; g.setTransform(d, 0, 0, d, 0, 0); s = Math.min(34, (H - 50) / (LN * 2 + 1.2)); lanes = Array.from({ length: LN }, (_, i) => ({ items: [], wait: i * 0.5, v: 150 + (i * 53) % 90, cap: [9, 6, 11, 7][i], hit: 0, open: 0 })); sparks = []; for (let i = 0; i < 420; i++) step(1 / 30); };
    function step(dt) {
      const gx = X();
      lanes.forEach((L, li) => {
        L.wait -= dt; L.hit = Math.max(0, L.hit - dt * 2.6); L.open = Math.max(0, L.open - dt);
        if (L.wait <= 0) { const k = pick(), stop = k === 'critical' || k === 'high'; L.items.push({ k, stop, x: -s * 2, y: stop ? 1 : 0, held: false, o: 1 }); L.wait = (s * 1.5) / L.v + Math.random() * 0.55; }
        let n = 0;
        for (const it of L.items) {
          if (!it.stop || L.open > 0 && it.held) { it.x += L.v * dt * (it.stop ? 2.4 : 1); continue; }
          const goal = gx - 12 - s * (++n);
          if (it.x < goal) { it.x = Math.min(goal, it.x + L.v * 1.25 * dt); if (it.x === goal && !it.held) { it.held = true; if (n === 1 || L.hit < 0.5) L.hit = 1; } } else { it.held = true; it.x = goal; }
        }
        const held = L.items.filter((it) => it.held);
        if (held.length >= L.cap && L.open <= 0) { held.forEach((it) => { for (let k = 0; k < 5; k++) { const a = Math.random() * 6.283, v = 50 + Math.random() * 150; sparks.push({ x: it.x + s / 2, y: top(li) + s * 1.5, vx: Math.cos(a) * v + 60, vy: Math.sin(a) * v - 40, z: s * (0.12 + Math.random() * 0.14), t: 0, life: 0.5 + Math.random() * 0.4, c: col[it.k] }); } }); L.items = L.items.filter((it) => !it.held); L.open = 1.5; }
        L.items = L.items.filter((it) => it.x < W + s * 3);
      });
      sparks = sparks.filter((p) => { p.t += dt; p.x += p.vx * dt; p.y += p.vy * dt; p.vy += 240 * dt; return p.t < p.life; });
    }
    const gap = () => (H - 40 - LN * s * 2) / (LN - 1), top = (i) => 20 + i * (s * 2 + gap());
    function draw() {
      const gx = X(); g.clearRect(0, 0, W, H);
      lanes.forEach((L, i) => {
        const y = top(i); g.globalAlpha = 1; g.fillStyle = '#052229'; g.fillRect(0, y - 3, W, s * 2 + 6);
        if (L.open > 0) { const p = Math.min(1, (1.5 - L.open) * 2), q = g.createLinearGradient(gx, 0, W, 0); q.addColorStop(0, '#7fd6a2'); q.addColorStop(1, 'transparent'); g.globalAlpha = 0.34 * Math.min(1, L.open); g.fillStyle = q; g.fillRect(gx, y - 3, (W - gx) * p, s * 2 + 6); }
        for (const it of L.items) {
          const z = s * size[it.k] - 2, cy = y + s * (it.y + 0.5), x = it.x + (s - z) / 2 - (it.held ? L.hit * 2 : 0);
          if (!it.held) { const len = L.v * 0.42, q = g.createLinearGradient(x - len, 0, x, 0); q.addColorStop(0, 'transparent'); q.addColorStop(1, col[it.k]); g.globalAlpha = 0.3; g.fillStyle = q; g.fillRect(x - len, cy - z / 2, len, z); }
          g.globalAlpha = 1; g.fillStyle = col[it.k]; g.beginPath(); g.roundRect(x, cy - z / 2, z, z, 3); g.fill();
        }
        const half = s + 3 + (i === 0 || i === LN - 1 ? 0 : 0) + gap() / 2, mid = y + s, k = L.open > 0 ? Math.min(1, (1.5 - L.open) * 5, L.open * 3) : 0, h = half * (1 - 0.72 * k);
        g.globalAlpha = 1; g.shadowColor = k ? '#7fd6a2' : '#ff8a66'; g.shadowBlur = k ? 14 * k : L.hit * 26; g.fillStyle = '#fff'; g.fillRect(gx - 3, mid - half, 6, h); g.fillRect(gx - 3, mid + half - h, 6, h); g.shadowBlur = 0;
      });
      for (const p of sparks) { g.globalAlpha = 1 - p.t / p.life; g.fillStyle = p.c; g.fillRect(p.x - p.z / 2, p.y - p.z / 2, p.z, p.z); }
    }
    const loop = (now) => { if (!cv.isConnected) { ro.disconnect(); return; } const dt = Math.min(0.04, (now - t0) / 1000 || 0); t0 = now; if (!paused) { step(dt); draw(); id = requestAnimationFrame(loop); } };
    const ro = new ResizeObserver(() => { if (Math.abs(host.clientWidth - W) < 1 && Math.abs(host.clientHeight - H) < 1) return; reset(); draw(); }); ro.observe(host);
    reset(); draw(); id = requestAnimationFrame(loop);
    return (p) => { paused = p; cancelAnimationFrame(id); if (!p) { t0 = performance.now(); id = requestAnimationFrame(loop); } };
  }
  return { calm, arrive, burst, sweep, pop, roll, spots, flip, onView, grow, swap, theme, live };
})();
