import test from "node:test";
import assert from "node:assert/strict";
import {community} from "./lib/community.mjs";

function setup() {
  const users=[{uid:1,username:"Alpha"},{uid:2,username:"Beta"}];
  const store={state:{users,cloudFriends:[]},findUserByUid:uid=>users.find(u=>u.uid===uid),save(){}};
  return (uid,route,body)=>community(store,users[uid-1],body?"POST":"GET",
    new URL("/api/community/"+route,"https://localhost"),body||{},(status,data)=>({status,...data}));
}
test("a widget is delivered only to the member requesting it", async ()=>{
  const request=setup();
  const code=JSON.stringify({label:"Ping",metric:"ping",color:"#FFEEDD",side:"left"});
  const {id}=await request(1,"publish",{title:"Test",kind:"hud",code});
  assert.ok(id);
  await request(2,"install",{id});
  await request(2,"install",{id});
  const {items}=await request(2,"inbox");
  assert.equal(items.length,1);
  assert.equal((await request(1,"inbox")).items.length,0);
  assert.deepEqual(JSON.parse(items[0].code),JSON.parse(code));
  await request(1,"ack",{job:items[0].job});
  assert.equal((await request(2,"inbox")).items.length,1);
  await request(2,"ack",{job:items[0].job});
  assert.equal((await request(2,"inbox")).items.length,0);
});
test("reject malformed widget, preserve ownership and isolate configs", async ()=>{
  const request=setup();
  assert.equal((await request(1,"publish",{title:"Test",kind:"hud",code:"{}"})).status,400);
  const {id}=await request(1,"publish",{title:"Test",kind:"config",code:"abc"});
  assert.equal((await request(2,"posts")).items.length,0);
  assert.equal((await request(2,"remove",{id})).status,403);
  assert.equal((await request(2,"posts?type=config")).items.length,1);
  assert.equal((await request(1,"remove",{id})).status,200);
});
