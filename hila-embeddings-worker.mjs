// Only static model/runtime assets are retrieved over the network.
// Nothing from a Hila board is included in a URL or sent to inference services.
import {MODEL_ID,MODEL_REVISION,MODEL_RUNTIME,inspectModelCache} from './hila-model-cache.mjs';
let extractor=null,loading=false,working=false;
const send=data=>self.postMessage(data);
self.onmessage=async({data})=>{
  if(!data)return;
  try{
    if(data.type==='load'&&!loading&&!extractor){
      loading=true;
      const initialCache=await inspectModelCache();
      const allowDownload=data.allowDownload===true;
      if(!allowDownload&&initialCache.state!=='cached')throw new Error('El modelo no está completo en el almacenamiento local.');
      const cachedFiles=new Set(initialCache.files);
      send({type:'loading',source:initialCache.state==='cached'?'cache':'download'});
      const {pipeline,env}=await import(MODEL_RUNTIME);
      // When data is cached, forbid remote model fetches (optional missing files may
      // be checked locally by the library, not fetched from the Hub).
      env.allowLocalModels=!allowDownload;
      env.allowRemoteModels=allowDownload;
      env.useBrowserCache=typeof caches!=='undefined';
      if(env.backends?.onnx?.wasm)env.backends.onnx.wasm.numThreads=1;
      extractor=await pipeline('feature-extraction',MODEL_ID,{
        device:'wasm',dtype:'q8',revision:MODEL_REVISION,local_files_only:!allowDownload,
        progress_callback:event=>{
          if(event.status==='progress'||event.status==='initiate'){
            const file=String(event.file||'');
            const percent=Number.isFinite(event.progress)?event.progress:
                Number.isFinite(event.loaded)&&event.total>0?event.loaded/event.total*100:null;
            // Transformers.js fires 'download'/'progress' even while reading Cache Storage.
            // Label those reads accurately, using the cache check performed before loading.
            const source=cachedFiles.has(file)||!allowDownload?'cache':'download';
            send({type:'progress',file,percent,source});
          }
        }
      });
      env.allowRemoteModels=false;
      loading=false;
      const saved=await inspectModelCache();
      send({type:'ready',cacheState:saved.state});
    }else if(data.type==='embed'&&extractor&&!working){
      const texts=data.texts;
      if(!Array.isArray(texts)||texts.length<2||texts.length>24||texts.some(t=>typeof t!=='string'||t.length>1200))throw new Error('Entrada inválida');
      working=true;
      const embeddings=[];
      for(let i=0;i<texts.length;i+=4){
        const result=await extractor(texts.slice(i,i+4),{pooling:'mean',normalize:true});
        try{embeddings.push(...result.tolist());}finally{result.dispose?.();}
        send({type:'analyzing',completed:embeddings.length,total:texts.length});
      }
      working=false;
      send({type:'result',embeddings});
    }
  }catch(error){
    loading=working=false;
    send({type:'error',message:String(error?.message||'No se pudo iniciar el modelo local').slice(0,240)});
  }
};
