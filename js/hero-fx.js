/*
 * Overdrive del hero: órbitas de neón en canvas 2D con cometas de luz y
 * chispas que siguen al puntero. Solo vive dentro de .stage (nunca sobre código).
 *
 * Presupuesto:
 * - rAF a 60 fps; se pausa si el hero sale de la vista o la pestaña se oculta.
 * - DPR limitado a 2; el canvas mide lo mismo que el escenario, no todo el hero.
 * - Brillo con un sprite pre-renderizado (sin shadowBlur por partícula).
 * - prefers-reduced-motion: no arranca (queda la órbita SVG estática).
 * - hardwareConcurrency <= 4: versión simple (sin chispas, estelas cortas, 30 fps).
 */

const TAU = Math.PI * 2;
// Misma geometría que las elipses SVG de respaldo (viewBox 1200 x 260).
const RINGS = [
  { cx: 600, cy: 130, rx: 590, ry: 105, speed: 0.30, comets: 2, alpha: 0.85 },
  { cx: 600, cy: 140, rx: 470, ry: 78, speed: -0.42, comets: 2, alpha: 0.7 },
  { cx: 600, cy: 150, rx: 350, ry: 52, speed: 0.58, comets: 1, alpha: 0.55 }
];
const VB_W = 1200;
const VB_H = 260;
// El canvas es más alto que la caja SVG para que el brillo no se corte.
const BOX_H = 0.46 / 0.60;
const BOX_Y = 0.07 / 0.60;

const CYAN = '52, 229, 244';
const INTRO_DELAY = 950;
const INTRO_MS = 900;

function makeSprite(size) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d');
  const r = size / 2;
  const grad = g.createRadialGradient(r, r, 0, r, r, r);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.12, `rgba(${CYAN},0.95)`);
  grad.addColorStop(0.4, `rgba(${CYAN},0.28)`);
  grad.addColorStop(1, `rgba(${CYAN},0)`);
  g.fillStyle = grad;
  g.fillRect(0, 0, size, size);
  return c;
}

