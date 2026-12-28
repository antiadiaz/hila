// Hila's optional semantic analysis, using a local WASM model in a dedicated Worker.
import {DEFAULT_THRESHOLD, embeddingInputs, suggestFromEmbeddings, pairKey, runEmbeddingWorker} from './hila-embeddings.mjs';
export const MAX_CARDS = 24;
const MAX_TEXT = 320;
const MAX_TITLE = 100;
const availableStates = new Set(['supported']);
const compact = value => String(value ?? '').replace(/\s+/gu, ' ').trim();
const limited = (value, n) => Array.from(compact(value)).slice(0, n).join('');
const edgeSet = edges => new Set((edges || []).map(e => pairKey(e.a, e.b)));

// Template contents are inert. Ignore markup, images, annotations, and reference panel.
function plainText(card) {
  if (!card.html) return compact(card.text);
  const template = document.createElement('template');
  template.innerHTML = card.html;
  template.content.querySelectorAll('script,style,template,iframe,object,embed,img,svg').forEach(el => el.remove());
  template.content.querySelectorAll('br,div,p,li').forEach(el => el.append(document.createTextNode(' ')));
  return compact(template.content.textContent || card.text);
}

export function prepareBoard(board, readText = plainText) {
  const seen = new Set();
  const candidates = [];
  for (const card of board?.cards || []) {
    if (typeof card.id !== 'string' || seen.has(card.id)) continue;
    seen.add(card.id);
    const title = limited(card.title, MAX_TITLE);
    const body = limited(readText(card), MAX_TEXT);
    if (!title && !body) continue;
    candidates.push({id: card.id, title, body});
  }
  const cards = candidates.slice(0, MAX_CARDS).map((c, i) => ({...c, n: i + 1}));
  const map = new Map(cards.map(c => [c.id, c.n]));
  const edges = (board?.edges || []).filter(e => map.has(e.a) && map.has(e.b))
    .map(e => [map.get(e.a), map.get(e.b)]);
  return {
    cards, total: candidates.length, edges,
    // Snapshot of the actual model input, not dates, positions or colors.
    fingerprint: JSON.stringify(cards),
  };
}

export async function detectModel() {
  // Cheap preflight, not a guarantee of sufficient browser memory/model speed.
  // Never download a large model merely to decide whether to show the icon.
  try {
    return globalThis.isSecureContext && typeof Worker === 'function' &&
      typeof WebAssembly === 'object' && WebAssembly.validate(new Uint8Array([0,97,115,109,1,0,0,0]))
      ? 'supported' : 'unavailable';
  } catch { return 'unavailable'; }
}

function label(card) {
  return card.title || limited(card.body, 72) || 'Tarjeta sin título';
}

