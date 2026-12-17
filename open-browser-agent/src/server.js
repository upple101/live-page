import { createServer } from "node:http";
import { randomUUID, timingSafeEqual } from "node:crypto";
import { chromium } from "playwright";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { z } from "zod";

const PORT = Number(process.env.PORT || 3000);
const API_KEY = process.env.MCP_API_KEY;
if (!API_KEY || API_KEY.length < 32) {
  console.error("Set MCP_API_KEY to a random secret of at least 32 characters.");
  process.exit(1);
}

let browser;
const sessions = new Map();
const MAX_SESSIONS = 3;
const MAX_PAGES_PER_SESSION = 5;

function authorized(req) {
  const supplied = req.headers.authorization?.replace(/^Bearer\s+/i, "") || "";
  const a = Buffer.from(supplied), b = Buffer.from(API_KEY);
  return a.length === b.length && timingSafeEqual(a, b);
}
function sessionFor(id) {
  const s = sessions.get(id);
  if (!s) throw new Error("Unknown browser session. Call browser_start first.");
  return s;
}
async function activePage(id) {
  const s = sessionFor(id);
  let p = s.context.pages().at(-1);
  if (!p) p = await s.context.newPage();
  return p;
}
function safeUrl(raw) {
  const u = new URL(raw);
  if (!["http:", "https:"].includes(u.protocol)) throw new Error("Only http and https URLs are allowed.");
  return u.href;
}
function makeMcp() {
  const mcp = new McpServer({name:"open-browser-agent",version:"0.1.0"});
  mcp.tool("browser_start", "Start an isolated temporary cloud browser session. Sign in only through the browser UI; never share passwords in chat.", {
    start_url:z.string().url().optional()
  }, async ({start_url}) => {
    if (sessions.size >= MAX_SESSIONS) throw new Error("Session limit reached. Close an existing session first.");
    const b = await getBrowser();
    const context = await b.newContext({viewport:{width:1365,height:900}, acceptDownloads:false});
    const page = await context.newPage();
    const id = randomUUID();
    sessions.set(id,{context,createdAt:Date.now()});
    if (start_url) await page.goto(safeUrl(start_url),{waitUntil:"domcontentloaded",timeout:45000});
    return {content:[{type:"text",text:JSON.stringify({session_id:id,url:page.url(),title:await page.title(),message:"Temporary browser session started."})}]};
  });
  mcp.tool("browser_open", "Navigate the active browser tab.", {
    session_id:z.string(), url:z.string().url()
  }, async ({session_id,url}) => {
    const p=await activePage(session_id);
    await p.goto(safeUrl(url),{waitUntil:"domcontentloaded",timeout:45000});
    return {content:[{type:"text",text:JSON.stringify({url:p.url(),title:await p.title(),snapshot:(await p.locator("body").innerText({timeout:10000}).catch(()=> "" )).slice(0,12000)})}]};
  });
  mcp.tool("browser_snapshot", "Read visible page text and interactive elements.", {
    session_id:z.string()
  }, async ({session_id}) => {
    const p=await activePage(session_id);
    const data=await p.evaluate(() => {
      const visible = e => !!(e.offsetWidth || e.offsetHeight || e.getClientRects().length);
      const els=[...document.querySelectorAll("a,button,input,textarea,select,[role=button],[role=link]")].filter(visible).slice(0,150);
      return {title:document.title,url:location.href,text:(document.body?.innerText||"").slice(0,14000),elements:els.map((e,i)=>({i,tag:e.tagName.toLowerCase(),role:e.getAttribute("role"),text:(e.innerText||e.getAttribute("aria-label")||e.getAttribute("placeholder")||e.value||"").trim().slice(0,180),type:e.getAttribute("type"),name:e.getAttribute("name"),href:e.href||undefined,disabled:!!e.disabled}))};
    });
    return {content:[{type:"text",text:JSON.stringify(data)}]};
  });
  mcp.tool("browser_click", "Click a visible element. Purchases, submissions, messages, and account changes require explicit user approval.", {
    session_id:z.string(), target:z.string(), by:z.enum(["text","role","css"]).default("text")
  }, async ({session_id,target,by}) => {
    const p=await activePage(session_id);
    if(by==="css") await p.locator(target).first().click({timeout:15000});
    else if(by==="role") await p.getByRole("button",{name:target,exact:true}).or(p.getByRole("link",{name:target,exact:true})).first().click({timeout:15000});
    else await p.getByText(target,{exact:true}).first().click({timeout:15000});
    await p.waitForLoadState("domcontentloaded",{timeout:10000}).catch(()=>{});
    return {content:[{type:"text",text:JSON.stringify({url:p.url(),title:await p.title(),result:"click completed"})}]};
  });
  mcp.tool("browser_fill", "Fill a form field by label, placeholder, or CSS selector.", {
    session_id:z.string(), target:z.string(), value:z.string(), by:z.enum(["label","placeholder","css"]).default("label")
  }, async ({session_id,target,value,by}) => {
    const p=await activePage(session_id);
    if(by==="css") await p.locator(target).first().fill(value,{timeout:15000});
    else if(by==="placeholder") await p.getByPlaceholder(target,{exact:true}).fill(value,{timeout:15000});
    else await p.getByLabel(target,{exact:true}).fill(value,{timeout:15000});
    return {content:[{type:"text",text:"Field filled. Use browser_snapshot to verify."}]};
  });
  mcp.tool("browser_press", "Press a keyboard key on the page or a selected field.", {
    session_id:z.string(), key:z.string(), selector:z.string().optional()
  }, async ({session_id,key,selector}) => {
    const p=await activePage(session_id);
    if(selector) await p.locator(selector).press(key,{timeout:10000});
    else await p.keyboard.press(key);
    return {content:[{type:"text",text:JSON.stringify({url:p.url(),result:"key pressed"})}]};
  });
  mcp.tool("browser_new_tab", "Open a new tab in the same temporary browser session.", {
    session_id:z.string(), url:z.string().url().optional()
  }, async ({session_id,url}) => {
    const s=sessionFor(session_id);
    if(s.context.pages().length>=MAX_PAGES_PER_SESSION) throw new Error("Tab limit reached.");
    const p=await s.context.newPage();
    if(url) await p.goto(safeUrl(url),{waitUntil:"domcontentloaded",timeout:45000});
    return {content:[{type:"text",text:JSON.stringify({url:p.url(),title:await p.title(),tabs:s.context.pages().length})}]};
  });
  mcp.tool("browser_close", "Close a temporary browser session and discard its cookies and tabs.", {
    session_id:z.string()
  }, async ({session_id}) => {
    const s=sessionFor(session_id);
    await s.context.close(); sessions.delete(session_id);
    return {content:[{type:"text",text:"Browser session closed; temporary cookies and tabs discarded."}]};
  });
  return mcp;
}
async function getBrowser() {
  if (!browser) browser = await chromium.launch({headless:true,args:["--no-sandbox","--disable-dev-shm-usage","--disable-gpu","--no-zygote","--single-process"]});
  return browser;
}

