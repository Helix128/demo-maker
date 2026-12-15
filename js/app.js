import { highlight, escapeHtml as esc } from './highlight.js';
import { initHeroFx } from './hero-fx.js';

const API_URL = 'api/content';
const TZ = 'America/Santiago';
const MAX_HIGHLIGHT = 200 * 1024;
const LONG_CODE_LINES = 28;
const DIAS = ['dia-1', 'dia-2', 'dia-3'];
const FALLBACK_DIAS = [
  { id: 'dia-1', fecha: '2026-12-15', nombre: 'Martes 15', titulo: 'Día 1' },
  { id: 'dia-2', fecha: '2026-12-16', nombre: 'Miércoles 16', titulo: 'Día 2' },
  { id: 'dia-3', fecha: '2026-12-17', nombre: 'Jueves 17', titulo: 'Día 3' }
];
const WEEKDAY = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];

const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
const coarse = matchMedia('(pointer: coarse)');

const $ = (sel, root = document) => root.querySelector(sel);
const icon = (name, cls = '') => `<svg class="i ${cls}" aria-hidden="true"><use href="#i-${name}"/></svg>`;

const els = {
  tabs: $('[data-tabs]'),
  app: $('[data-app]'),
  recursos: $('[data-recursos]'),
  recursosList: $('[data-recursos-list]'),
  announcer: $('[data-announcer]'),
  dialog: $('[data-pdf-dialog]'),
  dialogTitle: $('[data-pdf-title]'),
  dialogFrame: $('[data-pdf-frame]'),
  dialogOpen: $('[data-pdf-open]')
};

const state = { data: null, dias: FALLBACK_DIAS, current: null, today: null, codeCache: new Map() };

/* ---------- Fecha (zona America/Santiago) ---------- */

function todayISO() {
  // Para instructores y pruebas: agrega ?hoy=AAAA-MM-DD a la URL para simular
  // otra fecha (ej. /robotlab/?hoy=2026-12-16 abre el día 2 como "Hoy").
  // No hay UI para esto a propósito; sin el parámetro se usa la fecha de Chile.
  const forced = new URLSearchParams(location.search).get('hoy');
  if (forced && /^\d{4}-\d{2}-\d{2}$/.test(forced)) return forced;
  return new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}

function defaultDay(dias, today) {
  const hit = dias.find((d) => d.fecha === today);
  if (hit) return { id: hit.id, notice: null, cta: 'Ver material de hoy' };
  const first = dias[0];
  const last = dias[dias.length - 1];
  if (first?.fecha && today < first.fecha) {
    const dia = String(first.nombre || '').toLowerCase();
    return {
      id: first.id,
      notice: dia ? `El taller parte el ${dia}. Ya puedes revisar el día 1.` : 'El taller aún no parte. Ya puedes revisar el día 1.',
      cta: 'Ver material del día 1'
    };
  }
  if (last?.fecha && today > last.fecha) {
    return { id: last.id, notice: 'El taller terminó. Todo el material sigue aquí para que continúes.', cta: 'Ver todo el material' };
  }
  return { id: first?.id || 'dia-1', notice: null, cta: 'Ver material del taller' };
}

function shortDate(fecha) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(fecha || '');
  if (!m) return '';
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], 12));
  return `${WEEKDAY[d.getUTCDay()]} ${+m[3]}`;
}

/* ---------- Utilidades ---------- */

