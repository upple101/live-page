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
let signals = load();
let remoteMode = false;
let currentUser = null;
function load(){try{const value=JSON.parse(localStorage.getItem(KEY));return Array.isArray(value)?value:seed.slice()}catch{return seed.slice()}}
function save(){if(!remoteMode)localStorage.setItem(KEY,JSON.stringify(signals));render()}
function esc(value){return String(value).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]))}
function render(){
  const q=document.getElementById("searchInput").value.trim().toLowerCase();
  const filter=document.getElementById("filterSelect").value;
  const visible=signals.filter(s=>(filter==="all"||s.status===filter)&&[s.title,s.detail,s.category].join(" ").toLowerCase().includes(q));
  document.getElementById("signalList").innerHTML=visible.length?visible.map(s=>`<article class="signal-row"><div class="signal-main"><div class="signal-marker">${s.category==="Rework"?"↻":s.category==="Handoff gap"?"⇄":s.category==="Manual workaround"?"⌁":s.category==="Waiting / blocker"?"◷":"◇"}</div><div class="signal-copy"><div class="signal-title">${esc(s.title)}</div><p class="signal-detail">${esc(s.detail||"No additional context added.")}</p><div class="signal-meta"><span class="tag">${esc(s.category)}</span><span class="signal-date">${esc(s.date)}</span></div></div></div><div class="signal-right"><div class="impact"><b>${Number(s.hours).toFixed(2).replace(/0+$/,"").replace(/\.$/,"")||"0"} hrs</b><small>per week</small></div><span class="state-pill state-${s.status}">${s.status[0].toUpperCase()+s.status.slice(1)}</span>${s.status!=="resolved"?`<button class="resolve-button" data-resolve="${s.id}">Resolve</button>`:""}</div></article>`).join(""):'<div class="empty-state">No signals match this view. Try another filter or capture a new signal.</div>';
  const open=signals.filter(s=>s.status==="open").length;
  const resolved=signals.filter(s=>s.status==="resolved").length;
  const active=signals.filter(s=>s.status!=="resolved");
  const repeated=signals.filter(s=>signals.filter(t=>t.category===s.category).length>1&&s.status!=="resolved");
  document.getElementById("openMetric").textContent=String(open).padStart(2,"0");
  document.getElementById("resolvedMetric").textContent=String(resolved).padStart(2,"0");
  document.getElementById("recurringMetric").textContent=String(new Set(repeated.map(s=>s.category)).size).padStart(2,"0");
  document.getElementById("hoursMetric").textContent=active.reduce((sum,s)=>sum+Number(s.hours||0),0).toFixed(2).replace(/0+$/,"").replace(/\.$/,"");
  document.getElementById("navCount").textContent=signals.length;
}
const backdrop=document.getElementById("modalBackdrop");
function openModal(){backdrop.hidden=false;document.getElementById("signalTitle").focus()}
function closeModal(){backdrop.hidden=true;document.getElementById("signalForm").reset()}
document.getElementById("openModal").addEventListener("click",openModal);
document.getElementById("promptCapture").addEventListener("click",()=>{openModal();document.getElementById("signalCategory").value="Rework";document.getElementById("signalTitle").value="A task had to be repeated"});
document.getElementById("closeModal").addEventListener("click",closeModal);
document.getElementById("cancelModal").addEventListener("click",closeModal);
backdrop.addEventListener("click",e=>{if(e.target===backdrop)closeModal()});
document.addEventListener("keydown",e=>{if(e.key==="Escape"&&!backdrop.hidden)closeModal()});
document.getElementById("signalForm").addEventListener("submit",async e=>{
  e.preventDefault();
  const title=document.getElementById("signalTitle").value.trim();
  if(!title)return;
  const item={title,detail:document.getElementById("signalDetail").value.trim(),category:document.getElementById("signalCategory").value,hours:Math.max(0,Math.min(100,Number(document.getElementById("signalHours").value)||0))};
  try{
    if(remoteMode){const data=await apiRequest("/api/signals",{method:"POST",body:JSON.stringify(item)});signals.unshift(data.signal)}
    else signals.unshift({id:crypto.randomUUID?crypto.randomUUID():String(Date.now()),...item,status:"open",date:"Just now"});
    save();closeModal();showToast("Signal captured. The small stuff is visible now.");
  }catch(error){showToast(error.message||"Could not save this signal.")}
});
document.getElementById("signalList").addEventListener("click",async e=>{
  const button=e.target.closest("[data-resolve]");if(!button)return;
  const signal=signals.find(s=>s.id===button.dataset.resolve);if(!signal)return;
  try{
    if(remoteMode){const data=await apiRequest("/api/signals/"+encodeURIComponent(signal.id),{method:"PATCH",body:JSON.stringify({status:"resolved"})});Object.assign(signal,data.signal)}
    else signal.status="resolved";
    save();showToast("Signal resolved. Nice progress.");
  }catch(error){showToast(error.message||"Could not update this signal.")}
});
document.getElementById("searchInput").addEventListener("input",render);
document.getElementById("filterSelect").addEventListener("change",render);
document.getElementById("exportBtn").addEventListener("click",()=>{
  const rows=[["Signal","Context","Category","Hours per week","Status","Date"],...signals.map(s=>[s.title,s.detail,s.category,s.hours,s.status,s.date])];
  const csv=rows.map(row=>row.map(v=>'"'+String(v??"").replace(/"/g,'""')+'"').join(",")).join("\r\n");
  const blob=new Blob([csv],{type:"text/csv;charset=utf-8"});const url=URL.createObjectURL(blob);const a=document.createElement("a");a.href=url;a.download="opssignal-export.csv";a.click();URL.revokeObjectURL(url);showToast("Your signal board was exported.");
});
let toastTimer;function showToast(message){const el=document.getElementById("toast");el.textContent=message;el.classList.add("show");clearTimeout(toastTimer);toastTimer=setTimeout(()=>el.classList.remove("show"),2600)}
async function apiRequest(url,options={}){
  const response=await fetch(url,{...options,headers:{"Content-Type":"application/json",...(options.headers||{})},credentials:"same-origin"});
  const data=await response.json().catch(()=>({}));
  if(!response.ok)throw new Error(data.error||"Request failed.");
  return data;
}
function showAuth(){
  const gate=document.createElement("div");gate.className="auth-gate";gate.id="authGate";
  gate.innerHTML=`<section class="auth-card"><div class="auth-brand"><span class="brand-mark"><i></i><i></i><i></i></span>opssignal</div><div class="section-kicker">YOUR OPERATIONAL WORKSPACE</div><h1 id="authTitle">Welcome back.</h1><p id="authDescription">Sign in to access your signal board.</p><form id="authForm"><div id="nameField" hidden><label for="authName">Your name</label><input id="authName" maxlength="80" autocomplete="name" placeholder="Your name"></div><label for="authEmail">Email address</label><input id="authEmail" type="email" autocomplete="email" required placeholder="you@company.com"><label for="authPassword">Password</label><input id="authPassword" type="password" minlength="10" maxlength="128" autocomplete="current-password" required placeholder="At least 10 characters"><button class="primary-button auth-submit" id="authSubmit">Sign in <span>→</span></button><p class="auth-error" id="authError" role="alert"></p></form><button class="auth-toggle" id="authToggle">New to OpsSignal? Create an account</button><p class="auth-foot">Your workspace is private to your account.</p></section>`;
  document.body.appendChild(gate);
  let registering=false;
  const form=gate.querySelector("#authForm");
  const toggle=gate.querySelector("#authToggle");
  const nameField=gate.querySelector("#nameField");
  const password=gate.querySelector("#authPassword");
  function mode(){
    nameField.hidden=!registering;
    gate.querySelector("#authTitle").textContent=registering?"Create your workspace.":"Welcome back.";
    gate.querySelector("#authDescription").textContent=registering?"Start making the invisible work visible.":"Sign in to access your signal board.";
    gate.querySelector("#authSubmit").innerHTML=registering?'Create account <span>→</span>':'Sign in <span>→</span>';
    gate.querySelector("#authPassword").autocomplete=registering?"new-password":"current-password";
    toggle.textContent=registering?"Already have an account? Sign in":"New to OpsSignal? Create an account";
    gate.querySelector("#authError").textContent="";
  }
  toggle.addEventListener("click",()=>{registering=!registering;mode()});
  form.addEventListener("submit",async e=>{
    e.preventDefault();
    const submit=gate.querySelector("#authSubmit");
    submit.disabled=true;submit.textContent=registering?"Creating account…":"Signing in…";
    gate.querySelector("#authError").textContent="";
    try{
      const payload={email:gate.querySelector("#authEmail").value.trim(),password:password.value};
      if(registering)payload.displayName=gate.querySelector("#authName").value.trim();
      const data=await apiRequest(registering?"/api/auth/register":"/api/auth/login",{method:"POST",body:JSON.stringify(payload)});
      currentUser=data.user;
      await loadRemoteSignals();
      gate.remove();
      showAccount();
      await maybeStartCheckout();
    }catch(error){gate.querySelector("#authError").textContent=error.message||"Could not sign in."}
    finally{submit.disabled=false;mode()}
  });
  mode();
  gate.querySelector("#authEmail").focus();
}
async function maybeStartCheckout(){
  if(new URLSearchParams(location.search).get("upgrade")!=="1")return;
  history.replaceState({}, "", location.pathname);
  try{
    const data=await apiRequest("/api/billing/checkout",{method:"POST"});
    if(data.url)location.href=data.url;
    else showToast("Checkout is not ready yet.");
  }catch(error){showToast(error.message||"Could not start checkout.");}
}
function showAccount(){
  if(currentUser){
    const profile=document.querySelector(".profile");
    if(profile){profile.querySelector("b").textContent=currentUser.displayName;profile.querySelector("small").textContent=currentUser.email}
    const actions=document.querySelector(".top-actions");
    if(actions&&!document.getElementById("signOutBtn")){
      const btn=document.createElement("button");btn.id="signOutBtn";btn.className="signout-button";btn.textContent="Sign out";
      btn.addEventListener("click",async()=>{try{await apiRequest("/api/auth/logout",{method:"POST"});location.reload()}catch(error){showToast(error.message)}});
      actions.insertBefore(btn,actions.lastElementChild);
    }
  }
}
async function loadRemoteSignals(){
  const data=await apiRequest("/api/signals");
  signals=data.signals;
  render();
}
async function boot(){
  try{
    const status=await apiRequest("/api/status");
    if(!status.databaseConfigured){render();return}
    remoteMode=true;
    try{
      const data=await apiRequest("/api/auth/me");
      currentUser=data.user;
      await loadRemoteSignals();
      showAccount();
    }catch(error){
      if(error.message==="Please sign in to continue."||error.message==="Session expired.")showAuth();
      else throw error;
    }
  }catch(error){
    console.error("OpsSignal startup check failed:",error);
    render();
    showToast("Workspace connection is temporarily unavailable.");
  }
}
boot();