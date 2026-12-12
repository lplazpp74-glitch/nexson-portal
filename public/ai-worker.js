let cpu,TextStreamer,criteria;
async function loadCpu(){
  const lib=await import("https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.8.1/dist/transformers.min.js");
  lib.env.allowLocalModels=false;
  lib.env.backends.onnx.wasm.numThreads=self.crossOriginIsolated?Math.min(4,navigator.hardwareConcurrency||2):1;
  TextStreamer=lib.TextStreamer;
  criteria=new lib.InterruptableStoppingCriteria();
  cpu=await lib.pipeline("text-generation","onnx-community/Qwen2.5-0.5B-Instruct",{
    device:"wasm",dtype:"q4",
    progress_callback:e=>{
      if(e.status==="progress" && e.file.endsWith(".onnx"))postMessage({progress:Math.round(e.progress||0)});
    }
  });
  postMessage({ready:true});
}
async function cpuReply(messages){
  criteria.reset();
  const streamer=new TextStreamer(cpu.tokenizer,{
    skip_prompt:true,skip_special_tokens:true,callback_function:token=>postMessage({token})
  });
  await cpu(messages,{streamer,stopping_criteria:[criteria],max_new_tokens:220,do_sample:false,return_full_text:false});
  postMessage({done:true});
}
// Loaded on explicit request. Model weights stay in the browser's own cache.
let engine;
self.onmessage=async({data})=>{
  try {
    if(data.type==="load"){
      if(data.size==="cpu"){await loadCpu();return;}
      const adapter=await navigator.gpu?.requestAdapter();
      if(!adapter) return postMessage({error:"WebGPU недоступен. Выбери Qwen 2.5 для процессора. Конструктор HUD работает без модели."});
      const {CreateMLCEngine}=await import("https://cdn.jsdelivr.net/npm/@mlc-ai/web-llm@0.2.89/lib/index.js");
      const precision=adapter.features.has("shader-f16")?"f16":"f32";
      const model="Qwen3-"+data.size+"-q4"+precision+"_1-MLC";
      engine=await CreateMLCEngine(model,{initProgressCallback:({progress})=>postMessage({progress:Math.round(progress*100)})});
      postMessage({ready:true});
      return;
    }
    if(data.type==="stop"){criteria?.interrupt();engine?.interruptGenerate();return;}
    if(cpu){await cpuReply(data.messages);return;}
    const stream=await engine.chat.completions.create({
      messages:data.messages,stream:true,temperature:.45,max_tokens:650,extra_body:{enable_thinking:false}
    });
    for await(const part of stream){
      const token=part.choices[0]?.delta?.content;
      if(token) postMessage({token});
    }
    postMessage({done:true});
  }catch(e){
    postMessage({error:(engine||cpu)?"Ошибка ответа модели. Сократи запрос или начни новый чат.":"Не удалось загрузить модель. Проверь WebGPU, соединение и доступ к Hugging Face и GitHub. Можно продолжить в режиме HUD."});
  }
};