function formatSize(bytes) {
  if (typeof bytes !== 'number' || !isFinite(bytes)) return '';
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toLocaleString('es-CL', { maximumFractionDigits: kb < 10 ? 1 : 0 })} KB`;
  return `${(kb / 1024).toLocaleString('es-CL', { maximumFractionDigits: 1 })} MB`;
}

function downloadUrl(url) {
  return url + (url.includes('?') ? '&' : '?') + 'download=1';
}

function announce(msg) {
  els.announcer.textContent = '';
  // Pequeño retraso para que los lectores de pantalla repitan el mismo texto.
  setTimeout(() => { els.announcer.textContent = msg; }, 30);
}

async function copyText(text) {
  if (window.isSecureContext && navigator.clipboard?.writeText) {
    try { await navigator.clipboard.writeText(text); return true; } catch { /* sigue al respaldo */ }
  }
  const active = document.activeElement;
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.setAttribute('readonly', '');
  ta.style.cssText = 'position:fixed;top:0;left:-9999px;opacity:0;';
  document.body.appendChild(ta);
  ta.focus({ preventScroll: true });
  ta.select();
  ta.setSelectionRange(0, text.length);
  let ok = false;
  try { ok = document.execCommand('copy'); } catch { ok = false; }
  ta.remove();
  if (active && typeof active.focus === 'function') active.focus({ preventScroll: true });
  return ok;
}

function flashButton(btn, ok, okMsg = 'Código copiado. Pégalo en Arduino IDE.', failMsg = 'No se pudo copiar. Usa el botón Descargar.') {
  const label = btn.querySelector('[data-label]');
  const original = btn.dataset.original || label.textContent;
  btn.dataset.original = original;
  const use = btn.querySelector('svg use');
  if (use && !btn.dataset.icon) btn.dataset.icon = use.getAttribute('href');
  use?.setAttribute('href', ok ? '#i-check' : '#i-alert');
  label.textContent = ok ? '¡Copiado!' : 'No se pudo copiar';
  btn.classList.toggle('is-done', ok);
  btn.classList.toggle('is-fail', !ok);
  announce(ok ? okMsg : failMsg);
  clearTimeout(btn._t);
  btn._t = setTimeout(() => {
    label.textContent = original;
    if (use) use.setAttribute('href', btn.dataset.icon);
    btn.classList.remove('is-done', 'is-fail');
  }, 2200);
}

/* ---------- Carga del API ---------- */

async function load() {
  els.app.setAttribute('aria-busy', 'true');
  try {
    const res = await fetch(API_URL, { cache: 'no-store' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    if (!data || typeof data !== 'object' || !data.dias) throw new Error('respuesta inválida');
    state.data = data;
    const agendaDias = Array.isArray(data.agenda?.dias) && data.agenda.dias.length ? data.agenda.dias : null;
    state.dias = DIAS.map((id, i) => ({ ...FALLBACK_DIAS[i], ...(agendaDias?.find((d) => d.id === id) || {}) }));
    state.today = todayISO();
    const def = defaultDay(state.dias, state.today);
    state.defaultNotice = def.notice;
    state.defaultId = def.id;
    const cta = $('[data-hero-cta] [data-label]');
    if (cta) cta.textContent = def.cta;
    renderRecursos(Array.isArray(data.recursos) ? data.recursos : []);
    route(true);
  } catch (err) {
    renderError(err);
  } finally {
    els.app.setAttribute('aria-busy', 'false');
  }
}

function renderError(err) {
  els.tabs.innerHTML = '';
  els.app.innerHTML = `
    <div class="state state-error" role="alert">
      ${icon('alert', 'state-icon')}
      <h2 class="state-title">No pudimos cargar el material</h2>
      <p>Revisa tu conexión a la red del laboratorio y toca Reintentar. Si sigue fallando, avísale a un monitor.</p>
      <p class="state-detail">Detalle técnico: ${esc(err?.message || 'error desconocido')}</p>
      <button type="button" class="btn btn-primary" data-retry>${icon('refresh')}<span>Reintentar</span></button>
    </div>`;
  $('[data-retry]', els.app).addEventListener('click', () => {
    els.app.innerHTML = `<div class="skeleton" aria-hidden="true"><span class="sk sk-title"></span><span class="sk sk-pill"></span><span class="sk sk-row"></span><span class="sk sk-row"></span></div><p class="sr-only">Cargando el material…</p>`;
    load();
  });
}

/* ---------- Ruteo por hash ---------- */

function route(initial = false) {
  const m = /^#(dia-[123])$/.exec(location.hash);
  const id = m ? m[1] : state.defaultId;
  const changed = id !== state.current;
  state.current = id;
  const update = () => {
    renderTabs();
    if (changed || initial) renderDay(id, { showDefaultNotice: !m || id === state.defaultId });
  };
  if (initial && m) {
    update();
    document.getElementById('material')?.scrollIntoView({ block: 'start' });
    return Promise.resolve();
  }
  if (!initial && changed && !reduceMotion.matches) {
    // Cambio de día: crossfade corto del panel (View Transitions o WAAPI de respaldo).
    if (document.startViewTransition) {
      return document.startViewTransition(update).updateCallbackDone.catch(() => {});
    }
    update();
    $('#panel', els.app)?.animate(
      [{ opacity: 0, filter: 'blur(3px)' }, { opacity: 1, filter: 'blur(0)' }],
      { duration: 200, easing: 'cubic-bezier(0.16, 1, 0.3, 1)' }
    );
    return Promise.resolve();
  }
  update();
  return Promise.resolve();
}

function selectDay(id, focusTab = false) {
  if (location.hash !== `#${id}`) history.replaceState(null, '', `#${id}`);
  route().then(() => {
    if (focusTab) $(`[data-day="${id}"]`, els.tabs)?.focus();
  });
}

