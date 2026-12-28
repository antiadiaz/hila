// Pure, deterministic analysis of embeddings. A model suggests proximity, not certainty.
export const DEFAULT_THRESHOLD = 0.48;
export const EMBEDDING_DIMENSIONS = 384;
export const pairKey = (a,b) => JSON.stringify([a,b].sort());

function normalized(vector) {
  if (!Array.isArray(vector) || vector.length !== EMBEDDING_DIMENSIONS ||
      vector.some(x => typeof x !== 'number' || !Number.isFinite(x))) {
    throw new Error('Vector de salida inválido');
  }
  const norm = Math.hypot(...vector);
  if (!Number.isFinite(norm) || norm <= 1e-12) throw new Error('Vector vacío');
  return vector.map(x=>x/norm);
}
function dot(a,b) {
  let value=0;
  for(let i=0;i<a.length;i++) value+=a[i]*b[i];
  return Math.max(-1,Math.min(1,value));
}
function label(card) {
  return card.title || Array.from(card.body).slice(0,56).join('') || 'Tarjeta sin título';
}

export function embeddingInputs(snapshot) {
  // Worker receives card text only. No user/board/card IDs, existing edges or images.
  return snapshot.cards.map(({title,body})=>[title,body].filter(Boolean).join('. '));
}

export function suggestFromEmbeddings(snapshot, embeddings, currentEdges = [], threshold=DEFAULT_THRESHOLD) {
  if (!Array.isArray(embeddings) || embeddings.length !== snapshot.cards.length) {
    throw new Error('Número incorrecto de vectores');
  }
  if (!Number.isFinite(threshold) || threshold < 0 || threshold > 1) throw new Error('Umbral inválido');
  const cards=snapshot.cards;
  const vectors=embeddings.map(normalized);
  const similarities=vectors.map((v,i)=>vectors.map((w,j)=>i===j?1:dot(v,w)));
  const existing=new Set(currentEdges.map(e=>pairKey(e.a,e.b)));
  const candidates=[];
  for(let i=0;i<cards.length;i++) for(let j=i+1;j<cards.length;j++) {
    const score=similarities[i][j];
    if(score>=threshold && !existing.has(pairKey(cards[i].id,cards[j].id))){
      candidates.push({a:cards[i],b:cards[j],score});
    }
  }
  candidates.sort((a,b)=>b.score-a.score || a.a.n-b.a.n || a.b.n-b.b.n);

  // Complete-link clustering: no group is formed from a mere chain of weakly related cards.
  // Stable tie-breaking follows the original card order.
  const clusters=cards.map((_,i)=>[i]);
  while(true){
    let best=null;
    for(let i=0;i<clusters.length;i++) for(let j=i+1;j<clusters.length;j++){
      const cross=Math.min(...clusters[i].flatMap(a=>clusters[j].map(b=>similarities[a][b])));
      if(cross>=threshold && (!best || cross>best.score)) best={i,j,score:cross};
    }
    if(!best) break;
    clusters[best.i]=[...clusters[best.i],...clusters[best.j]].sort((a,b)=>a-b);
    clusters.splice(best.j,1);
  }
  const groups=clusters.filter(g=>g.length>1).map(group=>{
    const average=i=>group.reduce((sum,j)=>sum+(i===j?0:similarities[i][j]),0)/(group.length-1);
    const representative=group.reduce((a,b)=>average(b)>average(a)?b:a);
    return {name:'Idea central: «'+label(cards[representative])+'»',cards:group.map(i=>cards[i]),score:average(representative)};
  }).sort((a,b)=>b.cards.length-a.cards.length || b.score-a.score || a.cards[0].n-b.cards[0].n);
  return {connections:candidates.slice(0,8),groups:groups.slice(0,5)};
}

