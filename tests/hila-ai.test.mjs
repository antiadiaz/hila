import test from 'node:test';
import assert from 'node:assert/strict';
import {prepareBoard,MAX_CARDS} from '../hila-ai.mjs';
import {inspectModelCache,REQUIRED_MODEL_FILES,modelFileURL,MODEL_CACHE} from '../hila-model-cache.mjs';
import {embeddingInputs,suggestFromEmbeddings,runEmbeddingWorker,createEmbeddingSession,sharedTerms,EMBEDDING_DIMENSIONS} from '../hila-embeddings.mjs';

const board={id:'private-board',name:'private-name',references:{text:'private-reference'},cards:[
  {id:'a',title:'Accesibilidad',text:'Contraste y lectura',stickies:[{text:'private-note'}]},
  {id:'b',title:'Tipografía',text:'Legibilidad'},
  {id:'c',title:'Paleta',text:'Colores'},
  {id:'d',title:'Cocina',text:'Preparar lentejas'},
  {id:'empty',title:'',text:''},
],edges:[{a:'a',b:'b'}]};
const snapshot=()=>prepareBoard(board,c=>c.text);
const vector=(...v)=>[...v,...Array(EMBEDDING_DIMENSIONS-v.length).fill(0)];
const vectors=[vector(1,0,0),vector(.9,.2,0),vector(.8,.3,0),vector(0,0,1)];
test('analysis input consists only of bounded card text',()=>{
 const snap=snapshot();
 assert.equal(snap.cards.length,4);
 const input=embeddingInputs(snap);
 assert.deepEqual(input,['Accesibilidad. Contraste y lectura','Tipografía. Legibilidad','Paleta. Colores','Cocina. Preparar lentejas']);
 for(const secret of ['private-board','private-name','private-reference','private-note'])assert.ok(!JSON.stringify(input).includes(secret));
 const many=prepareBoard({cards:Array.from({length:50},(_,i)=>({id:String(i),title:'x'.repeat(150),text:'x'.repeat(1000)}))},c=>c.text);
 assert.equal(many.total,50);assert.equal(many.cards.length,MAX_CARDS);
 assert.equal(many.cards[0].title.length,100);assert.equal(many.cards[0].body.length,320);
});
test('existing connections do not repeat and unrelated cards stay separate',()=>{
 const out=suggestFromEmbeddings(snapshot(),vectors,board.edges,.48);
 assert.equal(out.connections.length,2);
 assert.ok(out.connections.every(e=>e.a.id!=='d'&&e.b.id!=='d'));
 assert.ok(out.connections.every(e=>!(e.a.id==='a'&&e.b.id==='b')));
 assert.equal(out.groups.length,1);
 assert.deepEqual(out.groups[0].cards.map(c=>c.id),['a','b','c']);
 assert.equal(board.edges.length,1);
});
test('no group based on a chain of unrelated ends',()=>{
 const snap={cards:snapshot().cards.slice(0,3)};
 const out=suggestFromEmbeddings(snap,[vector(1,0),vector(1,1),vector(0,1)],[],.60);
 assert.equal(out.connections.length,2);
 assert.equal(out.groups.length,1);
 assert.equal(out.groups[0].cards.length,2);
});
test('sensitivity adjusts suggestions; no forced connections',()=>{
 const snap={cards:snapshot().cards.slice(0,2)};
 const rows=[vector(1,0),vector(.42,.91)];
 assert.equal(suggestFromEmbeddings(snap,rows,[],.35).connections.length,1);
 assert.equal(suggestFromEmbeddings(snap,rows,[],.60).connections.length,0);
});
test('all vectors and score bounds validated',()=>{
 for(const bad of [[],[vector(1),vector(1),vector(1),vector(NaN)],[vector(0),vector(1),vector(1),vector(1)],[[1],vector(1),vector(1),vector(1)]])
   assert.throws(()=>suggestFromEmbeddings(snapshot(),bad,board.edges));
 assert.throws(()=>suggestFromEmbeddings(snapshot(),vectors,[],2));
});
test('worker receives no texts before model is ready; result frees resources',async()=>{
 const sent=[];let closed=false;let fake;
 fake={postMessage(data){sent.push(data);if(data.type==='load')queueMicrotask(()=>fake.onmessage({data:{type:'ready'}}));if(data.type==='embed')queueMicrotask(()=>fake.onmessage({data:{type:'result',embeddings:vectors}}));},terminate(){closed=true}};
 const promise=runEmbeddingWorker(['test1','test2'],{workerFactory:()=>fake});
 assert.deepEqual(sent,[{type:'load',allowDownload:true}]);
 const got=await promise;assert.equal(got,vectors);assert.ok(closed);
 assert.deepEqual(sent[1],{type:'embed',texts:['test1','test2']});
});
test('cancel terminates worker without sending card contents or writing results',async()=>{
 const sent=[];let closed=false;const c=new AbortController();
 const promise=runEmbeddingWorker(['test1','test2'],{workerFactory:()=>({postMessage:m=>sent.push(m),terminate:()=>closed=true}),signal:c.signal});
 c.abort();await assert.rejects(promise,{name:'AbortError'});
 assert.ok(closed);assert.deepEqual(sent,[{type:'load',allowDownload:true}]);
});
test('worker error rejects and releases runtime',async()=>{
 let fake,closed=false;
 fake={postMessage(){queueMicrotask(()=>fake.onmessage({data:{type:'error',message:'Test failure'}}));},terminate(){closed=true}};
 await assert.rejects(runEmbeddingWorker(['a','b'],{workerFactory:()=>fake}),/Test failure/);
 assert.ok(closed);
});