window.addEventListener('hashchange', () => { if (state.data) route(); });

/* ---------- Tabs ---------- */

function renderTabs() {
  els.tabs.innerHTML = state.dias.map((d, i) => {
    const sel = d.id === state.current;
    const isToday = d.fecha === state.today;
    const locked = !!state.data?.dias?.[d.id]?.locked;
    return `<button type="button" role="tab" class="tab" id="tab-${d.id}" data-day="${d.id}"
        aria-selected="${sel}" aria-controls="panel" tabindex="${sel ? 0 : -1}">
        <span class="tab-day">Día ${i + 1}</span> <span class="tab-date">${esc(shortDate(d.fecha))}</span>
        ${isToday ? '<span class="tab-today">Hoy</span>' : ''}${locked ? '<span class="tab-lock">Pronto</span>' : ''}
      </button>`;
  }).join('');
}

els.tabs.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-day]');
  if (btn) selectDay(btn.dataset.day, true);
});

els.tabs.addEventListener('keydown', (e) => {
  const keys = ['ArrowLeft', 'ArrowRight', 'Home', 'End'];
  if (!keys.includes(e.key)) return;
  e.preventDefault();
  const ids = state.dias.map((d) => d.id);
  let i = ids.indexOf(state.current);
  if (e.key === 'ArrowLeft') i = (i - 1 + ids.length) % ids.length;
  if (e.key === 'ArrowRight') i = (i + 1) % ids.length;
  if (e.key === 'Home') i = 0;
  if (e.key === 'End') i = ids.length - 1;
  selectDay(ids[i], true);
});

/* ---------- Panel del día ---------- */