const DASHBOARD_PASSWORD = process.env.DASHBOARD_PASSWORD;
const dashboardSessions = new Map();
const loginAttempts = new Map();
const DASHBOARD_HTML = String.raw\`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Open Browser Agent</title>
<style>
:root{color-scheme:dark;--bg:#0b1020;--panel:#141c30;--line:#26334e;--muted:#9ba9c2;--text:#edf3ff;--accent:#7c9cff;--good:#62d6a5}
*{box-sizing:border-box}body{margin:0;background:radial-gradient(circle at 15% 0,#17264a 0,transparent 38%),var(--bg);color:var(--text);font:15px/1.5 system-ui,-apple-system,Segoe UI,sans-serif}
header{display:flex;align-items:center;justify-content:space-between;padding:18px max(20px,calc((100vw - 1200px)/2));border-bottom:1px solid var(--line);background:#0b1020d9;position:sticky;top:0}
.brand{font-weight:750;letter-spacing:.2px}.brand span{color:var(--accent)}main{max-width:1200px;margin:28px auto;padding:0 18px}.panel{background:var(--panel);border:1px solid var(--line);border-radius:16px;padding:20px;margin-bottom:16px;box-shadow:0 12px 35px #0002}
h1{font-size:25px;margin:0 0 8px}h2{font-size:17px;margin:0 0 14px}.muted,.hint{color:var(--muted)}.hint{font-size:13px}
input,button,textarea{font:inherit;border-radius:10px;border:1px solid var(--line);padding:11px 13px;background:#0d1528;color:var(--text)}
input{width:100%;min-width:0}button{cursor:pointer;background:#263b6d;border-color:#3b5796;font-weight:650}button.secondary{background:#172238;border-color:var(--line)}button.danger{background:#542c3a;border-color:#794152}button:disabled{opacity:.45;cursor:not-allowed}
.row{display:flex;gap:9px;align-items:center}.row>*{min-width:0}.row input{flex:1}.grid{display:grid;grid-template-columns:minmax(0,1.5fr) minmax(280px,1fr);gap:16px}.tools{display:grid;grid-template-columns:1fr 1fr;gap:9px}.tools button{width:100%}
#login{max-width:420px;margin:10vh auto}.hidden{display:none!important}#pageText{white-space:pre-wrap;overflow-wrap:anywhere;max-height:430px;overflow:auto;background:#0a1223;border:1px solid var(--line);padding:14px;border-radius:10px;font:13px/1.5 ui-monospace,monospace}
#tabs{display:flex;gap:8px;flex-wrap:wrap}.tab{font-size:13px;padding:7px 10px}.status{font-size:13px;color:var(--good)}.field{display:grid;gap:6px;margin:10px 0}.field label{font-size:13px;color:var(--muted)}
@media(max-width:760px){.grid{grid-template-columns:1fr}header{padding:14px 18px}.row.wrap{flex-wrap:wrap}}
</style></head><body>
<header><div class="brand">OPEN <span>BROWSER</span> AGENT</div><div class="row"><span id="connection" class="status">Ready</span><button id="logout" class="secondary hidden">Sign out</button></div></header>
<main>
<section id="login" class="panel"><h1>Your cloud browser</h1><p class="muted">Sign in with your private dashboard passcode to control an isolated browser running in the cloud.</p><form id="loginForm"><div class="field"><label for="pass">Dashboard passcode</label><input id="pass" type="password" autocomplete="current-password" required></div><button type="submit">Sign in</button><p id="loginError" class="hint"></p></form></section>
<section id="app" class="hidden">
<div class="panel"><div class="row wrap" style="justify-content:space-between"><div><h1>Cloud browser</h1><div class="muted">Playwright-powered · Independent of TinyFish</div></div><div class="row"><button id="start">Start browser</button><button id="close" class="danger secondary" disabled>Close session</button></div></div><p class="hint">Sessions are temporary and may be cleared when the service restarts or sleeps. Avoid sensitive accounts until persistent encrypted storage is added.</p></div>
<div class="grid"><div>
<div class="panel"><h2>Navigate</h2><div class="row"><input id="url" type="url" placeholder="https://example.com"><button id="open" disabled>Go</button></div><div id="tabs" style="margin-top:14px"></div><p id="pageMeta" class="hint">Start a browser session to begin.</p></div>
<div class="panel"><h2>Page content</h2><div class="row" style="justify-content:space-between;margin-bottom:10px"><span class="hint">Visible page text</span><button id="refresh" class="secondary" disabled>Refresh snapshot</button></div><div id="pageText">No page loaded yet.</div></div>
</div><div>
<div class="panel"><h2>Browser actions</h2><div class="field"><label for="clickTarget">Click text or CSS selector</label><input id="clickTarget" placeholder="e.g. Sign in or button.submit"></div><div class="row"><button id="clickText" disabled>Click text</button><button id="clickCss" class="secondary" disabled>Click CSS</button></div><div class="field"><label for="fillTarget">Field label, placeholder, or CSS selector</label><input id="fillTarget" placeholder="e.g. Email address"></div><div class="field"><label for="fillValue">Value to enter</label><input id="fillValue" placeholder="Text to fill"></div><div class="row"><button id="fillLabel" disabled>Fill label</button><button id="fillCss" class="secondary" disabled>Fill CSS</button></div><div class="field"><label for="key">Keyboard key</label><input id="key" placeholder="Enter, Tab, Escape…"></div><button id="press" class="secondary" disabled>Press key</button><p class="hint">Actions happen in the cloud browser. Review the page before clicking anything that submits, purchases, sends messages, or changes account settings.</p></div>
<div class="panel"><h2>Session status</h2><div id="sessionInfo" class="muted">Not connected</div></div>
</div></div>
</section></main>
<script>
const $=id=>document.getElementById(id);let active=false;
async function api(path,body){const r=await fetch('/api/'+path,{method:body===undefined?'GET':'POST',headers:body===undefined?{}:{'content-type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});let d={};try{d=await r.json()}catch{}if(!r.ok)throw new Error(d.error||('HTTP '+r.status));return d}
function setStatus(t){$('connection').textContent=t}
function enabled(v){active=v;for(const id of ['open','refresh','clickText','clickCss','fillLabel','fillCss','press','close'])$(id).disabled=!v}
function showApp(){ $('login').classList.add('hidden');$('app').classList.remove('hidden');$('logout').classList.remove('hidden')}
function showLogin(){ $('app').classList.add('hidden');$('login').classList.remove('hidden');$('logout').classList.add('hidden');enabled(false)}
async function snapshot(){const d=await api('snapshot');$('pageText').textContent=d.text||'(No visible text)';$('pageMeta').textContent=(d.title||'Untitled')+' · '+(d.url||'');$('sessionInfo').textContent='Open tabs: '+d.tabs+' · Browser session active';$('tabs').innerHTML='';(d.pages||[]).forEach((p,i)=>{const b=document.createElement('button');b.className='tab secondary';b.textContent=(i+1)+'. '+(p.title||p.url||'New tab').slice(0,26);b.onclick=async()=>{await api('tab',{index:i});await snapshot()};$('tabs').appendChild(b)});}
async function act(fn){try{setStatus('Working…');const d=await fn();if(d&&d.url)$('pageMeta').textContent=(d.title||'')+' · '+d.url;await snapshot().catch(()=>{});setStatus('Connected')}catch(e){setStatus('Error');alert(e.message)}}
$('loginForm').onsubmit=async e=>{e.preventDefault();try{await api('login',{password:$('pass').value});$('pass').value='';showApp();setStatus('Signed in');const s=await api('status');if(s.active){enabled(true);await snapshot()}else enabled(false)}catch(e){$('loginError').textContent=e.message}};
$('logout').onclick=async()=>{await api('logout',{}).catch(()=>{});showLogin();setStatus('Signed out')};
$('start').onclick=()=>act(async()=>{const d=await api('start',{});enabled(true);return d});
$('close').onclick=()=>act(async()=>{const d=await api('close',{});enabled(false);$('pageText').textContent='Session closed.';$('tabs').innerHTML='';$('sessionInfo').textContent='Not connected';return d});
$('open').onclick=()=>act(()=>api('open',{url:$('url').value}));
$('url').onkeydown=e=>{if(e.key==='Enter'&&!$('open').disabled)$('open').click()};
$('refresh').onclick=()=>act(()=>snapshot());
$('clickText').onclick=()=>act(()=>api('click',{target:$('clickTarget').value,by:'text'}));
$('clickCss').onclick=()=>act(()=>api('click',{target:$('clickTarget').value,by:'css'}));
$('fillLabel').onclick=()=>act(()=>api('fill',{target:$('fillTarget').value,value:$('fillValue').value,by:'label'}));
$('fillCss').onclick=()=>act(()=>api('fill',{target:$('fillTarget').value,value:$('fillValue').value,by:'css'}));
$('press').onclick=()=>act(()=>api('press',{key:$('key').value}));
(async()=>{try{const s=await api('status');showApp();if(s.active){enabled(true);await snapshot()}else enabled(false);setStatus('Ready')}catch{showLogin();setStatus('Sign in required')}})();
</script></body></html>\`;
function sendJson(res,status,data,extra={}){res.writeHead(status,{"content-type":"application/json; charset=utf-8","cache-control":"no-store",...extra});res.end(JSON.stringify(data));}
function readBody(req){return new Promise((resolve,reject)=>{let raw="";req.on("data",chunk=>{raw+=chunk;if(raw.length>20000){reject(new Error("Request too large"));req.destroy();}});req.on("end",()=>{try{resolve(raw?JSON.parse(raw):{});}catch{reject(new Error("Invalid JSON"));}});req.on("error",reject);});}
function cookieToken(req){const cookies=(req.headers.cookie||"").split(";").map(v=>v.trim());const entry=cookies.find(v=>v.startsWith("oba_session="));return entry?decodeURIComponent(entry.slice("oba_session=".length)):null;}
function dashboardUser(req){const token=cookieToken(req);return token?dashboardSessions.get(token):null;}
function originAllowed(req){const origin=req.headers.origin;if(!origin)return true;try{return new URL(origin).host===req.headers.host;}catch{return false;}}
async function dashboardRoute(req,res){
 const path=new URL(req.url,"http://localhost").pathname;
 if(path==="/api/login"&&req.method==="POST"){
  const ip=req.socket.remoteAddress||"unknown";const now=Date.now();const a=loginAttempts.get(ip)||{count:0,at:now};if(now-a.at>600000){a.count=0;a.at=now;}if(a.count>=10)return sendJson(res,429,{error:"Too many attempts. Wait 10 minutes."});
  const body=await readBody(req);if(!DASHBOARD_PASSWORD||body.password!==DASHBOARD_PASSWORD){a.count++;loginAttempts.set(ip,a);return sendJson(res,401,{error:"Incorrect passcode."});}
  loginAttempts.delete(ip);const token=randomUUID()+randomUUID();dashboardSessions.set(token,{browserSessionId:null,createdAt:now});return sendJson(res,200,{ok:true},{ "set-cookie":\`oba_session=\${encodeURIComponent(token)}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=28800\`});
 }
 const token=cookieToken(req);const user=dashboardUser(req);
 if(path==="/api/status"&&req.method==="GET")return sendJson(res,200,{authenticated:!!user,active:!!(user?.browserSessionId&&sessions.has(user.browserSessionId))});
 if(path==="/api/logout"&&req.method==="POST"){if(user?.browserSessionId){const s=sessions.get(user.browserSessionId);if(s)await s.context.close().catch(()=>{});sessions.delete(user.browserSessionId);}if(token)dashboardSessions.delete(token);return sendJson(res,200,{ok:true},{"set-cookie":"oba_session=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0"});}
 if(!user)return sendJson(res,401,{error:"Please sign in again."});
 if(req.method!=="POST"&&path!=="/api/snapshot")return sendJson(res,405,{error:"Method not allowed."});
 if(req.method==="POST"&&!originAllowed(req))return sendJson(res,403,{error:"Cross-origin request blocked."});
 const body=req.method==="POST"?await readBody(req):{};
 if(path==="/api/start"){
  if(user.browserSessionId){const old=sessions.get(user.browserSessionId);if(old)await old.context.close().catch(()=>{});sessions.delete(user.browserSessionId);}
  if(sessions.size>=MAX_SESSIONS)return sendJson(res,429,{error:"Cloud browser is busy. Close another session first."});
  const b=await getBrowser();const context=await b.newContext({viewport:{width:1365,height:900},acceptDownloads:false});const page=await context.newPage();const id=randomUUID();sessions.set(id,{context,createdAt:Date.now()});user.browserSessionId=id;
  return sendJson(res,200,{ok:true,url:page.url(),title:await page.title()});
 }
 if(path==="/api/close"){if(user.browserSessionId){const s=sessions.get(user.browserSessionId);if(s)await s.context.close().catch(()=>{});sessions.delete(user.browserSessionId);user.browserSessionId=null;}return sendJson(res,200,{ok:true});}
 if(!user.browserSessionId||!sessions.has(user.browserSessionId))return sendJson(res,409,{error:"Start a browser session first."});
 const id=user.browserSessionId;const session=sessionFor(id);const page=await activePage(id);
 if(path==="/api/open"){await page.goto(safeUrl(body.url),{waitUntil:"domcontentloaded",timeout:45000});return sendJson(res,200,{url:page.url(),title:await page.title()});}
 if(path==="/api/snapshot"){const pages=session.context.pages();const text=await page.locator("body").innerText({timeout:10000}).catch(()=>"");return sendJson(res,200,{url:page.url(),title:await page.title(),text:text.slice(0,18000),tabs:pages.length,pages:await Promise.all(pages.map(async p=>({url:p.url(),title:await p.title().catch(()=>"")})))});}
 if(path==="/api/tab"){const pages=session.context.pages();const p=pages[Number(body.index)];if(!p)return sendJson(res,400,{error:"Tab not found."});await p.bringToFront();return sendJson(res,200,{url:p.url(),title:await p.title()});}
 if(path==="/api/click"){if(!body.target)return sendJson(res,400,{error:"Enter text or a selector."});if(body.by==="css")await page.locator(body.target).first().click({timeout:15000});else await page.getByText(body.target,{exact:true}).first().click({timeout:15000});await page.waitForLoadState("domcontentloaded",{timeout:8000}).catch(()=>{});return sendJson(res,200,{url:page.url(),title:await page.title()});}
 if(path==="/api/fill"){if(!body.target)return sendJson(res,400,{error:"Enter a field target."});if(body.by==="css")await page.locator(body.target).first().fill(String(body.value??""),{timeout:15000});else await page.getByLabel(body.target,{exact:true}).fill(String(body.value??""),{timeout:15000});return sendJson(res,200,{url:page.url(),title:await page.title()});}
 if(path==="/api/press"){if(!body.key)return sendJson(res,400,{error:"Enter a key."});await page.keyboard.press(body.key);return sendJson(res,200,{url:page.url(),title:await page.title()});}
 if(path==="/api/new-tab"){if(session.context.pages().length>=MAX_PAGES_PER_SESSION)return sendJson(res,429,{error:"Tab limit reached."});const p=await session.context.newPage();if(body.url)await p.goto(safeUrl(body.url),{waitUntil:"domcontentloaded",timeout:45000});return sendJson(res,200,{url:p.url(),title:await p.title()});}
 return sendJson(res,404,{error:"Unknown dashboard action."});
}

const transports = new Map();
const http = createServer(async (req,res) => {
  if ((req.url === "/" || req.url === "/app") && req.method === "GET") {
    res.writeHead(200,{"content-type":"text/html; charset=utf-8","cache-control":"no-store"});
    return res.end(DASHBOARD_HTML);
  }
  if (req.url?.startsWith("/api/")) {
    try { return await dashboardRoute(req,res); }
    catch(err) { console.error("Dashboard request failed:",err.message); if(!res.headersSent)return sendJson(res,400,{error:err.message||"Request failed."}); }
  }
  if (req.url === "/health" && req.method === "GET") {
    res.writeHead(200,{"content-type":"application/json"});
    return res.end(JSON.stringify({ok:true,service:"open-browser-agent",sessions:sessions.size}));
  }
  if (req.url !== "/mcp") { res.writeHead(404); return res.end("Not found"); }
  if (!authorized(req)) { res.writeHead(401,{"www-authenticate":"Bearer"}); return res.end("Unauthorized"); }
  try {
    const requestedSessionId = req.headers["mcp-session-id"];
    let entry = requestedSessionId ? transports.get(requestedSessionId) : undefined;
    if (requestedSessionId && !entry) {
      res.writeHead(404, {"content-type":"application/json"});
      return res.end(JSON.stringify({error:"Unknown MCP session. Reconnect the client."}));
    }
    if (!entry) {
      const server = makeMcp();
      let transport;
      transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: () => randomUUID(),
        onsessioninitialized: id => transports.set(id, {transport, server})
      });
      transport.onclose = () => {
        if (transport.sessionId) transports.delete(transport.sessionId);
      };
      await server.connect(transport);
      entry = {transport, server};
    }
    await entry.transport.handleRequest(req,res);
  } catch(err) {
    console.error(err);
    if(!res.headersSent){res.writeHead(500,{"content-type":"application/json"});res.end(JSON.stringify({error:"Internal server error"}));}
  }
});
http.listen(PORT,"0.0.0.0",()=>console.log(`Open Browser Agent listening on ${PORT}`));
process.on("SIGTERM",async()=>{for(const s of sessions.values()) await s.context.close().catch(()=>{});await browser?.close().catch(()=>{});http.close(()=>process.exit(0));});
