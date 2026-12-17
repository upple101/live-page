import express from 'express';
import { randomUUID } from 'node:crypto';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { z } from 'zod';

const app = express();
app.use(express.json({ limit: '1mb' }));
const PORT = process.env.PORT || 8080;
const MCP_KEY = process.env.OPENPILOT_MCP_KEY;
const DEVICE_KEY = process.env.OPENPILOT_DEVICE_KEY;
if (!MCP_KEY || !DEVICE_KEY) throw new Error('OPENPILOT_MCP_KEY and OPENPILOT_DEVICE_KEY must be configured');

let extensionSeenAt = null;
const pending = new Map();
const completed = new Map();
const timeoutMs = 45000;
const equal = (a,b) => typeof a === 'string' && typeof b === 'string' && a.length === b.length && Buffer.from(a).equals(Buffer.from(b));

function authMcp(req,res,next) {
  const token = req.query.token || req.headers.authorization?.replace(/^Bearer\\s+/i,'');
  if (!equal(token,MCP_KEY)) return res.status(401).json({error:'Unauthorized'});
  next();
}
function authDevice(req,res,next) {
  if (!equal(req.headers['x-openpilot-key'],DEVICE_KEY)) return res.status(401).json({error:'Unauthorized'});
  next();
}
function enqueue(action,args={}) {
  const id = randomUUID();
  return new Promise((resolve,reject) => {
    const timer = setTimeout(() => {
      pending.delete(id); completed.delete(id);
      reject(new Error('OpenPilot did not respond within 45 seconds. Check that the extension is connected.'));
    },timeoutMs);
    const task = {id,action,args,resolve,reject,timer,createdAt:Date.now()};
    pending.set(id,task); completed.set(id,task);
  });
}

app.get('/health',(_req,res) => res.json({ok:true,service:'openpilot-chatgpt-bridge',extensionConnected:!!extensionSeenAt && Date.now()-extensionSeenAt<60000}));
app.get('/api/extension/next',authDevice,(_req,res) => {
  extensionSeenAt=Date.now();
  const task=pending.values().next().value;
  if (!task) return res.status(204).end();
  pending.delete(task.id);
  res.json({id:task.id,action:task.action,args:task.args});
});
app.post('/api/extension/result',authDevice,(req,res) => {
  extensionSeenAt=Date.now();
  const {id,ok,result,error}=req.body||{};
  const task=completed.get(id);
  if (!task) return res.status(404).json({error:'Unknown or expired command'});
  clearTimeout(task.timer); completed.delete(id);
  if (ok) task.resolve(result??{ok:true}); else task.reject(new Error(error||'Browser action failed'));
  res.json({accepted:true});
});

function createMcp() {
  const server=new McpServer({name:'openpilot-browser',version:'1.0.0'});
  server.tool('browser_status','Check whether the OpenPilot Chrome extension is connected. Read-only.',{},async()=>({
    content:[{type:'text',text:JSON.stringify({connected:!!extensionSeenAt && Date.now()-extensionSeenAt<60000,lastSeen:extensionSeenAt?new Date(extensionSeenAt).toISOString():null})}]
  }));
  server.tool('browser_inspect','Read the active tab title, URL, and visible page text. Read-only.',{},async()=>{
    const result=await enqueue('inspect');
    return {content:[{type:'text',text:JSON.stringify(result)}]};
  });
  server.tool('browser_navigate','Navigate the active tab to an HTTP or HTTPS URL.',{url:z.string().url()},async({url})=>{
    const result=await enqueue('navigate',{url});
    return {content:[{type:'text',text:JSON.stringify(result)}]};
  });
  server.tool('browser_click','Click an element by CSS selector. Do not submit applications, send messages, make purchases, or trigger irreversible actions without the user approving that exact action.',{selector:z.string().min(1).max(500)},async({selector})=>{
    const result=await enqueue('click',{selector});
    return {content:[{type:'text',text:JSON.stringify(result)}]};
  });
  server.tool('browser_fill','Fill an ordinary visible input or textarea; does not submit. Never enter passwords, payment details, or security codes.',{selector:z.string().min(1).max(500),value:z.string().max(10000)},async({selector,value})=>{
    const result=await enqueue('fill',{selector,value});
    return {content:[{type:'text',text:JSON.stringify(result)}]};
  });
  return server;
}

app.post('/mcp',authMcp,async(req,res)=>{
  const server=createMcp();
  const transport=new StreamableHTTPServerTransport({sessionIdGenerator:undefined});
  res.on('close',()=>{transport.close();server.close();});
  try { await server.connect(transport); await transport.handleRequest(req,res,req.body); }
  catch(e) { if(!res.headersSent) res.status(500).json({error:String(e?.message||e)}); }
});
app.listen(PORT,'0.0.0.0',()=>console.log('OpenPilot bridge listening on '+PORT));
