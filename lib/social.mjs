import { randomUUID } from "node:crypto";

// Presence and short-lived invitations expire even without a database write.
const online = new Map(), invites = new Map(), parties = new Map();
const clean = (s,n=64) => String(s ?? "").replace(/[\x00-\x1f§]/g,"").trim().slice(0,n);
export function friends(state, a, b) {
  const na = Number(a), nb = Number(b);
  return (state.cloudFriends || []).some(f => Number(f.owner_uid) === na && Number(f.uid) === nb);
}

export function social(store, user, method, url, body, send) {
  const state = store.state, me = user.uid, now = Date.now();
  const path = url.pathname.slice(4), route = method + " " + path;
  const ok = (data={}) => send(200,{ok:true,...data});
  const fail = (message="Действие недоступно") => send(400,{ok:false,message});
  const save = () => { store.save(); return ok(); };
  const lookup = uid => store.findUserByUid(uid);
  const known = uid => friends(state,me,uid);
  const identity = uid => ({uid,nickname:lookup(uid)?.username || ""});
  function status(uid) {
    const p = online.get(uid), privacy = lookup(uid)?.cloudPrivacy || {};
    const live = !!p && now-p.time < 90000 && privacy.showOnline !== false;
    const server = live && privacy.showServer !== false ? p.server : "";
    return {...identity(uid),online:live,server,mode:live && privacy.showMode !== false ? p.mode : "",
      allow_join:!!server && p.allow_join, playing:!!server};
  }
  if (route === "POST presence") {
    online.set(me,{time:now,server:clean(body.server,255),mode:clean(body.mode),allow_join:body.allow_join===true});
    return ok();
  }
  if (route === "PATCH privacy") {
    const privacy = user.cloudPrivacy ??= {};
    for (const [k,v] of Object.entries({share_server:"showServer",share_mode:"showMode",show_online:"showOnline"}))
      if (typeof body[k] === "boolean") privacy[v]=body[k];
    return save();
  }
  const pending = state.friendRequests ??= [];
  const other = Number(body.friend_uid);
  const valid = Number.isSafeInteger(other) && other !== me && !!lookup(other);
  if (route === "GET friends") {
    const limit = Math.max(1,Math.min(100,Number(url.searchParams.get("limit"))||50));
    const cursor = Number(url.searchParams.get("cursor"))||0;
    const ids = state.cloudFriends.filter(f=>f.owner_uid===me && f.uid>cursor).map(f=>f.uid).sort((a,b)=>a-b);
    return ok({items:ids.slice(0,limit).map(status),next_cursor:ids.length>limit?String(ids[limit-1]):""});
  }
  if (route === "GET friends/requests") return ok({items:pending.filter(r=>r.to===me).map(r=>identity(r.from))});
  const pair = (a,b) => (a===me && b===other)||(a===other && b===me);
  if (route === "POST friends/request") {
    if (!valid || known(other) || pending.some(r=>pair(r.from,r.to))) return fail("Проверьте UID и список заявок");
    pending.push({from:me,to:other});
    return save();
  }
  if (route === "POST friends/accept" || route === "POST friends/remove") {
    if (!valid) return fail();
    if (path.endsWith("accept")) {
      if (!pending.some(r=>r.from===other && r.to===me)) return fail();
      state.cloudFriends.push({owner_uid:me,uid:other},{owner_uid:other,uid:me});
    } else state.cloudFriends=state.cloudFriends.filter(f=>!pair(f.owner_uid,f.uid));
    state.friendRequests=pending.filter(r=>!pair(r.from,r.to));
    return save();
  }
  const messages = state.cloudMessages ??= [];
  if (route === "GET messages/global") {
    const globalMsgs = state.cloudGlobalMessages ??= [];
    if (!globalMsgs.length && Array.isArray(state.communityChat) && state.communityChat.length) {
      const migrated = state.communityChat.slice(-80).map((m, idx) => ({
        id: idx + 1,
        sender: m.uid,
        sender_uid: m.uid,
        nickname: store.findUserByUid(m.uid)?.username || "Игрок",
        body: m.text,
        created_at: new Date(m.at || Date.now()).toISOString(),
      }));
      return ok({ items: migrated });
    }
    return ok({ items: globalMsgs.slice(-80) });
  }
  if (route === "POST messages/global") {
    const globalMsgs = state.cloudGlobalMessages ??= [];
    const text = clean(body.body, 500);
    if (!text) return fail("Пустое сообщение");
    state.messageId = (state.messageId || 0) + 1;
    const entry = {
      id: state.messageId,
      sender: me,
      sender_uid: me,
      nickname: user.username,
      body: text,
      created_at: new Date().toISOString(),
    };
    globalMsgs.push(entry);
    if (globalMsgs.length > 500) globalMsgs.shift();
    const chat = state.communityChat ??= [];
    chat.push({ id: String(entry.id), uid: me, text, at: Date.now() });
    state.communityChat = chat.slice(-100);
    return save();
  }
  if (route === "GET messages/conversations") {
    const peerIds = new Set(
      (state.cloudFriends || [])
        .filter(f => Number(f.owner_uid) === me)
        .map(f => Number(f.uid))
    );
    for (const m of messages) {
      if (Number(m.sender) === me && m.to) peerIds.add(Number(m.to));
      if (Number(m.to) === me && m.sender) peerIds.add(Number(m.sender));
    }
    const items = [...peerIds]
      .filter(id => id !== me && !!lookup(id))
      .map(id => ({ id, kind: "dm", name: lookup(id)?.username || `UID #${id}` }));
    return ok({ items });
  }
  if (route === "GET messages/inbox") {
    const after = url.searchParams.get("after");
    const items = after ? messages.filter(m=>m.to===me && m.id>Number(after) && (known(m.sender) || friends(state, m.sender, me))).slice(0,50) : [];
    return ok({items,cursor:String(items.at(-1)?.id ?? state.messageId ?? 0)});
  }
  if (/^messages\/\d+$/.test(path)) {
    const to=Number(path.split("/")[1]);
    if (!known(to) && !friends(state, to, me)) return fail("Сначала добавьте игрока в друзья");
    if (method==="GET") return ok({items:messages.filter(m=>(m.sender===me && m.to===to)||(m.sender===to && m.to===me)).slice(-50)});
    const text=clean(body.body,512);
    if (!text || method!=="POST") return fail();
    state.messageId=(state.messageId||0)+1;
    messages.push({id:state.messageId,to,sender:me,sender_uid:me,nickname:user.username,body:text});
    if (messages.length>2000) messages.shift();
    return save();
  }
  for (const [id,i] of invites) if (now>i.until) invites.delete(id);
  const party = parties.get(me);
  const incoming = kind => [...invites.values()].filter(i=>i.kind===kind && i.to===me && known(i.sender));
  if (route==="GET game/invites") return ok({items:incoming("game")});
  if (route==="GET party") return ok({party:party?{name:party.name,leader_uid:party.leader,members:[...party.members].map(identity)}:null,
    invitations:incoming("party"),markers:party?.markers.filter(m=>m.until>now) || []});
  if (route==="POST party/create") {
    if (party) return fail();
    parties.set(me,{leader:me,name:clean(body.name,32)||user.username,members:new Set([me]),markers:[],id:randomUUID()});
    return ok();
  }
  if (route==="POST party/invite" || route==="POST friends/invite") {
    const kind=path.startsWith("party")?"party":"game";
    if (!valid || !known(other)) return fail();
    if (kind==="party" ? party?.leader!==me || parties.has(other) : !status(me).allow_join) return fail();
    const id=randomUUID();
    for (const [key,i] of invites) if(i.sender===me && i.to===other && i.kind===kind) invites.delete(key);
    invites.set(id,{id,kind,to:other,sender:me,nickname:user.username,name:party?.name,partyId:party?.id,until:now+120000});
    return ok();
  }
  if (route==="POST party/invite/respond" || route==="POST game/invites/respond") {
    const i=invites.get(body.invite_id);
    if (!i || i.to!==me || !known(i.sender) || !path.startsWith(i.kind+"/")) return fail();
    invites.delete(i.id);
    if (body.accept!==true) return ok();
    if (i.kind==="game") return status(i.sender).allow_join ? ok({server:status(i.sender).server}) : fail();
    const group=parties.get(i.sender);
    if (party || !group || group.id!==i.partyId || group.members.size>=16) return fail();
    group.members.add(me); parties.set(me,group); return ok();
  }
  if (party && (route==="POST party/kick" || route==="POST party/leave")) {
    const uid=path.endsWith("leave")?me:other;
    if (uid!==me && (party.leader!==me || !party.members.has(uid))) return fail();
    party.members.delete(uid); parties.delete(uid);
    if (party.leader===uid) party.leader=party.members.values().next().value;
    return ok();
  }
  if (party && route==="POST party/markers") {
    const {x,y,z}=body,server=status(me).server;
    if (!server || ![x,y,z].every(Number.isSafeInteger)) return fail();
    party.markers.push({id:randomUUID(),server,x,y,z,dimension:clean(body.dimension),name:clean(body.name),until:now+60000});
    party.markers=party.markers.slice(-32);
    return ok();
  }
  return send(404,{ok:false,message:"Неизвестный метод облака"});
}
