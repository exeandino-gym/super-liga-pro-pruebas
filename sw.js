const CACHE='super-liga-pro-v110-central-sync-2';
const ASSETS=['./','./index.html','./Torneos_Pro_V110.html','./manifest.json','./icon-180.png','./icon-192.png','./icon-512.png','./sdk/super-liga-pro-cloud-sync.js'];
self.addEventListener('install',e=>e.waitUntil(caches.open(CACHE).then(c=>c.addAll(ASSETS)).then(()=>self.skipWaiting())));
self.addEventListener('activate',e=>e.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(k=>k!==CACHE).map(k=>caches.delete(k)))).then(()=>self.clients.claim())));
self.addEventListener('fetch',e=>{
 if(e.request.method!=='GET')return;
 const u=new URL(e.request.url);
 if(u.hostname==='raw.githubusercontent.com'&&u.pathname.endsWith('/Licencias-pro/main/licencias.json'))return;
 e.respondWith(caches.match(e.request).then(hit=>hit||fetch(e.request).then(res=>{
  if(res.ok){const copy=res.clone();caches.open(CACHE).then(c=>c.put(e.request,copy));}
  return res;
 }).catch(()=>caches.match('./index.html'))));
});