function renderDay(id, { showDefaultNotice }) {
  const data = state.data;
  const idx = DIAS.indexOf(id);
  const dia = state.dias[idx];
  const files = data.dias?.[id] || { code: [], slides: [], others: [] };
  const code = Array.isArray(files.code) ? files.code : [];
  const slides = Array.isArray(files.slides) ? files.slides : [];
  const others = Array.isArray(files.others) ? files.others : [];
  const agenda = data.agenda;
  const errors = Array.isArray(data.errors) ? data.errors.filter(Boolean) : [];

  const notices = [];
  if (showDefaultNotice && state.defaultNotice && id === state.defaultId) {
    notices.push(`<p class="notice notice-start">${icon('calendar')}<span>${esc(state.defaultNotice)}</span></p>`);
  }

  const hasBlocks = Array.isArray(dia.bloques) && dia.bloques.length;
  const hasMaterial = code.length || slides.length || others.length;
  const locked = !!files.locked;
  const groups = groupByBlock(id, code, slides, others);
  const rootCode = groups.root.code, rootSlides = groups.root.slides, rootOthers = groups.root.others;

  els.app.innerHTML = `
    <article class="day" id="panel" role="tabpanel" aria-labelledby="tab-${id}" tabindex="-1">
      ${notices.join('')}
      <h2 class="day-title">${esc(dia.titulo || `Día ${idx + 1}`)}</h2>
      ${dia.logro ? `<p class="goal">${icon('flag')}<span><strong>Logro del día:</strong> ${esc(dia.logro)}</span></p>` : ''}

      <section class="block" aria-labelledby="h-horario">
        <h3 class="section-title" id="h-horario">${icon('clock')}Horario</h3>
        ${hasBlocks ? renderTimeline(dia.bloques, agenda?.grupos) : '<p class="muted">Aún no está el horario de este día. Pregúntale a tu monitor.</p>'}
        ${hasBlocks && agenda?.beta ? '<p class="fine">Horario provisional: puede cambiar.</p>' : ''}
      </section>

      ${locked ? `<div class="state state-empty state-locked">${icon('calendar', 'state-icon')}
        <p class="state-title">El material de este día se abre el ${esc(String(dia.nombre || shortDate(files.abre || dia.fecha)).toLowerCase())}</p>
        <p>Cada día se habilita su material. Mientras tanto, revisa lo de los días anteriores.</p>
      </div>` : ''}

      ${groups.blocks.length ? renderBlocks(groups.blocks) : ''}

      ${hasMaterial || locked ? '' : `<div class="state state-empty">${icon('code', 'state-icon')}
        <p class="state-title">Todavía no hay material para este día</p>
        <p>Tu monitor lo sube durante la clase. Recarga la página para ver si ya está.</p>
        <button type="button" class="btn btn-primary" data-reload>${icon('refresh')}<span>Recargar</span></button>
      </div>`}

      ${rootCode.length ? `<section class="block" aria-labelledby="h-code">
        <h3 class="section-title" id="h-code">${icon('code')}Código</h3>
        <p class="section-lead">Cópialo y pégalo en Arduino IDE.</p>
        <div class="code-list">${rootCode.map((f) => renderCodeCard(f, f._i)).join('')}</div>
      </section>` : ''}

      ${rootSlides.length ? `<section class="block" aria-labelledby="h-slides">
        <h3 class="section-title" id="h-slides">${icon('slides')}Presentaciones</h3>
        <ul class="slide-grid">${rootSlides.map(renderSlide).join('')}</ul>
      </section>` : ''}

      ${rootOthers.length ? `<section class="block" aria-labelledby="h-others">
        <h3 class="section-title" id="h-others">${icon('file')}Otros archivos</h3>
        <ul class="file-list">${rootOthers.map(renderOther).join('')}</ul>
      </section>` : ''}

      ${errors.length ? `<p class="api-errors">${icon('alert')}<span>Algunos datos no se pudieron leer: ${errors.map(esc).join('; ')}</span></p>` : ''}
    </article>`;

  $('[data-reload]', els.app)?.addEventListener('click', () => location.reload());
  code.forEach((f) => loadCode(f, $(`[data-code="${f._i}"]`, els.app)));
}

/* ---------- Material por bloque (dia-N/<bloque>/archivo) ---------- */

// Los nombres de carpeta vienen sin tildes; solo para mostrar.
const ACCENTS = {
  diseno: 'diseño', ideacion: 'ideación', fabricacion: 'fabricación', revision: 'revisión',
  integracion: 'integración', reflexion: 'reflexión', desafio: 'desafío', innovacion: 'innovación',
  codigos: 'códigos', pagina: 'página', camara: 'cámara'
};
function pretty(text) {
  return String(text).replace(/[A-Za-z]+/g, (w) => {
    const a = ACCENTS[w.toLowerCase()];
    if (!a) return w;
    return w[0] === w[0].toUpperCase() ? a[0].toUpperCase() + a.slice(1) : a;
  });
}

function blockOf(url) {
  const parts = String(url || '').split('/');
  if (parts.length < 4 || parts[0] !== 'content') return null;
  try { return decodeURIComponent(parts[2]); } catch { return parts[2]; }
}