function el(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function readCount(userId) {
  try {
    const count = Number(localStorage.getItem('hila-semantic-count-' + userId));
    return Number.isSafeInteger(count) && count >= 0 ? count : 0;
  } catch { return 0; }
}
function incrementCount(userId) {
  try { localStorage.setItem('hila-semantic-count-' + userId, String(readCount(userId) + 1)); } catch {}
}

export function mountHilaAI({getContext, applyConnection}) {
  const $ = id => document.getElementById(id);
  const toggle = $('aiToggle'), dialog = $('aiDialog'), run = $('aiRun'), consent = $('aiConsent');
  const info = $('aiInfo'), status = $('aiStatus'), progress = $('aiProgress'), results = $('aiResults');
  const counter = $('aiCount'), cancel = $('aiCancel'), sensitivity = $('aiSensitivity'), sensitivityWrap = $('aiSensitivityWrap');
  let availability = 'unavailable', checking = false, running = null, viewKey = null;
  let analysis = null, lastCheck = 0;
  const contextKey = ctx => ctx.userId && ctx.board ? JSON.stringify([ctx.userId, ctx.board.id]) : null;
  const getSnapshot = () => prepareBoard(getContext().board);
  const current = snapshot => dialog.open && viewKey === contextKey(getContext()) &&
    snapshot.fingerprint === getSnapshot().fingerprint;

  function updateButton() {
    toggle.hidden = !contextKey(getContext()) || !availableStates.has(availability);
  }
  async function check(preserveStatus = false) {
    if (checking) return;
    checking = true;
    try {
      availability = await detectModel();
      lastCheck = Date.now();
      updateButton();
      if (dialog.open && !running && !analysis) {
        const previous = status.textContent;
        describe();
        if (preserveStatus && previous) status.textContent = previous;
      }
    } finally { checking = false; }
  }
  function updateCounter() {
    const id = getContext().userId;
    counter.textContent = id ? 'Análisis en este dispositivo: ' + readCount(id) : '';
  }
  function describe() {
    const snap = getSnapshot();
    const scope = snap.cards.length + ' tarjeta' + (snap.cards.length === 1 ? '' : 's') + ' con texto';
    info.textContent = snap.total > MAX_CARDS
      ? 'Se analizarán las primeras ' + MAX_CARDS + ' de ' + snap.total + ' tarjetas con texto.'
      : 'Se analizarán ' + scope + '.';
    if (availableStates.has(availability)) {
      info.textContent += ' La primera vez se descargarán unos 135 MB de modelo y tokenizador, más los archivos del motor. El navegador puede guardarlos en caché.';
    }
    run.disabled = !!running || !consent.checked || snap.cards.length < 2 || !availableStates.has(availability);
    if (snap.cards.length < 2) status.textContent = 'Añade al menos dos tarjetas con texto para analizar relaciones.';
    else if (!availableStates.has(availability)) status.textContent = 'La IA local no está disponible en este dispositivo.';
    else if (!running && !analysis) status.textContent = '';
  }
  function stop() {
    if (!running) return;
    const job = running;
    running = null;
    job.controller.abort();
    progress.hidden = true;
    cancel.hidden = true;
    consent.disabled = false;
    run.disabled = true;
  }
  function clearResults() {
    analysis = null;
    sensitivityWrap.hidden = true;
    results.replaceChildren();
  }
  function reset() {
    stop();
    clearResults();
    consent.checked = false;
    consent.disabled = false;
    sensitivity.value = String(DEFAULT_THRESHOLD);
    progress.hidden = cancel.hidden = true;
    status.textContent = '';
    run.textContent = 'Analizar ideas';
    viewKey = null;
  }
  function close() {
    reset();
    if (dialog.open) dialog.close();
  }
  function refresh() {
    updateButton();
    if (dialog.open && viewKey !== contextKey(getContext())) { close(); return; }
    if (!dialog.open) return;
    const snap = running?.snapshot || analysis?.snapshot;
    if (snap && !current(snap)) {
      stop();
      clearResults();
      describe();
      status.textContent = 'El tablero cambió. Vuelve a analizarlo para obtener sugerencias actualizadas.';
    }
  }

  toggle.onclick = () => {
    const ctx = getContext();
    if (!contextKey(ctx) || toggle.hidden) return;
    if (ctx.editing) {
      // Do not discard an active or unsaved editor.
      alert('Termina de editar la tarjeta antes de analizar el tablero.');
      return;
    }
    reset();
    viewKey = contextKey(ctx);
    dialog.showModal();
    updateCounter();
    describe();
    void check();
  };
  consent.onchange = describe;
  $('aiClose').onclick = close;
  dialog.addEventListener('cancel', e => { e.preventDefault(); close(); });
  dialog.addEventListener('close', () => { if (!dialog.open) reset(); });
  cancel.onclick = () => { stop(); clearResults(); describe(); status.textContent = 'Análisis cancelado.'; };

  function showSuggestions(snapshot, suggestions) {
    results.replaceChildren();
    const connectionsHeading = el('h3', 'Conexiones sugeridas');
    results.append(connectionsHeading);
    if (!suggestions.connections.length) results.append(el('p', 'No se encontraron conexiones nuevas claras.'));
    for (const item of suggestions.connections) {
      const row = el('div', undefined, 'aiSuggestion');
      const name = el('strong', label(item.a) + ' ↔ ' + label(item.b));
      const reason = el('p', 'Similitud semántica: ' + Math.round(item.score * 100) + '/100');
      const add = el('button', 'Crear conexión');
      add.type = 'button';
      add.onclick = () => {
        if (!current(snapshot)) { refresh(); return; }
        const ctx = getContext();
        if (ctx.editing) { status.textContent = 'Termina de editar la tarjeta primero.'; return; }
        const exists = edgeSet(ctx.board.edges).has(pairKey(item.a.id, item.b.id));
        if (exists || applyConnection(item.a.id, item.b.id, ctx.userId, ctx.board.id)) {
          add.textContent = exists ? 'Ya conectadas' : 'Conexión creada';
          add.disabled = true;
        } else {
          status.textContent = 'No se pudo crear esta conexión. Actualiza el análisis.';
        }
      };
      row.append(name, reason, add);
      results.append(row);
    }
    results.append(el('h3', 'Grupos temáticos'));
    if (!suggestions.groups.length) results.append(el('p', 'No se encontraron grupos claros.'));
    for (const group of suggestions.groups) {
      const row = el('div', undefined, 'aiSuggestion');
      const list = el('ul');
      for (const card of group.cards) list.append(el('li', label(card)));
      row.append(el('strong', group.name), list);
      results.append(row);
    }
    status.textContent = 'Revisa las sugerencias. La similitud no es una probabilidad de acierto y las tarjetas no se reorganizan automáticamente.';
  }

  function renderAnalysis() {
    if (!analysis || !current(analysis.snapshot)) { refresh(); return; }
    const suggestions = suggestFromEmbeddings(analysis.snapshot, analysis.embeddings,
      getContext().board.edges, Number(sensitivity.value));
    showSuggestions(analysis.snapshot, suggestions);
  }
  sensitivity.onchange = renderAnalysis;

  run.onclick = async () => {
    const ctx = getContext();
    if (running || !dialog.open || !consent.checked || ctx.editing ||
        viewKey !== contextKey(ctx) || !availableStates.has(availability)) return;
    const snapshot = getSnapshot();
    if (snapshot.cards.length < 2) return;
    clearResults();
    sensitivity.value = String(DEFAULT_THRESHOLD);
    const job = {snapshot, controller: new AbortController()};
    running = job;
    run.disabled = consent.disabled = true;
    cancel.hidden = progress.hidden = false;
    progress.removeAttribute('value');
    status.textContent = 'Preparando el motor local…';
    try {
      const embeddings = await runEmbeddingWorker(embeddingInputs(snapshot),{
        signal:job.controller.signal,
        onStatus(event){
          if(running!==job)return;
          if(event.type==='loading'){
            progress.removeAttribute('value');
            status.textContent='Cargando Transformers.js…';
          }else if(event.type==='progress'){
            progress.hidden=false;
            const kind=event.file.endsWith('.onnx')?'Descargando el modelo':'Descargando archivos auxiliares';
            if(Number.isFinite(event.percent)){
              progress.value=Math.max(0,Math.min(1,event.percent/100));
              status.textContent=kind+'… '+Math.round(progress.value*100)+'%';
            }else{
              progress.removeAttribute('value');
              status.textContent=kind+'…';
            }
          }else if(event.type==='analyzing'){
            progress.hidden=false;
            progress.value=event.total?event.completed/event.total:0;
            status.textContent='Analizando tarjetas… '+event.completed+'/'+event.total;
          }
        }
      });
      if (running !== job || !current(snapshot)) return;
      analysis={snapshot,embeddings};
      renderAnalysis();
      sensitivityWrap.hidden=false;
      incrementCount(ctx.userId);
      updateCounter();
      run.textContent='Volver a analizar';
    } catch (error) {
      if (running !== job || !dialog.open) return;
      clearResults();
      if (error?.name === 'AbortError') status.textContent='Análisis cancelado.';
      else status.textContent='No se pudo completar el análisis local. Comprueba la conexión, el espacio y la memoria disponibles e inténtalo de nuevo. El tablero no se ha cambiado.';
      // No remote inference, no silent fallback to a different engine.
    } finally {
      if (running === job) {
        running = null;
        progress.hidden = cancel.hidden = true;
        consent.disabled = false;
        run.disabled = !consent.checked || !availableStates.has(availability) || getSnapshot().cards.length < 2;
      }
    }
  };

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && Date.now() - lastCheck > 5000 && !running) void check();
  });
  void check();
  return {refresh};
}
