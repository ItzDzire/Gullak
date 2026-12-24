const root = document.querySelector('#root')
const path = location.hash.split('?')[0].replace('#','/') || '/login'
const base = location.origin+location.pathname
const config = window.settings
const client = config.url && config.key && window.supabase?.createClient(config.url,config.key,{auth:{experimental:{passkey:true}}})
window.addEventListener('hashchange',()=>location.reload())
function setupPasskey(button,status,enroll){
  if(!window.PublicKeyCredential||!window.isSecureContext){
    button.disabled=true
    button.textContent='Passkeys unavailable on this browser'
    return
  }
  button.onclick=async()=>{
    button.disabled=true
    status.textContent='Follow the prompt on your device.'
    try{
      const result=await during('Checking passkey…',()=>enroll?client.auth.registerPasskey():client.auth.signInWithPasskey())
      if(result.error)throw result.error
      if(enroll)status.textContent='Passkey saved. Use it next time you sign in.'
      else if(result.data?.session)location.replace(base+'#home')
      else throw Error('Sign-in incomplete.')
    }catch(error){
      status.textContent=/disabled|not enabled/i.test(error.message)?'Passkeys aren’t enabled for Gullak yet. Use Google or email.':
        /cancel|notallowed|timed out/i.test(error.message)?'Passkey request cancelled or timed out. Try again.':
        'Passkey failed. '+error.message
    }finally{button.disabled=false}
  }
}

