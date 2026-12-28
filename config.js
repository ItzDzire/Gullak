if(typeof window!=='undefined') window.settings = {url:'https://itksirvebecjfrlbcxat.supabase.co', key:'sb_publishable_JXCZsP6Jg1JHEOJMYT5J0g_PZ_zy0RK', google:true, phonePassword:false, emailOtp:false, smtp:false}
else {
  // Only public shell assets are cached. Never cache auth requests or API responses.
  const cacheName='gullak-shell-47'
  const assets=['/','/style.css?v=47','/config.js?v=47','/app.js?v=gullak47','/vendor/supabase-2.121.0.js','/jaipur.svg']
  self.addEventListener('install',event=>event.waitUntil((async()=>{
    const cache=await caches.open(cacheName)
    await cache.addAll(assets.map(url=>new Request(new URL(url,self.location.origin),{cache:'reload'})))
    await self.skipWaiting()
  })()))
  self.addEventListener('activate',event=>event.waitUntil((async()=>{
    for(const key of await caches.keys())if(key.startsWith('gullak-shell-')&&key!==cacheName)await caches.delete(key)
    await self.clients.claim()
  })()))
  self.addEventListener('fetch',event=>{
    const req=event.request,url=new URL(req.url)
    if(req.method!=='GET'||url.origin!==self.location.origin)return
    const key=req.mode==='navigate'&&['/','/index.html'].includes(url.pathname)?'/':url.pathname+url.search
    if(!assets.includes(key))return
    event.respondWith(fetch(req).catch(async()=> (await caches.open(cacheName)).match(key)))
  })
}
