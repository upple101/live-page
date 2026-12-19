// First-party usage counts only. No inputs, IP fields, full URLs, or cookies are sent.
(() => {
  const ENDPOINT = 'https://tool-usage-collector.brawnyloon4097.chatgpt.site/api/collect';
  const noTrack = navigator.globalPrivacyControl === true || navigator.doNotTrack === '1' || window.doNotTrack === '1' || navigator.msDoNotTrack === '1';
  const q = new URLSearchParams(location.search);
  if (noTrack || q.get('analytics') === 'off' || location.hostname!=='opssignal-web-production.up.railway.app' || !crypto.getRandomValues) return;
  const test = q.get('analytics_test') === '1';
  const day = new Date().toISOString().slice(0,10);
  let session, source;
  function referral() {
    if (test) return 'test';
    const utm=(q.get('utm_source')||'').toLowerCase();
    if (['youtube','tiktok'].includes(utm)) return utm;
    if (!document.referrer) return 'direct';
    try {
      const h=new URL(document.referrer).hostname.toLowerCase();
      if (h==='youtu.be'||h==='youtube.com'||h.endsWith('.youtube.com'))return 'youtube';
      if(h==='tiktok.com'||h.endsWith('.tiktok.com'))return 'tiktok';
      return h===location.hostname?'direct':'other';
    }catch{return 'direct'}
  }
  const key='anonymous_usage_session_v1'+(test?'_test':'');
  try{const old=JSON.parse(sessionStorage.getItem(key)||'null');if(old?.day===day&&/^[a-f0-9]{32}$/.test(old.sid)){session=old.sid;source=old.source;}}catch{}
  if(!session){session=Array.from(crypto.getRandomValues(new Uint8Array(16)),v=>v.toString(16).padStart(2,'0')).join('');source=referral();try{sessionStorage.setItem(key,JSON.stringify({day,sid:session,source}));}catch{}}
  const sent=new Set();
  function track(kind){
    if(!['visit','use','complete'].includes(kind)||sent.has(kind))return;
    sent.add(kind);
    fetch(ENDPOINT,{method:'POST',mode:'cors',credentials:'omit',headers:{'Content-Type':'text/plain'},body:JSON.stringify({sid:session,kind,source}),keepalive:true,referrerPolicy:'no-referrer'}).then(r=>{if(!r.ok)sent.delete(kind)}).catch(()=>sent.delete(kind));
  }
  window.toolAnalytics=Object.freeze({track});
  // Count only when the page becomes visible, not a background prefetch.
  if(document.visibilityState==='visible')track('visit');
  else document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible')track('visit')});
})();

