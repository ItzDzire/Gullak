const root = document.querySelector('#root')
const path = location.hash.split('?')[0].replace('#','/') || '/login'
const base = location.origin+location.pathname
const config = window.settings
const client = config.url && config.key && window.supabase?.createClient(config.url,config.key)
window.addEventListener('hashchange',()=>location.reload())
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
    try{await fn()}catch(error){status.textContent=error.message}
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
  if(path==='/source'){sourcePage();return}
  if(!client){login();root.querySelector('[role=status]').textContent='Sign-in is awaiting provider setup. No details will be sent.';root.querySelectorAll('button,input').forEach(el=>el.disabled=true);return}
  const {data:{session}}=await client.auth.getSession()
  if(path==='/logout'){
    const {error}=await client.auth.signOut({scope:'local'})
    if(error){alert(error.message);return}
    location.replace(base);return
  }
  if(!session){login();return}
  if(!['/home','/groups','/personal','/profile'].includes(path)){history.replaceState(null,'',base+'#home');location.reload();return}
  document.querySelector('#logout').hidden=false
  client.auth.onAuthStateChange((event,next)=>{
    if(event==='SIGNED_OUT')location.replace(base)
    else if(next && next.user.id!==session.user.id)location.reload()
  })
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
  root.innerHTML=back+'<div class="grid profile-grid"><section class="identity-card"><small>MERI PEHCHAAN</small><div id="portrait"></div><h2 id="preview-name"></h2><p id="address"></p><div id="methods"></div><p>Use the same verified email with Google or an email link to keep your history together.</p></section>'+
  '<form id="profile-form"><h3>My profile</h3><label>Display name<input name="nickname" autocomplete="nickname" maxlength="40" required placeholder="Your name"></label>'+
  '<fieldset><legend>Choose your avatar</legend>'+icons.map((icon,i)=>'<label><input type="radio" name="icon" aria-label="'+['Coin','Kite','Chai','Lotus','Peacock','Mango'][i]+'" value="'+icon+'"><span aria-hidden="true">'+icon+'</span></label>').join('')+'</fieldset>'+
  '<p>Your name and avatar are private. Groups still use member numbers.</p><button>Save profile</button><div role="status" aria-live="polite"></div></form></div>'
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
      const {data,error}=await client.auth.updateUser({data:{gullak_name:name,gullak_icon:form.elements.icon.value}})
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
start().catch(error=>{login();root.querySelector('[role=status]').textContent=error.message})
function renderPage(){
if (path === '/home') {
  root.innerHTML = '<small>✦ &nbsp; नमस्ते'+(profileName()?', '+escapeText(profileName()):'')+'</small><h2>What are you tracking?</h2><div class="grid spaces">' +
    '<section><small>MERI JEB · PRIVATE</small><h3>Personal spending</h3><p>Log your daily expenses and see where your money goes by category.</p><a class="button" href="#personal">Open personal <span>→</span></a></section>' +
    '<section><small>APNI TOLI · SHARED</small><h3>Group spending</h3><p>Join friends with an invite code, split bills and check everyone’s balance.</p><a class="button" href="#groups">Open groups <span>→</span></a></section></div>'
} else if (path === '/source') {
  sourcePage()
} else if (group || path === '/personal') {
  root.innerHTML = back + '<p>Loading expenses…</p>'
  update()
}

}
async function sourcePage() {
  const files = ['index.html','style.css','app.js','jaipur.svg','config.js']
  root.innerHTML = '<a href="#login">← Login</a><h2>Source code</h2><p>Explore the frontend. Sign-in and shared storage run on the hosted server.</p><label>File<select>' +
    files.map(f=>'<option>'+f+'</option>').join('') +
    '</select></label><div class="line"><button>Copy code</button><a download>Download file ↓</a></div><pre tabindex="0"></pre>'
  const select = root.querySelector('select'), pre = root.querySelector('pre'), button = root.querySelector('button')
  select.onchange = async () => {
    const file = select.value
    root.querySelector('[download]').href = './'+file
    button.disabled = true
    button.textContent = 'Copy code'
    pre.textContent = 'Loading…'
    try {
      const response = await fetch('./'+file)
      if (!response.ok) throw Error()
      const code = await response.text()
      if (select.value !== file) return
      pre.textContent = code
      pre.scrollTop = 0
      button.disabled = false
    } catch { pre.textContent = 'Could not load this file. Please refresh.' }
  }
  button.onclick = async () => {
    try { await navigator.clipboard.writeText(pre.textContent); button.textContent = 'Copied ✓' }
    catch { window.getSelection().selectAllChildren(pre); button.textContent = 'Press Ctrl/Cmd + C' }
  }
  select.onchange()
}