function parseBlock(name) {
  const m = /^(\d+)\s+(?:(Cuerpo|Mente)\s*-\s*)?(.*?)\s*(?:\((\d{1,2})[.:](\d{2})\s*a\s*(\d{1,2})[.:](\d{2})\))?\s*$/i.exec(name);
  if (!m) return { n: 999, track: null, title: pretty(name), hora: '' };
  return {
    n: +m[1],
    track: m[2] ? m[2].toLowerCase() : null,
    title: pretty(m[3] || name),
    hora: m[4] ? `${m[4]}:${m[5]} a ${m[6]}:${m[7]}` : ''
  };
}

function groupByBlock(dayId, code, slides, others) {
  const root = { code: [], slides: [], others: [] };
  const map = new Map();
  const put = (kind, item, url) => {
    const b = blockOf(url);
    if (!b) return root[kind].push(item);
    if (!map.has(b)) map.set(b, { name: b, ...parseBlock(b), code: [], slides: [], others: [], links: [] });
    map.get(b)[kind].push(item);
  };
  code.forEach((f, i) => { f._i = i; put('code', f, f.url); });
  slides.forEach((s) => put('slides', s, s.pdf || s.pptx));
  others.forEach((f) => put('others', f, f.url));
  const enlaces = state.data?.enlaces || {};
  for (const [key, links] of Object.entries(enlaces)) {
    const [d, ...rest] = key.split('/');
    const b = rest.join('/');
    if (d !== dayId || !b || !Array.isArray(links)) continue;
    if (!map.has(b)) map.set(b, { name: b, ...parseBlock(b), code: [], slides: [], others: [], links: [] });
    map.get(b).links.push(...links.filter((l) => l && /^https?:\/\//.test(String(l.url || ''))));
  }
  const blocks = [...map.values()].sort((a, b) => a.n - b.n || String(a.track).localeCompare(String(b.track)) || a.name.localeCompare(b.name, 'es'));
  return { root, blocks };
}

function renderBlocks(blocks) {
  const rows = [];
  for (const b of blocks) {
    const last = rows[rows.length - 1];
    if (last && last[0].n === b.n && b.track && last[0].track) last.push(b);
    else rows.push([b]);
  }
  return `<section class="block" aria-labelledby="h-material">
    <h3 class="section-title" id="h-material">${icon('slides')}Material por bloque</h3>
    <p class="section-lead">Abre la presentación y descarga los códigos de cada bloque.</p>
    <div class="bloques">${rows.map((row) => `<div class="bloque-row${row.length > 1 ? ' is-split' : ''}">${row.map(renderBlock).join('')}</div>`).join('')}</div>
  </section>`;
}

function renderBlock(b) {
  const track = b.track === 'cuerpo'
    ? `<span class="bloque-track track-cuerpo">${icon('box')}Cuerpo</span>`
    : b.track === 'mente' ? `<span class="bloque-track track-mente">${icon('cpu')}Mente</span>` : '';
  const items = [
    ...b.slides.map(renderSlide),
    ...b.others.map(renderOther),
    ...b.links.map(renderLink)
  ];
  return `<article class="bloque${b.track ? ` bloque-${b.track}` : ''}">
    <header class="bloque-head">
      ${b.hora ? `<p class="bloque-hora">${icon('clock')}${esc(b.hora)}</p>` : ''}${track}
      <h4 class="bloque-title">${esc(b.title)}</h4>
    </header>
    ${items.length ? `<ul class="bloque-items">${items.join('')}</ul>` : ''}
    ${b.code.length ? `<div class="code-list">${b.code.map((f) => renderCodeCard(f, f._i)).join('')}</div>` : ''}
  </article>`;
}

function renderLink(l) {
  return `<li class="file-row">
    <span class="file-name">${icon('link')}<span>${esc(l.titulo || l.url)}</span></span>
    <a class="btn btn-ghost btn-sm" href="${esc(l.url)}" target="_blank" rel="noopener">${icon('external')}<span>Abrir</span></a>
  </li>`;
}

function renderTimeline(bloques, grupos) {
  const g = (gid, fallback) => grupos?.find?.((x) => x.id === gid)?.nombre || fallback;
  return `<ol class="timeline">${bloques.map((b) => {
    const hora = `<p class="tl-time">${esc(b.hora || '')}</p>`;
    if (b.tipo === 'split') {
      return `<li class="tl tl-split">${hora}
        <div class="split">
          <div class="track track-cuerpo"><p class="track-name">${icon('box')}${esc(g('cuerpo', 'Cuerpo'))}</p><p class="track-text">${esc(b.cuerpo || '')}</p></div>
          <div class="track track-mente"><p class="track-name">${icon('cpu')}${esc(g('mente', 'Mente'))}</p><p class="track-text">${esc(b.mente || '')}</p></div>
        </div></li>`;
    }
    if (b.tipo === 'pausa') {
      return `<li class="tl tl-pausa">${hora}<p class="tl-text">${icon('lunch')}${esc(b.juntos || 'Almuerzo')}</p></li>`;
    }
    return `<li class="tl tl-juntos">${hora}<p class="tl-text"><span class="tl-tag">Todos juntos</span>${esc(b.juntos || '')}</p></li>`;
  }).join('')}</ol>`;
}

/* ---------- Código ---------- */

function renderCodeCard(f, i) {
  const url = String(f.url || '');
  return `<article class="code-card" data-code="${i}">
    <header class="code-head">
      <div class="code-meta">
        <h4 class="code-name">${icon('file')}<span>${esc(f.name || f.path || 'archivo')}</span></h4>
        <p class="code-size">${esc(formatSize(f.size))}${subPath(f) ? ` <span class="code-path">${esc(subPath(f))}</span>` : ''}</p>
      </div>
      <div class="code-actions">
        <button type="button" class="btn btn-primary" data-copy disabled>${icon('copy')}<span data-label>Copiar código</span></button>
        <a class="btn btn-ghost" href="${esc(downloadUrl(url))}" download="${esc(f.name || '')}">${icon('download')}<span>Descargar</span></a>
        <button type="button" class="btn btn-ghost btn-icon" data-wrap aria-pressed="${wrapDefault()}" aria-label="Ajustar líneas" title="Ajustar líneas">${icon('wrap')}<span class="btn-icon-label">Ajustar líneas</span></button>
      </div>
    </header>
    <div class="code-body">
      <pre class="code${wrapDefault() ? ' is-wrap' : ''}" tabindex="0" aria-label="Código de ${esc(f.name || 'archivo')}"><code data-code-out><span class="code-loading">Cargando código…</span></code></pre>
    </div>
    <button type="button" class="code-more" data-more hidden aria-expanded="false">${icon('chevrons')}<span data-label>Ver todo</span></button>
  </article>`;
}

// En pantallas angostas el código parte con líneas ajustadas (sin scroll lateral).
const narrow = matchMedia('(max-width: 760px)');
const wrapDefault = () => narrow.matches;

// Ruta solo si agrega información (subcarpeta dentro del día); "dia-1/x.ino" no aporta.
function subPath(f) {
  const parts = String(f.path || '').split('/').filter(Boolean);
  if (parts.length <= 2) return '';
  return parts.slice(1, -1).join('/') + '/';
}

els.app.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-wrap]');
  if (!btn) return;
  const on = btn.getAttribute('aria-pressed') !== 'true';
  btn.setAttribute('aria-pressed', String(on));
  btn.closest('.code-card')?.querySelector('.code')?.classList.toggle('is-wrap', on);
});

