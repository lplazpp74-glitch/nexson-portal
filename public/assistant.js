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

function intToCssColor(c){
  if(typeof c==="string")return c;
  if(typeof c==="number"){
    const u=c>>>0;
    const a=((u>>>24)&255)/255;
    const r=(u>>>16)&255,g=(u>>>8)&255,b=u&255;
    return `rgba(${r},${g},${b},${a===0?1:a.toFixed(2)})`;
  }
  return "#ffffff";
}

function drawMinecraftScene(ctx,w,h){
  const sky=ctx.createLinearGradient(0,0,0,h);
  sky.addColorStop(0,"#05070e");
  sky.addColorStop(0.62,"#101526");
  sky.addColorStop(1,"#0b1116");
  ctx.fillStyle=sky;ctx.fillRect(0,0,w,h);
  // Subtle stars
  ctx.fillStyle="rgba(255,255,255,0.55)";
  for(let i=0;i<28;i++){
    const sx=(i*97+23)%w,sy=(i*53+11)%(h*0.52);
    ctx.fillRect(sx,sy,(i%3===0)?2:1,(i%3===0)?2:1);
  }
  // Blocky Minecraft terrain silhouette
  ctx.fillStyle="#0d131a";
  const blocks=[0,40,80,120,160,200,240,280,320,360,400,440,480,520,560,600];
  const heights=[225,210,210,235,245,230,215,215,240,250,235,220,205,205,225,240];
  blocks.forEach((bx,i)=>ctx.fillRect(bx,heights[i],42,h-heights[i]));
  ctx.fillStyle="#141c24";
  ctx.fillRect(0,265,w,h-265);
  // Crosshair
  ctx.fillStyle="rgba(255,255,255,0.82)";
  ctx.fillRect(w/2-7,h/2-1,14,2);
  ctx.fillRect(w/2-1,h/2-7,2,14);
  // Minecraft Hotbar at bottom
  const hw=234,hx=(w-hw)/2,hy=h-34;
  ctx.fillStyle="rgba(10,12,18,0.86)";
  ctx.fillRect(hx,hy,hw,26);
  ctx.strokeStyle="rgba(255,255,255,0.22)";
  ctx.lineWidth=1;
  ctx.strokeRect(hx,hy,hw,26);
  for(let s=0;s<9;s++){
    const sx=hx+s*26;
    ctx.strokeStyle=s===0?"rgba(255,255,255,0.85)":"rgba(255,255,255,0.14)";
    ctx.strokeRect(sx+1,hy+1,24,24);
  }
  // Hearts & armor bar hint
  for(let k=0;k<10;k++){
    ctx.fillStyle="#ff536e";ctx.fillRect(hx+k*9,hy-10,6,6);
    ctx.fillStyle="#e2a856";ctx.fillRect(hx+hw-6-k*9,hy-10,6,6);
  }
}