async function update(values = {}) {
  if (loading) return
  loading = true
  root.inert = true
  try {
    const {data,error} = await client.rpc('ledger',{payload:{code:team,space:group?'groups':'personal',...values}})
    if(error) throw error
    team = data.team
    render(data)
  } catch (error) {
    if (!root.querySelector('form')) root.innerHTML = back+'<p>Could not load expenses. Refresh to retry.</p>'
    alert(error.message)
  } finally { root.inert = false; loading = false }
}

function render({members,groups,rows}) {
  root.innerHTML = back+'<h2>'+(group?'Group':'Personal')+' spending</h2>'
  if (group && !team) {
    root.innerHTML += '<h3>Your groups</h3>'+(groups.length ? groups.map(g=>'<button data-team="'+escapeText(g.code)+'">'+escapeText(g.title)+' →</button> ').join('') : '<p>No groups yet. Create one or join with a code.</p>')+
      '<div class="grid"><form data-action="create"><label>Group name<input name="title" maxlength="70" required></label><button>Create group</button></form>'+
      '<form data-action="join"><label>Invite code<input name="code" required></label><button>Join group</button></form></div>'
    return
  }
  const label = i => members[i]?.me ? 'You' : 'Member '+(i+1)
  if (group) {
    const current = groups.find(g=>g.code===team)
    root.innerHTML += '<div class="line"><button data-team="">← Groups</button><button data-team="'+team+'">Refresh</button></div><h3>'+escapeText(current.title)+'</h3>Invite code <b>'+team+'</b><p>Share only with people you want in the group. Each new bill is split equally among current members.</p>'
  }
  const total = rows.reduce((sum,r)=>sum+r.amount,0)
  let summary = '<small>ALL-TIME SPENDING</small><h2>'+money(total)+'</h2>'
  if (group) {
    members.forEach((member,i)=>{
      let balance = 0
      for (const bill of rows) {
        const ids = JSON.parse(bill.shares), index = ids.indexOf(member.id)
        if (bill.payer === member.id) balance += bill.amount
        if (index >= 0) balance -= Math.floor(bill.amount/ids.length) + Number(index < bill.amount%ids.length)
      }
      summary += '<p>'+label(i)+' · '+(balance===0?'Settled':(balance>0?'Gets back ':'Owes ')+money(Math.abs(balance)))+'</p>'
    })
  } else {
    for (const category of new Set(rows.map(r=>r.category))) {
      const subtotal = rows.reduce((sum,r)=>sum+(r.category===category?r.amount:0),0)
      summary += '<div class="breakdown"><div class="line"><span>'+escapeText(category)+'</span><b>'+money(subtotal)+'</b></div><progress aria-label="'+escapeText(category)+'" value="'+subtotal+'" max="'+total+'"></progress></div>'
    }
  }
  const today = new Date().toLocaleDateString('sv-SE',{timeZone:'Asia/Kolkata'})
  root.innerHTML += '<div class="grid ledger"><section>'+summary+'</section><form data-action="add"><h3>'+(group?'Add a bill you paid':'Add an expense')+'</h3>'+
    '<label>Description<input name="title" maxlength="70" placeholder="e.g. Masala chai" required></label>'+
    '<label>Amount (₹)<input name="amount" type="number" min=".01" step=".01" required></label>'+
    '<label>Category<select name="category">'+['Food','Metro','Cab','Shopping','Entertainment','Bills','Other'].map(c=>'<option>'+c+'</option>').join('')+'</select></label>'+
    '<label>Date<input name="day" type="date" value="'+today+'" required></label><button>+ Add expense</button></form></div>'+
    '<div class="line history"><h3>Expense history</h3><span>'+rows.length+(rows.length===1?' entry':' entries')+'</span></div>'+(rows.length?rows.map(r=>'<article class="expense"><div class="line"><b>'+escapeText(r.title)+'</b><b>'+money(r.amount)+'</b></div>'+
      escapeText(r.day)+' · '+escapeText(r.category)+(group?' · Paid by '+label(members.findIndex(m=>m.id===r.payer)):'')+
      (r.mine?'<div><button data-delete="'+r.id+'">Delete</button></div>':'')+'</article>').join(''):'<article>No expenses yet. Add your first one above.</article>')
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
