import w from "../src/index.js";
import assert from "node:assert";
let calls,ai,tgOk=true,kv=new Map(),lastReq,lastTg;console.error=()=>{};
globalThis.fetch=async(u,o)=>{const b=JSON.parse(o.body);
 if(u.includes("telegram")){calls.push(u.split("/").pop()+(b.callback_query_id?":"+b.text:""));lastTg=b;return new Response("{}",{status:tgOk?200:400})}
 calls.push("AI");lastReq=b;const r=ai();return r instanceof Response?r:Response.json({stop_reason:"end_turn",content:[{type:"thinking"},{type:"text",text:JSON.stringify(r)}]})};
const env={FORWARD_TO:"INBOX",RESEND_FROM:"fwd@d.com",ANTHROPIC_BASE_URL:"https://api.anthropic.com",TG_TOKEN:"t",TG_CHAT_ID:"1",TG_WEBHOOK_SECRET:"s",
 MAIL:{put:async(k,v)=>{calls.push("KV");kv.set(k,v)},get:async k=>kv.get(k)??null},EMAIL:{send:async m=>{calls.push("SEND");env.sent=m}}};
const html=`<head><title>x</title></head><p>Hi &amp; <span>12</span><span>34</span>-56 <a class=b href="https://x.com/v?a=1&amp;b=2">Verify</a></p>`;
async function t(name,a,exp,{size}={}){calls=[];ai=a;const raw=`From: =?utf-8?B?${Buffer.from("小店").toString("base64")}?= <a@shop.com>\r\nTo: x@d.com\r\nSubject: S <b> 50%\r\nMIME-Version: 1.0\r\nContent-Type: multipart/mixed; boundary=q\r\n\r\n--q\r\nContent-Type: text/html; charset=utf-8\r\n\r\n${html}\r\n--q\r\nContent-Type: text/plain; name=a.txt\r\nContent-Disposition: attachment; filename=a.txt\r\n\r\nhey\r\n--q--\r\n`;
 await w.email({from:"b@x",to:"x@d.com",headers:new Headers,rawSize:size??raw.length,raw:new Response(raw).body,forward:async x=>calls.push("FWD")},env);
 assert.deepEqual(calls,exp,name);console.log("ok",name)}
const R=(category,code="",link_id=0)=>()=>({category,code,link_id,service:"Shop",urgent:false,summary:"五折 <3"});
await t("code",R("code","123456"),["AI","KV","sendMessage"]);console.log(lastTg.text,lastReq.messages[0].content);
await t("fake code",R("code","999999"),["AI","FWD"]);
await t("link",R("code","",1),["AI","KV","sendMessage"]);assert.equal(lastTg.reply_markup.inline_keyboard[0][0].url,"https://x.com/v?a=1&b=2");
await t("bad link",R("code","",7),["AI","FWD"]);
await t("forward",R("forward"),["AI","FWD","KV","sendMessage"]);
tgOk=false;await t("forward, tg down",R("forward"),["AI","FWD","KV","sendMessage"]);tgOk=true;
await t("api 500",()=>new Response("x",{status:500}),["AI","FWD"]);
await t("refusal",()=>Response.json({stop_reason:"refusal",content:[]}),["AI","FWD"]);
await t("big",R("digest"),["FWD"],{size:9e6});
tgOk=false;await t("tg down",R("digest"),["AI","KV","sendMessage","FWD"]);tgOk=true;
await t("digest",R("digest"),["AI","KV","sendMessage"]);
const data=lastTg.reply_markup.inline_keyboard[0][1].callback_data;assert(data.length<=64);
const press=async(d,sec="s",chat=1)=>{calls=[];const r=await w.fetch(new Request("https://w/telegram",{method:"POST",headers:{"x-telegram-bot-api-secret-token":sec},body:JSON.stringify({callback_query:{id:"q",data:d,message:{chat:{id:chat}}}})}),env);return[r.status,...calls]};
console.log(await press(data),await press("fwd:nope"),await press(data,"bad"),await press(data,"s",2));
console.log(env.sent);
