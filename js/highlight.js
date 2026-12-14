// Resaltador mínimo para Arduino / C++ (sin dependencias).
// Un solo pase de tokenización: cada token se escapa por separado,
// así nunca se reprocesa HTML ya generado.

const KEYWORDS = new Set(('alignas alignof and asm auto break case catch class const constexpr const_cast ' +
  'continue decltype default delete do dynamic_cast else enum explicit export extern for friend goto if ' +
  'inline mutable namespace new noexcept not nullptr operator or private protected public register ' +
  'reinterpret_cast return sizeof static static_assert static_cast struct switch template this throw try ' +
  'typedef typeid typename union using virtual volatile while true false NULL HIGH LOW INPUT OUTPUT ' +
  'INPUT_PULLUP LED_BUILTIN').split(' '));

const TYPES = new Set(('void bool boolean char short int long float double signed unsigned byte word size_t ' +
  'String int8_t int16_t int32_t int64_t uint8_t uint16_t uint32_t uint64_t unsigned_int std string ' +
  'WiFiClient WiFiClientSecure HTTPClient WebServer Servo File').split(' '));

const FUNCTIONS = new Set(('setup loop pinMode digitalWrite digitalRead analogRead analogWrite analogReadResolution ' +
  'delay delayMicroseconds millis micros Serial Serial1 Serial2 begin print println printf available read ' +
  'write readString readStringUntil parseInt map constrain min max abs random randomSeed tone noTone ' +
  'attachInterrupt detachInterrupt ledcSetup ledcAttachPin ledcWrite ledcAttach WiFi Wire SPI attach ' +
  'detach').split(' '));

// Orden importa: comentarios y strings antes que lo demás.
const TOKEN = new RegExp([
  '(\\/\\*[\\s\\S]*?(?:\\*\\/|(?![\\s\\S])))',               // 1 comentario de bloque
  '(\\/\\/[^\\n]*)',                                // 2 comentario de línea
  '(^[ \\t]*#[ \\t]*[A-Za-z_]+)',                   // 3 directiva de preprocesador
  '("(?:\\\\.|[^"\\\\\\n])*"?)',                    // 4 string
  "('(?:\\\\.|[^'\\\\\\n])*'?)",                    // 5 char
  '(<[A-Za-z0-9_./-]+\\.h(?:pp)?>)',                // 6 ruta de #include <...>
  '(\\b(?:0[xX][0-9a-fA-F]+|0[bB][01]+|\\d+\\.?\\d*(?:[eE][+-]?\\d+)?)[uUlLfF]*\\b)', // 7 número
  '([A-Za-z_][A-Za-z0-9_]*)'                        // 8 identificador
].join('|'), 'gm');

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ESC[c]);
}

/** Devuelve una lista de tokens [{ cls, text }]. cls === '' es texto plano. */
export function tokenize(code) {
  const out = [];
  let last = 0;
  TOKEN.lastIndex = 0;
  let m;
  while ((m = TOKEN.exec(code)) !== null) {
    if (m[0] === '') { TOKEN.lastIndex++; continue; }
    if (m.index > last) out.push({ cls: '', text: code.slice(last, m.index) });
    let cls = '';
    if (m[1] || m[2]) cls = 'com';
    else if (m[3]) cls = 'pre';
    else if (m[4] || m[5] || m[6]) cls = 'str';
    else if (m[7]) cls = 'num';
    else if (m[8]) {
      const w = m[8];
      if (KEYWORDS.has(w)) cls = 'kw';
      else if (TYPES.has(w)) cls = 'type';
      else if (FUNCTIONS.has(w)) cls = 'fn';
    }
    out.push({ cls, text: m[0] });
    last = TOKEN.lastIndex;
  }
  if (last < code.length) out.push({ cls: '', text: code.slice(last) });
  return out;
}

/**
 * Convierte código a HTML: una <span class="ln"> por línea (para números
 * de línea con contadores CSS) y tokens envueltos en <span class="tok-*">.
 * Con highlight=false solo escapa.
 */
export function highlight(code, { highlight: doHighlight = true } = {}) {
  const text = String(code).replace(/\r\n?/g, '\n');
  const tokens = doHighlight ? tokenize(text) : [{ cls: '', text }];
  const lines = [''];
  for (const t of tokens) {
    const parts = t.text.split('\n');
    parts.forEach((part, i) => {
      if (i > 0) lines.push('');
      if (part === '') return;
      const safe = escapeHtml(part);
      lines[lines.length - 1] += t.cls ? `<span class="tok-${t.cls}">${safe}</span>` : safe;
    });
  }
  if (lines.length > 1 && lines[lines.length - 1] === '') lines.pop();
  return lines.map((l) => `<span class="ln">${l || ' '}</span>`).join('');
}
