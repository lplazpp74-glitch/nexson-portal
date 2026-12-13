import {mountAssistant,widgetRequest} from "./assistant.js";
const tabs={scripts:"Скрипты",config:"Конфиги",packs:"Ресурспаки",chat:"Чат",friends:"Друзья",studio:"✦  Мини-AI"};
const labels={hud:"HUD · JSON",config:"Конфиг",js:"JavaScript"};
const samples={fps:["FPS","144","fps фпс кадры частота кадров производительность frames"],ping:["Ping","32 ms","ping пинг задержка сеть latency интернет"],xyz:["XYZ","128 64 -302","xyz координаты позиция местоположение coordinates"],time:["Время","21:37","time время часы clock"],health:["HP","18","hp хп здоровье сердца жизни health"]};
// Output is a fixed drawing routine. No user-supplied JavaScript is evaluated here.
function javascript(data){
  const value={fps:"client.fps()",ping:'client.ping() + " ms"',health:"Math.ceil(player.health())",
    xyz:'[player.x(), player.y(), player.z()].map(Math.floor).join(" ")',
    time:"new Date().toTimeString().slice(0, 5)"}[data.metric];
  return `events.on("render2d", function () {
  var text = "${data.label}   " + ${value};
  var width = render.textWidth(text, 7) + 18;
  var x = ${data.side==="right"?"render.width() - width - 8":"8"};
  var color = 0xff${data.color.slice(1)};
  render.rect(x, 64, width, 18, 0xea0d0d10, 5);
  render.rect(x + 5, 69, 2, 8, color, 1);
  render.text(text, x + 11, 69, color, 7);
});`;
}