const KEY = "opssignal.v1";
const seed = [
  {id:"s1",title:"Client details are being entered in two places",detail:"The intake form and project tracker ask for the same information. The second entry is easy to miss.",category:"Rework",hours:1.5,status:"open",date:"Today"},
  {id:"s2",title:"Handoffs arrive without the latest decision",detail:"People spend time searching chat threads to understand what was agreed before they can continue.",category:"Handoff gap",hours:1,status:"open",date:"Today"},
  {id:"s3",title:"Weekly report needs a manual data tidy-up",detail:"Three exports need column names and date formats corrected before the report can be shared.",category:"Manual workaround",hours:0.75,status:"watching",date:"Yesterday"},
  {id:"s4",title:"Approval sits in one person's inbox",detail:"A small purchase request waits until someone remembers to follow up directly.",category:"Waiting / blocker",hours:0.5,status:"open",date:"Yesterday"},
  {id:"s5",title:"New starter asks the same setup questions",detail:"The answer exists in scattered messages, but there is no single reliable checklist.",category:"Knowledge gap",hours:0.5,status:"open",date:"Mon"},
  {id:"s6",title:"Meeting notes are rewritten for the project board",detail:"Action items are copied from notes into a second system after every planning call.",category:"Rework",hours:0.25,status:"watching",date:"Mon"},
  {id:"s7",title:"Old duplicate task was removed",detail:"A quick review of the weekly board caught and closed a duplicate request.",category:"Rework",hours:0.0,status:"resolved",date:"Fri"},
  {id:"s8",title:"Shared folder permissions are now standardised",detail:"A simple access checklist removed repeated permission requests for the team.",category:"Handoff gap",hours:0.0,status:"resolved",date:"Thu"}
];
const $ = id => document.getElementById(id);
const categories = ["Rework","Handoff gap","Manual workaround","Waiting / blocker","Knowledge gap"];
const statusNames = {open:"Open",watching:"Watching",resolved:"Resolved"};
const markers = {"Rework":"↻","Handoff gap":"⇄","Manual workaround":"⌁","Waiting / blocker":"◷","Knowledge gap":"◇"};
let mode="loading", currentUser=null, signals=[], registerMode=true, databaseConfigured=false, toastTimer, previousFocus;
const esc = v => String(v == null ? "" : v).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const number = v => Math.max(0,Number(v)||0);
const hrs = v => String(Math.round(number(v)*100)/100);
function demoLoad(){try{const data=JSON.parse(localStorage.getItem(KEY));return Array.isArray(data)?data:seed.map(s=>({...s}));}catch(e){return seed.map(s=>({...s}));}}
function demoSave(){try{localStorage.setItem(KEY,JSON.stringify(signals));return true;}catch(e){notify("Browser storage unavailable. Changes may not survive closing the app.");return false;}}
function notify(message){clearTimeout(toastTimer);$("toast").textContent=message;$("toast").classList.add("show");toastTimer=setTimeout(()=>$("toast").classList.remove("show"),4200);}
async function api(path, method="GET", body){
  const opts={method,credentials:"same-origin",cache:"no-store",headers:{"Accept":"application/json"}};
  if(body!==undefined){opts.headers["Content-Type"]="application/json";opts.body=JSON.stringify(body);}
  const res=await fetch(path,opts);let data={};
  try{data=await res.json();}catch(e){}
  if(!res.ok){const err=new Error(data.error||"Could not connect. Please try again.");err.status=res.status;throw err;}
  return data;
}
function authMode(isRegister){
  registerMode=isRegister;
  $("nameField").hidden=!isRegister;
  $("authName").required=isRegister;
  $("authPassword").minLength=isRegister?10:1;
  $("authPassword").autocomplete=isRegister?"new-password":"current-password";
  $("authPassword").placeholder=isRegister?"At least 10 characters":"Your password";
  $("authTitle").textContent=isRegister?"Create your free workspace.":"Welcome back.";
  $("authDescription").textContent=isRegister?"Start capturing the friction in your day.":"Sign in to your private workspace.";
  $("authSubmit").textContent=isRegister?"Create account →":"Sign in →";
  $("authToggle").textContent=isRegister?"Already have an account? Sign in":"New to OpsSignal? Create an account";
  $("authError").textContent=databaseConfigured?"":"Online accounts are temporarily unavailable. You can still explore the demo.";
  $("authSubmit").disabled=!databaseConfigured;
}
function screen(id){["loadingScreen","welcome","workspace","connectionScreen"].forEach(k=>$(k).hidden=k!==id);}
function welcome(isRegister=true){mode="welcome";currentUser=null;signals=[];$("authForm").reset();authMode(isRegister);screen("welcome");window.scrollTo(0,0);}
function connectionError(){mode="loading";signals=[];currentUser=null;screen("connectionScreen");}
function workspace(){
  window.toolAnalytics?.track('use');
  const name=currentUser?currentUser.displayName:"Demo workspace";
  const initial=(name||"O").trim().charAt(0).toUpperCase()||"O";
  $("workspaceName").textContent=name;
  $("workspaceAvatar").textContent=initial;
  $("profileAvatar").textContent=initial;
  $("profileName").textContent=name;
  $("profileDetail").textContent=currentUser?currentUser.email:"Local demo";
  $("workspaceMode").textContent=mode==="remote"?"Private workspace":"Sample workspace";
  $("workspaceGreeting").textContent=mode==="remote"?"WELCOME, "+name:"DEMO WORKSPACE";
  $("demoNotice").hidden=mode!=="demo";
  $("footerStorage").textContent=mode==="remote"?"Private · synced to your account":"Demo · stored on this device";
  $("accountAction").textContent=mode==="remote"?"Sign out":"Exit demo";
  $("savedLabel").textContent=mode==="remote"?"● Account synced":"● Local demo";
  $("searchInput").value="";$("filterSelect").value="all";$("categoryFilter").value="all";$("sortSelect").value="recent";
  render();screen("workspace");window.scrollTo(0,0);
}
const upgradeRequested=()=>new URLSearchParams(location.search).get("upgrade")==="1";
async function maybeCheckout(){
  if(!upgradeRequested())return;
  history.replaceState(null,"",location.pathname+location.hash);
  try{const data=await api("/api/billing/checkout","POST",{});if(data.url)location.assign(data.url);else throw new Error("Checkout unavailable.");}
  catch(e){notify(e.message);}
}
async function loadRemote(user){
  const data=await api("/api/signals");
  currentUser=user;signals=Array.isArray(data.signals)?data.signals:[];mode="remote";
  workspace();await maybeCheckout();
}
async function boot(){
  screen("loadingScreen");
  try{
    const status=await api("/api/status");databaseConfigured=!!status.databaseConfigured;
    if(!databaseConfigured){welcome();return;}
    let data;
    try{data=await api("/api/auth/me");}
    catch(e){if(e.status===401){welcome(!upgradeRequested());return;}throw e;}
    await loadRemote(data.user);
  }catch(e){connectionError();}
}
function render(){
  const query=$("searchInput").value.trim().toLowerCase(), status=$("filterSelect").value, category=$("categoryFilter").value, sort=$("sortSelect").value;
  const active=signals.filter(s=>s.status!=="resolved");
  const open=signals.filter(s=>s.status==="open").length;
  const counts=categories.map(name=>({name,count:active.filter(s=>s.category===name).length,hours:active.filter(s=>s.category===name).reduce((sum,s)=>sum+number(s.hours),0)}));
  const total=active.reduce((sum,s)=>sum+number(s.hours),0);
  $("openMetric").textContent=open;$("navCount").textContent=active.length;$("hoursMetric").textContent=hrs(total);
  $("recurringMetric").textContent=counts.filter(c=>c.count>1).length;
  $("resolvedMetric").textContent=signals.filter(s=>s.status==="resolved").length;
  const visible=signals.filter(s=>(status==="all"||status===s.status)&&(category==="all"||category===s.category)&&[s.title,s.detail,s.category].join(" ").toLowerCase().includes(query));
  if(sort==="impact")visible.sort((a,b)=>number(b.hours)-number(a.hours));
  if(sort==="title")visible.sort((a,b)=>String(a.title).localeCompare(String(b.title)));
  $("listSummary").textContent=visible.length+" of "+signals.length+" signal"+(signals.length===1?"":"s");
  $("signalList").innerHTML=visible.length?visible.map(s=>'<article class="signal-row"><div class="signal-main"><div class="signal-marker" aria-hidden="true">'+esc(markers[s.category]||"◇")+'</div><div class="signal-copy"><div class="signal-title">'+esc(s.title)+'</div><p class="signal-detail">'+esc(s.detail)+'</p><div class="signal-meta"><span class="tag">'+esc(s.category)+'</span><span class="signal-date">'+esc(s.date)+'</span></div></div></div><div class="signal-right"><div class="impact"><b>'+hrs(s.hours)+' h</b><small>per week</small></div><select class="signal-status" data-id="'+esc(s.id)+'" aria-label="Status for '+esc(s.title)+'">'+Object.keys(statusNames).map(k=>'<option value="'+k+'"'+(s.status===k?' selected':'')+'>'+statusNames[k]+'</option>').join("")+'</select></div></article>').join(""):signals.length?'<div class="empty-state"><strong>No matching signals</strong>Try a different search or filter. <button type="button" class="text-button" data-clear>Clear filters</button></div>':'<div class="empty-state"><strong>Capture your first signal</strong>Start with something that wasted your time this week.<br><button class="primary-button" type="button" data-capture>＋ Capture a signal</button></div>';
  const ranked=counts.filter(c=>c.count).sort((a,b)=>b.hours-a.hours||b.count-a.count);
  const max=Math.max(1,...ranked.map(c=>c.hours));
  $("patternList").innerHTML=ranked.length?ranked.map(c=>'<div class="pattern-row"><div class="pattern-label"><b>'+esc(c.name)+'</b><span>'+hrs(c.hours)+' h · '+c.count+' signal'+(c.count===1?'':'s')+'</span></div><div class="pattern-track"><div class="pattern-fill" style="width:'+Math.round(c.hours/max*100)+'%"></div></div></div>').join(""):'<p class="signal-detail">No active friction yet. Capture a signal to see where time goes.</p>';
  $("recommendation").textContent=ranked.length&&ranked[0].hours>0?"Start with "+ranked[0].name+". It has the highest estimated weekly time cost in your active signals.":ranked.length?"Estimate weekly time impact to prioritize your signals.":"Resolved signals will remain in your history.";
  $("exportBtn").disabled=!signals.length;
}
function openCapture(){previousFocus=document.activeElement;$("signalForm").reset();$("modalBackdrop").hidden=false;$("signalTitle").focus();}
function closeCapture(){$("modalBackdrop").hidden=true;if(previousFocus)previousFocus.focus();}
$("authToggle").addEventListener("click",()=>authMode(!registerMode));
$("authForm").addEventListener("submit",async e=>{
  e.preventDefault();if(!databaseConfigured)return;
  $("authError").textContent="";$("authSubmit").disabled=true;
  const payload={email:$("authEmail").value.trim(),password:$("authPassword").value};
  if(registerMode)payload.displayName=$("authName").value.trim();
  try{const data=await api("/api/auth/"+(registerMode?"register":"login"),"POST",payload);$("authPassword").value="";await loadRemote(data.user);}
  catch(err){$("authError").textContent=err.message;}
  finally{$("authSubmit").disabled=!databaseConfigured;}
});
$("tryDemo").addEventListener("click",()=>{mode="demo";signals=demoLoad();currentUser=null;workspace();});
$("accountAction").addEventListener("click",async()=>{
  if(mode==="demo"){welcome();return;}
  $("accountAction").disabled=true;
  try{await api("/api/auth/logout","POST",{});welcome(false);}
  catch(e){if(e.status===401)welcome(false);else notify(e.message);}
  finally{$("accountAction").disabled=false;}
});
$("demoAccount").addEventListener("click",()=>welcome());
$("retryConnection").addEventListener("click",boot);
["searchInput","filterSelect","categoryFilter","sortSelect"].forEach(id=>$(id).addEventListener(id==="searchInput"?"input":"change",render));
$("signalList").addEventListener("click",e=>{
  if(e.target.closest("[data-capture]"))openCapture();
  if(e.target.closest("[data-clear]")){$("searchInput").value="";$("filterSelect").value="all";$("categoryFilter").value="all";render();}
});
$("signalList").addEventListener("change",async e=>{
  const input=e.target;if(!input.matches(".signal-status")||!(input.value in statusNames))return;
  const item=signals.find(s=>String(s.id)===input.dataset.id);if(!item)return;
  const next=input.value;input.disabled=true;
  try{
    if(mode==="remote"){const data=await api("/api/signals/"+encodeURIComponent(item.id),"PATCH",{status:next});Object.assign(item,data.signal);}
    else{item.status=next;demoSave();}
    render();notify("Signal updated.");
  }catch(err){input.value=item.status;input.disabled=false;notify(err.message);}
});
["openModal","mobileCapture","promptCapture"].forEach(id=>$(id).addEventListener("click",openCapture));
["closeModal","cancelModal"].forEach(id=>$(id).addEventListener("click",closeCapture));
$("modalBackdrop").addEventListener("click",e=>{if(e.target===$("modalBackdrop"))closeCapture();});
document.addEventListener("keydown",e=>{if(e.key==="Escape"&&!$("modalBackdrop").hidden)closeCapture();});
$("signalForm").addEventListener("submit",async e=>{
  e.preventDefault();
  const item={title:$("signalTitle").value.trim(),detail:$("signalDetail").value.trim(),category:$("signalCategory").value,hours:Number($("signalHours").value)};
  if(!item.title||!Number.isFinite(item.hours)||item.hours<0||item.hours>100){notify("Enter a title and a valid weekly estimate.");return;}
  $("submitSignal").disabled=true;
  try{
    if(mode==="remote"){const data=await api("/api/signals","POST",item);signals.unshift(data.signal);}
    else{signals.unshift({...item,id:"demo-"+Date.now()+"-"+Math.random().toString(36).slice(2),status:"open",date:"Today"});demoSave();}
    $("searchInput").value="";$("filterSelect").value="all";$("categoryFilter").value="all";$("sortSelect").value="recent";
    render();closeCapture();window.toolAnalytics?.track("complete");notify("Signal captured.");
  }catch(err){notify(err.message);}
  finally{$("submitSignal").disabled=false;}
});
$("exportBtn").addEventListener("click",()=>{
  const cell=v=>{let str=String(v==null?"":v);if(/^[\s]*[=+\-@]/.test(str))str="'"+str;return '"'+str.replace(/"/g,'""')+'"';};
  const rows=[["Title","Context","Category","Hours per week","Status","Created"],...signals.map(s=>[s.title,s.detail,s.category,s.hours,statusNames[s.status]||s.status,s.date])];
  const url=URL.createObjectURL(new Blob([rows.map(r=>r.map(cell).join(",")).join("\r\n")],{type:"text/csv;charset=utf-8"}));
  const a=document.createElement("a");a.href=url;a.download="opssignal-signals.csv";document.body.appendChild(a);a.click();window.toolAnalytics?.track("complete");a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
});
document.querySelectorAll('.nav-item,.mobile-nav a').forEach(a=>a.addEventListener("click",()=>{
  const href=a.getAttribute("href");
  document.querySelectorAll('.nav-item,.mobile-nav a').forEach(el=>el.classList.toggle("active",el.getAttribute("href")===href));
}));
window.addEventListener("offline",()=>{if(mode==="remote"){$("savedLabel").textContent="● Offline";notify("You're offline. Connect to save updates.");}});
window.addEventListener("online",()=>{if(mode==="remote")$("savedLabel").textContent="● Connected";});
document.querySelector(".auth-foot")?.append(document.createTextNode(" Anonymous usage counts only; account and signal contents are not sent to analytics. Do Not Track and Global Privacy Control are respected."));
const usageNotice=document.createElement("span");usageNotice.textContent="Anonymous usage counts only";document.querySelector("#workspace footer")?.append(usageNotice);
boot();