async function loadCode(f, card) {
  if (!card) return;
  const out = $('[data-code-out]', card);
  const copyBtn = $('[data-copy]', card);
  const more = $('[data-more]', card);
  const url = String(f.url || '');
  try {
    let text = state.codeCache.get(url);
    if (text == null) {
      const res = await fetch(url, { cache: 'no-cache' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      text = await res.text();
      state.codeCache.set(url, text);
    }
    if (!card.isConnected) return;
    const big = (typeof f.size === 'number' ? f.size : text.length) > MAX_HIGHLIGHT;
    const doHl = !big && (f.lang === 'cpp' || f.lang == null);
    if (big) {
      out.parentElement.classList.add('code-plain');
      out.textContent = text;
    } else {
      out.innerHTML = highlight(text, { highlight: doHl });
    }
    copyBtn.disabled = false;
    copyBtn.addEventListener('click', async () => flashButton(copyBtn, await copyText(text)));
    const lines = text.replace(/\r?\n$/, '').split('\n').length;
    if (lines > LONG_CODE_LINES) {
      card.classList.add('is-long');
      more.hidden = false;
      $('[data-label]', more).textContent = `Ver todo (${lines} líneas)`;
      more.addEventListener('click', () => {
        const open = card.classList.toggle('is-open');
        more.setAttribute('aria-expanded', String(open));
        $('[data-label]', more).textContent = open ? 'Ver menos' : `Ver todo (${lines} líneas)`;
        if (!open) card.scrollIntoView({ block: 'nearest', behavior: reduceMotion.matches ? 'auto' : 'smooth' });
      });
    }
  } catch (err) {
    out.innerHTML = `<span class="code-error">No pudimos mostrar este código. Descárgalo con el botón Descargar.</span>`;
  }
}

/* ---------- Presentaciones ---------- */

function renderSlide(s) {
  const name = pretty(s.name || 'Presentación');
  const actions = [];
  if (s.pdf) {
    if (!coarse.matches) {
      actions.push(`<button type="button" class="btn btn-primary" data-pdf="${esc(s.pdf)}" data-name="${esc(name)}">${icon('slides')}<span>Ver PDF</span></button>`);
      actions.push(`<a class="btn btn-ghost" href="${esc(s.pdf)}" target="_blank" rel="noopener">${icon('external')}<span>Abrir PDF</span></a>`);
    } else {
      actions.push(`<a class="btn btn-primary" href="${esc(s.pdf)}" target="_blank" rel="noopener">${icon('external')}<span>Abrir PDF</span></a>`);
    }
    actions.push(`<a class="btn btn-ghost" href="${esc(downloadUrl(s.pdf))}" download>${icon('download')}<span>Descargar PDF</span></a>`);
  }
  if (s.pptx) {
    actions.push(`<a class="btn btn-ghost" href="${esc(downloadUrl(s.pptx))}" download>${icon('download')}<span>Descargar PPTX</span></a>`);
  }
  return `<li class="slide-card">
    <h4 class="slide-name">${icon('slides')}<span>${esc(name)}</span></h4>
    ${s.pdf ? '' : '<p class="muted">Sin vista previa. Descarga el PPTX para verlo.</p>'}
    <div class="slide-actions">${actions.join('')}</div>
  </li>`;
}

function renderOther(f) {
  const url = String(f.url || '');
  const name = String(f.name || f.path || 'archivo');
  const isPage = /\.html?$/i.test(name);
  const isZip = /\.zip$/i.test(name);
  const label = pretty(name.replace(/\.(html?|zip)$/i, ''));
  return `<li class="file-row">
    <span class="file-name">${icon(isPage ? 'link' : isZip ? 'code' : 'file')}<span>${esc(label)}${isZip ? ' <small class="file-kind">ZIP</small>' : ''}</span></span>
    <span class="file-size">${esc(formatSize(f.size))}</span>
    ${isPage ? `<a class="btn btn-primary btn-sm" href="${esc(url)}" target="_blank" rel="noopener">${icon('external')}<span>Abrir página</span></a>` : ''}
    <a class="btn btn-ghost btn-sm" href="${esc(downloadUrl(url))}" download="${esc(name)}">${icon('download')}<span>Descargar</span></a>
  </li>`;
}

els.app.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-pdf]');
  if (btn) openPdf(btn.dataset.pdf, btn.dataset.name, btn);
});

