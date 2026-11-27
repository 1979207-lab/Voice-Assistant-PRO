// Локальный прокси к Ollama. Не публикуйте сервер в интернет без защиты.
const http=require("node:http"),fs=require("node:fs"),path=require("node:path"),{URL}=require("node:url");
const ROOT=__dirname,PORT=Number(process.env.PORT||8080);
const MIME={".html":"text/html; charset=utf-8",".js":"text/javascript; charset=utf-8",".css":"text/css; charset=utf-8",".json":"application/json",".webmanifest":"application/manifest+json",".svg":"image/svg+xml"};
function json(res,code,obj){const headers={"Content-Type":"application/json; charset=utf-8"};if(process.env.ALLOWED_ORIGIN)headers["Access-Control-Allow-Origin"]=process.env.ALLOWED_ORIGIN;res.writeHead(code,headers);res.end(JSON.stringify(obj));}
const server=http.createServer((req,res)=>{
const url=new URL(req.url,"http://"+(req.headers.host||"localhost"));
if(req.method==="OPTIONS"){const origin=process.env.ALLOWED_ORIGIN;if(!origin||req.headers.origin!==origin){res.writeHead(403);return res.end("Origin denied");}res.writeHead(204,{"Access-Control-Allow-Origin":origin,"Access-Control-Allow-Methods":"POST, OPTIONS","Access-Control-Allow-Headers":"Content-Type","Vary":"Origin"});return res.end();}
if(req.method==="POST"&&url.pathname==="/api/chat"){
let body="";req.on("data",c=>{body+=c;if(body.length>1e6)req.destroy();});req.on("end",async()=>{
try{const {messages}=JSON.parse(body);if(!Array.isArray(messages))return json(res,400,{error:"messages должен быть массивом"});
const r=await fetch(process.env.OLLAMA_URL||"http://127.0.0.1:11434/api/chat",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({model:process.env.OLLAMA_MODEL||"qwen2.5:3b",messages,stream:false,format:"json"})});
const d=await r.json();if(!r.ok)return json(res,502,{error:d.error||"Ошибка Ollama"});json(res,200,{content:d.message?.content||""});
}catch(e){json(res,502,{error:"Ollama недоступна. Запустите её и скачайте модель.",detail:e.message});}});return;}
if(req.method!=="GET"){res.writeHead(405);return res.end("Method Not Allowed");}
const pathname=decodeURIComponent(url.pathname==="/"?"/index.html":url.pathname),file=path.resolve(ROOT,"."+pathname);
if(!file.startsWith(ROOT+path.sep)&&file!==path.join(ROOT,"index.html")){res.writeHead(403);return res.end("Forbidden");}
fs.readFile(file,(err,data)=>{if(err){res.writeHead(404);return res.end("Not found");}res.writeHead(200,{"Content-Type":MIME[path.extname(file)]||"application/octet-stream","Cache-Control":"no-cache"});res.end(data);});
});
server.listen(PORT,"0.0.0.0",()=>console.log("Откройте http://localhost:"+PORT));