export function initHeroFx({ hero, canvas, reduceMotion }) {
  if (!hero || !canvas || !canvas.getContext) return;
  const ctx = canvas.getContext('2d', { alpha: true });
  if (!ctx) return;

  const lite = (navigator.hardwareConcurrency || 8) <= 4;
  const TRAIL = lite ? 10 : 26;
  const MAX_SPARKS = lite ? 0 : 160;
  const FRAME_MIN = lite ? 1000 / 31 : 0;
  const sprite = makeSprite(64);

  let w = 0, h = 0, dpr = 1, sx = 1, sy = 1, oy = 0;
  let cost = 0, frames = 0; // costo medio por frame en ms (canvas.dataset.ms), para medir
  let raf = 0, running = false, visible = true, last = 0, t0 = 0, lastDraw = 0;
  const comets = [];
  RINGS.forEach((ring, ri) => {
    for (let k = 0; k < ring.comets; k++) comets.push({ ring: ri, a: (k / ring.comets) * TAU + ri * 1.3 });
  });

  // Chispas en un pool fijo (sin asignaciones por frame).
  const sparks = Array.from({ length: MAX_SPARKS }, () => ({ x: 0, y: 0, vx: 0, vy: 0, life: 0, max: 1 }));
  let sparkCursor = 0;
  const pointer = { x: 0, y: 0, active: false, seen: 0, px: 0, py: 0 };

  function spawn(x, y, vx, vy, life) {
    if (!MAX_SPARKS) return;
    const s = sparks[sparkCursor];
    sparkCursor = (sparkCursor + 1) % MAX_SPARKS;
    s.x = x; s.y = y; s.vx = vx; s.vy = vy; s.life = life; s.max = life;
  }

  function resize() {
    const r = canvas.getBoundingClientRect();
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    w = Math.max(1, Math.round(r.width));
    h = Math.max(1, Math.round(r.height));
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    sx = w / VB_W;
    sy = (h * BOX_H) / VB_H;
    oy = h * BOX_Y;
  }

  const px = (ring, a) => (ring.cx + ring.rx * Math.cos(a)) * sx;
  const py = (ring, a) => oy + (ring.cy + ring.ry * Math.sin(a)) * sy;

  function drawRing(ring, progress) {
    // Anillo base: trazo ancho tenue + trazo fino brillante (brillo sin shadowBlur).
    const end = -Math.PI / 2 + TAU * progress;
    ctx.beginPath();
    ctx.ellipse(ring.cx * sx, oy + ring.cy * sy, ring.rx * sx, ring.ry * sy, 0, -Math.PI / 2, end);
    ctx.strokeStyle = `rgba(${CYAN},${0.16 * ring.alpha})`;
    ctx.lineWidth = 8;
    ctx.stroke();
    ctx.strokeStyle = `rgba(${CYAN},${0.7 * ring.alpha})`;
    ctx.lineWidth = 2;
    ctx.stroke();
  }

  function drawComet(c, intro) {
    const ring = RINGS[c.ring];
    const dir = Math.sign(ring.speed);
    const step = 0.028 * dir;
    // Atrás (mitad superior) más tenue y fino: da profundidad a la órbita.
    const depth = 0.55 + 0.45 * ((Math.sin(c.a) + 1) / 2);
    let x0 = px(ring, c.a), y0 = py(ring, c.a);
    ctx.lineCap = 'round';
    for (let i = 1; i <= TRAIL; i++) {
      const a = c.a - step * i;
      const x1 = px(ring, a), y1 = py(ring, a);
      const f = 1 - i / TRAIL;
      ctx.strokeStyle = `rgba(${CYAN},${(f * f * depth * intro).toFixed(3)})`;
      ctx.lineWidth = (0.8 + 4.6 * f) * depth;
      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.lineTo(x1, y1);
      ctx.stroke();
      x0 = x1; y0 = y1;
    }
    const hx = px(ring, c.a), hy = py(ring, c.a);
    const size = 48 * depth;
    ctx.globalAlpha = intro;
    ctx.drawImage(sprite, hx - size / 2, hy - size / 2, size, size);
    ctx.globalAlpha = 1;
    return { hx, hy, depth };
  }

  function frame(now) {
    raf = requestAnimationFrame(frame);
    if (FRAME_MIN && now - lastDraw < FRAME_MIN) return;
    lastDraw = now;
    const dt = Math.min(0.05, (now - (last || now)) / 1000);
    last = now;
    const since = now - t0 - INTRO_DELAY;
    const p = Math.max(0, Math.min(1, since / INTRO_MS));
    const ease = 1 - Math.pow(1 - p, 4);

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    ctx.globalCompositeOperation = 'lighter';

    for (const ring of RINGS) drawRing(ring, ease);

    // Cerca del puntero las órbitas aceleran levemente: el escenario "escucha".
    const near = pointer.active && now - pointer.seen < 1600;
    for (const c of comets) {
      const ring = RINGS[c.ring];
      let boost = 1;
      if (near) {
        const d = Math.hypot(px(ring, c.a) - pointer.x, py(ring, c.a) - pointer.y);
        boost = 1 + 1.6 * Math.max(0, 1 - d / 260);
      }
      c.a = (c.a + ring.speed * boost * dt) % TAU;
      const head = drawComet(c, ease);
      if (MAX_SPARKS && ease > 0.5 && Math.random() < 0.35 * head.depth) {
        spawn(head.hx, head.hy, (Math.random() - 0.5) * 30, (Math.random() - 0.5) * 30 - 8, 0.8 + Math.random() * 0.9);
      }
    }

    if (MAX_SPARKS) {
      for (const s of sparks) {
        if (s.life <= 0) continue;
        s.life -= dt;
        if (near) {
          const dx = pointer.x - s.x, dy = pointer.y - s.y;
          const d = Math.hypot(dx, dy) + 24;
          const pull = 2600 / d;
          s.vx += (dx / d) * pull * dt;
          s.vy += (dy / d) * pull * dt;
        }
        s.vx *= 0.965; s.vy *= 0.965;
        s.x += s.vx * dt; s.y += s.vy * dt;
        const f = s.life / s.max;
        const size = 5 + 10 * f;
        ctx.globalAlpha = f * 0.9;
        ctx.drawImage(sprite, s.x - size / 2, s.y - size / 2, size, size);
      }
      ctx.globalAlpha = 1;
    }
    ctx.globalCompositeOperation = 'source-over';
    cost += performance.now() - now; frames++;
    if (frames === 120) { canvas.dataset.ms = (cost / frames).toFixed(2); cost = 0; frames = 0; }
  }

  function start() {
    if (running || !visible || document.hidden || reduceMotion.matches) return;
    running = true;
    last = 0;
    hero.classList.add('fx-on');
    raf = requestAnimationFrame(frame);
  }
  function stop() {
    running = false;
    cancelAnimationFrame(raf);
  }
  function disable() {
    stop();
    hero.classList.remove('fx-on');
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
  }

  hero.addEventListener('pointermove', (e) => {
    if (e.pointerType === 'touch') return;
    const r = canvas.getBoundingClientRect();
    const x = e.clientX - r.left, y = e.clientY - r.top;
    const speed = Math.hypot(x - pointer.px, y - pointer.py);
    pointer.px = pointer.x = x; pointer.py = pointer.y = y;
    pointer.active = true;
    pointer.seen = performance.now();
    if (running && MAX_SPARKS && x > 0 && y > 0 && x < w && y < h) {
      const n = Math.min(3, Math.floor(speed / 18));
      for (let i = 0; i < n; i++) spawn(x, y, (Math.random() - 0.5) * 90, (Math.random() - 0.5) * 90, 0.5 + Math.random() * 0.6);
    }
  }, { passive: true });
  hero.addEventListener('pointerleave', () => { pointer.active = false; });

  new ResizeObserver(resize).observe(canvas);
  new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    if (visible) start(); else stop();
  }).observe(canvas);
  document.addEventListener('visibilitychange', () => { if (document.hidden) stop(); else start(); });
  reduceMotion.addEventListener?.('change', () => { if (reduceMotion.matches) disable(); else start(); });

  resize();
  t0 = performance.now();
  start();
}
