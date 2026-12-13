import { randomBytes } from "node:crypto";
import { social } from "./social.mjs";

const id = () => randomBytes(12).toString("hex");
const clean = (s,max) => String(s ?? "").replace(/[\x00-\x1f]/g," ").trim().slice(0,max);
const formats = new Set(["hud","js","config"]);
function widget(raw) {
  const {metric,label,color,side} = JSON.parse(raw);
  if (!["fps","ping","xyz","health","time"].includes(metric) ||
      !["left","right"].includes(side) || typeof label !== "string" ||
      !/^[a-zA-Zа-яА-ЯёЁ0-9 _.-]{1,20}$/.test(label) ||
      typeof color !== "string" || !/^#[a-f0-9]{6}$/i.test(color)) throw Error();
  return JSON.stringify({metric,label,color,side},null,2);
}

export async function community(store,user,method,url,body,send) {
  const state = store.state, uid = user.uid;
  const path = url.pathname.split("/community/")[1], route = method+" "+path;
  const ok = (data={}) => send(200,{ok:true,...data});
  const fail = (message,status=400) => send(status,{ok:false,message});
  const save = async data => { await store.save(); return ok(data); };
  const chat = state.communityChat ??= [];
  const posts = state.communityPosts ??= [];
  const queue = state.communityQueue ??= [];
  const name = key => store.findUserByUid(key)?.username || "Удалённый аккаунт";
  const accessible = item => {
    const owner = store.findUserByUid(item.uid);
    return owner && !owner.banned;
  };
  const visible = posts.filter(accessible);
  if (route === "GET inbox") {
    const items = queue.filter(x=>x.uid===uid).map(x=>{
      const post=visible.find(p=>p.id===x.post);
      return post && {job:x.id,id:post.id,kind:post.kind,title:post.title,author:name(post.uid),code:post.code};
    }).filter(Boolean);
    return ok({uid,items});
  }
  if (route === "POST ack") {
    state.communityQueue=queue.filter(x=>x.uid!==uid || x.id!==body.job);
    return state.communityQueue.length===queue.length ? ok() : save();
  }
  if (route === "GET people") {
    const q=clean(url.searchParams.get("q"),20).toLowerCase();
    return ok({items:q.length<2 ? [] : state.users.filter(u=>!u.banned && u.uid!==uid &&
      u.username.toLowerCase().includes(q)).slice(0,12).map(({uid,username})=>({uid,nickname:username}))});
  }
  if (["GET friends","GET friends/requests","POST friends/request","POST friends/remove","POST friends/accept"].includes(route))
    return social(store,user,method,new URL("/v1/"+path+url.search,url),body,send);
  if (route === "GET chat") return ok({items:chat.filter(accessible).map(x=>({...x,author:name(x.uid)}))});
  if (route === "POST chat") {
    const text=clean(body.text,500);
    if (!text) return fail("Напишите сообщение");
    chat.push({id:id(),uid,text,at:Date.now()});
    state.communityChat=chat.slice(-100);
    const globalMsgs = state.cloudGlobalMessages ??= [];
    state.messageId = (state.messageId || 0) + 1;
    globalMsgs.push({
      id: state.messageId,
      sender: uid,
      sender_uid: uid,
      nickname: user.username,
      body: text,
      created_at: new Date().toISOString(),
    });
    if (globalMsgs.length > 500) globalMsgs.shift();
    return save();
  }
  if (route === "GET posts") {
    const config=url.searchParams.get("type")==="config";
    return ok({items:visible.filter(p=>(p.kind==="config")===config)
      .map(({code,...p})=>({...p,author:name(p.uid),mine:p.uid===uid,
        queued:queue.some(q=>q.uid===uid && q.post===p.id)}))});
  }
  if (method === "GET" && /^post\/[^/]+$/.test(path)) {
    const pid = path.split("/")[1];
    const post = visible.find(p => p.id === pid);
    if (!post) return fail("Публикация не найдена", 404);
    return ok({ item: { ...post, author: name(post.uid) } });
  }
  if (route === "POST publish") {
    const title=clean(body.title,48), description=clean(body.description,350), kind=body.kind;
    let code=typeof body.code==="string" ? body.code.trim() : "";
    const image=body.image || "";
    if (!title || !formats.has(kind) || !code || Buffer.byteLength(code)>1048576) return fail("Укажите название и содержимое до 1 МБ");
    if (image && (typeof image !== "string" || image.length>45000 || !/^data:image\/webp;base64,UklGR[a-zA-Z0-9+/]+=*$/i.test(image)))
      return fail("Обложка должна быть в формате WebP до 32 КБ");
    if (kind==="hud") {
      try { code=widget(code); } catch { return fail("Проверьте поля HUD в JSON"); }
    }
    const size = p=>Buffer.byteLength(p.code)+p.image.length;
    const post={id:id(),uid,title,description,kind,image,code,at:Date.now()};
    if (posts.filter(p=>p.uid===uid).length>=20 || posts.reduce((n,p)=>n+size(p),size(post))>8*1024*1024)
      return fail("Лимит каталога исчерпан. Удалите старую публикацию.");
    posts.unshift(post);
    return save({id:post.id});
  }
  const post=visible.find(p=>p.id===(body.id || url.searchParams.get("id")));
  if (!post) return fail("Публикация недоступна",404);
  if (route==="GET code") return ok({kind:post.kind,code:post.code});
  if (route==="POST remove" && (post.uid===uid || user.role==="owner")) {
    state.communityPosts=posts.filter(p=>p.id!==post.id);
    state.communityQueue=queue.filter(x=>x.post!==post.id);
    return save();
  }
  if (route==="POST install") {
    if (queue.some(x=>x.uid===uid && x.post===post.id)) return ok();
    if (queue.filter(x=>x.uid===uid).length>=12) return fail("Запустите лаунчер для получения файлов");
    queue.push({id:id(),uid,post:post.id});
    return save();
  }
  return fail("Недоступно",403);
}
