const CACHE="opssignal-offline-v1";
self.addEventListener("install",event=>{
  event.waitUntil(caches.open(CACHE).then(cache=>cache.addAll(["/offline.html","/icons/icon-192.png"])).then(()=>self.skipWaiting()));
});
self.addEventListener("activate",event=>{
  event.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(key=>key.startsWith("opssignal-offline-")&&key!==CACHE).map(key=>caches.delete(key)))).then(()=>self.clients.claim()));
});
self.addEventListener("fetch",event=>{
  const request=event.request;
  if(request.method!=="GET"||new URL(request.url).origin!==self.location.origin)return;
  // Never cache private dashboard data, API responses, or authenticated pages.
  if(request.mode==="navigate")event.respondWith(fetch(request).catch(()=>caches.match("/offline.html")));
  else if(new URL(request.url).pathname==="/icons/icon-192.png")event.respondWith(fetch(request).catch(()=>caches.match("/icons/icon-192.png")));
});