// Share activity only between tabs using this same Supabase session.
function guardSession(session){
  const limit=30*60*1000
  let id=session.user.id
  try{
    const payload=session.access_token.split('.')[1].replace(/-/g,'+').replace(/_/g,'/')
    id=JSON.parse(atob(payload)).session_id||id
  }catch{}
  const key='gullak.active.'+id
  let last=Date.now(),timer,expired=false
  function read(){
    try{const value=localStorage.getItem(key);if(value!==null)last=Number(value)}catch{}
  }
  function write(time){
    last=time
    try{localStorage.setItem(key,String(time))}catch{}
  }
  async function expire(){
    expired=true
    clearTimeout(timer)
    write(0)
    root.replaceChildren()
    document.querySelector('nav').hidden=true
    root.textContent='Session expired. Signing out…'
    const finish=()=>{
      try{
        const storageKey=client.auth.storageKey
        if(storageKey&&JSON.parse(localStorage.getItem(storageKey))?.access_token===session.access_token)localStorage.removeItem(storageKey)
      }catch{}
      location.replace(base+'#login')
    }
    const fallback=setTimeout(finish,5000)
    try{await client.auth.signOut({scope:'local'})}catch{}
    clearTimeout(fallback)
    finish()
  }
  function check(event){
    if(expired)return false
    read()
    const now=Date.now()
    if(!Number.isFinite(last)||last>now||now-last>=limit){
      event?.preventDefault()
      event?.stopImmediatePropagation()
      expire()
      return false
    }
    if(event?.isTrusted&&['pointerdown','pointermove','keydown','wheel','touchstart','input','click'].includes(event.type)){
      if(event.type==='pointermove'&&now-last<1000)return true
      write(now)
    }
    clearTimeout(timer)
    timer=setTimeout(check,limit-(now-last))
    return true
  }
  read()
  if(!check())return false
  write(last)
  for(const type of ['pointerdown','pointermove','keydown','wheel','touchstart','input','click','pageshow','focus','visibilitychange'])
    window.addEventListener(type,check,true)
  window.addEventListener('storage',event=>{if(event.key===key)check()})
  client.auth.onAuthStateChange((event,next)=>{
    if(event==='SIGNED_OUT'||(next&&next.user.id!==session.user.id)){
      root.replaceChildren()
      location.replace(base)
    }else if(next)session=next
  })
  return true
}
function login(){
  const $ = id=>document.getElementById(id)
  const status = root.querySelector('[role=status]')
  let mobile = false, phone = ''
  function choose(isMobile) {
    mobile = isMobile
    phone = ''
    $('email').classList.toggle('active',!mobile)
    $('phone').classList.toggle('active',mobile)
    $('identity').type = mobile?'tel':'email'
    $('identity').autocomplete = mobile?'tel':'email'
    $('identity').value = ''
    $('identity').placeholder = mobile?'+91 98765 43210':'you@example.com'
    $('caption').textContent = mobile?'Mobile number':'Email ID'
    $('send').textContent = mobile?'Send OTP':'Email me a sign-in link'
    status.textContent = ''
  }
  choose(false)
  const passkey=document.createElement('button')
  passkey.type='button'
  passkey.textContent='Continue with passkey'
  passkey.style.cssText='width:100%;margin-top:10px'
  $('google').after(passkey)
  setupPasskey(passkey,status,false)
  if(!config.google){
    $('google').disabled=true
    $('google').textContent='Google · Setup pending'
  }
  if(!config.phone){
    $('phone').disabled=true
    $('phone').innerHTML='Mobile <span class="soon">Coming soon</span>'
  } else {
    $('phone').disabled=false
    $('phone').textContent='Mobile'
  }
  if(!config.smtp){
    const note=document.createElement('aside')
    note.textContent='Email links are for team members only. Use Google for other email addresses.'
    $('auth').after(note)
  }
  $('email').onclick=()=>choose(false)
  $('phone').onclick=()=>choose(true)
  async function submit(fn){
    if (!client) {status.textContent='Authentication service is not configured.';return}
    const buttons=root.querySelectorAll('button:not(:disabled)')
    buttons.forEach(b=>b.disabled=true)
    status.textContent='Please wait…'
    try{await during('Signing in…',fn)}catch(error){status.textContent=error.message}
    finally{buttons.forEach(b=>b.disabled=false)}
  }
  $('google').onclick=()=>submit(async()=>{
    const {error}=await client.auth.signInWithOAuth({provider:'google',options:{redirectTo:base}})
    if(error)throw error
  })
  $('auth').onsubmit=event=>{
    event.preventDefault()
    submit(async()=>{
      const value=$('identity').value.trim()
      if(phone){
        const {error}=await client.auth.verifyOtp({phone,token:value,type:'sms'})
        if(error)throw error
        location.replace(base+'#home')
        return
      }
      let number=value.replace(/[\s()-]/g,'')
      if(mobile && /^\d{10}$/.test(number))number='+91'+number
      if(mobile && !/^\+[1-9]\d{7,14}$/.test(number))throw Error('Enter 10 Indian digits or include your country code.')
      const {error}=await client.auth.signInWithOtp(mobile?{phone:number}:{email:value.trim().toLowerCase(),options:{emailRedirectTo:base}})
      if(error)throw error
      if(!mobile){status.textContent='Check your inbox for a sign-in link.';return}
      phone=number
      $('caption').textContent='SMS code'
      $('identity').value=''
      $('identity').autocomplete='one-time-code'
      $('identity').placeholder='Enter OTP'
      $('send').textContent='Verify & sign in'
      status.textContent='Code sent to '+phone+'. Select Mobile number to start again.'
    })
  }
}
async function start(){
  if(path==='/source'&&!client){sourcePage();return}
  if(!client){login();root.querySelector('[role=status]').textContent='Sign-in is awaiting provider setup. No details will be sent.';root.querySelectorAll('button,input').forEach(el=>el.disabled=true);return}
  const {data:{session}}=await during("बस, गुल्लक खुलने वाली है…",()=>client.auth.getSession())
  if(path==='/logout'){
    const {error}=await during("Signing out…",()=>client.auth.signOut({scope:'local'}))
    if(error){alert(error.message);return}
    location.replace(base);return
  }
  if(session&&!guardSession(session))return
  if(path==='/source'){sourcePage(!!session);return}
  if(!session){login();return}
  if(!['/home','/groups','/personal','/profile'].includes(path)){history.replaceState(null,'',base+'#home');location.reload();return}
  document.querySelector('#logout').hidden=false
  current=session.user
  const profileLink=document.createElement('a')
  profileLink.href='#profile'
  profileLink.id='profile-link'
  document.querySelector('nav').insertBefore(profileLink,document.querySelector('#logout'))
  refreshBadge()
  if(path==='/profile'){showProfile();return}
  renderPage()
}
const group = path === '/groups'
const back = '<a href="#home">← All spaces</a>'
const escapeText = value => String(value).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
const money = paise => (paise/100).toLocaleString('en-IN',{style:'currency',currency:'INR'})
let team = '', loading = false

