const metrics={
  fps:["FPS",/\bfps\b|фпс|кадр|частот|производительн/i],
  ping:["Ping",/\bping\b|пинг|задержк|latency/i],
  xyz:["XYZ",/\bxyz\b|координат|позици|coordinates/i],
  time:["Время",/\btime\b|время|времени|час[ыаов]|clock/i],
  health:["HP",/\bhp\b|хп|здоров|серд[це]|жизн|health/i]
};
const colors=[[/красн|red/i,"#ff707c"],[/син|blue|голуб/i,"#7abaff"],[/зелен|зелён|green/i,"#60efb2"],[/фиолет|purple/i,"#c0aaff"],[/желт|жёлт|yellow/i,"#ffdb78"],[/бел|white/i,"#f5f5fa"],[/розов|pink/i,"#ff91c6"],[/оранж|orange/i,"#ffab69"]];
export function widgetRequest(text,previous){
  const found=Object.keys(metrics).find(k=>metrics[k][1].test(text));
  const color=text.match(/#[0-9a-f]{6}/i)?.[0]||colors.find(([reg])=>reg.test(text))?.[1];
  const side=previous&&/другую сторону/i.test(text)?(previous.side==="left"?"right":"left"):/прав|right/i.test(text)?"right":/лев|left/i.test(text)?"left":null;
  const title=text.match(/(?:назови|подпись|надпись|название)\s*["«]([а-яА-ЯёЁa-zA-Z0-9 _.-]{1,20})["»]/i)?.[1];
  if(!found && !(previous && (side||color||title||/\bjs\b|javascript|json|скрипт|верни/i.test(text))))return null;
  const metric=found||previous.metric;
  return {metric,label:title||(metric===previous?.metric?previous.label:metrics[metric][0]),color:color||previous?.color||"#f5f5fa",side:side||previous?.side||"left"};
}
export function localReply(text,previous,js){
  if(/как.*(установ|скача|активир|лаунчер)|куда.*(файл|код)/i.test(text))
    return {text:"В редакторе нажми «Скачать код» для личного файла. Для передачи через сайт опубликуй виджет, затем нажми «JSON → Лаунчер» в его карточке. Лаунчер должен быть открыт под тем же логином. Код JavaScript требует проверки и ручного включения в Scripts."};
  if(/как.*(язык|график)|где.*(график|язык)/i.test(text))
    return {text:"В обновлённом клиенте язык меняется кнопками с флагами справа вверху главного меню. Профили графики открываются кнопкой «Графика» над карточкой игрока."};
  if(/как.*(работа|пользо|созда)|помощь|что.*умееш|привет|^hi$/i.test(text))
    return {text:"Напиши «Сделай синий пинг справа». Следующим сообщением можешь изменить цвет, сторону или подпись. Я умею делать FPS, пинг, координаты, часы и здоровье. Для обычной беседы выбери модель Qwen вверху и нажми «Загрузить»."};
  const widget=widgetRequest(text,previous);
  if(!widget)return {text:"Пока включён конструктор HUD. Укажи показатель, например «Зелёный FPS справа». Для вопросов на другие темы включи Qwen в меню над чатом."};
  const kind=/javascript|\bjs\b|скрипт/i.test(text)?"js":"hud";
  return {widget,kind,code:kind==="js"?js(widget):JSON.stringify(widget,null,2),
    text:"Готово! "+widget.label+" "+(widget.side==="left"?"слева":"справа")+". Можно попросить «перенеси на другую сторону», «сделай красным» или «дай JS»."};
}
const system="Ты Мини-AI клиента Nexson для Minecraft 1.21.11. Общайся по-русски, помогай с любыми вопросами и кодом. Для виджета HUD дай блок ```json с четырьмя полями. Пример {\"metric\":\"fps\",\"label\":\"FPS\",\"color\":\"#60efb2\",\"side\":\"right\"}. metric выбирается из fps, ping, xyz, time, health. side равен left или right. JavaScript давай только в блоке ```js. API клиента events.on('render2d', function(){ render.text('FPS '+client.fps(), 8, 64, 0xffffffff, 7); }); Не утверждай, что что-либо установил.";
function thread(){return {id:crypto.randomUUID(),messages:[]};}
export function mountAssistant(host,uid,{esc,toast,js,open,example}){
  const key="nexson:ai:v1:"+uid;
  let threads,worker,busy=false,ready=false,partial="",loading=false,hangTimer=null;
  try { threads=JSON.parse(localStorage.getItem(key)); }catch{}
  if(!Array.isArray(threads)||!threads.length)threads=[thread()];
  let chat=threads[0];
  const save=()=>{
    threads=threads.slice(0,12);
    chat.messages=chat.messages.slice(-60);
    try{localStorage.setItem(key,JSON.stringify(threads));}catch{toast("Не удалось сохранить историю на устройстве","error");}
  };
  host.innerHTML=`<div class="ai-frame"><header class="ai-bar">
    <img src="/gem.svg" alt="" width="32" height="32"><h2>Мини-AI</h2>
    <select id="ai-history" aria-label="История диалогов"></select>
    <button type="button" class="btn" data-ai="new">＋ Новый чат</button>
    <button type="button" class="btn" data-ai="delete" title="Удалить диалог" aria-label="Удалить диалог">×</button></header>
    <div class="ai-model"><select id="ai-mode" aria-label="Режим чата"><option value="">Конструктор HUD</option><option value="cpu">Qwen 2.5 · Процессор</option><option value="0.6B">Qwen3 · 0.6B</option><option value="1.7B">Qwen3 · 1.7B</option></select>
    <button type="button" class="btn" data-ai="load">Включить Qwen</button><small id="ai-status" role="status"></small></div>
    <div class="ai-log" role="log" aria-label="Диалог"></div>
    <div class="ai-suggestions"></div>
    <form class="ai-form"><textarea aria-label="Сообщение для Мини-AI" maxlength="1600" rows="2" name="prompt" placeholder="Напиши сообщение…"></textarea>
    <button type="submit" class="btn btn-primary">Отправить ↑</button><button type="button" class="btn" data-ai="stop" hidden>Стоп</button></form>
    <small>История хранится в этом браузере. Enter отправляет сообщение, Shift + Enter добавляет строку.</small></div>`;
  const $=s=>host.querySelector(s),log=$(".ai-log"),input=$("textarea"),history=$("#ai-history"),mode=$("#ai-mode"),status=$("#ai-status"),load=$("[data-ai=load]");
  const latest=()=>chat.messages.findLast(m=>m.widget)?.widget;
  function menus(){
    history.innerHTML=threads.map((t,i)=>`<option value="${i}">${esc(t.messages[0]?.text.slice(0,35)||"Новый диалог")}</option>`).join("");
    history.value=String(threads.indexOf(chat));
    $(".ai-suggestions").innerHTML=(ready?["Объясни, как работает HUD","Помоги с JavaScript"]:latest()?["Перенеси на другую сторону","Сделай фиолетовым","Дай JS","Как установить?"]:["Зелёный FPS справа","Синий пинг слева","Как это работает?"])
      .map(t=>`<button type="button" data-ai="hint">${t}</button>`).join("");
  }
  function controls(){
    for(const el of host.querySelectorAll("button,select"))el.disabled=busy||loading;
    const stop=$("[data-ai=stop]");
    stop.disabled=false;stop.hidden=!busy&&!loading;
    $("button[type=submit]").hidden=!stop.hidden;
    input.disabled=busy||loading;
    load.hidden=ready;
    load.textContent=mode.value?"Загрузить":"Включить Qwen";
    status.textContent=loading?"Подключение…":ready?"Qwen работает на этом устройстве":mode.value==="cpu"?"Около 350 МБ (q4). Процессор медленнее (2–6 т/с); для скорости 30–80 т/с выберите Qwen3 · 0.6B.":mode.value?
      "Первая загрузка около "+(mode.value==="0.6B"?"400 МБ":"1 ГБ")+". Нужен WebGPU. Сообщения остаются в браузере.":
      "Правки HUD доступны сразу. Включи Qwen для свободного разговора.";
    input.placeholder=ready?"Спроси о чём угодно…":"Например, сделай синий пинг справа…";
  }
  function render(){
    menus();
    log.innerHTML=chat.messages.length?chat.messages.map((m,i)=>`<div class="ai-msg ${m.role==="user"?"mine":"bot"}"><b>${m.role==="user"?"Ты":"Мини-AI"}</b>
      <div>${esc(m.text)}</div>${m.widget?example(m.widget):""}
      ${m.code?`<details><summary>${m.kind==="js"?"JavaScript":"JSON"} · Показать код</summary><pre>${esc(m.code)}</pre></details>
        <div class="hub-actions"><button type="button" class="btn" data-ai="copy" data-i="${i}">Копировать</button>
        <button type="button" class="btn" data-ai="edit" data-i="${i}">В редактор →</button></div>`:""}</div>`).join(""):
      `<div class="ai-empty"><img src="/prism.webp" width="100" height="96" alt=""><h2>С чего начнём?</h2><p>Попроси меня сделать виджет и уточняй детали в чате.<br>Для других вопросов выбери Qwen и загрузи модель один раз.</p></div>`;
    if(busy)log.insertAdjacentHTML("beforeend",'<div class="ai-msg bot"><b>Мини-AI</b><div id="ai-stream">Печатаю…</div></div>');
    log.scrollTop=log.scrollHeight;controls();
  }
  function reset(){
    clearTimeout(hangTimer);hangTimer=null;
    worker?.terminate();worker=null;ready=busy=loading=false;partial="";
  }
  function finish(msg){
    clearTimeout(hangTimer);hangTimer=null;
    busy=false;partial="";
    chat.messages.push({role:"assistant",...msg});
    save();render();input.focus({preventScroll:true});
  }
  function fail(text){
    reset();render();status.textContent=text;
    const last=chat.messages.at(-1);
    if(last?.role==="user")input.value=last.text;
  }
  function start(){
    if(!mode.value){mode.value="cpu";controls();return;}
    if(mode.value!=="cpu"&&!navigator.gpu)return fail("WebGPU недоступен. Выбери Qwen 2.5 для процессора.");
    loading=true;controls();
    try {worker=new Worker("/ai-worker.js",{type:"module"});}catch{return fail("Не удалось запустить модель в браузере.");}
    worker.onerror=()=>fail("Ошибка загрузки. Проверь сеть и поддержку WebGPU.");
    worker.onmessage=({data})=>{
      if(!host.isConnected)return reset();
      if(data.error)return fail(data.error);
      if(data.progress!=null)status.textContent="Загружаю Qwen… "+data.progress+"%";
      if(data.ready){loading=false;ready=true;render();input.focus({preventScroll:true});}
      if(data.token){
        clearTimeout(hangTimer);hangTimer=null;
        partial+=data.token;
        const stick=log.scrollHeight-log.scrollTop-log.clientHeight<60;
        const clean=partial.replace(/<think>[\s\S]*?(<\/think>|$)/g,"").trim();
        $("#ai-stream").textContent=clean||"Думаю…";
        if(stick)log.scrollTop=log.scrollHeight;
      }
      if(data.done){
        const text=partial.replace(/<think>[\s\S]*?(<\/think>|$)/g,"").trim();
        const match=text.match(/```(js|javascript|json)\s*\n([\s\S]*?)```/i);
        if(!match)return finish({text:text||"Ответ пуст. Попробуй переформулировать вопрос."});
        const kind=match[1].toLowerCase()==="json"?"hud":"js";
        let widget;
        if(kind==="hud"){
          try{const parsed=JSON.parse(match[2]);if(example(parsed))widget=parsed;}catch{}
          if(!widget)return finish({text});
        }
        finish({text:text.replace(match[0],"").trim()||"Готово. Проверь код перед использованием.",kind,code:match[2].trim(),widget});
      }
    };
    worker.postMessage({type:"load",size:mode.value});
  }
  function send(){
    const text=input.value.trim();
    if(busy||loading||!text)return;
    if(mode.value&&!ready){status.textContent="Нажми «Загрузить» или выбери конструктор HUD.";return;}
    input.value="";
    const previous=latest();
    threads=[chat,...threads.filter(t=>t!==chat)];
    chat.messages.push({role:"user",text});
    save();
    if(!ready)return finish(localReply(text,previous,js));
    busy=true;render();
    const context=[];
    let budget=2200;
    for(const m of [...chat.messages].reverse()){
      const content=m.text+(m.code?"\n"+m.code:"");
      if(content.length>budget)break;
      context.unshift({role:m.role,content});budget-=content.length;
    }
    while(context[0]?.role==="assistant")context.shift();
    clearTimeout(hangTimer);
    hangTimer=setTimeout(()=>{
      if(busy&&!partial)fail("WebGPU не ответил за 25 сек (драйвер не тянет модель). Переключитесь на «Qwen 2.5 · Процессор» или «Конструктор HUD».");
    },25000);
    worker.postMessage({type:"chat",messages:[{role:"system",content:system},...context]});
  }
  $("form").onsubmit=e=>{e.preventDefault();e.stopPropagation();send();};
  input.onkeydown=e=>{if(e.key==="Enter"&&!e.shiftKey&&!e.isComposing){e.preventDefault();send();}};
  history.onchange=()=>{chat=threads[Number(history.value)];input.value="";render();};
  mode.onchange=()=>{reset();render();};
  host.onclick=async e=>{
    const b=e.target.closest("[data-ai]");if(!b)return;
    const act=b.dataset.ai,m=chat.messages[Number(b.dataset.i)];
    if(act==="load")start();
    if(act==="hint"){input.value=b.textContent;send();}
    if(act==="new"||act==="delete"){
      if(act==="delete"){
        if(!confirm("Удалить этот диалог из браузера?"))return;
        threads=threads.filter(t=>t!==chat);
      }
      if(!threads.length || (act==="new" && chat.messages.length))threads.unshift(thread());
      chat=threads[0];input.value="";save();render();
    }
    if(act==="stop"){
      if(loading){reset();mode.value="";render();}
      else if(busy){
        worker.postMessage({type:"stop"});b.disabled=true;
        setTimeout(()=>{if(busy){reset();render();}},1500);
      }
    }
    if(act==="copy"){
      try{await navigator.clipboard.writeText(m.code);toast("Код скопирован");}
      catch{toast("Раскрой код и скопируй вручную","error");}
    }
    if(act==="edit")open(m);
  };
  render();
  const observer=new MutationObserver(()=>{if(!host.isConnected){reset();observer.disconnect();}});
  observer.observe(document.querySelector("main")||document.body,{childList:true,subtree:true});
}
