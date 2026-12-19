(function(){
  let promptEvent=null, previousFocus=null;
  const modal=document.getElementById("installModal"), instructions=document.getElementById("installInstructions");
  const installed=()=>window.matchMedia("(display-mode: standalone)").matches||navigator.standalone===true;
  function update(){document.querySelectorAll(".install-trigger").forEach(el=>{el.hidden=installed();});}
  window.addEventListener("beforeinstallprompt",e=>{e.preventDefault();promptEvent=e;update();});
  window.addEventListener("appinstalled",()=>{promptEvent=null;update();});
  function close(){modal.hidden=true;if(previousFocus)previousFocus.focus();}
  async function install(){
    if(installed())return;
    if(promptEvent){const event=promptEvent;promptEvent=null;try{await event.prompt();await event.userChoice;return;}catch(e){}}
    previousFocus=document.activeElement;
    const ios=/iPad|iPhone|iPod/i.test(navigator.userAgent)||(/Macintosh/i.test(navigator.userAgent)&&navigator.maxTouchPoints>1);
    instructions.innerHTML=ios?'<ol><li>Open OpsSignal in Safari.</li><li>Tap the <strong>Share</strong> button (square with an arrow).</li><li>Scroll down and tap <strong>Add to Home Screen</strong>.</li><li>Tap <strong>Add</strong>, then open the OpsSignal icon.</li></ol><p>It opens in its own window, without the Safari address bar.</p>':'<ol><li>Open OpsSignal in Chrome or Edge.</li><li>Look for the install icon in the address bar, or open the browser menu.</li><li>Select <strong>Install app</strong> or <strong>Add to Home screen</strong>.</li><li>Open OpsSignal from your app list or home screen.</li></ol><p>Installation is optional. Your account works in the browser too.</p>';
    modal.hidden=false;document.getElementById("doneInstall").focus();
  }
  document.querySelectorAll(".install-trigger").forEach(el=>el.addEventListener("click",install));
  document.getElementById("closeInstall").addEventListener("click",close);
  document.getElementById("doneInstall").addEventListener("click",close);
  modal.addEventListener("click",e=>{if(e.target===modal)close();});
  document.addEventListener("keydown",e=>{if(e.key==="Escape"&&!modal.hidden)close();});
  update();
  if("serviceWorker" in navigator){window.addEventListener("load",()=>navigator.serviceWorker.register("/sw.js",{scope:"/",updateViaCache:"none"}).catch(()=>{}));}
})();