let current
const icons=['🪙','🪁','☕','🪷','🦚','🥭']
const profileName=()=>String(current.user_metadata?.gullak_name||current.user_metadata?.full_name||current.user_metadata?.name||'').trim().slice(0,40)
const avatar=()=>icons.includes(current.user_metadata?.gullak_icon)?current.user_metadata.gullak_icon:icons[0]
function refreshBadge(){
  const link=document.querySelector('#profile-link')
  link.innerHTML='<span aria-hidden="true">'+avatar()+'</span> Profile'
  link.title=profileName()||'My profile'
}
function showProfile(){
  const email=current.email||''
  const google=current.identities?.some(identity=>identity.provider==='google')
  root.innerHTML=back+'<div class="grid profile-grid"><section class="identity-card"><small><span lang="hi">अपना स्टाइल</span></small><div id="portrait"></div><h2 id="preview-name"></h2><p id="address"></p><div id="methods"></div><p>Use the same verified email with Google or an email link to keep your history together.</p><button id="enroll" type="button">Create passkey</button><p id="key-result" aria-live="polite">Use your screen lock or password manager to sign in. Only enrol on a trusted device.</p><small>Auto logout after 30 minutes of inactivity</small></section>'+
  '<form id="profile-form"><h3>My profile</h3><label>Display name<input name="nickname" autocomplete="nickname" maxlength="40" required placeholder="Your name"></label>'+
  '<fieldset><legend>Choose your avatar</legend>'+icons.map((icon,i)=>'<label><input type="radio" name="icon" aria-label="'+['Coin','Kite','Chai','Lotus','Peacock','Mango'][i]+'" value="'+icon+'"><span aria-hidden="true">'+icon+'</span></label>').join('')+'</fieldset>'+
  '<p>Your name and avatar are private. Groups still use member numbers.</p><button>Save profile</button><div role="status" aria-live="polite"></div></form></div>'
  setupPasskey(root.querySelector('#enroll'),root.querySelector('#key-result'),true)
  const form=root.querySelector('#profile-form')
  const status=form.querySelector('[role=status]')
  const button=form.querySelector('button')
  root.querySelector('#address').textContent=email||current.phone||''
  root.querySelector('#methods').textContent=[current.email_confirmed_at?'Email verified':'',google?'Google linked':''].filter(Boolean).join(' · ')
  form.elements.nickname.value=profileName()
  form.elements.icon.value=avatar()
  function preview(){
    root.querySelector('#portrait').textContent=form.elements.icon.value
    root.querySelector('#preview-name').textContent=form.elements.nickname.value.trim()||'My Gullak'
    status.textContent=''
  }
  preview()
  form.oninput=preview
  form.onsubmit=async event=>{
    event.preventDefault()
    const name=form.elements.nickname.value.trim()
    if(!name){status.textContent='Enter a display name.';return}
    button.disabled=true
    status.textContent='Saving…'
    try{
      const {data,error}=await during("Saving profile…",()=>client.auth.updateUser({data:{gullak_name:name,gullak_icon:form.elements.icon.value}}))
      if(error)throw error
      if(data.user.id!==current.id){location.reload();return}
      current=data.user
      refreshBadge()
      status.textContent='Profile saved.'
    }catch(error){status.textContent=error.message||'Could not save. Try again.'}
    finally{button.disabled=false}
  }
}
const motion=document.createElement('button')
motion.id='motion'
motion.type='button'
document.querySelector('header').append(motion)
let paused=window.matchMedia?.('(prefers-reduced-motion: reduce)').matches||false
try{paused=paused||localStorage.getItem('gullak-motion')==='off'}catch{}
function setMotion(){
  document.body.classList.toggle('still',paused)
  motion.textContent=paused?'▶':'Ⅱ'
  motion.title=paused?'Play animations':'Pause animations'
  motion.setAttribute('aria-label',motion.title)
}
motion.onclick=()=>{paused=!paused;setMotion();try{localStorage.setItem('gullak-motion',paused?'off':'on')}catch{}}
setMotion()
const loader=document.createElement('div')
loader.className='coin-loader'
loader.setAttribute('role','status')
loader.hidden=true
document.body.append(loader)
let pending=0,loadingTimer
async function during(label,task){
  if(++pending===1){
    loadingTimer=setTimeout(()=>{
      loader.hidden=false
      loader.textContent=label
    },140)
  }
  try{return await task()}
  finally{
    if(!--pending){
      clearTimeout(loadingTimer)
      loader.hidden=true
      loader.textContent=''
    }
  }
}

