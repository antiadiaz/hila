// Hila's optional semantic analysis, using a local WASM model in a dedicated Worker.
import {DEFAULT_THRESHOLD, embeddingInputs, suggestFromEmbeddings, pairKey, createEmbeddingSession, sharedTerms} from './hila-embeddings.mjs';
import {inspectModelCache} from './hila-model-cache.mjs';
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
  const toggle = $('aiToggle'), dialog = $('aiDialog'), run = $('aiRun'), consent = $('aiConsent'), consentWrap = $('aiConsentWrap');
  const info = $('aiInfo'), modelStatus=$('aiModelStatus'), status = $('aiStatus'), progress = $('aiProgress'), results = $('aiResults');
  const counter = $('aiCount'), cancel = $('aiCancel'), sensitivity = $('aiSensitivity'), sensitivityWrap = $('aiSensitivityWrap');
  const engine=createEmbeddingSession();
  let availability='unavailable', cacheState='checking', checking=false, running=null, viewKey=null;
  let analysis=null,lastCheck=0,previousUser=null,storageAttempted=false;
  const contextKey=ctx=>ctx.userId&&ctx.board?JSON.stringify([ctx.userId,ctx.board.id]):null;
  const getSnapshot=()=>prepareBoard(getContext().board);
  const current=snapshot=>dialog.open&&viewKey===contextKey(getContext())&&snapshot.fingerprint===getSnapshot().fingerprint;
  const modelReady=()=>engine.isReady()||cacheState==='cached';
  const needConsent=()=>!modelReady()&&cacheState!=='checking';

  function updateButton(){toggle.hidden=!contextKey(getContext())||!availableStates.has(availability);}
  async function check(preserveStatus=false){
    if(checking)return;
    checking=true;
    try{
      availability=await detectModel();
      updateButton();
      const saved=availableStates.has(availability)?await inspectModelCache():{state:'unavailable'};
      cacheState=saved.state;
      lastCheck=Date.now();
      if(dialog.open&&!running){
        const previous=status.textContent;
        describe();
        if(preserveStatus&&previous)status.textContent=previous;
      }
    }finally{checking=false;}
  }
  function updateCounter(){
    const id=getContext().userId;
    counter.textContent=id?'Análisis en este dispositivo: '+readCount(id):'';
  }
  function describe(){
    const snap=getSnapshot();
    const scope=snap.cards.length+' tarjeta'+(snap.cards.length===1?'':'s')+' con texto';
    info.textContent=snap.total>MAX_CARDS?'Se analizarán las primeras '+MAX_CARDS+' de '+snap.total+' tarjetas con texto.':'Se analizarán '+scope+'.';
    if(engine.isReady()){
      modelStatus.textContent=cacheState==='cached'
        ?'Modelo preparado y guardado. No hace falta descargarlo de nuevo.'
        :'Modelo preparado en memoria. El navegador todavía no conserva todos los archivos para futuras sesiones.';
    }else if(cacheState==='cached'){
      modelStatus.textContent='Modelo guardado en este navegador. Se cargará desde el almacenamiento local.';
    }else if(cacheState==='checking'){
      modelStatus.textContent='Comprobando si el modelo ya está guardado…';
    }else if(cacheState==='unavailable'){
      modelStatus.textContent='El navegador no permite comprobar el almacenamiento. La descarga puede repetirse al cerrar esta pestaña.';
    }else{
      modelStatus.textContent='El modelo todavía no está guardado por completo. La primera descarga incluye unos 135 MB de modelo y tokenizador, más el motor.';
    }
    const showConsent=needConsent()&&availableStates.has(availability);
    consentWrap.hidden=!showConsent;
    run.disabled=!!running||(!modelReady()&&(!showConsent||!consent.checked))||
      snap.cards.length<2||!availableStates.has(availability);
    if(!running)run.textContent=analysis?'Volver a analizar':showConsent?'Descargar y analizar':'Analizar ideas';
    if(snap.cards.length<2)status.textContent='Añade al menos dos tarjetas con texto para analizar relaciones.';
    else if(!availableStates.has(availability))status.textContent='La IA local no está disponible en este dispositivo.';
    else if(!running&&!analysis)status.textContent='';
  }
  function stop(){
    if(!running)return;
    const job=running;
    running=null;
    job.controller.abort();
    progress.hidden=cancel.hidden=true;
    consent.disabled=false;
    run.disabled=true;
  }
  function clearResults(){
    analysis=null;
    sensitivityWrap.hidden=true;
    results.replaceChildren();
  }
  function reset(){
    stop();
    clearResults();
    consent.checked=false;
    consent.disabled=false;
    sensitivity.value=String(DEFAULT_THRESHOLD);
    progress.hidden=cancel.hidden=true;
    status.textContent='';
    run.textContent='Analizar ideas';
    viewKey=null;
  }
  function close(){reset();if(dialog.open)dialog.close();}
  function refresh(){
    const ctx=getContext();
    if(previousUser!==ctx.userId){
      engine.dispose();
      previousUser=ctx.userId;
    }
    updateButton();
    if(dialog.open&&viewKey!==contextKey(ctx)){close();return;}
    if(!dialog.open)return;
    const snap=running?.snapshot||analysis?.snapshot;
    if(snap&&!current(snap)){
      stop();clearResults();describe();
      status.textContent='El tablero cambió. Vuelve a analizarlo para obtener sugerencias actualizadas.';
      void check(true);
    }
  }

  toggle.onclick=()=>{
    const ctx=getContext();
    if(!contextKey(ctx)||toggle.hidden)return;
    if(ctx.editing){alert('Termina de editar la tarjeta antes de analizar el tablero.');return;}
    reset();
    previousUser=ctx.userId;
    if(!engine.isReady())cacheState='checking';
    viewKey=contextKey(ctx);
    dialog.showModal();
    updateCounter();
    describe();
    void check();
  };
  consent.onchange=describe;
  $('aiClose').onclick=close;
  dialog.addEventListener('cancel',e=>{e.preventDefault();close();});
  dialog.addEventListener('close',()=>{if(!dialog.open)reset();});
  cancel.onclick=()=>{
    stop();clearResults();describe();status.textContent='Análisis cancelado.';void check(true);
  };

  function cardPreview(card){
    const box=el('div',undefined,'aiCardPreview');
    box.append(el('strong',label(card)));
    if(card.title&&card.body)box.append(el('small',limited(card.body,130)));
    return box;
  }
  function showSuggestions(snapshot,suggestions){
    results.replaceChildren();
    const links=suggestions.connections.length,groups=suggestions.groups.length;
    const headline=el('p',links+' '+(links===1?'posible conexión':'posibles conexiones')+' · '+groups+' '+(groups===1?'grupo sugerido':'grupos sugeridos'),'aiSummary');
    results.append(headline,el('h3','Ideas que podrías conectar'),el('p','Se comparan el significado de los textos. Revisa cada pareja antes de añadir un hilo.','aiExplanation'));
    if(!links)results.append(el('p','No hay conexiones nuevas con este nivel. Prueba «Más relaciones» si quieres explorar coincidencias menos claras.'));
    for(const item of suggestions.connections){
      const row=el('div',undefined,'aiSuggestion');
      const pair=el('div',undefined,'aiPair');pair.append(cardPreview(item.a),el('span','↔','aiPairArrow'),cardPreview(item.b));
      const terms=sharedTerms(item.a,item.b);
      const reason=terms.length
        ?'Palabras en común: '+terms.join(', ')+'.'
        :'El modelo encuentra una similitud de significado, aunque no hay palabras clave idénticas.';
      const strength=el('small',item.score>=.65?'Afinidad alta':'Posible afinidad','aiAffinity');
      const explanation=el('p',reason,'aiExplanation');
      const add=el('button','Conectar estas tarjetas');add.type='button';
      add.onclick=()=>{
        if(!current(snapshot)){refresh();return;}
        const ctx=getContext();
        if(ctx.editing){status.textContent='Termina de editar la tarjeta primero.';return;}
        const exists=edgeSet(ctx.board.edges).has(pairKey(item.a.id,item.b.id));
        if(exists||applyConnection(item.a.id,item.b.id,ctx.userId,ctx.board.id)){
          add.textContent=exists?'Ya conectadas':'✓ Conexión creada';
          add.disabled=true;
          status.textContent='Las tarjetas están conectadas en el tablero.';
        }else status.textContent='No se pudo crear esta conexión. Actualiza el análisis.';
      };
      row.append(strength,pair,explanation,add);results.append(row);
    }
    results.append(el('h3','Ideas que podrías agrupar'),el('p','Cada conjunto reúne tarjetas parecidas entre sí. Es solo una sugerencia: no cambia su posición ni su color.','aiExplanation'));
    if(!groups)results.append(el('p','No se encontraron grupos claros con este nivel.'));
    for(const group of suggestions.groups){
      const row=el('div',undefined,'aiSuggestion');
      const list=el('ul',undefined,'aiGroupList');
      for(const card of group.cards)list.append(el('li',label(card)));
      row.append(el('strong',group.name),el('p',group.cards.length+' tarjetas relacionadas','aiExplanation'),list);
      results.append(row);
    }
    status.textContent='Análisis terminado. Las sugerencias no son explicaciones generadas ni garantizan que exista una relación.';
  }
  function renderAnalysis(){
    if(!analysis||!current(analysis.snapshot)){refresh();return;}
    const suggestions=suggestFromEmbeddings(analysis.snapshot,analysis.embeddings,getContext().board.edges,Number(sensitivity.value));
    showSuggestions(analysis.snapshot,suggestions);
  }
  sensitivity.onchange=renderAnalysis;

  run.onclick=async()=>{
    const ctx=getContext();
    if(running||!dialog.open||ctx.editing||viewKey!==contextKey(ctx)||!availableStates.has(availability))return;
    if(!modelReady()&&(!needConsent()||!consent.checked)){
      describe();void check();return;
    }
    const snapshot=getSnapshot();
    if(snapshot.cards.length<2)return;
    const allowDownload=!modelReady()&&consent.checked;
    if(allowDownload&&!storageAttempted){
      storageAttempted=true;
      // Request protection against eviction only after the user explicitly accepts the download.
      try{navigator.storage?.persist?.().catch(()=>{});}catch{}
    }
    clearResults();
    sensitivity.value=String(DEFAULT_THRESHOLD);
    const job={snapshot,controller:new AbortController()};
    running=job;
    run.disabled=consent.disabled=true;
    cancel.hidden=progress.hidden=false;
    progress.removeAttribute('value');
    status.textContent=engine.isReady()?'Analizando ideas…':cacheState==='cached'?'Cargando el modelo guardado…':'Preparando el motor local…';
    try{
      const embeddings=await engine.run(embeddingInputs(snapshot),{
        allowDownload,signal:job.controller.signal,
        onStatus(event){
          if(running!==job)return;
          if(event.type==='loading'){
            progress.removeAttribute('value');
            status.textContent=event.source==='cache'?'Cargando los archivos guardados…':'Preparando la descarga inicial…';
          }else if(event.type==='progress'){
            progress.hidden=false;
            const cached=event.source==='cache';
            const kind=cached?'Cargando desde el almacenamiento local':event.file.endsWith('.onnx')?'Descargando el modelo':'Descargando archivos auxiliares';
            if(Number.isFinite(event.percent)){
              progress.value=Math.max(0,Math.min(1,event.percent/100));
              status.textContent=kind+'… '+Math.round(progress.value*100)+'%';
            }else{
              progress.removeAttribute('value');status.textContent=kind+'…';
            }
          }else if(event.type==='ready'){
            if(event.cacheState)cacheState=event.cacheState;
            describe();
          }else if(event.type==='analyzing'){
            progress.hidden=false;
            progress.value=event.total?event.completed/event.total:0;
            status.textContent='Comparando ideas… '+event.completed+'/'+event.total;
          }
        }
      });
      if(running!==job||!current(snapshot))return;
      analysis={snapshot,embeddings};
      renderAnalysis();
      sensitivityWrap.hidden=false;
      incrementCount(ctx.userId);
      updateCounter();
    }catch(error){
      if(running!==job||!dialog.open)return;
      clearResults();
      if(error?.name==='AbortError')status.textContent='Análisis cancelado.';
      else status.textContent='No se pudo completar el análisis local. Comprueba la conexión, el espacio y la memoria disponibles. El tablero no se ha cambiado.';
      // No automatic remote fallback or re-download without consent.
      cacheState='checking';
    }finally{
      if(running===job){
        const previous=status.textContent;
        running=null;
        progress.hidden=cancel.hidden=true;
        consent.disabled=false;
        describe();
        if(previous)status.textContent=previous;
        void check(true);
      }
    }
  };

  // Do not retain runtime or board vectors after navigation/logout.
  window.addEventListener('pagehide',()=>{engine.dispose();clearResults();});
  document.addEventListener('visibilitychange',()=>{
    if(!document.hidden&&Date.now()-lastCheck>5000&&!running)void check(true);
  });
  void check();
  return {refresh};
}
