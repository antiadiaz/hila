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
    return {name:'En torno a «'+label(cards[representative])+'»',cards:group.map(i=>cards[i]),score:average(representative)};
  }).sort((a,b)=>b.cards.length-a.cards.length || b.score-a.score || a.cards[0].n-b.cards[0].n);
  return {connections:candidates.slice(0,8),groups:groups.slice(0,5)};
}

// Actual inference lives in a dedicated Worker; the main UI never imports the external runtime.
export function runEmbeddingWorker(texts,{signal,onStatus=()=>{},workerFactory=()=>new Worker(new URL('./hila-embeddings-worker.mjs',import.meta.url),{type:'module'}),timeout=720000}={}){
  return new Promise((resolve,reject)=>{
    if(signal?.aborted){reject(new DOMException('Cancelado','AbortError'));return;}
    let worker,timer,settled=false,ready=false;
    const finish=(error,value)=>{
      if(settled)return;
      settled=true;
      clearTimeout(timer);
      signal?.removeEventListener('abort',abort);
      try{worker?.terminate();}catch{}
      error?reject(error):resolve(value);
    };
    const abort=()=>finish(new DOMException('Cancelado','AbortError'));
    try{
      worker=workerFactory();
      signal?.addEventListener('abort',abort,{once:true});
      if(signal?.aborted){abort();return;}
      timer=setTimeout(()=>finish(new Error('Se agotó el tiempo de espera del modelo.')),timeout);
      worker.onmessage=({data})=>{
        if(settled || !data)return;
        if(data.type==='ready' && !ready){
          ready=true;
          onStatus({type:'analyzing',completed:0,total:texts.length});
          try{worker.postMessage({type:'embed',texts});}catch(e){finish(e);}
        }
        else if(data.type==='result' && ready) finish(null,data.embeddings);
        else if(data.type==='error') finish(new Error(typeof data.message==='string'?data.message:'Error del modelo'));
        else if(['loading','progress','analyzing'].includes(data.type)) onStatus(data);
      };
      worker.onerror=()=>finish(new Error('No se pudo cargar el motor local.'));
      worker.onmessageerror=()=>finish(new Error('No se pudo leer el resultado del motor local.'));
      worker.postMessage({type:'load'});
    }catch(error){finish(error);}
  });
}