let pdfReturn = null;
function openPdf(url, name, opener) {
  pdfReturn = opener;
  els.dialogTitle.textContent = name || 'Presentación';
  els.dialogOpen.href = url;
  els.dialogFrame.src = url;
  els.dialog.showModal();
  $('[data-pdf-close]', els.dialog).focus();
}

els.dialog.addEventListener('close', () => {
  els.dialogFrame.removeAttribute('src');
  pdfReturn?.focus();
  pdfReturn = null;
});
$('[data-pdf-close]', els.dialog).addEventListener('click', () => els.dialog.close());
els.dialog.addEventListener('click', (e) => { if (e.target === els.dialog) els.dialog.close(); });

/* ---------- Recursos ---------- */

function renderRecursos(list) {
  const items = list.filter((r) => r && (r.titulo || r.url || r.valor));
  els.recursos.hidden = items.length === 0;
  els.recursosList.innerHTML = items.map((r, i) => {
    const actions = [];
    if (r.tipo === 'copiar' && r.valor) {
      actions.push(`<button type="button" class="btn btn-primary" data-copy-res="${i}">${icon('copy')}<span data-label>Copiar</span></button>`);
    }
    if (r.url) {
      const label = r.tipo === 'descarga' ? 'Ir a la descarga' : 'Abrir enlace';
      const cls = r.tipo === 'copiar' ? 'btn-ghost' : 'btn-primary';
      actions.push(`<a class="btn ${cls}" href="${esc(r.url)}" target="_blank" rel="noopener">${icon(r.tipo === 'descarga' ? 'download' : 'external')}<span>${label}</span></a>`);
    }
    return `<li class="res-card">
      <h3 class="res-title">${icon(r.tipo === 'copiar' ? 'copy' : r.tipo === 'descarga' ? 'download' : 'link')}<span>${esc(r.titulo || r.url || '')}</span></h3>
      ${r.descripcion ? `<p class="res-desc">${esc(r.descripcion)}</p>` : ''}
      ${r.tipo === 'copiar' && r.valor ? `<code class="res-value">${esc(r.valor)}</code>` : ''}
      <div class="res-actions">${actions.join('')}</div>
    </li>`;
  }).join('');
  els.recursosList.querySelectorAll('[data-copy-res]').forEach((btn) => {
    const r = items[+btn.dataset.copyRes];
    btn.addEventListener('click', async () => {
      const ok = await copyText(String(r.valor));
      flashButton(btn, ok, `Copiado: ${r.titulo || 'texto'}`, 'No se pudo copiar. Selecciona el texto y cópialo a mano.');
    });
  });
}

