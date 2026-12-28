// Fixed runtime/model revision and required asset keys used by Transformers.js 3.8.1.
export const MODEL_ID='Xenova/paraphrase-multilingual-MiniLM-L12-v2';
export const MODEL_REVISION='2c4055b12046f11709e9df2c122e59ffbdc2f900';
export const MODEL_RUNTIME='https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.8.1';
export const MODEL_CACHE='transformers-cache';
export const REQUIRED_MODEL_FILES=['config.json','tokenizer.json','tokenizer_config.json','onnx/model_quantized.onnx'];
export const modelFileURL=file=>'https://huggingface.co/'+MODEL_ID+'/resolve/'+MODEL_REVISION+'/'+file;

// Match the library's real Cache Storage entries, rather than assuming successful download
// from a localStorage flag. Reuse earlier beta files under the same cache/URLs.
export async function inspectModelCache(cacheStorage=globalThis.caches) {
  const files=[];
  if(!cacheStorage)return {state:'unavailable',files};
  try{
    if(!(await cacheStorage.has(MODEL_CACHE)))return {state:'missing',files};
    const cache=await cacheStorage.open(MODEL_CACHE);
    for(const file of REQUIRED_MODEL_FILES){
      const response=await cache.match(modelFileURL(file));
      if(response && response.ok) files.push(file);
    }
    return {state:files.length===REQUIRED_MODEL_FILES.length?'cached':'missing',files};
  }catch{
    return {state:'unavailable',files};
  }
}
