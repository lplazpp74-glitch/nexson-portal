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
    return {text:"Напиши «Сделай синий пинг справа». Следующим сообщением можешь изменить цвет, сторону или подпись. Я умею делать FPS, пинг, координаты, часы и здоровье, а также отвечаю на вопросы по Nexson мгновенно без нагрузки на браузер."};
  const widget=widgetRequest(text,previous);
  if(!widget)return null;
  const kind=/javascript|\bjs\b|скрипт/i.test(text)?"js":"hud";
  return {widget,kind,code:kind==="js"?js(widget):JSON.stringify(widget,null,2),
    text:"Готово! "+widget.label+" "+(widget.side==="left"?"слева":"справа")+". Можно попросить «перенеси на другую сторону», «сделай красным» или «дай JS»."};
}

function thread(){return {id:crypto.randomUUID(),messages:[]};}

export function mountAssistant(host,uid,{esc,toast,js,open,example}){
  const key="nexson:ai:v1:"+uid;
  let threads,busy=false;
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
    <div class="ai-model"><select id="ai-mode" aria-label="Режим чата"><option value="fast">GPT-6 Luna (онлайн, без лагов)</option><option value="hud">Конструктор HUD (офлайн)</option></select>
    <small id="ai-status" role="status">Полноценная нейросеть на сервере, ничего не качает и не тормозит браузер.</small></div>
    <div class="ai-log" role="log" aria-label="Диалог"></div>
    <div class="ai-suggestions"></div>
    <form class="ai-form"><textarea aria-label="Сообщение для Мини-AI" maxlength="1600" rows="2" name="prompt" placeholder="Напиши сообщение…"></textarea>
    <button type="submit" class="btn btn-primary">Отправить ↑</button></form>
    <small>История хранится в этом браузере. Enter отправляет сообщение, Shift + Enter добавляет строку.</small></div>`;

  const $=s=>host.querySelector(s),log=$(".ai-log"),input=$("textarea"),history=$("#ai-history"),mode=$("#ai-mode");
  const latest=()=>chat.messages.findLast(m=>m.widget)?.widget;

  function menus(){
    history.innerHTML=threads.map((t,i)=>`<option value="${i}">${esc(t.messages[0]?.text.slice(0,35)||"Новый диалог")}</option>`).join("");
    history.value=String(threads.indexOf(chat));
    $(".ai-suggestions").innerHTML=(latest()?["Перенеси на другую сторону","Сделай фиолетовым","Дай JS","Как установить?"]:["Зелёный FPS справа","Синий пинг слева","Как войти в лаунчер?","Что такое Neura?"])
      .map(t=>`<button type="button" data-ai="hint">${t}</button>`).join("");
  }

  function render(){
    menus();
    log.innerHTML=chat.messages.length?chat.messages.map((m,i)=>`<div class="ai-msg ${m.role==="user"?"mine":"bot"}"><b>${m.role==="user"?"Ты":"Мини-AI"}</b>
      <div>${esc(m.text)}</div>${m.widget?example(m.widget):""}
      ${m.code?`<details><summary>${m.kind==="js"?"JavaScript":"JSON"} · Показать код</summary><pre>${esc(m.code)}</pre></details>
        <div class="hub-actions"><button type="button" class="btn" data-ai="copy" data-i="${i}">Копировать</button>
        <button type="button" class="btn" data-ai="edit" data-i="${i}">В редактор →</button></div>`:""}</div>`).join(""):
      `<div class="ai-empty"><img src="/prism.webp" width="100" height="96" alt=""><h2>С чего начнём?</h2><p>Попроси сделать виджет HUD или задай вопрос по Nexson.<br>Отвечает мгновенно без нагрузки на компьютер.</p></div>`;
    if(busy)log.insertAdjacentHTML("beforeend",'<div class="ai-msg bot"><b>Мини-AI</b><div>Печатаю…</div></div>');
    log.scrollTop=log.scrollHeight;
    $("button[type=submit]").disabled=busy;
    input.disabled=busy;
  }

  function finish(msg){
    busy=false;
    chat.messages.push({role:"assistant",...msg});
    save();render();input.focus({preventScroll:true});
  }

  async function send(){
    const text=input.value.trim();
    if(busy||!text)return;
    input.value="";
    const previous=latest();
    threads=[chat,...threads.filter(t=>t!==chat)];
    chat.messages.push({role:"user",text});
    save();

    if(mode.value==="hud"){
      const quick=localReply(text,previous,js);
      if(quick)return finish(quick);
      return finish({text:"Укажи показатель для HUD, например «Зелёный FPS справа» или «Синий пинг слева»."});
    }

    busy=true;render();
    try{
      const sysPrompt="Ты Мини-AI клиента Nexson для Minecraft 1.21.11 Fabric. Отвечай живо, понятно и по-русски. Если просят один HUD-виджет — дай блок ```json с полями metric (fps|ping|xyz|time|health), label, color (#hex), side (left|right). Если просят несколько показателей сразу (например пинг и фпс) или скрипт — пиши рабочий код в блоке ```js. Пример JS: events.on('render2d', function(){ render.text('FPS '+client.fps()+' | Ping '+client.ping(), 8, 64, 0xffffffff, 7); });";
      const context=chat.messages.slice(-10).map(m=>({role:m.role,content:m.text+(m.code?"\n"+m.code:"")}));
      let raw="";
      let rateMsg="";
      const res=await fetch("/api/ai/chat",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({messages:context})}).catch(()=>null);
      const sData=res?await res.json().catch(()=>({})):{};
      if(res?.ok&&sData.mode==="cloud-llm"&&sData.text){
        raw=String(sData.text);
      }else{
        try{
          const pRes=await fetch("https://text.pollinations.ai/openai",{
            method:"POST",
            headers:{"Content-Type":"application/json"},
            body:JSON.stringify({model:"openai-fast",messages:[{role:"system",content:sysPrompt},...context],temperature:0.5}),
            signal:AbortSignal.timeout(18000)
          });
          if(pRes.ok){
            const pData=await pRes.json().catch(()=>({}));
            raw=String(pData.choices?.[0]?.message?.content||"").trim();
          }else if(pRes.status===402||pRes.status===429){
            rateMsg="Лимит бесплатной модели без ключа: 1 ответ в 45 секунд. Подождите ~45 сек и повторите (для безлимита добавьте бесплатный GROQ_API_KEY в Render).";
          }
        }catch{}
      }
      if(!raw){
        if(rateMsg)return finish({text:rateMsg});
        if(!res?.ok||!sData.text)return finish({text:sData.message||"Не удалось получить ответ от нейросети."});
        raw=String(sData.text);
      }
      const match=raw.match(/```(js|javascript|json)\s*\n([\s\S]*?)```/i);
      if(!match)return finish({text:raw});
      const kind=match[1].toLowerCase()==="json"?"hud":"js";
      let widget;
      if(kind==="hud"){
        try{const parsed=JSON.parse(match[2]);if(example(parsed))widget=parsed;}catch{}
        if(!widget)return finish({text:raw});
      }
      finish({text:raw.replace(match[0],"").trim()||"Готово. Проверь код перед использованием.",kind,code:match[2].trim(),widget});
    }catch{
      finish({text:"Сетевая ошибка. Конструктор HUD работает и без сети: напиши, например, «Зелёный FPS справа»."});
    }
  }

  $("form").onsubmit=e=>{e.preventDefault();e.stopPropagation();send();};
  input.onkeydown=e=>{if(e.key==="Enter"&&!e.shiftKey&&!e.isComposing){e.preventDefault();send();}};
  history.onchange=()=>{chat=threads[Number(history.value)];input.value="";render();};
  host.onclick=async e=>{
    const b=e.target.closest("[data-ai]");if(!b)return;
    const act=b.dataset.ai,m=chat.messages[Number(b.dataset.i)];
    if(act==="hint"){input.value=b.textContent;send();}
    if(act==="new"||act==="delete"){
      if(act==="delete"){
        if(!confirm("Удалить этот диалог из браузера?"))return;
        threads=threads.filter(t=>t!==chat);
      }
      if(!threads.length || (act==="new" && chat.messages.length))threads.unshift(thread());
      chat=threads[0];input.value="";save();render();
    }
    if(act==="copy"){
      try{await navigator.clipboard.writeText(m.code);toast("Код скопирован");}
      catch{toast("Раскрой код и скопируй вручную","error");}
    }
    if(act==="edit")open(m);
  };
  render();
}