function renderMcPreviewToCanvas(canvas,m){
  const ctx=canvas.getContext("2d");if(!ctx)return;
  const w=canvas.width,h=canvas.height;
  drawMinecraftScene(ctx,w,h);
  let drew=false;
  if(m.widget){
    const vals={fps:"144",ping:"24 ms",xyz:"128 64 -302",time:"21:37",health:"20 HP"};
    const txt=`${m.widget.label}: ${vals[m.widget.metric]||"100"}`;
    ctx.font="600 13px 'JetBrains Mono', monospace";
    const tw=ctx.measureText(txt).width+24;
    const px=m.widget.side==="right"?w-tw-16:16,py=16;
    ctx.fillStyle="rgba(10,11,16,0.86)";
    ctx.beginPath();ctx.roundRect(px,py,tw,30,8);ctx.fill();
    ctx.strokeStyle=m.widget.color||"#ffffff";ctx.lineWidth=1.5;ctx.stroke();
    ctx.fillStyle=m.widget.color||"#ffffff";
    ctx.fillText(txt,px+12,py+20);
    drew=true;
  }
  if(m.kind==="js"&&m.code){
    const handlers=[];
    const events={on:(ev,fn)=>{if(typeof fn==="function")handlers.push(fn);}};
    const drawRect=(x,y,rw,rh,col,r=0)=>{
      drew=true;
      ctx.fillStyle=intToCssColor(col);
      if(r>0&&ctx.roundRect){ctx.beginPath();ctx.roundRect(x,y,rw,rh,r);ctx.fill();}
      else ctx.fillRect(x,y,rw,rh);
    };
    const render={
      rect:(x,y,rw,rh,col)=>drawRect(x,y,rw,rh,col,0),
      fill:(x,y,rw,rh,col)=>drawRect(x,y,rw,rh,col,0),
      roundRect:(x,y,rw,rh,r,col)=>drawRect(x,y,rw,rh,col,r||6),
      roundedRect:(x,y,rw,rh,r,col)=>drawRect(x,y,rw,rh,col,r||6),
      outline:(x,y,rw,rh,r,col)=>{drew=true;ctx.strokeStyle=intToCssColor(col);ctx.lineWidth=1.2;if(r>0&&ctx.roundRect){ctx.beginPath();ctx.roundRect(x,y,rw,rh,r);ctx.stroke();}else ctx.strokeRect(x,y,rw,rh);},
      text:(str,x,y,col,sz=11)=>{
        drew=true;
        ctx.fillStyle=intToCssColor(col);
        ctx.font=`600 ${Math.max(10,Math.min(24,Number(sz)||12))}px 'JetBrains Mono', sans-serif`;
        ctx.fillText(String(str),Number(x)||12,(Number(y)||18)+10);
      },
      line:(x1,y1,x2,y2,col)=>{drew=true;ctx.strokeStyle=intToCssColor(col);ctx.beginPath();ctx.moveTo(x1,y1);ctx.lineTo(x2,y2);ctx.stroke();}
    };
    const client={fps:()=>144,ping:()=>24,x:()=>128,y:()=>64,z:()=>-302,health:()=>20,width:()=>w,height:()=>h,name:()=>"Player"};
    const player={x:()=>128,y:()=>64,z:()=>-302,health:()=>20,name:()=>"Player"};
    try{
      const fn=new Function("events","render","client","player","window","document","fetch","XMLHttpRequest",m.code);
      fn(events,render,client,player,undefined,undefined,undefined,undefined);
      for(const hFn of handlers.slice(0,3))hFn({});
    }catch{}
    if(!drew){
      ctx.fillStyle="rgba(12,13,19,0.88)";
      ctx.beginPath();ctx.roundRect(16,16,240,46,10);ctx.fill();
      ctx.strokeStyle="rgba(255,255,255,0.28)";ctx.stroke();
      ctx.fillStyle="#ffffff";ctx.font="600 12px Inter, sans-serif";
      ctx.fillText("Скрипт готов к запуску в игре",28,38);
      ctx.fillStyle="#8a8d9a";ctx.font="11px 'JetBrains Mono', monospace";
      ctx.fillText("Nexson 1.21.11 · scripts/main.js",28,54);
    }
  }
}

