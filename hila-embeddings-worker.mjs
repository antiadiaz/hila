// Only static model/runtime assets are retrieved over the network.
// Nothing from a Hila board is included in a URL or sent to inference services.
const RUNTIME='https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.8.1';
const MODEL='Xenova/paraphrase-multilingual-MiniLM-L12-v2';
let extractor=null,loading=false,working=false;
const send=data=>self.postMessage(data);
self.onmessage=async({data})=>{
  if(!data)return;
  try{
    if(data.type==='load' && !loading && !extractor){
      loading=true;
      send({type:'loading'});
      const {pipeline,env}=await import(RUNTIME);
      env.allowLocalModels=false;
      env.useBrowserCache=typeof caches!=='undefined';
      // Single-thread WASM requires no SharedArrayBuffer/cross-origin isolation,
      // and enables testing in Safari/iOS and less powerful desktop browsers.
      if(env.backends?.onnx?.wasm) env.backends.onnx.wasm.numThreads=1;
      extractor=await pipeline('feature-extraction',MODEL,{
        device:'wasm',dtype:'q8',revision:'2c4055b12046f11709e9df2c122e59ffbdc2f900',
        progress_callback:event=>{
          if(event.status==='progress'||event.status==='initiate'){
            const file=String(event.file||'');
            const percent=Number.isFinite(event.progress)?event.progress:
                Number.isFinite(event.loaded)&&event.total>0?event.loaded/event.total*100:null;
            send({type:'progress',file,percent});
          }
        }
      });
      // The inference phase uses only the loaded model and tokenizer, not model downloads.
      env.allowRemoteModels=false;
      loading=false;
      send({type:'ready'});
    }else if(data.type==='embed' && extractor && !working){
      const texts=data.texts;
      if(!Array.isArray(texts)||texts.length<2||texts.length>24||texts.some(t=>typeof t!=='string'||t.length>1200))throw new Error('Entrada inválida');
      working=true;
      const embeddings=[];
      // Small batches limit RAM usage while retaining responsiveness.
      for(let i=0;i<texts.length;i+=4){
        const result=await extractor(texts.slice(i,i+4),{pooling:'mean',normalize:true});
        embeddings.push(...result.tolist());
        send({type:'analyzing',completed:embeddings.length,total:texts.length});
      }
      send({type:'result',embeddings});
      working=false;
    }
  }catch(error){
    loading=working=false;
    send({type:'error',message:String(error?.message||'No se pudo iniciar el modelo local').slice(0,240)});
  }
};