document.addEventListener('click',event=>{
  if(paused||window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)return
  const control=event.target.closest('button:enabled,a[href],summary,#profile-form fieldset label')
  if(!control||control===motion||event.target.matches('input'))return
  const box=control.getBoundingClientRect()
  const burst=document.createElement('span')
  burst.className='coin-burst'
  burst.setAttribute('aria-hidden','true')
  burst.style.left=(event.detail?event.clientX:box.left+box.width/2)+'px'
  burst.style.top=(event.detail?event.clientY:box.top+box.height/2)+'px'
  document.body.append(burst)
  setTimeout(()=>burst.remove(),600)
},true)
start().catch(error=>{login();root.querySelector('[role=status]').textContent=error.message})
function renderPage(){
if (path === '/home') {
  root.innerHTML = '<small>✦ <span lang="hi">क्या हाल है</span>'+(profileName()?', '+escapeText(profileName()):'')+'?</small><h2 class="desi" lang="hi">आज किसका हिसाब करें?</h2><div class="grid spaces">' +
    '<section><small><span lang="hi">अपनी जेब</span> · PRIVATE</small><h3>Personal spending</h3><p><span class="bol" lang="hi">समोसे में गया या सफ़र में?</span> Track your daily spending by category.</p><a class="button" href="#personal">Open personal <span>→</span></a></section>' +
    '<section><small><span lang="hi">अपनी टोली</span> · SHARED</small><h3>Group spending</h3><p><span class="bol" lang="hi">बिल एक, हिस्से अनेक!</span> Join with a code, split bills and check balances.</p><a class="button" href="#groups">Open groups <span>→</span></a></section></div>'
} else if (path === '/source') {
  sourcePage()
} else if (group || path === '/personal') {
  root.innerHTML = back + '<p>Loading expenses…</p>'
  update()
}

}
function sourcePage(signedIn){
  const files=[
    ['index.html','HTML','<>','#ff996a'],['style.css','CSS','#','#81ceff'],
    ['app.js','JavaScript','JS','#ffd35b'],['jaipur.svg','SVG','◇','#e7aaff'],
    ['config.js','JavaScript','{}','#82e3bf']
  ]
  root.className='workshop'
  root.innerHTML=`
    <a href="${signedIn?'#home':'#login'}">← ${signedIn?'All spaces':'Login'}</a>
    <div class="code-title"><h2>Source code</h2><span lang="hi">कोड का अड्डा</span></div>
    <div class="editor">
      <div class="files" role="group" aria-label="Source files"></div>
      <div class="tools">
        <strong aria-live="polite"></strong>
        <button id="wrap" aria-pressed="false">↵ Wrap</button>
        <button id="copy">Copy code</button>
        <a download>Download ↓</a>
      </div>
      <pre tabindex="0" aria-label="File contents" dir="ltr"></pre>
      <div class="code-foot"><span>Gullak / frontend</span><a href="https://github.com/ItzDzire/Gullak" target="_blank" rel="noopener">View on GitHub ↗</a></div>
    </div>`
  const get=s=>root.querySelector(s)
  const pre=get('pre'), copy=get('#copy'), wrap=get('#wrap'), download=get('[download]')
  let source='',version=0
  const tokens=/(<!--.*?-->|\/\*.*?\*\/|\/\/.*$)|("[^"]*"|'[^']*'|`[^`]*`)|(\b(?:function|let|const|return|if|else|await|async|try|catch|true|false|new|for|of)\b|<\/?[\w-]+|#[\da-f]{3,8}\b)|(\b\d+(?:\.\d+)?(?:px|rem|em|vh)?\b)/gi
  function highlight(line){
    if(line.length>=4000)return escapeText(line)
    let html='',end=0
    for(const m of line.matchAll(tokens)){
      html+=escapeText(line.slice(end,m.index))+'<span class="tok'+m.findIndex((v,i)=>i&&v!==undefined)+'">'+escapeText(m[0])+'</span>'
      end=m.index+m[0].length
    }
    return html+escapeText(line.slice(end))
  }
  async function openFile(index){
    const request=++version
    const [file,language]=files[index]
    Array.from(get('.files').children).forEach((b,i)=>b.setAttribute('aria-pressed',String(i===index)))
    copy.disabled=true
    copy.textContent='Copy code'
    download.href='./'+file
    get('strong').textContent=language
    pre.textContent='Loading…'
    try{
      const code=await during('Loading code…',async()=>{
        const response=await fetch('./'+file,{cache:'no-cache'})
        if(!response.ok)throw Error()
        return response.text()
      })
      if(request!==version)return
      source=code
      const lines=code.replace(/\r?\n$/,'').split(/\r?\n/)
      pre.innerHTML=lines.map(line=>'<span class="rowcode">'+highlight(line)+'</span>').join('\n')
      pre.scrollTop=pre.scrollLeft=0
      get('strong').textContent=language+' · '+lines.length+' lines · '+(new Blob([code]).size/1024).toFixed(1)+' KB'
      copy.disabled=false
    }catch{
      if(request===version)pre.textContent='Could not load '+file+'. Select the file again to retry.'
    }
  }
  files.forEach(([name,,icon,color],i)=>{
    const b=document.createElement('button')
    b.innerHTML='<b aria-hidden="true" style="color:'+color+'">'+escapeText(icon)+'</b> '+name
    b.onclick=()=>openFile(i)
    get('.files').append(b)
  })
  wrap.onclick=()=>wrap.setAttribute('aria-pressed',String(pre.classList.toggle('wrapped')))
  copy.onclick=async()=>{
    const request=version
    try{
      await navigator.clipboard.writeText(source)
      if(request===version)copy.textContent='Copied ✓'
    }catch{
      if(request!==version)return
      window.getSelection().selectAllChildren(pre)
      copy.textContent='Ctrl/Cmd + C'
    }
  }
  openFile(0)
}