test('cache inspection checks actual required files, not a marker',async()=>{
 const present=new Set(REQUIRED_MODEL_FILES.map(modelFileURL));
 const cacheStorage={has:async name=>name===MODEL_CACHE,open:async()=>({match:async url=>present.has(url)?{ok:true}:undefined})};
 assert.equal((await inspectModelCache(cacheStorage)).state,'cached');
 present.delete(modelFileURL('onnx/model_quantized.onnx'));
 const partial=await inspectModelCache(cacheStorage);
 assert.equal(partial.state,'missing');
 assert.equal(partial.files.length,3);
 assert.equal((await inspectModelCache({has:async()=>false})).state,'missing');
 assert.equal((await inspectModelCache({has:async()=>{throw new Error('Denied')}})).state,'unavailable');
});
test('warm worker analyzes twice without loading model twice',async()=>{
 let creates=0,terminates=0,worker;
 const messages=[];
 const session=createEmbeddingSession({workerFactory:()=>{
  creates++;
  worker={postMessage(data){messages.push(data);if(data.type==='load')queueMicrotask(()=>worker.onmessage({data:{type:'ready',cacheState:'cached'}}));else if(data.type==='embed')queueMicrotask(()=>worker.onmessage({data:{type:'result',embeddings:vectors}}));},terminate(){terminates++;}};
  return worker;
 }});
 try{
  await session.run(['a','b'],{allowDownload:true});
  assert.equal(session.isReady(),true);
  await session.run(['b','c'],{allowDownload:false});
  assert.equal(creates,1);assert.equal(messages.filter(x=>x.type==='load').length,1);
  assert.equal(messages.filter(x=>x.type==='embed').length,2);
  assert.equal(terminates,0);
 }finally{session.dispose();}
 assert.equal(terminates,1);
});
test('cached model load explicitly forbids downloading',async()=>{
 const sent=[];let worker;
 const session=createEmbeddingSession({workerFactory:()=>{
  worker={postMessage(data){sent.push(data);if(data.type==='load')queueMicrotask(()=>worker.onmessage({data:{type:'ready'}}));else queueMicrotask(()=>worker.onmessage({data:{type:'result',embeddings:vectors}}));},terminate(){}};
  return worker;
 }});
 try{await session.run(['a','b']);assert.deepEqual(sent[0],{type:'load',allowDownload:false});}
 finally{session.dispose();}
});
test('shared terms are factual evidence, not invented explanations',()=>{
 assert.deepEqual(sharedTerms({title:'Estética',body:'Contraste de texto y color.'},{title:'Accesibilidad',body:'Verificar contraste y texto.'}),['contraste','texto']);
 assert.deepEqual(sharedTerms({title:'Música',body:'Batería'},{title:'Futbol',body:'Portería'}),[]);
});