export function communityPage(){
  return `<section class="page-view" id="hub"><header class="hub-head"><div class="hub-tag">NEXSON &nbsp; / &nbsp; COMMUNITY</div>
    <h1>Сообщество</h1><p>Делись настройками, собирай свой HUD и находи друзей.</p></header>
    <nav class="hub-tabs">${Object.entries(tabs).map(([key,title])=>`<button data-tab="${key}">${title}</button>`).join("")}</nav>
    <div id="hub-view"></div></section>`;
}
async function cover(file){
  if (!file?.size) return "";
  if (file.size>5242880 || !/^image\/(png|jpeg|webp)$/.test(file.type)) throw Error("Выберите PNG, JPG или WebP до 5 МБ");
  const img=await createImageBitmap(file);
  const c=document.createElement("canvas");
  c.width=420;c.height=210;
  const scale=Math.max(c.width/img.width,c.height/img.height);
  c.getContext("2d").drawImage(img,(c.width-img.width*scale)/2,(c.height-img.height*scale)/2,img.width*scale,img.height*scale);
  img.close();
  for (const q of [.8,.6,.4,.2]) {
    const data=c.toDataURL("image/webp",q);
    if(data.length<=45000) return data;
  }
  throw Error("Выберите другую обложку");
}
export function bindCommunity(hub,api,esc,toast,uid){
  const view=hub.querySelector("#hub-view");
  const get=path=>api("/api/community/"+path);
  const post=(path,body)=>api("/api/community/"+path,{method:"POST",body:JSON.stringify(body)});
  const error=e=>toast(e.message,"error");
  const button=(act,txt,id="",primary=false)=>`<button type="button" class="btn ${primary?"btn-primary":""}" data-act="${act}" data-id="${esc(id)}">${txt}</button>`;
  let current,epoch=0,timer,generated;
  const member=(u,action,caption)=>`<div class="hub-row"><b>${esc(u.nickname)}</b><small>${u.online?"● В сети":""}</small>${button(action,caption,u.uid)}</div>`;
  function example(data){
    if (!data || !Object.hasOwn(samples,data.metric) || typeof data.color!=="string" ||
        !/^#[0-9a-f]{6}$/i.test(data.color) || !["left","right"].includes(data.side) ||
        typeof data.label!=="string" || !/^[a-zA-Zа-яА-ЯёЁ0-9 _.-]{1,20}$/.test(data.label))return "";
    return `<div class="live"><span>Предпросмотр HUD</span><strong style="color:${data.color};${data.side}:16px">${esc(data.label)} &nbsp; ${samples[data.metric][1]}</strong></div>`;
  }
  function preview(){
    const area=view.querySelector(".hub-editor .live");
    if(!area)return;
    const type=view.querySelector("[name=kind]").value;
    const source=view.querySelector("[name=code]").value;
    area.hidden=type!=="hud" && (!generated || javascript(generated)!==source);
    if(area.hidden)return;
    try{
      const data=type==="hud"?JSON.parse(source):generated;
      const valid=example(data);
      if(!valid)throw Error();
      area.outerHTML=valid;
    }catch{area.textContent="Проверьте JSON виджета";}
  }
  function editor(draft){
    const config=current==="config";
    const target=draft?view.querySelector("#ai-draft"):view;
    target.innerHTML=`<div class="hub-editor">

      <form class="hub-box" id="publish"><h2>${config?"Новый конфиг":"Новый скрипт"}</h2>
      <label>Название<input class="input" name="title" maxlength="48" required></label>
      <label>Описание<textarea class="input" name="description" rows="2" maxlength="350"></textarea></label>
      <label>Обложка · без фото появится логотип<input name="image" type="file" accept="image/png,image/webp,image/jpeg"></label>
      ${config?`<input type="hidden" name="kind" value="config"><label>Файл .nexon<input required name="file" type="file" accept=".nexon"></label>`:
        `<label>Формат<select name="kind" class="input"><option value="hud">HUD · JSON</option><option value="js">JavaScript</option></select></label>`}
      <p>Публикацию увидят все участники. Удали личные данные из файла перед отправкой.</p>
      <button class="btn btn-primary">Опубликовать</button></form>
      <aside class="hub-box">${config?"<h2>Конфиги</h2><p>Участники смогут скачать файл или передать его в лаунчер. Твои облачные настройки останутся приватными.</p>":`
        <div class="live"></div><label>Код<textarea form="publish" spellcheck="false" class="input code" name="code" rows="10" required></textarea></label>
        <p>Превью показывает JSON или сгенерированный JS с примерными значениями. JavaScript не выполняется в браузере.</p>
        ${button("export","Скачать код")}`}</aside></div>`;
    if(!config) {
      const code=view.querySelector("[name=code]");
      generated=draft?.widget;
      code.value=draft?.code||JSON.stringify(widgetRequest("зелёный FPS справа"),null,2);
      if(draft){
        view.querySelector("[name=kind]").value=draft.kind;
        view.querySelector("[name=title]").value=draft.widget?.label||"Nexson HUD";
        target.scrollIntoView({block:"start"});
      }
      view.querySelector("[name=kind]").onchange=()=>{code.value="";preview();};
      code.oninput=preview;
      preview();
    }
  }
  async function messages(n){
    const {items}=await get("chat");
    if(epoch!==n||!hub.isConnected)return;
    const log=view.querySelector(".hub-log"),bottom=log.scrollHeight-log.scrollTop-log.clientHeight<48;
    log.innerHTML=items.map(x=>`<div><b>${esc(x.author)}</b> <small>${new Date(x.at).toLocaleTimeString("ru",{hour:"2-digit",minute:"2-digit"})}</small><p>${esc(x.text)}</p></div>`).join("")||"Начни беседу";
    if(bottom)log.scrollTop=log.scrollHeight;
  }
  async function show(tab){
    clearInterval(timer);
    const n=++epoch;
    current=tab;
    hub.querySelectorAll("[data-tab]").forEach(b=>b.setAttribute("aria-pressed",b.dataset.tab===tab));
    view.innerHTML="<p>Загрузка…</p>";
    if(tab==="studio"){
      view.innerHTML='<section id="ai-chat"></section><div id="ai-draft"></div>';
      mountAssistant(view.querySelector("#ai-chat"),uid,{esc,toast,js:javascript,open:editor,example});
      return;
    }
    if(tab==="chat"){
      view.innerHTML=`<div class="hub-box"><div class="hub-log" role="log"></div><form id="say" class="hub-row"><input class="input" name="text" autocomplete="off" placeholder="Напиши сообщение…" maxlength="500" required><button class="btn btn-primary">Отправить</button></form></div>`;
      timer=setInterval(()=>{if(!hub.isConnected)return clearInterval(timer);if(!document.hidden)messages(n).catch(()=>{});},6000);
      return messages(n);
    }
    if(tab==="friends"){
      const [list,requests]=await Promise.all([get("friends?limit=100"),get("friends/requests")]);
      if(n!==epoch)return;
      view.innerHTML=`<div class="hub-editor">
<div class="hub-box"><h2>Найти игрока</h2><form id="search" class="hub-row"><input name="q" minlength="2" maxlength="20" required class="input" placeholder="Логин"><button class="btn btn-primary">Найти</button></form><div id="matches"></div></div>
        <div class="hub-box"><h2>Заявки</h2>${requests.items.map(x=>member(x,"accept","Принять")+button("remove","Отклонить",x.uid)).join("")||"Нет новых заявок"}
        <h2>Друзья</h2>${list.items.map(x=>member(x,"remove","Удалить")).join("")||"Здесь появятся твои друзья"}</div></div>`;
      return;
    }
    if(tab==="packs"){
      const {items}=await api("/api/resourcepacks");
      if(n!==epoch)return;
      let packStyle="Все", packQ="";
      const renderPacks=()=>{
        const q=packQ.trim().toLowerCase();
        const filtered=items.filter(x=>(packStyle==="Все"||x.style.includes(packStyle))&&(!q||x.title.toLowerCase().includes(q)||x.tag.toLowerCase().includes(q)||x.description.toLowerCase().includes(q)));
        const grid=view.querySelector("#packs-grid");
        const countEl=view.querySelector("#packs-count");
        if(countEl)countEl.textContent=`${filtered.length}`;
        if(!grid)return;
        grid.innerHTML=filtered.length?filtered.map(x=>`<article class="hub-box">
          <div style="display:flex;align-items:center;gap:14px">
            <img src="${esc(x.icon||"/crystal.png")}" alt="" loading="lazy" style="width:56px;height:56px;border-radius:12px;object-fit:cover;flex-shrink:0;border:1px solid rgba(255,255,255,0.12);background:rgba(255,255,255,0.04)">
            <div style="min-width:0">
              <small>${esc(x.style)} · ${esc(x.tag)}</small>
              <h2 style="margin:4px 0 0;font-size:16px">${esc(x.title)}</h2>
            </div>
          </div>
          <p>${esc(x.description)}</p>
          <div class="hub-actions">
            <a class="btn btn-primary" href="${esc(x.url)}" download="${esc(x.filename)}" target="_blank" rel="noopener">Скачать .zip (${Math.max(1,Math.round((x.size||0)/1024))} КБ)</a>
          </div>
        </article>`).join(""):`<div class="hub-empty"><h2>Ничего не найдено</h2><p>Попробуй другой фильтр или запрос</p></div>`;
      };
      view.innerHTML=`<div class="hub-row" style="flex-wrap:wrap;gap:10px">
          <h2>Ресурспаки для PvP и FunTime · <span id="packs-count">${items.length}</span></h2>
          <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">
            ${["Все","Чёрно-белый","FunTime","Тёмный"].map((s,i)=>`<button type="button" class="btn ${i===0?"btn-primary":""}" data-pstyle="${s}">${s}</button>`).join("")}
            <input id="packs-search" class="input" type="search" placeholder="Поиск пака..." style="max-width:190px">
          </div>
        </div>
        <div class="hub-grid" id="packs-grid"></div>`;
      renderPacks();
      view.querySelectorAll("[data-pstyle]").forEach(btn=>btn.onclick=()=>{
        packStyle=btn.dataset.pstyle;
        view.querySelectorAll("[data-pstyle]").forEach(b=>b.classList.toggle("btn-primary",b===btn));
        renderPacks();
      });
      view.querySelector("#packs-search").oninput=e=>{packQ=e.target.value;renderPacks();};
      return;
    }
    const {items}=await get("posts?type="+tab);
    if(n!==epoch)return;
    view.innerHTML=`<div class="hub-row"><h2>${tabs[tab]} · ${items.length}</h2>${button("new","＋ Опубликовать","",true)}</div>
       <div class="hub-grid">${items.map(x=>`<article class="hub-box"><img class="${x.image?"cover":"mark"}" src="${esc(x.image||"/crystal.png")}" alt="" loading="lazy">
       <small>${esc(x.author)} · ${labels[x.kind]}</small><h2>${esc(x.title)}</h2><p>${esc(x.description)}</p>
       <div class="hub-actions">${button("read",x.kind==="config"?"Файл":"Код",x.id)}${button("install",x.queued?"В очереди":x.kind==="config"?"В лаунчер":"JSON → Лаунчер",x.id,true)}${x.mine?button("delete","Удалить",x.id):""}</div>
       <div class="source" hidden></div></article>`).join("")}</div>
       ${items.length?"":`<div class="hub-empty"><img src="/crystal.png" alt=""><h2>Пока нет публикаций</h2><p>${tab==="config"?"Загрузи первый .nexon":"Создай виджет в Мини-AI или добавь свой скрипт"}</p></div>`}`;
  }
  function download(kind,code,id="widget"){
    const a=document.createElement("a");
    a.href=URL.createObjectURL(new Blob([code],{type:"text/plain;charset=utf-8"}));
    a.download="nexson-"+id+"."+({hud:"json",js:"js",config:"nexon"})[kind];
    a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000);
  }
  hub.onclick=async event=>{
    const b=event.target.closest("button");
    if(!b)return;
    const {tab,act,id}=b.dataset;
    if(!act&&!tab)return;
    b.disabled=true;
    try{
      if(tab) return await show(tab);
      if(act==="new")return editor();
      if(act==="export")download(view.querySelector("[name=kind]").value,view.querySelector("[name=code]").value);
      if(act==="delete" && confirm("Удалить публикацию из каталога?")){await post("remove",{id});await show(current);}
      if(["request","accept","remove"].includes(act)){
        await post("friends/"+act,{friend_uid:Number(id)});
        toast(act==="request"?"Заявка отправлена":"Список обновлён");await show("friends");
      }
      if(act==="read"){
        const box=b.closest("article").querySelector(".source");
        if(!box.hidden){box.hidden=true;return;}
        const {code,kind}=await get("code?id="+id);
        box.innerHTML=`<pre>${esc(code)}</pre><button class="btn">Скачать</button>`;
        box.querySelector("button").onclick=()=>download(kind,code,id);
        box.hidden=false;
      }
      if(act==="install"){
        if(b.textContent==="В очереди"){await show(current);return;}
        await post("install",{id});b.textContent="В очереди";
        toast("Открой лаунчер под тем же логином. Для JavaScript потребуется подтверждение.");
      }
    }catch(e){error(e);}finally{b.disabled=false;}
  };
  hub.onsubmit=async e=>{
    e.preventDefault();
    const form=e.target,data=new FormData(form),submit=form.querySelector("button:not([type=button])");
    if(submit.disabled)return;
    submit.disabled=true;
    const n=epoch;
    try{
      if(form.id==="search"){
        const {items}=await get("people?q="+encodeURIComponent(data.get("q")));
        if(n===epoch)view.querySelector("#matches").innerHTML=items.map(x=>member(x,"request","Добавить")).join("")||"Игрок не найден";
      }
      if(form.id==="say"){
        await post("chat",{text:data.get("text")});form.reset();await messages(n);
      }
      if(form.id==="publish"){
        const file=data.get("file");
        if(file && (!/\.nexon$/i.test(file.name)||file.size>1048576))throw Error("Нужен файл .nexon до 1 МБ");
        await post("publish",{title:data.get("title"),description:data.get("description"),kind:data.get("kind"),
          image:await cover(data.get("image")),code:file?await file.text():data.get("code")});
        toast("Опубликовано");if(n===epoch)await show(file?"config":"scripts");
      }
    }catch(e){error(e);}finally{submit.disabled=false;}
  };
  show("scripts").catch(error);
}