async function update(values = {}) {
  if (loading) return
  loading = true
  root.inert = true
  try {
    const {data,error} = await during("चिल्लर गिन रहे हैं…",()=>client.rpc('ledger',{payload:{code:team,space:group?'groups':'personal',...values}}))
    if(error) throw error
    team = data.team
    render(data)
  } catch (error) {
    if (!root.querySelector('form')) root.innerHTML = back+'<p>Could not load expenses. Refresh to retry.</p>'
    alert(error.message)
  } finally { root.inert = false; loading = false }
}

const categories = ['Food','Metro','Cab','Shopping','Entertainment','Bills','Other']
const billIcons = ['🍽️','🚇','🚕','🛍️','🎬','🧾','🪙']
function portion(amount, count, index){
  if(index<0 || !count) return 0
  return Math.floor(amount/count)+Number(index<amount%count)
}
function showGroups({groups,members,rows}){
  root.classList.add('toli')
  const esc=escapeText
  if(!team){
    root.innerHTML=back+`
    <div class="toli-title"><div><small><span lang="hi">अपनी टोली</span></small><h2>Group spending</h2></div></div>
    <div class="toli-layout">
      <section class="directory"><div class="line"><h3>Your groups</h3><span class="pill">${groups.length}</span></div>
      ${groups.length?groups.map((g,i)=>`<button class="group-entry" data-team="${esc(g.code)}"><span class="token">${['🪁','☕','🛺','🌴','🏏'][i%5]}</span><span>${esc(g.title)}</span><span>→</span></button>`).join(''):
      '<div class="no-bills"><span>🛺</span><h3 class="desi" lang="hi">चलो, टोली बनाते हैं!</h3><p>Create a group for a trip, flat or chai break. Already invited? Enter the code to join.</p></div>'}</section>
      <div class="group-actions"><form data-action="create"><h3>New group</h3><label>Group name<input name="title" maxlength="70" required pattern=".*\\S.*" placeholder="e.g. Goa trip"></label><button>＋ Create group</button></form>
      <form data-action="join"><h3 class="desi" lang="hi">कोड मिला क्या?</h3><label>Invite code<input name="code" required autocomplete="off" autocapitalize="characters" placeholder="Paste your code"></label><button>Join group →</button></form></div>
    </div>`
    return
  }
  const title=groups.find(g=>g.code===team)?.title||'Group'
  const me=members.find(m=>m.me)?.id
  const people=new Map(members.map((m,i)=>[m.id,{...m,label:m.me?'You':'Member '+(i+1),number:i+1,paid:0,share:0}]))
  let total=0
  const bills=rows.map(r=>{
    const ids=JSON.parse(r.shares)
    const payer=people.get(r.payer)
    if(payer)payer.paid+=r.amount
    total+=r.amount
    ids.forEach((id,i)=>{const p=people.get(id);if(p)p.share+=portion(r.amount,ids.length,i)})
    return {...r,ids,by:payer?.label||'Former member'}
  })
  const self=people.get(me)
  const net=self.paid-self.share
  const today=new Date().toLocaleDateString('sv-SE',{timeZone:'Asia/Kolkata'})
  const options=categories.map(c=>'<option>'+c+'</option>').join('')
  const direction=n=>n>0?'credit':n<0?'debit':'even'
  root.innerHTML=`
  <div class="line top-tools"><button class="plain" data-team="">← All groups</button><button class="plain" data-team="${esc(team)}">↻ Refresh</button></div>
  <div class="toli-title"><div><small><span lang="hi">अपनी टोली</span> · ${members.length} MEMBER${members.length===1?'':'S'}</small><h2>${esc(title)}</h2></div>
  <div class="tools"><button id="invite" aria-controls="invite-box" aria-expanded="false">Invite</button><button id="new-bill" aria-controls="bill-form" aria-expanded="false">＋ Add bill</button></div></div>
  <div id="invite-box" hidden><label>Group invite code<input readonly value="${esc(team)}"></label><button id="copy-invite">Copy code</button><p>Anyone with this code can join and see past bills. Share it privately.</p></div>
  <div class="toli-summary">
    <div><small>Group total</small><strong>${money(total)}</strong><span>${bills.length} bill${bills.length===1?'':'s'} · All time</span></div>
    <div><small>You paid</small><strong>${money(self.paid)}</strong><span>Your share · ${money(self.share)}</span></div>
    <div class="${direction(net)}"><small>${net>0?'You get back':net<0?'You owe':'All settled'}</small><strong>${money(Math.abs(net))}</strong><span>${net>0?'Ahead on payments':net<0?'Your outstanding balance':'Hisaab barabar!'}</span></div>
  </div>
  <form id="bill-form" data-action="add" hidden>
    <div class="line"><h3>Add a bill you paid</h3><button type="button" class="plain" id="cancel-bill">Cancel ✕</button></div>
    <div class="fields"><label>Description<input name="title" required maxlength="70" placeholder="e.g. Dinner at the dhaba"></label>
    <label>Amount (₹)<input name="amount" type="number" min=".01" max="1000000000" step=".01" inputmode="decimal" placeholder="0.00" required></label>
    <label>Category<select name="category">${options}</select></label><label>Date<input type="date" name="day" value="${today}" required></label></div>
    <div class="line"><output id="split-preview" aria-live="polite"></output><button>Save bill →</button></div>
  </form>
  <div class="toli-layout">
    <section class="bill-book"><div class="line"><h3>Group bills</h3><span class="pill" id="bill-count" aria-live="polite"></span></div>
      <div class="filters"><input id="find-bill" type="search" aria-label="Search bills by name or payer" placeholder="Search bills or payer…"><select aria-label="Filter by category" id="category-filter"><option value="">All categories</option>${options}</select></div>
      <div id="bill-list"></div>
    </section>
    <section class="balances"><h3>Who owes what?</h3><p>Paid minus share, across all bills.</p>
    ${Array.from(people.values()).sort((a,b)=>Number(b.me)-Number(a.me)).map(p=>{
      const n=p.paid-p.share
      return `<details class="person"><summary><span class="token">${p.me?'★':p.number}</span><b>${p.label}</b><span class="${direction(n)}">${!n?'Settled':(n>0?'Gets back ':'Owes ')+money(Math.abs(n))}</span></summary><div class="line"><span>Paid ${money(p.paid)}</span><span>Share ${money(p.share)}</span></div></details>`
    }).join('')}
    </section>
  </div>`
  const get=id=>root.querySelector('#'+id)
  function toggle(trigger,panel){
    panel.hidden=!panel.hidden
    trigger.setAttribute('aria-expanded',String(!panel.hidden))
    if(!panel.hidden) panel.querySelector('input').focus()
    else trigger.focus()
  }
  get('invite').onclick=()=>toggle(get('invite'),get('invite-box'))
  get('copy-invite').onclick=async e=>{
    try{await navigator.clipboard.writeText(team);e.target.textContent='Copied ✓'}
    catch{get('invite-box').querySelector('input').select();e.target.textContent='Select & copy'}
  }
  const form=get('bill-form')
  get('cancel-bill').onclick=get('new-bill').onclick=()=>toggle(get('new-bill'),form)
  function preview(){
    const sum=Math.round(Number(form.elements.amount.value)*100)
    const count=members.length,extra=sum%count
    get('split-preview').textContent=count===1?'Only you are in this group. Invite others before adding a shared bill.':
      sum>0?(extra?extra+' × '+money(Math.ceil(sum/count))+' + '+(count-extra)+' × '+money(Math.floor(sum/count)):money(sum/count)+' each')+' · '+count+' members':'Split equally among '+count+' members'
  }
  form.oninput=preview
  preview()
  function filter(){
    const query=get('find-bill').value.trim().toLowerCase(),cat=get('category-filter').value
    const filtered=bills.filter(b=>(!cat||b.category===cat)&&(b.title+' '+b.by).toLowerCase().includes(query))
    get('bill-count').textContent=filtered.length+' of '+bills.length
    get('bill-list').innerHTML=filtered.map(b=>{
      const date=new Date(b.day+'T12:00:00Z').toLocaleDateString('en-IN',{day:'numeric',month:'short',year:'numeric',timeZone:'Asia/Kolkata'})
      const mine=b.ids.indexOf(me)
      return `<details class="bill"><summary>
        <span class="token" aria-hidden="true">${billIcons[categories.indexOf(b.category)]||'🧾'}</span>
        <span><b>${esc(b.title)}</b><sub>${date} · ${b.by==='You'?'You paid':'Paid by '+b.by}</sub></span>
        <span class="right"><b>${money(b.amount)}</b><sub>${esc(b.category)}</sub></span>
      </summary><div class="receipt"><b>Equal split · ${b.ids.length} member${b.ids.length===1?'':'s'}</b>
        ${b.ids.map((id,i)=>`<div class="line"><span>${people.get(id)?.label||'Former member'}</span><b>${money(portion(b.amount,b.ids.length,i))}</b></div>`).join('')}
        ${mine<0?'<p>You were not part of this split.</p>':''}
        ${b.mine?'<button data-delete="'+b.id+'">Delete bill</button>':''}
      </div></details>`
    }).join('')||'<div class="no-bills"><span>🧾</span><h3>'+(rows.length?'No matching bills':'<span lang="hi">पहला बिल कौन डालेगा?</span>')+'</h3><p>'+(rows.length?'Try another name or category.':'Choose + Add bill to log your first shared expense.')+'</p></div>'
  }
  get('find-bill').oninput=get('category-filter').onchange=filter
  filter()
}

