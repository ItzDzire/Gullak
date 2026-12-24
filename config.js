if(typeof window!=='undefined') window.settings = {url:'https://itksirvebecjfrlbcxat.supabase.co', key:'sb_publishable_JXCZsP6Jg1JHEOJMYT5J0g_PZ_zy0RK', google:true, phone:false, smtp:false}

else {
  // Keep all account data, pages and authentication callbacks network-only.
  self.addEventListener('install',event=>event.waitUntil(self.skipWaiting()))
  self.addEventListener('activate',event=>event.waitUntil(self.clients.claim()))
  self.addEventListener('fetch',event=>{
    if(event.request.mode!=='navigate'||event.request.method!=='GET'||new URL(event.request.url).origin!==self.location.origin)return
    event.respondWith(fetch(event.request).catch(()=>new Response(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Gullak · Offline</title><body style="background:#123e40;color:#ffebbe;text-align:center;font:18px system-ui;padding:20vh 20px"><h1>₹ Gullak</h1><p>You're offline. Reconnect to see your private ledger.</p><a href="/" style="color:white">Try again</a></body></html>`,{headers:{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'}})))
  })
}
