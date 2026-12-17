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
  const supplied = req.headers.authorization?.replace(/^Bearer\\s+/i, "") || "";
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
const transports = new Map();
const http = createServer(async (req,res) => {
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