function render({members,groups,rows}) {
  if(group) return showGroups({members,groups,rows})
  root.innerHTML=back+'<h2>Personal spending</h2>'
  const total = rows.reduce((sum,r)=>sum+r.amount,0)
  let summary = '<small><span lang="hi">अब तक का कुल खर्च</span></small><h2>'+money(total)+'</h2>'
  {
    for (const category of new Set(rows.map(r=>r.category))) {
      const subtotal = rows.reduce((sum,r)=>sum+(r.category===category?r.amount:0),0)
      summary += '<div class="breakdown"><div class="line"><span>'+escapeText(category)+'</span><b>'+money(subtotal)+'</b></div><progress aria-label="'+escapeText(category)+'" value="'+subtotal+'" max="'+total+'"></progress></div>'
    }
  }
  const today = new Date().toLocaleDateString('sv-SE',{timeZone:'Asia/Kolkata'})
  root.innerHTML += '<div class="grid ledger"><section>'+summary+'</section><form data-action="add"><h3>'+'Add an expense'+'</h3>'+
    '<label>Description<input name="title" maxlength="70" placeholder="e.g. Masala chai" required></label>'+
    '<label>Amount (₹)<input name="amount" type="number" min=".01" step=".01" required></label>'+
    '<label>Category<select name="category">'+['Food','Metro','Cab','Shopping','Entertainment','Bills','Other'].map(c=>'<option>'+c+'</option>').join('')+'</select></label>'+
    '<label>Date<input name="day" type="date" value="'+today+'" required></label><button>+ Add expense</button></form></div>'+
    '<div class="line history"><h3>Expense history</h3><span>'+rows.length+(rows.length===1?' entry':' entries')+'</span></div>'+(rows.length?rows.map(r=>'<article class="expense"><div class="line"><b>'+escapeText(r.title)+'</b><b>'+money(r.amount)+'</b></div>'+
      escapeText(r.day)+' · '+escapeText(r.category)+
      (r.mine?'<div><button data-delete="'+r.id+'">Delete</button></div>':'')+'</article>').join(''):'<article><span lang="hi">अभी तो खाता खाली है!</span> Add your first expense above.</article>')
}

root.addEventListener('submit', event=>{
  event.preventDefault()
  if(event.target.id==='auth'||event.target.id==='profile-form')return
  const values = Object.fromEntries(new FormData(event.target))
  if (values.code) values.code = values.code.trim().toUpperCase()
  if (values.amount) values.amount = Math.round(Number(values.amount)*100)
  update({...values,action:event.target.dataset.action})
})
root.addEventListener('click', event=>{
  const action = event.target.closest('button')?.dataset
  if (action?.team !== undefined) update({code:action.team})
  if (action?.delete && confirm('Delete this expense?')) update({action:'delete',id:Number(action.delete)})
})