function localEnhancePrompt(raw,previousCode){
  const clean=raw.trim();
  if(!clean)return "Сделай компактную чёрную HUD-панель в стиле Obsidian Noir с FPS, пингом и статусом Neura в левом верхнем углу: скруглённые углы, тонкая белая рамка 1px, без перекрытия хотбара.";
  const extras=[];
  if(!/цвет|черн|чёрн|бел|фиолет|красн|син|зелен/i.test(clean))extras.push("в строгом чёрном стиле Obsidian Noir с тонкой белой рамкой");
  if(!/угл|слева|справа|верх|низ|позиц/i.test(clean))extras.push("размести аккуратно в левом верхнем углу без перекрытия инвентаря");
  if(!/js|json|код/i.test(clean))extras.push("дай готовый рабочий JS-код через events.on('render2d', ...) и render.roundRect / render.text");
  return (previousCode?"Доработай предыдущий вариант с учётом правки: ":"Создай для Nexson Client 1.21.11: ")+clean+(extras.length?". "+extras.join(", ")+".":".");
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
    <img src="/crystal.png" alt="" width="32" height="32"><h2>Мини-AI</h2>
    <select id="ai-history" aria-label="История диалогов"></select>
    <button type="button" class="btn" data-ai="new">＋ Новый чат</button>
    <button type="button" class="btn" data-ai="delete" title="Удалить диалог" aria-label="Удалить диалог">×</button></header>
    <div class="ai-model"><select id="ai-mode" aria-label="Режим чата"><option value="fast">GPT-6 Luna (онлайн, без лагов)</option><option value="hud">Конструктор HUD (офлайн)</option></select>
    <small id="ai-status" role="status">Полноценная нейросеть на сервере, ничего не качает и не тормозит браузер.</small></div>
    <div class="ai-log" role="log" aria-label="Диалог"></div>
    <div class="ai-suggestions"></div>
    <form class="ai-form"><textarea aria-label="Сообщение для Мини-AI" maxlength="1600" rows="2" name="prompt" placeholder="Напиши сообщение или опиши, что исправить…"></textarea>
    <button type="button" class="btn" data-ai="enhance" title="Улучшить ваш текст в точный промпт для нейросети">✨ Авто-промпт</button>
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
      ${(m.code||m.widget)?`<div class="mc-preview"><div class="mc-preview-bar"><span>Предпросмотр в Minecraft 1.21.11</span><small>16:9 HUD</small></div><canvas class="mc-canvas" data-mc-idx="${i}" width="640" height="360"></canvas></div>`:""}
      ${m.code?`<details><summary>${m.kind==="js"?"JavaScript":"JSON"} · Показать код</summary><pre>${esc(m.code)}</pre></details>
        <div class="hub-actions"><button type="button" class="btn" data-ai="copy" data-i="${i}">Копировать</button>
        <button type="button" class="btn" data-ai="edit" data-i="${i}">В редактор →</button></div>`:""}</div>`).join(""):
      `<div class="ai-empty"><img src="/crystal.png" width="100" height="96" alt=""><h2>С чего начнём?</h2><p>Попроси сделать виджет HUD или задай вопрос по Nexson.<br>Отвечает мгновенно без нагрузки на компьютер.</p></div>`;
    if(busy)log.insertAdjacentHTML("beforeend",'<div class="ai-msg bot"><b>Мини-AI</b><div>Печатаю…</div></div>');
    log.querySelectorAll("canvas[data-mc-idx]").forEach(c=>{
      const msg=chat.messages[Number(c.dataset.mcIdx)];
      if(msg)renderMcPreviewToCanvas(c,msg);
    });
    log.scrollTop=log.scrollHeight;
    $("button[type=submit]").disabled=busy;
    const enhBtn=$("[data-ai=enhance]");if(enhBtn)enhBtn.disabled=busy;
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

  async function enhancePrompt(){
    if(busy)return;
    const raw=input.value.trim();
    const prevCode=chat.messages.findLast(m=>m.code)?.code||"";
    const enhBtn=$("[data-ai=enhance]");
    if(enhBtn){enhBtn.disabled=true;enhBtn.textContent="Улучшаю…";}
    try{
      const promptReq="Улучши короткое пожелание или описание недостатка в чёткий, детальный промпт для генерации HUD/JS-скрипта в Nexson Client (Minecraft 1.21.11). Верни ТОЛЬКО сам улучшенный промпт на русском языке, без пояснений. Текст пользователя: "+(raw||"сделай красивую панель HUD для Neura с FPS и пингом");
      let improved="";
      const sRes=await fetch("/api/ai/chat",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({messages:[{role:"user",content:promptReq}]})}).catch(()=>null);
      const sData=sRes?await sRes.json().catch(()=>({})):{};
      if(sRes?.ok&&sData.mode==="cloud-llm"&&sData.text){
        improved=String(sData.text).trim();
      }else{
        try{
          const pRes=await fetch("https://text.pollinations.ai/openai",{
            method:"POST",headers:{"Content-Type":"application/json"},
            body:JSON.stringify({model:"openai-fast",messages:[{role:"user",content:promptReq}],temperature:0.4}),
            signal:AbortSignal.timeout(10000)
          });
          if(pRes.ok){
            const pData=await pRes.json().catch(()=>({}));
            improved=String(pData.choices?.[0]?.message?.content||"").trim();
          }
        }catch{}
      }
      input.value=improved||localEnhancePrompt(raw,prevCode);
      input.focus();
      toast("Промпт улучшен — можете отправить!");
    }finally{
      if(enhBtn){enhBtn.disabled=false;enhBtn.textContent="✨ Авто-промпт";}
    }
  }

  $("form").onsubmit=e=>{e.preventDefault();e.stopPropagation();send();};
  input.onkeydown=e=>{if(e.key==="Enter"&&!e.shiftKey&&!e.isComposing){e.preventDefault();send();}};
  history.onchange=()=>{chat=threads[Number(history.value)];input.value="";render();};
  host.onclick=async e=>{
    const b=e.target.closest("[data-ai]");if(!b)return;
    const act=b.dataset.ai,m=chat.messages[Number(b.dataset.i)];
    if(act==="enhance")enhancePrompt();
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
