/* Клиентская логика голосового помощника. */
(() => {
"use strict";
const $=id=>document.getElementById(id);
const STORE={name:"va_name",history:"va_history",theme:"va_theme",voice:"va_voice",api:"va_api_base"};
const state={history:[],listening:false,speaking:true,busy:false};
const systemPrompt=`Ты — русскоязычный помощник. Верни строго JSON:
{"answer":"краткий ответ","intent":"none|light_on|light_off","room":"kitchen|bedroom|living_room|unknown"}
Команды света распознавай только при явном запросе. Не утверждай, что реальное устройство включено: пока действует эмулятор.`;
function status(s){$("status").textContent=s;}
function save(){localStorage.setItem(STORE.history,JSON.stringify(state.history.slice(-60)));}
function render(){const c=$("chat");c.replaceChildren();for(const m of state.history){const e=document.createElement("div");e.className="msg "+(m.role==="user"?"user":"assistant");e.textContent=m.content;c.append(e);}c.scrollTop=c.scrollHeight;}
function add(role,content){state.history.push({role,content});save();render();}
function speak(t){if(!state.speaking||!("speechSynthesis"in window))return;speechSynthesis.cancel();const u=new SpeechSynthesisUtterance(t);u.lang="ru-RU";u.onstart=()=>status("Говорю…");u.onend=()=>status("Готов к работе");speechSynthesis.speak(u);}
function localIntent(text){const t=text.toLowerCase(),room=t.includes("кух")?"kitchen":t.includes("спаль")?"bedroom":t.includes("гостин")?"living_room":"unknown";
if(/(включи|зажги|включить).{0,30}(свет|ламп)/.test(t))return{answer:"Демонстрационная команда: включить свет.",intent:"light_on",room};
if(/(выключи|погаси|выключить).{0,30}(свет|ламп)/.test(t))return{answer:"Демонстрационная команда: выключить свет.",intent:"light_off",room};return null;}
async function askLLM(){const messages=[{role:"system",content:systemPrompt},...state.history.slice(-12).map(m=>({role:m.role,content:m.content}))];
const base=(localStorage.getItem(STORE.api)||"").replace(/\/$/,"");const r=await fetch(base+"/api/chat",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({messages})});if(!r.ok)throw Error("Сервер ИИ недоступен");const d=await r.json();
try{return JSON.parse((d.content||"").replace(/^```json/i,"").replace(/```$/,"").trim());}catch{return{answer:d.content||"Не удалось разобрать ответ.",intent:"none",room:"unknown"};}}
async function executeIntent(r){if(!["light_on","light_off"].includes(r.intent))return;const action=r.intent;const room=r.room||"unknown";$("haResult").textContent=`Эмулятор: ${action==="light_on"?"включить":"выключить"} свет; помещение: ${room}. Реальное устройство не менялось.`;}
async function handle(text){if(!text.trim()||state.busy)return;state.busy=true;$("message").value="";add("user",text);status("Думаю…");
try{let result=localIntent(text);if(!result){try{result=await askLLM();}catch{result={answer:"Не удалось подключиться к ИИ. Запустите server.js и Ollama. Базовые команды света работают локально.",intent:"none"};}}
if(!result||typeof result.answer!=="string")result={answer:"Некорректный ответ модели.",intent:"none"};await executeIntent(result);add("assistant",result.answer);speak(result.answer);
}finally{state.busy=false;if(!$("status").textContent.startsWith("Говорю"))status("Готов к работе");}}
$("sendForm").addEventListener("submit",e=>{e.preventDefault();handle($("message").value);});
$("saveName").addEventListener("click",()=>{const n=$("username").value.trim();localStorage.setItem(STORE.name,n);status(n?"Имя сохранено":"Имя очищено");});
$("apiBase").value=localStorage.getItem(STORE.api)||"";
$("saveApi").addEventListener("click",()=>{const v=$("apiBase").value.trim().replace(/\/$/,"");localStorage.setItem(STORE.api,v);status(v?"Адрес сервера сохранён":"Используется текущий сервер");});
$("clear").addEventListener("click",()=>{state.history=[];save();render();if("speechSynthesis"in window)speechSynthesis.cancel();});
$("voiceToggle").addEventListener("click",()=>{state.speaking=!state.speaking;localStorage.setItem(STORE.voice,String(state.speaking));$("voiceToggle").textContent="Озвучка: "+(state.speaking?"включена":"выключена");});
$("stopSpeech").addEventListener("click",()=>{if("speechSynthesis"in window)speechSynthesis.cancel();status("Озвучка остановлена");});
$("theme").addEventListener("click",()=>{const t=document.documentElement.dataset.theme==="light"?"dark":"light";document.documentElement.dataset.theme=t;localStorage.setItem(STORE.theme,t);});
const SR=window.SpeechRecognition||window.webkitSpeechRecognition;
if(SR){const rec=new SR();rec.lang="ru-RU";rec.interimResults=false;rec.continuous=false;
rec.onstart=()=>{state.listening=true;$("mic").classList.add("listening");status("Слушаю…");};
rec.onresult=e=>handle(e.results[0][0].transcript);rec.onerror=e=>status("Ошибка микрофона: "+e.error+". Можно написать текстом.");
rec.onend=()=>{state.listening=false;$("mic").classList.remove("listening");};
$("mic").addEventListener("click",()=>{try{state.listening?rec.stop():rec.start();}catch{status("Проверьте разрешение на микрофон.");}});
}else{$("mic").disabled=true;$("speechHint").textContent="Web Speech API не поддерживается. Используйте текст.";}
$("username").value=localStorage.getItem(STORE.name)||"";
try{state.history=JSON.parse(localStorage.getItem(STORE.history)||"[]");}catch{state.history=[];}render();
state.speaking=localStorage.getItem(STORE.voice)!=="false";$("voiceToggle").textContent="Озвучка: "+(state.speaking?"включена":"выключена");
document.documentElement.dataset.theme=localStorage.getItem(STORE.theme)||"dark";
if("serviceWorker"in navigator&&location.protocol!=="file:")navigator.serviceWorker.register("./service-worker.js").catch(console.warn);
})();