/* ---------- Hero: parallax con el puntero ---------- */

function initParallax() {
  const hero = $('[data-hero]');
  if (!hero) return;
  let raf = 0, tx = 0, ty = 0, cx = 0, cy = 0, visible = true, running = false;

  const tick = () => {
    cx += (tx - cx) * 0.08;
    cy += (ty - cy) * 0.08;
    hero.style.setProperty('--px', cx.toFixed(4));
    hero.style.setProperty('--py', cy.toFixed(4));
    if (Math.abs(tx - cx) > 0.001 || Math.abs(ty - cy) > 0.001) raf = requestAnimationFrame(tick);
    else running = false;
  };
  const kick = () => {
    if (!running && visible && !document.hidden) { running = true; raf = requestAnimationFrame(tick); }
  };
  const onMove = (e) => {
    if (reduceMotion.matches || e.pointerType === 'touch') return;
    const r = hero.getBoundingClientRect();
    tx = ((e.clientX - r.left) / r.width - 0.5) * 2;
    ty = ((e.clientY - r.top) / r.height - 0.5) * 2;
    kick();
  };
  hero.addEventListener('pointermove', onMove, { passive: true });
  hero.addEventListener('pointerleave', () => { tx = 0; ty = 0; kick(); });
  new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    if (!visible) { cancelAnimationFrame(raf); running = false; }
  }).observe(hero);
  reduceMotion.addEventListener?.('change', () => {
    if (reduceMotion.matches) { tx = ty = cx = cy = 0; hero.style.setProperty('--px', 0); hero.style.setProperty('--py', 0); }
  });
}

initParallax();
initHeroFx({ hero: $('[data-hero]'), canvas: $('[data-hero-fx]'), reduceMotion });
load();