// Keep a loaded, text-free extractor in a dedicated Worker between successful analyses.
// An inactivity timer frees its memory; cancellation/error destroys it immediately.
export function createEmbeddingSession({
  workerFactory=()=>new Worker(new URL('./hila-embeddings-worker.mjs',import.meta.url),{type:'module'}),
  idleMs=180000,timeout=720000
}={}){
  let worker=null,ready=false,job=null,idleTimer=null;
  function release(){
    clearTimeout(idleTimer);idleTimer=null;
    try{worker?.terminate();}catch{}
    worker=null;ready=false;
  }
  function finish(error,value){
    const active=job;
    if(!active)return;
    job=null;
    clearTimeout(active.timer);
    active.signal?.removeEventListener('abort',active.abort);
    active.texts=null;
    if(error){release();active.reject(error);}
    else{
      idleTimer=setTimeout(release,idleMs);
      active.resolve(value);
    }
  }
  function dispose(){
    if(job)finish(new DOMException('Cancelado','AbortError'));
    else release();
  }
  function embed(active){
    if(job!==active)return;
    active.onStatus({type:'analyzing',completed:0,total:active.texts.length});
    worker.postMessage({type:'embed',texts:active.texts});
  }
  function run(texts,{signal,onStatus=()=>{},allowDownload=false}={}){
    return new Promise((resolve,reject)=>{
      if(signal?.aborted){reject(new DOMException('Cancelado','AbortError'));return;}
      if(job){reject(new Error('Ya hay un análisis en curso'));return;}
      clearTimeout(idleTimer);idleTimer=null;
      const active={texts,signal,onStatus,resolve,reject,abort:()=>finish(new DOMException('Cancelado','AbortError'))};
      job=active;
      signal?.addEventListener('abort',active.abort,{once:true});
      active.timer=setTimeout(()=>finish(new Error('El modelo tardó demasiado.')),timeout);
      try{
        if(signal?.aborted){active.abort();return;}
        if(worker&&ready){embed(active);return;}
        worker=workerFactory();
        const target=worker;
        target.onmessage=({data})=>{
          // Ignore late events from a terminated Worker.
          const current=job;
          if(worker!==target||!current||!data)return;
          try{
            if(data.type==='ready'&&!ready){
              ready=true;
              current.onStatus({type:'ready',cacheState:data.cacheState});
              embed(current);
            }else if(data.type==='result'&&ready)finish(null,data.embeddings);
            else if(data.type==='error')finish(new Error(typeof data.message==='string'?data.message:'Error del modelo'));
            else if(['loading','progress','analyzing'].includes(data.type))current.onStatus(data);
          }catch(error){finish(error);}
        };
        target.onerror=()=>{if(worker===target){if(job)finish(new Error('No se pudo cargar el motor local.'));else release();}};
        target.onmessageerror=()=>{if(worker===target){if(job)finish(new Error('No se pudo leer el resultado del motor local.'));else release();}};
        target.postMessage({type:'load',allowDownload});
      }catch(error){finish(error);}
    });
  }
  return {run,dispose,isReady:()=>ready&&!!worker};
}

// One-shot helper retained for tests and callers that explicitly want immediate teardown.
export async function runEmbeddingWorker(texts,{signal,onStatus,workerFactory,timeout,allowDownload=true}={}){
  const session=createEmbeddingSession({workerFactory,timeout});
  try{return await session.run(texts,{signal,onStatus,allowDownload});}
  finally{session.dispose();}
}

// Explain what can actually be verified from the card text; no fabricated semantic rationale.
const stopWords=new Set('para como este esta estos estas sobre desde entre hacia cada donde quien todo toda todos todas algo mucho mucha puede pueden hacer tener tiene tienen dicho misma mismo otras otros porque pero cuando mientras aunque mediante con sin una unos unas son por del las los que fue más muy the this that with from into your about their there these those have has will would should some other'.split(' '));
function wordMap(text){
  const words=new Map();
  for(const word of String(text).toLocaleLowerCase('es').match(/[\p{L}\p{N}]+/gu)||[]){
    if(word.length<4||stopWords.has(word))continue;
    const key=word.normalize('NFD').replace(/\p{M}/gu,'');
    if(!words.has(key))words.set(key,word);
  }
  return words;
}
export function sharedTerms(a,b,limit=5){
  const first=wordMap([a.title,a.body].join(' ')),second=wordMap([b.title,b.body].join(' '));
  return [...first.entries()].filter(([key])=>second.has(key)).map(([,value])=>value).slice(0,limit);
}
