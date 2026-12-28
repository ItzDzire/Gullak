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
    cancelDelete();document.getElementById('outbox')?.remove()
    document.querySelector('.datebook')?.remove()
    root.replaceChildren()
    document.querySelector('header').hidden=true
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
      cancelDelete();document.getElementById('outbox')?.remove()
    document.querySelector('.datebook')?.remove()
    root.replaceChildren()
      location.replace(base)
    }else if(next)session=next
  })
  return true
}
function login(){
  mountScreen('login')
  const $ = id=>document.getElementById(id)
  const status = root.querySelector('[role=status]')
  let mobile=false,pending=null,busy=false
  const identity=$('identity'),contact=$('contact'),otp=$('mail-code')
  function choose(mode){
    if(busy)return
    mobile=mode
    pending=null
    $('email').classList.toggle('active',!mobile)
    $('phone').classList.toggle('active',mobile)
    $('email').setAttribute('aria-pressed',String(!mobile))
    $('phone').setAttribute('aria-pressed',String(mobile))
    $('contact-box').hidden=!mobile
    contact.disabled=!mobile
    contact.value=''
    identity.hidden=identity.disabled=false
    $('code-box').hidden=otp.disabled=true
    otp.value=''
    $('send').textContent=mobile?'Email me a code':'Email me a sign-in link'
    status.textContent=''
    deck.refresh(true)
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
  if(config.emailOtp){
    $('phone').disabled=false
    $('phone').textContent='Mobile + Email'
  }
  if(!config.smtp){
    const note=document.createElement('aside')
    note.textContent='Email links are for team members only. Use Google for other email addresses.'
    $('auth').after(note)
  }
  $('email').onclick=()=>choose(false)
  if(config.phonePassword){
    $('phone').disabled=false
    $('phone').textContent='Mobile'
    $('phone').setAttribute('aria-haspopup','dialog')
    $('phone').onclick=()=>mobileAccess()
  }else $('phone').onclick=()=>choose(true)
  $('edit-contact').onclick=()=>choose(true)
  async function submit(fn){
    if (!client) {status.textContent='Authentication service is not configured.';return}
    if(busy)return
    busy=true
    const buttons=root.querySelectorAll('button:not(:disabled)')
    buttons.forEach(b=>b.disabled=true)
    status.textContent='Please wait…'
    try{await during('Signing in…',fn)}catch(error){status.textContent=error.message}
    finally{busy=false;buttons.forEach(b=>b.disabled=false);deck.refresh()}
  }
  $('google').onclick=()=>submit(async()=>{
    const {error}=await client.auth.signInWithOAuth({provider:'google',options:{redirectTo:base}})
    if(error)throw error
  })
  $('auth').onsubmit=event=>{
    event.preventDefault()
    submit(async()=>{
      if(pending){
        const {email,number}=pending
        const {data,error}=await client.auth.verifyOtp({email,token:otp.value.trim(),type:'email'})
        if(error){otp.value='';throw error}
        if(!data?.session||data.user?.email?.toLowerCase()!==email)throw Error('Please sign in again.')
        // Contact metadata only. Never use an unverified number for account lookup or recovery.
        const saved=data.user.user_metadata?.gullak_contact
        if(saved&&saved!==number){
          await pop('Mobile number','Your email is verified. Your existing mobile number was kept.')
        }else if(!saved){
          try{
            const result=await client.auth.updateUser({data:{gullak_contact:number}})
            if(result.error)throw result.error
          }catch{await pop('Mobile number','Signed in, but the mobile number could not be saved.')}
        }
        location.replace(base+'#home')
        return
      }
      const email=identity.value.trim().toLowerCase()
      let number=contact.value.replace(/[\s()-]/g,'')
      if(mobile){
        if(/^\d{10}$/.test(number))number='+91'+number
        if(!/^\+[1-9]\d{7,14}$/.test(number)||number.startsWith('+91')&&!/^\+91[6-9]\d{9}$/.test(number))throw Error('Enter a valid mobile number with country code.')
      }
      identity.readOnly=contact.readOnly=true
      try{
        const {error}=await client.auth.signInWithOtp({email,options:{emailRedirectTo:base}})
        if(error)throw error
      }finally{identity.readOnly=contact.readOnly=false}
      if(!mobile){status.textContent='Check your inbox for a sign-in link.';return}
      pending={email,number}
      $('contact-box').hidden=contact.disabled=identity.hidden=identity.disabled=true
      $('code-box').hidden=otp.disabled=false
      $('send').textContent='Verify & sign in'
      status.textContent=''
      const address=document.createElement('bdi')
      address.dataset.original=''
      address.textContent=email
      status.append('Code sent to',' ',address)
      deck.refresh(true)
      otp.focus()
    })
  }
}
async function start(){
  if(path==='/source'&&!client){sourcePage();return}
  if(!client){login();root.querySelector('[role=status]').textContent='Sign-in is awaiting provider setup. No details will be sent.';root.querySelectorAll('button,input').forEach(el=>el.disabled=true);return}
  const {data:{session}}=await during("बस, गुल्लक खुलने वाली है…",()=>client.auth.getSession())
  if(path==='/logout'){
    sessionStorage.removeItem('gullak-launch')
    const {error}=await during("Signing out…",()=>client.auth.signOut({scope:'local'}))
    if(error){tell(error.message);return}
    location.replace(base);return
  }
  if(session&&!guardSession(session))return
  if(path==='/source'){sourcePage(!!session);return}
  if(!session){if(path==='/personal'&&location.hash.includes('?quick'))sessionStorage.setItem('gullak-launch','quick');else if(path==='/groups')sessionStorage.setItem('gullak-launch','groups');login();return}
  const launch=sessionStorage.getItem('gullak-launch')
  if(launch){sessionStorage.removeItem('gullak-launch');const dest=launch==='quick'?'#personal?quick=1':'#groups';if(location.hash!==dest){location.replace(base+dest);return}}
  if(sessionStorage.getItem('gullak-invite')&&path!=='/groups'){
    location.replace(base+'#groups');return
  }
  if(!['/home','/groups','/personal','/profile'].includes(path)){history.replaceState(null,'',base+'#home');location.reload();return}
  document.querySelector('#logout').hidden=false
  current=session.user
  privateView()
  initSync()
  const profileLink=document.createElement('a')
  profileLink.href='#profile'
  profileLink.id='profile-link'
  document.querySelector('nav').insertBefore(profileLink,document.querySelector('#logout'))
  refreshBadge()
  if(path==='/profile'){
    showProfile();mountScreen('profile')
    markViews({':scope>a':'none','.identity-card':'security','#profile-form':'edit'})
    deck.configure('profile',[['edit','Edit profile'],['security','Account & passkey']],'edit','All spaces','#home')
    return
  }
  if(group||path==='/personal')mountScreen(group?'groups':'personal')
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
  '<p>Group members can see your display name. Your avatar stays private.</p><button>Save profile</button><div role="status" aria-live="polite"></div></form></div>'
  setupPasskey(root.querySelector('#enroll'),root.querySelector('#key-result'),true)
  palPicker(root.querySelector('.identity-card'))
  if(config.phonePassword&&!current.phone_confirmed_at){
    const link=document.createElement('button')
    link.type='button';link.id='link-number';link.textContent='Link mobile number'
    link.onclick=()=>mobileAccess(true)
    root.querySelector('#enroll').after(link)
  }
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
  motion.textContent=paused?'Play animations':'Pause animations'
  motion.title=translate(paused?'Play animations':'Pause animations')
  motion.setAttribute('aria-label',motion.title)
}
motion.onclick=()=>{paused=!paused;setMotion();try{localStorage.setItem('gullak-motion',paused?'off':'on')}catch{}}
const words=new Map([["＋ Quick entry",["＋ Quick entry","＋ झटपट खर्च","＋ Jhatpat entry"]],["Menu",["Menu","मेन्यू","Menu"]],["</> Source code", ["</> Source code", "</> सोर्स कोड", "</> Code dekho"]],
["Sign out", ["Sign out", "लॉग आउट", "Logout karo"]],
["Profile", ["Profile", "प्रोफ़ाइल", "Meri profile"]],
["पैसा कहाँ उड़ गया?", ["Where did it all go?", "पैसा किधर गया रे?", "Paisa kidhar gaya re?"]],
["Thoda udaao,", ["Spend a little,", "थोड़ा उड़ाओ,", "Thoda udaao,"]],
["thoda bachaao.", ["save a little.", "थोड़ा बचाओ।", "thoda bachaao."]],
["चाय के दस हों या गोवा के दस हज़ार, सबका हिसाब इधर है।", ["From a ₹10 tea to a ₹10,000 trip, track your spending and split bills with friends.", "कटिंग चाय हो या गोवा की ट्रिप, तू बस खर्चा लिख। हिसाब अपुन सँभालेगा।", "Cutting chai se Goa trip tak, tu bas kharcha daal. Hisaab apun sambhalega."]],
["और भई, क्या हाल?", ["Welcome!", "क्या बोलता, भिड़ू?", "Kya bolta, bhidu?"]],
["Sign in to your Gullak", ["Sign in to your Gullak", "चल, अपनी गुल्लक खोल!", "Chal, apni Gullak khol!"]],
["Continue with Google", ["Continue with Google", "Google से लॉग इन करें", "Google se login karo"]],
["Continue with passkey", ["Continue with passkey", "पासकी से लॉग इन करें", "Passkey se kholo"]],
["Passkeys unavailable on this browser", ["Passkeys unavailable on this browser", "इस ब्राउज़र में पासकी उपलब्ध नहीं है", "Is browser mein passkey nahi chalegi"]],
["or", ["or", "या", "ya"]],
["Email ID", ["Email ID", "ईमेल आईडी", "Email ID"]],
["Mobile", ["Mobile", "मोबाइल", "Mobile"]],
["Coming soon", ["Coming soon", "बस आने वाला है", "Bas aane de"]],
["Email me a sign-in link", ["Email me a sign-in link", "ईमेल पर लॉगिन लिंक भेजें", "Email pe link bhejo"]],
["Email links are for team members only. Use Google for other email addresses.", ["Email links are for team members only. Use Google for other email addresses.", "ईमेल लिंक सिर्फ़ टीम के लिए हैं। बाकी लोग Google से लॉग इन करें।", "Email link sirf team ke liye hai. Baaki sab Google se login karo."]],
["Please wait…", ["Please wait…", "एक मिनट, बॉस…", "Ek minute, boss…"]],
["Check your inbox for a sign-in link.", ["Check your inbox for a sign-in link.", "लॉगिन लिंक के लिए ईमेल देखें।", "Inbox dekho, login link aaya hai."]],
["Signing in…", ["Signing in…", "लॉग इन हो रहा है…", "Login ho raha hai…"]],
["Signing out…", ["Signing out…", "लॉग आउट हो रहा है…", "Logout ho raha hai…"]],
["Session expired. Signing out…", ["Session expired. Signing out…", "समय पूरा हुआ। लॉग आउट हो रहा है…", "Time up! Logout ho raha hai…"]],
["बस, गुल्लक खुलने वाली है…", ["Opening Gullak…", "गुल्लक खुल रही है, भिड़ू…", "Gullak khul rahi hai, bhidu…"]],
["चिल्लर गिन रहे हैं…", ["Updating expenses…", "चिल्लर गिनने दे, बॉस…", "Chillar ginne de, boss…"]],
["क्या हाल है", ["How’s it going", "क्या सीन है", "Kya scene hai"]],
["आज किसका हिसाब करें?", ["What are you tracking today?", "आज किसका खाता खोलें?", "Aaj kiska khaata kholein?"]],
["अपनी जेब", ["My wallet", "अपुन की जेब", "Apun ki jeb"]],
["· PRIVATE", ["· PRIVATE", "· निजी", "· Private"]],
["· SHARED", ["· SHARED", "· साझा", "· Shared"]],
["Personal spending", ["Personal spending", "अपना खर्चा", "Apna kharcha"]],
["समोसे में गया या सफ़र में?", ["Snacks or travel?", "वड़ा पाव या ऑटो का भाड़ा?", "Vada pav ya auto ka bhaada?"]],
["Track your daily spending by category.", ["Track your daily spending by category.", "देख, रोज़ कितना रुपया किधर खिसक रहा है।", "Dekh, roz kitna paisa kidhar khisak raha hai."]],
["Open personal", ["Open personal", "मेरा हिसाब दिखा", "Mera hisaab dikha"]],
["अपनी टोली", ["My crew", "अपनी पलटन", "Apni paltan"]],
["Group spending", ["Group spending", "पलटन का खर्चा", "Gang ka kharcha"]],
["बिल एक, हिस्से अनेक!", ["One bill, everyone’s share.", "पार्टी सबकी, बिल तेरा अकेले का?", "Party sabki, bill tera akele ka?"]],
["Join with a code, split bills and check balances.", ["Join with a code, split bills and check balances.", "कोड डाल, बिल बाँट और देख किसका कितना बाकी है।", "Code daal, bill split kar aur dekh kiska kitna baaki hai."]],
["Open groups", ["Open groups", "पलटन के पास चल", "Paltan dikha"]],
["← All spaces", ["← All spaces", "← मुख्य पन्ना", "← Wapas home"]],
["अपना स्टाइल", ["Your look", "अपुन का टशन", "Apun ka tashan"]],
["My profile", ["My profile", "मेरी प्रोफ़ाइल", "Meri profile"]],
["Display name", ["Display name", "किस नाम से बुलाएँ?", "Kya bulaayein, boss?"]],
["Your name", ["Your name", "आपका नाम", "Apna naam"]],
["Choose your avatar", ["Choose your avatar", "अपना लुक चुन", "Apna look chun"]],
["Group members can see your display name. Your avatar stays private.", ["Group members can see your display name. Your avatar stays private.", "टोली के सदस्य आपका नाम देख सकते हैं। तस्वीर निजी रहेगी।", "Group mein naam dikhega. Avatar private rahega."]],
["Save profile", ["Save profile", "प्रोफ़ाइल सहेजें", "Profile save karo"]],
["Profile saved.", ["Profile saved.", "झकास! प्रोफ़ाइल सहेज ली।", "Jhakaas! Profile save ho gayi."]],
["Saving…", ["Saving…", "सहेज रहे हैं…", "Save ho raha hai…"]],
["Saving profile…", ["Saving profile…", "प्रोफ़ाइल सहेज रहे हैं…", "Profile save ho rahi hai…"]],
["Enter a display name.", ["Enter a display name.", "दिखने वाला नाम लिखें।", "Pehle naam likho."]],
["Email verified", ["Email verified", "ईमेल सत्यापित", "Email verified"]],
["Google linked", ["Google linked", "Google जुड़ा है", "Google linked hai"]],
["Use the same verified email with Google or an email link to keep your history together.", ["Use the same verified email with Google or an email link to keep your history together.", "सारा हिसाब एक जगह रखने के लिए Google और ईमेल लिंक में एक ही सत्यापित ईमेल इस्तेमाल करें।", "Google aur email link ke liye wahi verified email rakho, taaki hisaab ek jagah rahe."]],
["Create passkey", ["Create passkey", "पासकी बनाएँ", "Passkey banao"]],
["Use your screen lock or password manager to sign in. Only enrol on a trusted device.", ["Use your screen lock or password manager to sign in. Only enrol on a trusted device.", "स्क्रीन लॉक या पासवर्ड मैनेजर से लॉग इन करें। सिर्फ़ भरोसेमंद डिवाइस पर पासकी बनाएँ।", "Screen lock ya password manager se login karo. Passkey sirf trusted device par banao."]],
["Auto logout after 30 minutes of inactivity", ["Auto logout after 30 minutes of inactivity", "30 मिनट तक कोई गतिविधि न होने पर अपने आप लॉग आउट होगा", "30 minute inactive rahe toh auto logout hoga"]],
["Follow the prompt on your device.", ["Follow the prompt on your device.", "डिवाइस पर दिए निर्देश मानें।", "Device pe instructions follow karo."]],
["Checking passkey…", ["Checking passkey…", "पासकी जाँच रहे हैं…", "Passkey check ho rahi hai…"]],
["Passkey saved. Use it next time you sign in.", ["Passkey saved. Use it next time you sign in.", "पासकी सहेज ली। अगली बार इससे लॉग इन करें।", "Passkey ready! Agli baar isi se login karo."]],
["Passkey request cancelled or timed out. Try again.", ["Passkey request cancelled or timed out. Try again.", "अनुरोध रद्द हुआ या समय खत्म हुआ। फिर कोशिश करें।", "Cancel ya timeout ho gaya. Phir try karo."]],
["अब तक का कुल खर्च", ["Total spending", "कुल कितना उड़ाया", "Total kitna udaaya"]],
["Add an expense", ["Add an expense", "किधर खर्चा किया?", "Kidhar kharcha kiya?"]],
["Description", ["Description", "क्या लिया, बॉस?", "Kis cheez ka bill?"]],
["Amount (₹)", ["Amount (₹)", "रकम (₹)", "Kitne paise (₹)"]],
["Category", ["Category", "श्रेणी", "Category chuno"]],
["Date", ["Date", "तारीख", "Kab?"]],
["+ Add expense", ["+ Add expense", "+ खाते में लिख", "+ Khaate mein daal"]],
["Expense history", ["Expense history", "पुराना बहीखाता", "Pichhla hisaab"]],
["अभी तो खाता खाली है!", ["No expenses yet.", "बोले तो, खाता एकदम कोरा!", "Bole toh, khaata ekdum khaali!"]],
["Add your first expense above.", ["Add your first expense above.", "ऊपर पहला खर्चा लिख, भिड़ू।", "Upar pehla kharcha daal, bhidu."]],
["Delete", ["Delete", "हटाएँ", "Hatao"]],
["Delete this expense?", ["Delete this expense?", "यह खर्च हटा दें?", "Ye kharcha hata dein?"]],
["e.g. Masala chai", ["e.g. Masala chai", "जैसे दो कटिंग चाय", "Jaise do cutting chai"]],
["Food", ["Food", "खाना", "Khaana peena"]],
["Metro", ["Metro", "मेट्रो", "Metro"]],
["Cab", ["Cab", "टैक्सी", "Cab"]],
["Shopping", ["Shopping", "खरीदारी", "Shopping"]],
["Entertainment", ["Entertainment", "मनोरंजन", "Masti"]],
["Bills", ["Bills", "बिल", "Bills"]],
["Other", ["Other", "अन्य", "Baaki"]],
["Your groups", ["Your groups", "तेरी टोलियाँ", "Teri toliyaan"]],
["चलो, टोली बनाते हैं!", ["Start your first group", "अकेला काहे को, भिड़ू?", "Akela kaahe ko, bhidu?"]],
["Create a group for a trip, flat or chai break. Already invited? Enter the code to join.", ["Create a group for a trip, flat or chai break. Already invited? Enter the code to join.", "चाय के यार हों या कमरे के साथी, अपनी टोली बना। कोड है तो सीधा जुड़ जा।", "Chai ke yaar ho ya flatmates, apni gang bana. Code hai toh seedha join maar."]],
["New group", ["New group", "नई टोली बना", "Nayi gang bana"]],
["Group name", ["Group name", "टोली का नाम क्या रखें?", "Gang ka naam kya rakhein?"]],
["e.g. Goa trip", ["e.g. Goa trip", "जैसे कटिंग क्लब", "Jaise Cutting Club"]],
["＋ Create group", ["＋ Create group", "＋ टोली बना", "＋ Gang bana"]],
["कोड मिला क्या?", ["Got an invite?", "कोड है क्या, बॉस?", "Code hai kya, boss?"]],
["Invite code", ["Invite code", "निमंत्रण कोड", "Invite code"]],
["Paste your code", ["Paste your code", "कोड यहाँ डालें", "Code idhar daalo"]],
["Join group →", ["Join group →", "टोली में घुस →", "Entry maar →"]],
["← All groups", ["← All groups", "← सभी टोलियाँ", "← Saari toliyaan"]],
["↻ Refresh", ["↻ Refresh", "↻ फिर से देखें", "↻ Refresh karo"]],
["Invite", ["Invite", "पलटन बुला", "Gang bula"]],
["＋ Add bill", ["＋ Add bill", "＋ बिल जोड़ें", "＋ Bill daalo"]],
["Group invite code", ["Group invite code", "टोली का निमंत्रण कोड", "Gang ka invite code"]],
["Copy code", ["Copy code", "कोड कॉपी करें", "Code copy karo"]],
["Anyone with this code can join and see past bills. Share it privately.", ["Anyone with this code can join and see past bills. Share it privately.", "इस कोड से कोई भी जुड़कर पुराने बिल देख सकता है। इसे निजी तौर पर ही भेजें।", "Code se koi bhi purane bills dekh sakta hai. Private mein hi bhejna."]],
["Group total", ["Group total", "टोली का कुल खर्च", "Gang ka total"]],
["You paid", ["You paid", "आपने दिए", "Tumne diye"]],
["You get back", ["You get back", "आपको मिलेंगे", "Tumhe milenge"]],
["You owe", ["You owe", "आपको देने हैं", "Tumhe dene hain"]],
["All settled", ["All settled", "हिसाब बराबर", "Hisaab barabar"]],
["Ahead on payments", ["Ahead on payments", "अपने हिस्से से ज़्यादा दिया", "Apne hisse se zyada diya"]],
["Your outstanding balance", ["Your outstanding balance", "बकाया रकम", "Abhi baaki hai"]],
["Hisaab barabar!", ["Nothing outstanding", "ना लेना, ना देना। झकास!", "Na lena, na dena. Jhakaas!"]],
["Add a bill you paid", ["Add a bill you paid", "अपना चुकाया बिल जोड़ें", "Jo bill tumne diya, woh daalo"]],
["Cancel ✕", ["Cancel ✕", "रद्द करें ✕", "Rehne do ✕"]],
["e.g. Dinner at the dhaba", ["e.g. Dinner at the dhaba", "जैसे जुहू की पाव भाजी", "Jaise Juhu ki pav bhaji"]],
["Save bill →", ["Save bill →", "बिल सहेजें →", "Bill save karo →"]],
["Group bills", ["Group bills", "साझा बिल", "Gang ke bills"]],
["Search bills or payer…", ["Search bills or payer…", "बिल या भुगतानकर्ता खोजें…", "Bill ya payer dhoondo…"]],
["All categories", ["All categories", "सभी श्रेणियाँ", "Sab categories"]],
["Who owes what?", ["Who owes what?", "किसका कितना बाकी है?", "Kiska kitna baaki hai?"]],
["Paid minus share, across all bills.", ["Paid minus share, across all bills.", "कुल भुगतान में से अपना हिस्सा घटाकर।", "Total payment mein se apna hissa ghatao."]],
["You", ["You", "आप", "Tum"]],
["Former member", ["Former member", "पूर्व सदस्य", "Purana member"]],
["Settled", ["Settled", "हिसाब बराबर", "Clear"]],
["You were not part of this split.", ["You were not part of this split.", "इस बिल में आपका हिस्सा नहीं था।", "Is bill mein tumhara hissa nahi tha."]],
["Delete bill", ["Delete bill", "बिल हटाएँ", "Bill hatao"]],
["No matching bills", ["No matching bills", "ऐसा कोई बिल नहीं मिला, बॉस।", "Aisa bill nahi mila, boss."]],
["पहला बिल कौन डालेगा?", ["No bills yet", "पहला बिल कौन डालेगा, भिड़ू?", "Pehla bill kaun daalega, bhidu?"]],
["Try another name or category.", ["Try another name or category.", "दूसरा नाम या श्रेणी आज़माएँ।", "Doosra naam ya category try karo."]],
["Choose + Add bill to log your first shared expense.", ["Choose + Add bill to log your first shared expense.", "पहले साझा खर्च के लिए बिल जोड़ें।", "Pehla shared bill daalo."]],
["Only you are in this group. Invite others before adding a shared bill.", ["Only you are in this group. Invite others before adding a shared bill.", "अभी टोली में सिर्फ़ आप हैं। साझा बिल जोड़ने से पहले दूसरों को बुलाएँ।", "Abhi sirf tum ho. Shared bill se pehle gang ko bulao."]],
["← Login", ["← Login", "← लॉगिन", "← Login pe jao"]],
["Source code", ["Source code", "सोर्स कोड", "Source code"]],
["कोड का अड्डा", ["Behind the scenes", "अंदर का जुगाड़", "Andar ka jugaad"]],
["↵ Wrap", ["↵ Wrap", "↵ पंक्ति मोड़ें", "↵ Wrap"]],
["Download ↓", ["Download ↓", "डाउनलोड ↓", "Download karo ↓"]],
["View on GitHub ↗", ["View on GitHub ↗", "GitHub पर देखें ↗", "GitHub pe dekho ↗"]],
["Copied ✓", ["Copied ✓", "कॉपी हो गया, बॉस ✓", "Copy ho gaya, boss ✓"]],
["Select & copy", ["Select & copy", "चुनकर कॉपी करें", "Select karke copy karo"]],
["Loading code…", ["Loading code…", "कोड खुल रहा है…", "Code khul raha hai…"]],
["Pause animations", ["Pause animations", "एनिमेशन रोकें", "Animation roko"]],
["Play animations", ["Play animations", "एनिमेशन चलाएँ", "Animation chalao"]]])
for(const [key,hi,mixed] of [
  ['Search bills by name or payer','बिल या भुगतानकर्ता खोजें','Bill ya payer dhoondo'],
  ['Filter by category','श्रेणी से छाँटें','Category se filter karo'],
  ['File contents','फ़ाइल की सामग्री','File ka code'],
  ['Source files','सोर्स फ़ाइलें','Code ki files'],
  ['Gullak / frontend','गुल्लक / फ़्रंटएंड','Gullak / frontend'],
  ['Loading…','खुल रहा है…','Khul raha hai…'],
  ['Could not load expenses. Refresh to retry.','खर्च नहीं दिख पाए। पन्ना फिर से खोलें।','Kharcha load nahi hua. Refresh karo.'],
  ['Could not save. Try again.','सहेज नहीं पाए। फिर कोशिश करें।','Save nahi hua. Phir try karo.'],
  ['My Gullak','मेरी गुल्लक','Meri Gullak']
])words.set(key,[key,hi,mixed])
for(const row of [["Good morning", "सुप्रभात", "Morning, boss"],
["Good afternoon", "शुभ दोपहर", "Lunch break, boss"],
["Good evening", "शुभ संध्या", "Shaam ka salaam"],
["Night owl", "अभी तक जाग रहे हो", "Raat ka hisaab"],
["Still up", "नींद नहीं आई", "Abhi tak jaag rahe ho"],
["Split method", "बँटवारा", "Kaise baantein?"],
["Equal shares", "बराबर हिस्से", "Barabar baanto"],
["Exact amounts", "अलग-अलग रकम", "Jiska jitna"],
["Balanced", "रकम पूरी है", "Hisaab fit!"],
["Repayments", "उधार वापसी", "Udhaar chukao"],
["Paid to", "किसे दिए?", "Kisko diye?"],
["Record only payments already made. No money is sent.", "जो भुगतान हो चुका है वही लिखें। यहाँ से पैसे नहीं जाते।", "Sirf ho chuki payment likho. Yahan se paise nahi jaate."],
["Record repayment", "वापसी दर्ज करें", "Payment likh lo"],
["No repayment due from you.", "आपको कुछ नहीं देना है।", "Tujhe kuch nahi dena."],
["Group activity", "टोली की हलचल", "Gang mein kya chala?"],
["Created group", "टोली बनाई", "Group banaya"],
["Joined group", "टोली में जुड़े", "Entry maari"],
["Added bill", "बिल जोड़ा", "Bill daala"],
["Removed bill", "बिल हटाया", "Bill hataya"],
["Recorded payment", "भुगतान दर्ज किया", "Payment likhi"],
["New activity will appear here.", "नई हलचल यहाँ दिखेगी।", "Nayi activity idhar dikhegi."],
["Balances include repayments.", "बकाया में लौटाई रकम शामिल है।", "Balance mein repayments bhi hain."],
["Monthly budget", "महीने का बजट", "Mahine ka quota"],
["Limit (₹)", "सीमा (₹)", "Limit (₹)"],
["Save budget", "बजट सहेजें", "Budget set karo"],
["Print / PDF", "प्रिंट / PDF", "Print / PDF"],
["Report period", "रिपोर्ट की अवधि", "Kab ki report?"],
["Selected month", "चुना महीना", "Ye mahina"],
["All time", "पूरा हिसाब", "Poora hisaab"],
["Savings goals", "बचत के लक्ष्य", "Bachat ke sapne"],
["Goal name", "लक्ष्य का नाम", "Kiske liye bachat?"],
["Target (₹)", "लक्ष्य (₹)", "Target (₹)"],
["Saved (₹)", "जमा रकम (₹)", "Jama (₹)"],
["+ Add goal", "+ लक्ष्य जोड़ें", "+ Goal jodo"],
["Spent", "खर्च", "Kharcha"],
["Over budget", "बजट से ज़्यादा", "Quota paar"],
["Remaining", "बाकी", "Baaki"],
["Update", "बदलें", "Update karo"],
["Remove goal", "लक्ष्य हटाएँ", "Goal hatao"],
["Theme", "रंग चुनें", "Rang chuno"],
["Month", "महीना", "Mahina"],
["Loading expenses…", "खर्च खुल रहे हैं…", "Hisaab aa raha hai…"]])words.set(row[0],row)
for(const row of [["Install", "इंस्टॉल करें", "Install karo"],
["Install Gullak", "गुल्लक इंस्टॉल करें", "Gullak install karo"],
["Hide amounts", "रकम छुपाएँ", "Paisa chhupao"],
["Show amounts", "रकम दिखाएँ", "Paisa dikhao"],
["Income", "कमाई", "Paisa aaya"],
["Monthly overview", "महीने का हिसाब", "Mahine ka scene"],
["Net balance", "कमाई घटा खर्च", "Kitna bacha"],
["Last six months", "पिछले छह महीने", "Pichhle 6 mahine"],
["Spending by category", "श्रेणी के हिसाब से खर्च", "Paisa kidhar gaya?"],
["No expenses this month.", "इस महीने कोई खर्च नहीं।", "Is mahine kharcha zero!"],
["＋ Add income", "＋ कमाई जोड़ें", "＋ Kamai daalo"],
["Income source", "कमाई का ज़रिया", "Paisa kahaan se aaya?"],
["Salary, freelance, stipend", "वेतन, काम, वज़ीफ़ा", "Salary, stipend ya pocket money"],
["Save income", "कमाई सहेजें", "Kamai save karo"],
["Delete this income?", "यह कमाई हटाएँ?", "Ye kamai hata dein?"],
["Tap Gullak", "गुल्लक को छुएँ", "Gullak ko tap karo"],
["Every coin counts!", "एक-एक सिक्का काम का है!", "Chillar bhi kaam ki hai, bhidu!"],
["Got a goal? Start small.", "थोड़ी-थोड़ी बचत से शुरू करो।", "Thoda thoda jod, boss!"],
["Tea break, boss?", "कटिंग चाय हो जाए?", "Cutting chai ho jaaye?"],
["Check your monthly balance.", "महीने का हिसाब देखो।", "Mahine ka hisaab dekha?"],
["Over your budget this month.", "महीने का बजट पार हो गया।", "Budget paar, bhidu!"],
["You hit your savings goal!", "बचत का लक्ष्य पूरा!", "Goal poora, jhakaas!"]])words.set(row[0],row)
for(const row of [["Split between", "किस-किस में बाँटें?", "Kis-kis ka hissa?"],
["Select all", "सबको चुनें", "Sabko jodo"],
["Choose at least one person", "कम से कम एक साथी चुनें", "Ek saathi toh chuno"],
["Lending & borrowing", "उधार का हिसाब", "Udhaar ka hisaab"],
["To receive", "लेना है", "Lena hai"],
["To repay", "चुकाना है", "Dena hai"],
["＋ New loan", "＋ नया उधार", "＋ Naya udhaar"],
["Direction", "लेन-देन", "Liya ya diya?"],
["I lent", "मैंने दिया", "Maine diya"],
["I borrowed", "मैंने लिया", "Maine liya"],
["Person", "नाम", "Kiska naam?"],
["Save loan", "उधार दर्ज करें", "Udhaar likho"],
["Original amount", "मूल रकम", "Asli rakam"],
["Repayment (₹)", "वापसी (₹)", "Waapsi (₹)"],
["Delete this loan and its history?", "उधार और उसकी सारी वापसी का हिसाब मिटाएँ?", "Poora udhaar aur waapsi ka hisaab mita dein?"],
["Sync status", "मिलान की स्थिति", "Sync ka haal"],
["Offline", "ऑफ़लाइन", "Net nahi hai"],
["Retry sync", "फिर कोशिश करें", "Phir try karo"],
["Pending on this device. Totals update after sync.", "अभी इसी डिवाइस पर है। मिलान के बाद कुल रकम बदलेगी।", "Abhi isi device par hai. Sync ke baad total badlega."],
["Discard", "हटाएँ", "Hatao"],
["Discard pending entry?", "बाकी प्रविष्टि हटाएँ?", "Pending entry hata dein?"],
["Reload ledger", "खाता फिर खोलें", "Khaata phir kholo"],
["Discard unsaved changes?", "बिना सहेजे बदलाव हटाएँ?", "Bina save kiye hata dein?"],
["Synced", "हिसाब मिल गया", "Hisaab sync ho gaya"],
["Waiting to sync", "मिलान बाकी है", "Sync baaki hai"],
["Offline entry only", "अभी सिर्फ़ खर्च दर्ज करें", "Abhi sirf kharcha likho"],
["Saved on this device", "इसी डिवाइस पर सहेजा गया", "Isi device par save ho gaya"],
["Open this group online once before entering bills offline.", "पहले इस टोली को ऑनलाइन खोलें।", "Pehle is toli ko online kholo."],
["Reconnect to make this change.", "बदलाव के लिए इंटरनेट चाहिए।", "Iske liye net chahiye."],
["Open your groups online first.", "पहले अपनी टोली ऑनलाइन खोलें।", "Pehle apni toli online kholo."]])words.set(row[0],row)
for(const row of [["＋ Quick expense entry","＋ झटपट खर्च दर्ज करें","＋ Jhatpat kharcha"],["Save or reload unsaved changes before deleting.","हटाने से पहले बदलाव सहेजें या पेज फिर खोलें।","Delete se pehle changes save karo ya page reload karo."],["Your browser may use an online speech service.","आपका ब्राउज़र ऑनलाइन वाणी सेवा का उपयोग कर सकता है।","Browser online speech service use kar sakta hai."],["Truck Art", "ट्रक कला", "Truck Art"], ["Bahi Khata", "बही खाता", "Bahi Khata"], ["✺ Truck Art", "✺ ट्रक कला", "✺ Truck Art"], ["▤ Bahi Khata", "▤ बही खाता", "▤ Bahi Khata"], ["Quick expense entry", "झटपट खर्च दर्ज करें", "Jhatpat kharcha"], ["Say or type your expense", "अपना खर्च बोलें या लिखें", "Kharcha bolo ya likho"], ["Kal metro mein 60 rupaye kharch kiye", "कल मेट्रो में 60 रुपये खर्च किए", "Kal metro mein 60 rupaye kharch kiye"], ["Voice language", "बोलने की भाषा", "Bolne ki language"], ["Speak", "बोलें", "Bolo"], ["Stop", "रोकें", "Bas karo"], ["Fill details →", "विवरण भरें →", "Details bharo →"], ["Type or say an expense first.", "पहले खर्च बोलें या लिखें।", "Pehle kharcha bolo ya likho."], ["Enter or check the amount manually.", "रकम खुद भरें या जाँचें।", "Rakam khud check karo."], ["Review the details below, then save.", "नीचे विवरण जाँचकर सहेजें।", "Neeche details check karo, phir save karo."], ["Voice entry is unavailable here. You can still type your expense.", "यहाँ बोलकर दर्ज करना उपलब्ध नहीं है। खर्च लिख सकते हैं।", "Yahan voice entry nahi chalegi. Type kar lo."], ["Listening…", "सुन रहे हैं…", "Sun rahe hain…"], ["Could not recognise speech. Try typing instead.", "बात समझ नहीं आई। लिखकर कोशिश करें।", "Samajh nahi aaya. Type kar ke dekho."], ["Could not start microphone. Try typing instead.", "माइक्रोफ़ोन नहीं खुला। लिखकर कोशिश करें।", "Mic nahi khula. Type kar lo."], ["Chai Pe Charcha", "चाय पे चर्चा", "Chai Pe Charcha"], ["Next tip", "अगली सलाह", "Agla jugaad"], ["Deletion scheduled. You have 12 seconds to undo.", "हटाने से पहले 12 सेकंड हैं। वापस ले सकते हैं।", "12 second mein delete hoga. Undo kar lo!"], ["Undo", "वापस लें", "Wapas lo"], ["Deletion cancelled. Please try again.", "हटाना रद्द हुआ। फिर कोशिश करें।", "Delete cancel hua. Phir try karo."]])words.set(row[0],row)
const languages=['en-IN','hi','hi-Latn']
let locale=2
try{const saved=languages.indexOf(localStorage.getItem('gullak-language'));if(saved>=0)locale=saved}catch{}
const picker=document.createElement('select')
picker.id='language'
picker.innerHTML='<option lang="en" value="en-IN">English</option><option lang="hi" value="hi">हिन्दी</option><option lang="hi-Latn" value="hi-Latn">Hinglish</option>'
document.querySelector('.brand').after(picker)
const chooseText=(en,hi,mixed)=>[en,hi,mixed][locale]
function translate(key){
  if(words.has(key))return words.get(key)[locale]
  if(!locale)return key
  const say=(hi,mixed)=>locale===1?hi:mixed
  return key.replace(/^Member (\d+)$/,say('सदस्य $1','Member $1'))
    .replace(/^· (\d+) MEMBERS?$/,say('· $1 सदस्य','· $1 members'))
    .replace(/^(\d+) bills? · All time$/,say('$1 बिल · अब तक','$1 bills · Ab tak'))
    .replace(/^Your share · /,say('आपका हिस्सा · ','Tumhara hissa · '))
    .replace(/^(Gets back|Owes|Paid|Share) (?=₹)/,(_,k)=>({ 'Gets back':say('मिलेंगे','Milenge'),Owes:say('देने हैं','Dene hain'),Paid:say('दिए','Diye'),Share:say('हिस्सा','Hissa') }[k]+' '))
    .replace(/^Equal split · (\d+) members?$/,say('बराबर बँटवारा · $1 सदस्य','Barabar split · $1 members'))
    .replace(/^Split equally among (\d+) members$/,say('$1 सदस्यों में बराबर बाँटें','$1 members mein barabar baanto'))
    .replace(/^([₹\d].*?) · (\d+) members$/,(_,v,n)=>v.replace(/ each$/,say(' प्रति व्यक्ति',' har ek ka'))+' · '+n+say(' सदस्य',' members'))
    .replace(/^(\d+) of (\d+)$/,say('$2 में से $1','$2 mein se $1'))
    .replace(/^(\d+) entr(y|ies)$/,say('$1 खर्च','$1 entries'))
    .replace(/^(HTML|CSS|JavaScript|SVG) · (\d+) lines/,say('$1 · $2 पंक्तियाँ','$1 · $2 lines'))
    .replace(/^(Email verified|Google linked) · Google linked$/,(_,s)=>translate(s)+' · '+translate('Google linked'))
}
const originals=new WeakMap()
const skip='pre,svg,#language,#address,#preview-name,#portrait,.group-entry,.expense b,.bill summary b,[data-original]'
function localize(node){
  if(node.nodeType===3){
    const el=node.parentElement
    if(!el||el.closest(skip)||!node.data.trim())return
    if(!originals.has(node))originals.set(node,node.data)
    const value=originals.get(node).replace(/\S[\s\S]*\S|\S/,s=>translate(s))
    if(node.data!==value)node.data=value
    return
  }
  if(node.nodeType!==1||node.matches(skip)&&node.tagName!=='PRE')return
  if(node.matches('[lang]:not(option)'))node.lang=languages[locale]
  if(node.matches('option:not([value])'))node.value=node.textContent
  for(const attr of ['placeholder','aria-label','title']){
    if(!node.hasAttribute(attr)||node.id==='profile-link')continue
    const name='data-base-'+attr
    if(!node.hasAttribute(name))node.setAttribute(name,node.getAttribute(attr))
    if(node.id!=='motion')node.setAttribute(attr,translate(node.getAttribute(name)))
  }
  if(node.tagName!=='PRE')node.childNodes.forEach(localize)
}
function applyLocale(){
  picker.value=document.documentElement.lang=languages[locale]
  picker.setAttribute('aria-label',chooseText('Language','भाषा','Language chuno'))
  document.title='Gullak · '+chooseText('Everyday expenses','रोज़ का खर्च','Roz ka kharcha')
  localize(document.body)
  if(document.body.classList.contains('masked'))root.dispatchEvent(new Event('remask'))
  setMotion()
}
picker.onchange=()=>{
  locale=picker.selectedIndex
  try{localStorage.setItem('gullak-language',languages[locale])}catch{}
  applyLocale()
  deck?.refresh()
  root.querySelectorAll('.calendar-field').forEach(b=>b.refreshLabel())
  document.querySelector('#find-bill')?.oninput?.()
  document.querySelector('#bill-form')?.oninput?.()
}
new MutationObserver(records=>{
  for(const record of records)if(!record.target.closest('pre'))record.addedNodes.forEach(localize)
}).observe(document.body,{childList:true,subtree:true})

applyLocale()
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
// The shell stays put. Only the selected section participates in layout.
const screenLabels=[
 ['Link mobile number','मोबाइल नंबर जोड़ें','Number jodo'],
 ['Mobile + Email','मोबाइल + ईमेल','Mobile + Email'],
 ['Mobile number','मोबाइल नंबर','Mobile number'],
 ['Email me a code','ईमेल पर कोड भेजें','Email pe code bhejo'],
 ['Email OTP','ईमेल का कोड','Email wala OTP'],
 ['Verify & sign in','कोड जाँचें और लॉग इन करें','Code check karo'],
 ['Code sent to','कोड यहाँ भेजा गया','Code gaya'],
 ['Start again','फिर से शुरू करें','Dobara shuru karo'],
 ['Only your email is verified. Your number is saved as a contact.','सिर्फ़ ईमेल की पुष्टि होगी। नंबर संपर्क के लिए रहेगा।','Email verify hoga. Number contact ke liye save hoga.'],
 ['Enter a valid mobile number with country code.','देश के कोड के साथ सही नंबर डालें।','Country code ke saath sahi number daalo.'],
 ['Your email is verified. Your existing mobile number was kept.','ईमेल की पुष्टि हुई। पुराना नंबर रखा गया।','Email verified. Purana number hi rakha hai.'],
 ['Signed in, but the mobile number could not be saved.','लॉग इन हुआ पर नंबर सेव नहीं हुआ।','Login ho gaya par number save nahi hua.'],

 ['Group polls','टोली का मतदान','Gang ki voting'],['Purchase or budget proposal','खरीद या बजट का प्रस्ताव','Kya khareedein, kitna kharch karein?'],
 ['₹500 per person for dinner?','खाने के लिए ₹500 प्रति व्यक्ति?','Dinner ka ₹500 per head?'],
 ['Create poll','मतदान शुरू करें','Voting shuru karo'],['Close poll','मतदान बंद करें','Voting band karo'],['Closed','मतदान समाप्त','Voting khatam'],
 ['No polls yet','अभी कोई प्रस्ताव नहीं है','Pehla poll banao!'],['Yes','हाँ','Haan'],['No','नहीं','Nahi'],
 ['Polls need database setup.','मतदान की सुविधा अभी तैयार नहीं है।','Voting ka setup baaki hai.'],
 ['Could not sync polls. Refresh and try again.','मतदान अपडेट नहीं हुआ। फिर कोशिश करें।','Poll sync nahi hua. Refresh karo.'],
 ['Payment reminder','भुगतान की याद','Udhaar yaad dilao'],['Message','संदेश','Message'],['Open WhatsApp','WhatsApp खोलें','WhatsApp kholo'],
 ['Remind on WhatsApp','WhatsApp पर याद दिलाएँ','WhatsApp pe yaad dilao'],
 ['Total spending','कुल खर्च','Kul kharcha'],['Section','अनुभाग','Hissa'],['Previous','पिछला','Peechhe'],['Next','अगला','Aage'],
 ['Page','पन्ना','Panna'],['Overview','एक नज़र','Ek nazar'],['Expenses','खर्चे','Kharche'],
 ['Add expense','खर्च जोड़ें','Kharcha jodo'],['Budget & reports','बजट और रिपोर्ट','Budget aur report'],
 ['Account & passkey','खाता और पासकी','Account aur passkey'],['Activity','हलचल','Halchal'],
 ['Balances','बाकी हिसाब','Baaki hisaab'],['Bills list','बिल सूची','Bill ki list'],
 ['Join a group','टोली से जुड़ें','Toli join karo'],['Split bill','बिल बाँटें','Bill baanto'],
 ['Review bill','बिल जाँचें','Bill dekho'],['Entry','विवरण','Details'],['Split','बँटवारा','Bantwaara'],
 ['Show amounts to use this section.','यह हिस्सा देखने के लिए रकम दिखाएँ।','Iske liye rakam dikhao.'],
 ['Edit profile','प्रोफ़ाइल बदलें','Profile badlo'],['Income','आय','Kamaai'],['Change file','फ़ाइल बदलें','File badlo'],
 ['Earlier columns','पिछले कॉलम','Pichhle column'],['Later columns','अगले कॉलम','Agle column'],
 ['All spaces','मुख्य पन्ना','Wapas home'],['All groups','सभी टोलियाँ','Saari toliyaan'],['Back','वापस','Wapas']
]
for(const line of screenLabels)if(!words.has(line[0]))words.set(line[0],line)
const launchQuick=path==='/personal'&&new URLSearchParams(location.hash.split('?')[1]).has('quick')
let deck
function mountScreen(mode){
  if(deck)return
  document.body.classList.add('desk')
  homeHeader()
  const frame=document.createElement('div')
  frame.id='desk';frame.dataset.mode=mode
  frame.innerHTML=`<div class="switchboard"><div class="rail"></div><select aria-label="Section"></select></div>
    <div class="sheet"><div class="window"></div>
    <div class="turn" hidden><button type="button" aria-label="Previous">←</button>
      <label><span>Page</span> <input aria-label="Page" type="number" min="1" value="1"> / <b>1</b></label>
      <button type="button" aria-label="Next">→</button></div></div>`
  root.before(frame)
  const get=s=>frame.querySelector(s)
  const pane=get('.window'),rail=get('.rail'),select=get('.switchboard select'),pager=get('.turn')
  pane.append(root)
  const veil=document.createElement('button')
  veil.className='veil';veil.textContent='Show amounts to use this section.'
  veil.onclick=()=>document.getElementById('privacy').click()
  pane.after(veil)
  const prev=pager.firstElementChild,next=pager.lastElementChild,number=get('.turn input')
  let page=0,stops=[0],height=0,scope='',tab='',ticket=0
  const isCode=mode==='source'
  function surface(){return isCode?root.querySelector('pre'):pane}
  function jump(index){
    const view=surface()
    if(!view)return
    page=Math.max(0,Math.min(stops.length-1,Math.trunc(index)||0))
    view.scrollTop=stops[page]
    prev.disabled=!page;next.disabled=page===stops.length-1
    number.value=page+1;number.max=stops.length;get('.turn b').textContent=stops.length
    if(!isCode){
      // Hide the beginning of a row that belongs on the following page.
      const cut=next.disabled?0:Math.max(0,height-(stops[page+1]-stops[page]))
      const panel=!pager.hidden&&!['history','totals'].includes(tab)&&mode!=='login'&&!(mode==='groups'&&tab==='overview')
      pane.style.clipPath=panel?'inset(0 0 '+cut+'px 0 round 16px)':cut?'inset(0 0 '+cut+'px 0)':''
    }
  }
  function measure(){
    ticket=0
    const view=surface()
    if(!view||!view.clientHeight){pager.hidden=true;return}
    let pos=stops[page]||0
    pager.hidden=!isCode
    if(!isCode&&view.scrollHeight<=view.clientHeight+1){
      stops=[0];jump(0);return
    }
    pager.hidden=false
    height=view.clientHeight
    if(!height)return
    const max=view.scrollHeight-height
    stops=[0]
    if(isCode){
      const line=parseFloat(getComputedStyle(view).lineHeight)
      const step=Math.max(1,Math.floor((height-12)/line))*line
      for(let offset=step;offset<max;offset+=step)stops.push(offset)
      if(max>0)stops.push(max)
    }else{
      const origin=view.getBoundingClientRect().top-view.scrollTop
      const blocks=[]
      for(const el of root.querySelectorAll('article,summary,label,button,input,textarea,select,h2,h3,h4,p,progress,.line,.cash>div,.analysis>div,.bars,.quick-entry,#shares,.profile-grid fieldset,.group-entry,.inviteQR,.breakdown,.toli-summary>div,#goals form,.loan,.bill,.person,.quick-buttons')){
        const r=el.getBoundingClientRect()
        if(r.height&&r.height<height-16)blocks.push([Math.floor(r.top-origin)-5,Math.ceil(r.bottom-origin)+5])
      }
      blocks.sort((a,b)=>a[0]-b[0])
      let start=0,i=0
      // Don't create a final page containing only a card's bottom padding.
      const lastBlock=blocks.reduce((bottom,r)=>Math.max(bottom,r[1]),0)
      const limit=lastBlock&&lastBlock<=max+height&&lastBlock>max+height-48?lastBlock-height:max
      while(start<limit-1){
        const end=start+height
        while(i<blocks.length&&blocks[i][1]<=end)i++
        let at=end
        for(let j=i;j<blocks.length&&blocks[j][0]<end;j++){
          if(blocks[j][0]>start+10&&blocks[j][1]>end){at=blocks[j][0];break}
        }
        stops.push(at);start=at
      }
      // Leave enough trailing room to align the final entry with the page edge.
      pane.style.setProperty('--tail',Math.max(0,start-max)+'px')
    }
    const dest=stops.findLastIndex(n=>n<=pos+1)
    jump(dest)
  }
  function refresh(reset=false){
    if(reset){page=0;stops=[0];if(surface())surface().scrollTop=0}
    if(!window.requestAnimationFrame||ticket)return
    ticket=requestAnimationFrame(()=>{pane.style.setProperty('--tail','0px');measure()})
  }
  function reveal(el){
    if(isCode||!el?.getClientRects().length)return
    const y=el.getBoundingClientRect().top-pane.getBoundingClientRect().top+pane.scrollTop
    jump(stops.findLastIndex(n=>n<=y+1))
  }
  prev.onclick=()=>jump(page-1);next.onclick=()=>jump(page+1)
  number.onchange=()=>jump(Number(number.value)-1)
  number.onkeydown=e=>{if(e.key==='Enter')number.blur()}
  root.addEventListener('focusin',e=>reveal(e.target))
  // Make tabbing through a long form follow the same page boundaries as the buttons.
  pane.addEventListener('scroll',()=>{
    if(!isCode&&Math.abs(pane.scrollTop-stops[page])>1&&!ticket)jump(page)
  })
  root.addEventListener('invalid',e=>{if(e.target.closest('#bill-form'))billStep(e.target.closest('.participants,#shares')||e.target.validity.customError?1:0);refresh();setTimeout(()=>reveal(e.target),35)},true)
  document.addEventListener('keydown',e=>{
    if(document.querySelector('dialog[open]')||pager.hidden||e.target.matches('input,textarea,select'))return
    if(['PageDown','PageUp'].includes(e.key)){e.preventDefault();jump(page+(e.key==='PageDown'?1:-1))}
  })
  const schedule=()=>refresh()
  if(window.ResizeObserver){
    const observer=new ResizeObserver(schedule)
    observer.observe(root);observer.observe(frame)
    new MutationObserver(records=>{if(records.some(r=>r.type==='childList'||r.attributeName==='open'))refresh()}).observe(root,{subtree:true,childList:true,attributes:true,attributeFilter:['open']})
    window.addEventListener('resize',schedule)
    document.fonts?.ready.then(schedule)
  }
  function choose(id){
    tab=id;frame.dataset.tab=id
    select.value=id
    rail.querySelectorAll('[data-tab]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.tab===id)))
    root.querySelectorAll('[data-views]').forEach(el=>el.classList.toggle('offpage',!el.dataset.views.split(' ').includes(id)))
    const bill=root.querySelector('#bill-form'),invite=root.querySelector('#invite-box')
    if(id==='polls'&&!document.body.classList.contains('masked'))root.querySelector('.polls')?.load()
    if(bill)bill.hidden=id!=='add'
    if(invite)invite.hidden=id!=='invite'
    root.querySelector('#invite')?.setAttribute('aria-expanded',String(id==='invite'))
    if(root.querySelector('#new-bill'))root.querySelector('#new-bill').setAttribute('aria-expanded',String(id==='add'))
    const masked=document.body.classList.contains('masked')
    frame.classList.toggle('private-view',masked&&['add','income','budget','goals','loans','repay','tip','polls'].includes(id))
    refresh(true)
  }
  function configure(key,items,initial,backLabel,backTarget){
    rail.replaceChildren();select.replaceChildren()
    const old=get('.switchboard>.desk-back')
    old?.remove()
    if(backLabel){
      const back=document.createElement('a')
      back.className='desk-back';back.href=backTarget||'#groups'
      back.innerHTML='<span aria-hidden="true">←</span> <span>'+backLabel+'</span>'
      if(!backTarget)back.onclick=e=>{e.preventDefault();cancelDelete();update({code:''})}
      get('.switchboard').prepend(back)
    }
    for(const [id,name] of items){
      const b=document.createElement('button')
      b.type='button';b.dataset.tab=id;b.textContent=name
      b.onclick=()=>choose(id)
      rail.append(b);select.add(new Option(name,id))
    }
    select.onchange=()=>choose(select.value)
    get('.switchboard').classList.toggle('single',items.length<=1)
    const nextTab=scope===key&&items.some(([id])=>id===tab)?tab:initial
    scope=key;choose(nextTab)
  }
  deck={configure,choose,refresh,reveal,get active(){return tab}}
  if(mode==='login'||isCode)get('.switchboard').hidden=true
  if(mode==='login')refresh()
}
function markViews(map){
  for(const [selector,views] of Object.entries(map))
    root.querySelectorAll(selector).forEach(el=>el.dataset.views=views)
}
function arrangeSpending(offline=false){
  mountScreen(group?'groups':'personal')
  const q=s=>root.querySelector(s)
  if(!group){
    markViews({
      ':scope>a:first-child,:scope>h2':'none',
      '.insights:not(.loans)':'overview income', '.analysis,.insights:not(.loans) .cash':'overview',
      '.insights:not(.loans) .earn,.credits':'income',
      '.planner':'budget goals','.planner>section:first-child':'budget','.planner>section:last-child':'goals',
      '.loans':'loans','.ledger':'add totals','.ledger>section':'totals','.ledger>form':'add',
      '.history,:scope>article':'history','.charcha':'tip'
    })
    const entries=[['overview','Monthly overview'],['add','Add expense'],['history','Expense history'],['income','Income'],['budget','Budget & reports'],['goals','Savings goals'],['loans','Lending & borrowing'],['totals','Total spending'],['tip','Chai Pe Charcha']]
    deck.configure('personal',offline?[entries[1]]:entries,offline||launchQuick?'add':'overview','All spaces','#home')
    return
  }
  if(!team){
    const invite=q('[name=code]')?.value
    markViews({':scope>a:first-child,.toli-title':'none','.directory':'groups','.group-actions':'create join','[data-action=create]':'create','[data-action=join]':'join'})
    const entries=[['groups','Your groups'],['create','New group'],['join','Join a group']]
    deck.configure('directory',offline?[entries[0]]:entries,invite?'join':'groups','All spaces','#home')
    if(invite)deck.choose('join')
    return
  }
  markViews({'.top-tools':'none','.toli-title,.toli-summary':'overview','.toli-layout':'bills members','.bill-book':'bills','.balances':'members','.extras':'repay activity','.extras>section:first-child':'repay','.extras>section:last-child':'activity'})
  const items=[['overview','Overview'],['add','＋ Add bill'],['bills','Group bills'],['members','Balances'],['repay','Repayments'],['polls','Group polls'],['activity','Group activity'],['invite','Invite']]
  const button=q('#new-bill')
  button.onclick=()=>deck.choose('add')
  q('#cancel-bill').onclick=()=>{if(offline)update({code:''});else deck.choose('overview')}
  if(q('#invite'))q('#invite').onclick=()=>deck.choose('invite')
  const refresh=q('.top-tools button:last-child')
  if(refresh)q('.toli-title .tools').append(refresh)
  deck.configure('team-'+team,offline?[items[1]]:items,offline?'add':'overview','All groups')
  billStep(0)
}
function billStep(n){
  const form=root.querySelector('#bill-form')
  if(!form)return
  form.dataset.step=n
  form.querySelectorAll('[data-stage]').forEach(b=>b.setAttribute('aria-pressed',String(+b.dataset.stage===n)))
  deck?.refresh(true)
}

setupPlus()
setupApp()
start().catch(error=>{login();root.querySelector('[role=status]').textContent=error.message})
function homeHeader(){
  const header=document.querySelector('header'),nav=header.querySelector('nav')
  const theme=header.querySelector('#theme')
  const menu=document.createElement('button')
  menu.id='home-menu';menu.type='button'
  menu.innerHTML='<i aria-hidden="true"></i><span>Menu</span>'
  nav.id='home-options'
  menu.setAttribute('aria-controls',nav.id)
  const profile=nav.querySelector('#profile-link')
  if(profile)header.insertBefore(profile,nav)
  header.insertBefore(menu,nav)
  const outboxEl=document.getElementById('outbox')
  if(outboxEl)nav.prepend(outboxEl)
  nav.append(motion)
  const layout=()=>{
    const narrow=window.innerWidth<880
    if(narrow&&picker.parentNode!==nav)nav.prepend(picker,theme)
    if(!narrow&&picker.parentNode!==header)(profile||menu).before(picker,theme)
  }
  function toggle(open){
    menu.setAttribute('aria-expanded',String(open))
    nav.hidden=!open
  }
  menu.onclick=()=>toggle(nav.hidden)
  nav.addEventListener('click',e=>{if(e.target.closest('button,a'))toggle(false)})
  document.addEventListener('keydown',e=>{
    if(e.key==='Escape'&&!nav.hidden){toggle(false);menu.focus()}
  })
  const outside=e=>{if(!menu.contains(e.target)&&!nav.contains(e.target))toggle(false)}
  document.addEventListener('pointerdown',outside)
  document.addEventListener('focusin',outside)
  toggle(false)
  layout()
  window.addEventListener('resize',layout)
}
function homeSpaces(){
  document.body.classList.add('home-screen')
  homeHeader()
  const parts=profileName().split(/\s+/)
  const name=parts.length<=3?parts[0]:profileName()
  const wallet='<path fill="#ffca54" d="M6 19 27 6l8 14"/><path fill="#fff1be" d="M11 20 36 9l5 14"/><rect x="4" y="17" width="39" height="26" rx="5" fill="#259880"/><path d="M6 23h34" stroke-dasharray="2 4"/><rect x="29" y="26" width="17" height="11" rx="3" fill="#ffcb57"/><circle cx="35" cy="31.5" r="1.3"/>'
  const crew='<path d="M3 38v-5a10 10 0 0 1 20 0v5zM25 38v-5a10 10 0 0 1 20 0v5z" fill="#f7895e"/><circle cx="13" cy="17" r="7" fill="#ffe1a8"/><circle cx="35" cy="17" r="7" fill="#ffe1a8"/><path fill="#ffcd56" d="M10 43v-5a14 14 0 0 1 28 0v5z"/><circle cx="24" cy="20" r="9" fill="#fff2d5"/>'
  function card(url,icon,kicker,scope,title,description){
    return `<a class="space-link" href="#${url}">
      <svg aria-hidden="true" viewBox="0 0 48 48" stroke="#173b38" stroke-width="2.4" stroke-linejoin="round" stroke-linecap="round">${icon}</svg>
      <small><span lang="hi">${kicker}</span> · ${scope}</small>
      <h3>${title}</h3><p>${description}</p>
      <span class="go" aria-hidden="true">→</span></a>`
  }
  root.innerHTML='<div class="home-title"><small class="hello">✦ <span lang="hi">क्या हाल है</span>'+(name?', <span data-original>'+escapeText(name)+'</span>':'')+'?</small><h2 class="desi" lang="hi">आज किसका हिसाब करें?</h2></div>'+
    '<div class="home-spaces">'+card('personal',wallet,'अपनी जेब','PRIVATE','Personal spending','Track your daily spending by category.')+
    card('groups',crew,'अपनी टोली','SHARED','Group spending','Join with a code, split bills and check balances.')+'</div>'+
    '<div class="home-actions"><a class="quick-link" href="#personal?quick=1">＋ Quick entry</a></div>'
  welcome()
  mascotAction()
  const actions=root.querySelector('.home-actions')
  palPicker(actions)
  chaiCharcha(root)
  const tea=root.querySelector('.charcha')
  tea.append(tea.querySelector('button'))
}
function renderPage(){
if (path === '/home') {
  homeSpaces()
} else if (path === '/source') {
  sourcePage()
} else if (group || path === '/personal') {
  root.innerHTML = back + '<p>Loading expenses…</p>'
  update()
}

}
function sourcePage(signedIn){
  mountScreen('source')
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
  const fileMenu=document.createElement('select')
  fileMenu.setAttribute('aria-label','Change file')
  files.forEach(([name],i)=>fileMenu.add(new Option(name,i)))
  fileMenu.onchange=()=>openFile(fileMenu.selectedIndex)
  get('.files').before(fileMenu)
  const pan=document.createElement('div')
  pan.className='pan'
  pan.innerHTML='<button aria-label="Earlier columns">←</button><button aria-label="Later columns">→</button>'
  pan.firstChild.onclick=()=>pre.scrollLeft-=Math.max(60,pre.clientWidth-95)
  pan.lastChild.onclick=()=>pre.scrollLeft+=Math.max(60,pre.clientWidth-95)
  get('.code-foot').prepend(pan)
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
    fileMenu.selectedIndex=index
    const [file,language]=files[index]
    Array.from(get('.files').children).forEach((b,i)=>b.setAttribute('aria-pressed',String(i===index)))
    copy.disabled=true
    copy.textContent='Copy code'
    download.href='./'+file
    get('strong').textContent=language
    pre.textContent=translate('Loading…')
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
      pre.scrollTop=pre.scrollLeft=0;deck.refresh(true)
      get('strong').textContent=language+' · '+lines.length+' lines · '+(new Blob([code]).size/1024).toFixed(1)+' KB'
      copy.disabled=false
    }catch{
      if(request===version)pre.textContent=chooseText('Cannot open '+file+'. Select it to retry.',file+' नहीं खुली। फिर से चुनें।',file+' nahi khuli. Phir select karo.')
    }
  }
  files.forEach(([name,,icon,color],i)=>{
    const b=document.createElement('button')
    b.innerHTML='<b aria-hidden="true" style="color:'+color+'">'+escapeText(icon)+'</b> '+name
    b.onclick=()=>openFile(i)
    get('.files').append(b)
  })
  wrap.onclick=()=>{
    wrap.setAttribute('aria-pressed',String(pre.classList.toggle('wrapped')))
    pre.scrollLeft=0;deck.refresh(true)
  }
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

// Each account has its own outbox. Replays use the same server receipt ID.
let replaying=false,dirty=false,entryOnly=false
const outbox=()=> 'gullak.outbox.'+current.id+'.'
const rosterKey=code=>'gullak.roster.'+current.id+'.'+code
function readOutbox(){
  try{return Object.keys(localStorage).filter(k=>k.startsWith(outbox())).map(k=>JSON.parse(localStorage.getItem(k))).filter(x=>x?.account===current.id).sort((a,b)=>a.queued-b.queued)}catch{return []}
}
function notice(message=''){
  const area=document.getElementById('outbox')
  if(!area)return
  const list=readOutbox()
  area.hidden=!list.length&&!message&&navigator.onLine&&!entryOnly
  area.innerHTML=`<div class="line"><strong>${navigator.onLine?'Sync status':'Offline'}</strong><span role="status">${escapeText(message)}</span>${list.length?'<button type="button" id="retry">Retry sync</button>':''}</div>`
  if(list.length){
    area.querySelector('#retry').onclick=()=>flush(true)
    area.insertAdjacentHTML('beforeend','<p>Pending on this device. Totals update after sync.</p>')
    for(const p of list){
      const item=document.createElement('div')
      item.className='queued'
      item.innerHTML=`<b data-original>${escapeText(p.title)}</b> · <span>${p.space==='groups'?'Group spending':'Personal spending'}</span> · ${escapeText(p.day)} <span class="qmoney">${money(p.amount)}</span>`
      if(p.issue){
        const reason=document.createElement('span')
        reason.textContent=' · '+p.issue
        const discard=document.createElement('button')
        discard.textContent='Discard'
        discard.onclick=async()=>{if(await ask(translate('Discard pending entry?'),'Discard')){localStorage.removeItem(outbox()+p.request);notice()}}
        item.append(reason,discard)
      }
      area.append(item)
    }
  }
  if(entryOnly||dirty&&message){
    const refresh=document.createElement('button')
    refresh.textContent='Reload ledger'
    refresh.onclick=async()=>{if(!dirty||await ask(translate('Discard unsaved changes?'),'Discard changes'))location.reload()}
    area.append(refresh)
  }
}
function initSync(){
  const el=document.createElement('aside')
  el.id='outbox';root.before(el)
  root.addEventListener('input',e=>{if(e.target.closest('form')&&!e.target.closest('.polls'))dirty=true})
  window.addEventListener('offline',()=>notice())
  window.addEventListener('online',()=>flush(true))
  window.addEventListener('storage',e=>{if(e.key?.startsWith(outbox()))notice()})
  window.addEventListener('focus',()=>flush())
  setInterval(()=>flush(),30000)
  notice()
  setTimeout(()=>flush(),600)
}
async function sendEntry(payload){
  const response=await client.rpc('gullak_sync',{payload})
  if(response.error)throw Object.assign(new Error(response.error.message),{rejected:response.status>=400&&response.status<500&&![401,408,429].includes(response.status)})
  return response.data
}
async function flush(force=false){
  if(!navigator.onLine||loading||replaying||!current||!document.getElementById('outbox'))return
  const items=readOutbox().filter(p=>force||!p.issue)
  if(!items.length&&!force)return
  replaying=true
  let saved=false
  try{
    for(const p of items){
      try{
        await sendEntry(p)
        localStorage.removeItem(outbox()+p.request)
        saved=true
      }catch(err){
        if(err.rejected)localStorage.setItem(outbox()+p.request,JSON.stringify({...p,issue:err.message}))
        else break
      }
    }
    if(!dirty&&!root.querySelector('.polls input')?.value&&!loading&&(saved||entryOnly||force)&&(path==='/personal'||group))await update({},root.querySelector('[type=month]')?.value)
    notice(saved?'Synced':readOutbox().length?'Waiting to sync':'')
  }finally{replaying=false}
}
function cachedForm(payload){
  const code=payload.code||''
  const cached=JSON.parse(sessionStorage.getItem(rosterKey(code))||'null')
  if(group&&code&&!cached)throw Error('Open this group online once before entering bills offline.')
  const data=group?(cached||{groups:[],members:[],team:''}):{team:''}
  team=data.team
  render({...data,rows:[]})
  root.querySelectorAll('.insights,.planner,.history,.ledger section,.expense,.toli-summary,.toli .extras,.charcha,.group-actions,#invite,.bill-book,.balances').forEach(el=>el.remove())
  if(group&&team)root.querySelector('.toli-layout')?.remove()
  if(group&&!team&&!data.groups.length)root.querySelector('.directory').textContent='Open your groups online first.'
  if(!group)root.querySelector('article')?.remove()
  root.querySelector('.ledger')?.classList.add('solo-entry')
  if(group&&team)root.querySelector('#new-bill').click()
  calendarFields()
  arrangeSpending(true)
  entryOnly=true
  dirty=false
  notice('Offline entry only')
}
async function update(values = {},month,deposit=false) {
  if(loading)return
  if(values.action&&values.action!=='delete')cancelDelete()
  loading=true
  root.inert=true
  const payload={code:team,space:group?'groups':'personal',...values,account:current.id}
  const add=payload.action==='add'
  let stored=false,data
  try{
    if(add||['loan','return'].includes(payload.action))payload.request=crypto.randomUUID()
    if(add){
      payload.queued=Date.now()
      localStorage.setItem(outbox()+payload.request,JSON.stringify(payload))
      stored=true
    }
    if(!navigator.onLine)throw Error('Reconnect to make this change.')
    data=await during("चिल्लर गिन रहे हैं…",()=>sendEntry(payload))
    if(stored)localStorage.removeItem(outbox()+payload.request)
    team=data.team
    if(group)try{
      const {groups,members,names}=data
      sessionStorage.setItem(rosterKey(''),JSON.stringify({team:'',groups,members:[]}))
      if(team)sessionStorage.setItem(rosterKey(team),JSON.stringify({team,groups,members,names}))
    }catch{}
    entryOnly=false;dirty=false
    render(data,month)
    calendarFields()
    arrangeSpending()
    notice()
    if(add||deposit)coinFlight(deposit||payload.category==='Income')
  }catch(error){
    if(!data&&stored&&!error.rejected){
      const f=group?root.querySelector('#bill-form'):root.querySelector(payload.category==='Income'?'.earn form':'.ledger form')
      if(f){
        f.elements.title.value='';f.elements.amount.value=''
        if(group){f.querySelectorAll('#shares input').forEach(i=>i.value='0');f.oninput()}
      }
      dirty=false
      notice('Saved on this device')
      coinFlight(payload.category==='Income')
    }else if(!data&&!payload.action&&!error.rejected){
      try{cachedForm(payload)}catch(e){tell(translate(e.message))}
    }else{
      if(stored&&error.rejected)localStorage.removeItem(outbox()+payload.request)
      if(!root.querySelector('form'))root.innerHTML=back+'<p>Could not load expenses. Refresh to retry.</p>'
      tell(translate(error.message))
    }
  }finally{root.inert=false;loading=false}
}
function loanBook(loans){
  const book=document.createElement('section')
  book.className='insights loans'
  const left=l=>l.amount-l.paid
  const balance=d=>loans.filter(l=>l.direction===d).reduce((n,l)=>n+left(l),0)
  const date=new Date().toLocaleDateString('sv-SE',{timeZone:'Asia/Kolkata'})
  book.innerHTML=`<h3>Lending &amp; borrowing</h3>
    <div class="cash"><div><span>To receive</span><b>${money(balance('lent'))}</b></div><div><span>To repay</span><b>${money(balance('borrowed'))}</b></div></div>
    <details class="earn"><summary>＋ New loan</summary>
    <form data-action="loan"><div class="fields">
    <label>Direction<select name="direction"><option value="lent">I lent</option><option value="borrowed">I borrowed</option></select></label>
    <label>Person<input name="title" maxlength="60" required pattern=".*\\S.*"></label>
    <label>Amount (₹)<input type="number" name="amount" min=".01" step=".01" max="1000000000" required></label>
    <label>Date<input type="date" name="day" value="${date}" required></label></div><button>Save loan</button></form></details>
    ${loans.map(l=>`<details class="loan"><summary><b data-original>${escapeText(l.person)}</b> · <span>${l.direction==='lent'?'I lent':'I borrowed'}</span> · ${escapeText(l.day)} <strong>${left(l)?money(left(l)):'<span>Settled</span>'}</strong></summary>
    <p><span>Original amount</span> ${money(l.amount)}</p>
    ${l.history.map(h=>`<p>${new Date(h.stamp).toLocaleDateString('en-IN',{timeZone:'Asia/Kolkata'})} · ${money(h.amount)}</p>`).join('')}
    ${left(l)?`<form data-action="return"><input type="hidden" name="id" value="${escapeText(l.id)}"><label>Repayment (₹)<input name="amount" type="number" min=".01" max="${left(l)/100}" step=".01" value="${left(l)/100}" required></label><button>Record repayment</button></form>`:''}
    <button type="button" data-loan="${escapeText(l.id)}">Delete</button></details>`).join('')}`
  root.querySelector('.planner').after(book)
  book.querySelectorAll('[data-loan]').forEach(b=>b.onclick=async()=>{if(await ask(translate('Delete this loan and its history?')))update({action:'removeLoan',id:b.dataset.loan})})
}
const categories = ['Food','Metro','Cab','Shopping','Entertainment','Bills','Other']
const billIcons = ['🍽️','🚇','🚕','🛍️','🎬','🧾','🪙']
function portion(amount, count, index){
  if(index<0 || !count) return 0
  return Math.floor(amount/count)+Number(index<amount%count)
}
function memberText(p){
  if(!p)return 'Former member'
  return p.named?'<bdi data-original>'+escapeText(p.label)+'</bdi>':escapeText(p.label)
}
function showGroups({groups,members,rows,events=[],allocations={},names={}}){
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
    const invite=sessionStorage.getItem('gullak-invite')
    if(invite){
      const field=root.querySelector('[name=code]')
      field.value=invite
      sessionStorage.removeItem('gullak-invite')
      history.replaceState(null,'',base+'#groups')
      field.focus()
    }
    return
  }
  const title=groups.find(g=>g.code===team)?.title||'Group'
  const me=members.find(m=>m.me)?.id
  const labels=members.map(m=>String(names[m.id]||'').trim())
  const people=new Map(members.map((m,i)=>{
    const name=labels[i]
    const duplicate=labels.filter(n=>n.toLowerCase()===name.toLowerCase()).length>1
    const label=m.me?'You':!name?'Member '+(i+1):name+(duplicate||/^you$/i.test(name)?' · '+(i+1):'')
    return [m.id,{...m,label,named:!!name&&!m.me,number:i+1,paid:0,share:0}]
  }))
  let total=0
  const bills=rows.map(r=>{
    const ids=JSON.parse(r.shares)
    const payer=people.get(r.payer)
    if(payer)payer.paid+=r.amount
    total+=r.amount
    ids.forEach((id,i)=>{const p=people.get(id);if(p)p.share+=allocations[r.id]?.[i]??portion(r.amount,ids.length,i)})
    return {...r,ids,by:payer?.label||'Former member'}
  })
  const self=people.get(me)
  for(const p of people.values())p.balance=p.paid-p.share
  for(const e of events)if(e.kind==='repay'){
    people.get(e.actor).balance+=e.amount
    people.get(e.recipient).balance-=e.amount
  }
  const net=self.balance
  const today=new Date().toLocaleDateString('sv-SE',{timeZone:'Asia/Kolkata'})
  const options=categories.map(c=>'<option>'+c+'</option>').join('')
  const direction=n=>n>0?'credit':n<0?'debit':'even'
  root.innerHTML=`
  <div class="line top-tools"><button class="plain" data-team="">← All groups</button><button class="plain" data-team="${esc(team)}">↻ Refresh</button></div>
  <div class="toli-title"><div><small><span lang="hi">अपनी टोली</span> · ${members.length} MEMBER${members.length===1?'':'S'}</small><h2 data-original>${esc(title)}</h2></div>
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
    <section class="balances"><h3>Who owes what?</h3><p>Balances include repayments.</p>
    ${Array.from(people.values()).sort((a,b)=>Number(b.me)-Number(a.me)).map(p=>{
      const n=p.balance
      return `<details class="person"><summary><span class="token">${p.me?'★':p.named?esc([...p.label][0].toUpperCase()):p.number}</span><b>${memberText(p)}</b><span class="${direction(n)}">${!n?'Settled':(n>0?'Gets back ':'Owes ')+money(Math.abs(n))}</span></summary><div class="line"><span>Paid ${money(p.paid)}</span><span>Share ${money(p.share)}</span></div></details>`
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
  function preview(count=members.length){
    const sum=Math.round(Number(form.elements.amount.value)*100)
    const extra=sum%count
    get('split-preview').textContent=members.length===1?'Only you are in this group. Invite others before adding a shared bill.':
      sum>0?(extra?extra+' × '+money(Math.ceil(sum/count))+' + '+(count-extra)+' × '+money(Math.floor(sum/count)):money(sum/count)+' each')+' · '+count+' members':'Split equally among '+count+' members'
  }
  setupGroup(people,me,events,net,form,preview)
  groupPolls(team)
  const cards=root.querySelectorAll('.balances .person')
  ;[...people.values()].sort((a,b)=>Number(b.me)-Number(a.me)).forEach((person,i)=>{
    if(person.me||person.balance>=0)return
    const button=document.createElement('button')
    button.className='remind';button.type='button';button.textContent='Remind on WhatsApp'
    button.onclick=()=>remindMember(person.named?person.label:translate(person.label),title,money(-person.balance))
    cards[i].append(button)
  })
  quickEntry(form)
  preview()
  function filter(){
    const query=get('find-bill').value.trim().toLowerCase(),cat=get('category-filter').value
    const filtered=bills.filter(b=>(!cat||b.category===cat)&&(b.title+' '+b.by+' '+translate(b.by)).toLowerCase().includes(query))
    get('bill-count').textContent=filtered.length+' of '+bills.length
    get('bill-list').innerHTML=filtered.map(b=>{
      const date=new Date(b.day+'T12:00:00Z').toLocaleDateString(locale===1?'hi-IN':'en-IN',{day:'numeric',month:'short',year:'numeric',timeZone:'Asia/Kolkata'})
      const mine=b.ids.indexOf(me)
      return `<details class="bill"><summary>
        <span class="token" aria-hidden="true">${billIcons[categories.indexOf(b.category)]||'🧾'}</span>
        <span><b>${esc(b.title)}</b><sub>${date} · ${people.get(b.payer)?.me?translate('You paid'):chooseText('Paid by '+memberText(people.get(b.payer)),memberText(people.get(b.payer))+' ने दिए',memberText(people.get(b.payer))+' ne diye')}</sub></span>
        <span class="right"><b>${money(b.amount)}</b><sub>${esc(b.category)}</sub></span>
      </summary><div class="receipt"><b>${allocations[b.id]?'Exact amounts':'Equal shares'}</b>
        ${b.ids.map((id,i)=>`<div class="line"><span>${memberText(people.get(id))}</span><b>${money(allocations[b.id]?.[i]??portion(b.amount,b.ids.length,i))}</b></div>`).join('')}
        ${mine<0?'<p>You were not part of this split.</p>':''}
        ${b.mine?'<button data-delete="'+b.id+'">Delete bill</button>':''}
      </div></details>`
    }).join('')||'<div class="no-bills"><span>🧾</span><h3>'+(rows.length?'No matching bills':'<span lang="hi">पहला बिल कौन डालेगा?</span>')+'</h3><p>'+(rows.length?'Try another name or category.':'Choose + Add bill to log your first shared expense.')+'</p></div>'
  }
  get('find-bill').oninput=get('category-filter').onchange=filter
  filter()
}

function render(data,month) {
  if(group) return showGroups(data)
  const {plan}=data
  const income=data.rows.filter(r=>r.category==='Income')
  const rows=data.rows.filter(r=>r.category!=='Income')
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
      escapeText(r.day)+' · <span>'+escapeText(r.category)+'</span>'+
      (r.mine?'<div><button data-delete="'+r.id+'">Delete</button></div>':'')+'</article>').join(''):'<article><span lang="hi">अभी तो खाता खाली है!</span> Add your first expense above.</article>')
  planner(rows,plan,month||today.slice(0,7),income)
  loanBook(data.loans||[])
  quickEntry(root.querySelector('.ledger form'))
  chaiCharcha(root,rows)
}

root.addEventListener('submit', event=>{
  event.preventDefault()
  if(!event.target.dataset.action)return
  if(event.target.id==='auth'||event.target.id==='profile-form')return
  const values = Object.fromEntries(new FormData(event.target))
  if (values.code) values.code = values.code.trim().toUpperCase()
  if (values.amount) values.amount = Math.round(Number(values.amount)*100)
  update({...values,...event.target.splitData?.(),action:event.target.dataset.action},!group&&values.day?values.day.slice(0,7):undefined)
})
root.addEventListener('click', async event=>{
  const action = event.target.closest('button')?.dataset
  if (action?.team !== undefined) {cancelDelete();update({code:action.team})}
  if (action?.delete && !pendingDelete && await ask(translate('Delete this expense?'))) stageDelete(Number(action.delete))
})

// Preferences, greetings and the clay bank
function setupPlus(){
  const theme=document.createElement('select')
  theme.id='theme'
  theme.setAttribute('aria-label','Theme')
  theme.innerHTML='<option value="chai">☀ Chai</option><option value="rose">✿ Jaipur</option><option value="sea">≈ Goa</option><option value="truck">✺ Truck Art</option><option value="bahi">▤ Bahi Khata</option><option value="night">☾ Raat ki shift</option>'
  picker.after(theme)
  localize(theme)
  try{theme.value=localStorage.getItem('gullak-theme')||'chai'}catch{}
  theme.onchange=()=>{
    document.body.dataset.theme=theme.value
    try{localStorage.setItem('gullak-theme',theme.value)}catch{}
  }
  theme.onchange()
  const invite=new URLSearchParams(location.hash.split('?')[1]).get('invite')
  if(/^[a-f0-9]{32}$/i.test(invite||''))sessionStorage.setItem('gullak-invite',invite)
}

function welcome(){
  const h=istHour()
  const phrase=h<5?'Night owl':h<12?'Good morning':h<17?'Good afternoon':h<21?'Good evening':'Still up'
  root.querySelector('.hello [lang]').textContent=phrase
  root.querySelector('.hello').lastChild.textContent=h<5||h>=21?'?':'!'
  drawBank(root.querySelector('.hello'))
}
function drawBank(target){
  target.insertAdjacentHTML('beforebegin',`<svg class="buddy" aria-hidden="true" viewBox="0 0 170 160">
    <ellipse cx="85" cy="147" rx="58" ry="7" fill="#17253735"/>
    <g stroke="#322631" stroke-width="4" stroke-linejoin="round">
    <g class="paisa"><circle cx="85" cy="26" r="21" fill="#ffd451"/><text x="85" y="35" text-anchor="middle" stroke="none" font-size="26" font-weight="900">₹</text></g>
    <g class="matka"><path fill="#eb7843" d="M48 53C0 74 19 144 68 144H102C151 144 170 74 122 53Z"/>
    <path fill="#ffae69" stroke="none" d="M59 61Q20 81 42 111Q40 82 80 61"/>
    <rect x="43" y="43" width="84" height="17" rx="8" fill="#ffac56"/>
    <path d="M65 50H105M72 100Q85 118 98 100" fill="none" stroke-linecap="round"/>
    <g class="blink"><circle cx="57" cy="90" r="5"/><circle cx="113" cy="90" r="5"/></g>
    <path stroke="#ffcf66" stroke-width="7" fill="none" d="M49 119Q85 135 121 119"/>
    <path fill="#069c8b" d="M74 127L85 117L96 127L85 137Z"/></g></g></svg>`)
}

function setupGroup(people,me,events,net,form,preview){
  const invite=root.querySelector('#invite-box')
  if(typeof qrcode==='function'){
    const qr=qrcode(0,'M')
    qr.addData(base+'#groups?invite='+encodeURIComponent(team));qr.make()
    const pic=document.createElement('div')
    pic.className='inviteQR'
    pic.innerHTML=qr.createSvgTag(4,20)
    invite.append(pic)
  }
  const all=[...people.values()].sort((a,b)=>a.id-b.id)
  form.querySelector('.fields').insertAdjacentHTML('afterend',`<fieldset class="participants"><legend>Split between</legend><div>${all.map(p=>`<label><input type="checkbox" checked value="${p.id}"><span>${memberText(p)}</span></label>`).join('')}</div><button type="button" id="pick-all">Select all</button></fieldset><label>Split method<select id="method"><option value="even">Equal shares</option><option value="exact">Exact amounts</option></select></label>
  <div class="fields" id="shares" hidden>${all.map(p=>`<label><span>${memberText(p)}</span> ₹<input type="number" inputmode="decimal" min="0" step="0.01" value="0" disabled required></label>`).join('')}</div>`)
  const steps=document.createElement('div')
  steps.className='bill-steps'
  steps.innerHTML='<button type="button" data-stage="0">Entry</button><button type="button" data-stage="1">Split</button>'
  steps.querySelectorAll('button').forEach(b=>b.onclick=()=>billStep(Number(b.dataset.stage)))
  form.querySelector('.line').after(steps)
  const forward=document.createElement('button')
  forward.type='button';forward.className='to-split';forward.textContent='Split bill'
  forward.onclick=()=>{if([...form.querySelectorAll('div.fields:not(#shares) input')].every(i=>i.reportValidity()))billStep(1)}
  form.querySelector('.fields').after(forward)
  const method=form.querySelector('#method'),fields=[...form.querySelectorAll('#shares input')]
  const picks=[...form.querySelectorAll('.participants input')]
  const included=(_,i)=>picks[i].checked
  form.querySelector('#pick-all').onclick=()=>{picks.forEach(p=>p.checked=true);form.oninput()}
  const parts=()=>fields.filter(included).map(input=>Math.round(Number(input.value)*100))
  form.oninput=method.onchange=()=>{
    const equal=method.value==='even'
    form.querySelector('#shares').hidden=equal
    const count=picks.filter(p=>p.checked).length
    fields.forEach((input,i)=>{input.disabled=equal||!picks[i].checked;input.parentElement.hidden=!picks[i].checked})
    if(!count){
      const warning=translate('Choose at least one person')
      form.elements.amount.setCustomValidity(warning)
      form.querySelector('output').textContent=warning
      return
    }
    const diff=Math.round(Number(form.elements.amount.value)*100)-parts().reduce((a,b)=>a+b,0)
    const msg=diff?chooseText('Unallocated','बाकी','Baaki')+' '+money(diff):translate('Balanced')
    form.elements.amount.setCustomValidity(equal||!diff?'':msg)
    if(equal)preview(count)
    else form.querySelector('output').textContent=msg
  }
  form.splitData=()=>({participants:all.filter(included).map(p=>p.id),...(method.value==='exact'?{parts:parts()}:{})})
  const receivers=all.filter(p=>p.balance>0)
  const repay=net<0&&receivers.length
  const panel=document.createElement('div')
  panel.className='extras'
  panel.innerHTML=`<section><h3>Repayments</h3>
    ${repay?`<form data-action="repay"><label>Paid to<select name="recipient">${receivers.map(p=>`<option data-original value="${p.id}">${escapeText(p.label)}</option>`).join('')}</select></label>
    <label>Amount (₹)<input type="number" name="amount" required step=".01" min=".01"></label>
    <p>Record only payments already made. No money is sent.</p><button>Record repayment</button></form>`:'<p>No repayment due from you.</p>'}
    </section><section><h3>Group activity</h3><div class="feed">${events.map(e=>`<article>
    <b>${memberText(people.get(e.actor))}</b> <span>${({create:'Created group',join:'Joined group',add:'Added bill',delete:'Removed bill',repay:'Recorded payment'})[e.kind]}</span>
    ${e.recipient?' → <b>'+memberText(people.get(e.recipient))+'</b>':''}
    ${e.title?'<span data-original>'+escapeText(e.title)+'</span>':''}
    ${e.amount?money(e.amount):''}<time>${new Date(e.stamp).toLocaleString('en-IN',{timeZone:'Asia/Kolkata'})} IST</time></article>`).join('')||'<p>New activity will appear here.</p>'}</div></section>`
  root.querySelector('.toli-layout').after(panel)
  if(repay){
    const f=panel.querySelector('form').elements
    f.recipient.onchange=()=>f.amount.value=f.amount.max=(Math.min(-net,receivers[f.recipient.selectedIndex].balance)/100).toFixed(2)
    f.recipient.onchange()
  }
}

function planner(rows,plan={},month,income){
  plan=plan||{}
  const goals=Array.isArray(plan.goals)?plan.goals:[]
  const box=document.createElement('div')
  box.className='extras planner'
  root.querySelector('.ledger').before(box)
  box.innerHTML=`<section><h3>Monthly budget</h3><input type="month" aria-label="Month" value="${month}">
  <form id="budget"><label>Limit (₹)<input name="limit" type="number" min="0" step=".01" required></label><button>Save budget</button></form>
  <div id="monthStats"></div><div class="line"><button id="pdf">Print / PDF</button><button id="xlsx">Excel ↓</button></div>
  <label>Report period<select id="range"><option value="month">Selected month</option><option value="all">All time</option></select></label></section>
  <section><h3>Savings goals</h3>
  <div id="goals"></div>
  <form id="goal"><label>Goal name<input name="label" required maxlength="48" pattern=".*\\S.*"></label>
  <div class="fields"><label>Target (₹)<input type="number" name="target" min=".01" step=".01" required></label>
  <label>Saved (₹)<input type="number" name="saved" min="0" step=".01" value="0" required></label></div><button>+ Add goal</button></form></section>`
  const get=s=>box.querySelector(s)
  const chosen=get('[type=month]')
  const reportMonth=chosen.cloneNode()
  get('#budget').before(reportMonth)
  reportMonth.onchange=()=>{chosen.value=reportMonth.value;chosen.onchange();chosen.nextElementSibling?.refreshLabel?.()}
  const selected=()=>rows.filter(r=>r.day.startsWith(chosen.value+'-'))
  const sum=list=>list.reduce((n,r)=>n+r.amount,0)
  let panel
  chosen.onchange=()=>{
    if(!chosen.value)chosen.value=month
    reportMonth.value=chosen.value;reportMonth.nextElementSibling?.refreshLabel?.()
    if(panel){
      const old=panel
      const next=analytics(box,rows,income,chosen)
      next.querySelector('.period-slot').replaceWith(old.querySelector('.period-slot'))
      next.querySelector('.earn').replaceWith(old.querySelector('.earn'))
      old.remove()
      panel=next
      markViews({'.insights:not(.loans)':'overview income','.analysis,.insights:not(.loans) .cash':'overview','.insights:not(.loans) .earn,.credits':'income'})
      if(deck?.active)deck.choose(deck.active)
    }else{
      panel=analytics(box,rows,income,chosen)
      panel.querySelector('.period-slot').append(chosen)
    }
    const spent=sum(selected()),cap=Number(plan.limits?.[chosen.value])||0
    root.querySelector('#buddy-button')?.remove()
    drawBank(box.querySelector('section h3'))
    const achieved=goals.some(g=>g.saved>=g.target)
    const over=cap>0&&spent>cap
    mascotAction()
    root.querySelector('#buddy-button').dataset.mood=over?'oops':achieved?'yay':'ok'
    get('#budget').elements.limit.value=cap?cap/100:''
    get('#monthStats').innerHTML='<p><span>Spent</span> <b>'+money(spent)+'</b></p>'+(cap?`<progress max="${cap}" value="${spent}"></progress><span>${spent>cap?'Over budget':'Remaining'}</span> ${money(Math.abs(cap-spent))}`:'')
  }
  chosen.onchange()
  const save=changes=>update({action:'plan',plan:{...plan,...changes}},chosen.value,
    !!changes.goals&&changes.goals.length>=goals.length&&changes.goals.some((g,i)=>g.saved>(goals[i]?.saved||0)))
  get('#budget').onsubmit=e=>{
    e.preventDefault()
    save({limits:{...plan.limits,[chosen.value]:Math.round(e.target.elements.limit.value*100)}})
  }
  get('#goal').onsubmit=e=>{
    e.preventDefault()
    const f=e.target.elements
    save({goals:[...goals,{name:f.label.value.trim(),target:Math.round(f.target.value*100),saved:Math.round(f.saved.value*100)}]})
  }
  goals.forEach((g,i)=>{
    const item=document.createElement('form')
    item.innerHTML=`<b data-original>${escapeText(g.name)}</b> · ${money(g.saved)} / ${money(g.target)}
    <progress max="${Number(g.target)}" value="${Number(g.saved)}"></progress>
    <label>Saved (₹)<input name="saved" type="number" required min="0" step=".01" value="${Number(g.saved)/100}"></label>
    <button>Update</button> <button type="button">Remove goal</button>`
    item.onsubmit=e=>{e.preventDefault();save({goals:goals.map((v,j)=>i===j?{...g,saved:Math.round(item.elements.saved.value*100)}:v)})}
    item.lastElementChild.onclick=async()=>{if(await ask(translate('Remove goal')+'?'))save({goals:goals.filter((_,j)=>j!==i)})}
    get('#goals').append(item)
  })
  function report(excel){
    const all=get('#range').value==='all',list=all?rows:selected(),period=all?'All':chosen.value
    const table=[['Gullak',period,'INR','Amount'],['Date','Description','Category','INR'],...list.map(r=>[r.day,r.title,translate(r.category),r.amount/100]),['','','Total',sum(list)/100]]
    const deposits=income.filter(r=>all||r.day.startsWith(period+'-'))
    table.push([],['Date','Income source','Category','INR'],...deposits.map(r=>[r.day,r.title,'Income',r.amount/100]),['','','Income',sum(deposits)/100],['','','Net balance',(sum(deposits)-sum(list))/100])
    if(!all&&plan.limits?.[period])table.push(['','','Budget',plan.limits[period]/100])
    if(goals.length)table.push([],['Goals','','Saved','Target'],...goals.map(g=>[g.name,'',g.saved/100,g.target/100]))
    if(excel)return downloadBook(table,period)
    const paper=document.createElement('div')
    paper.id='statement'
    paper.innerHTML='<table>'+table.map(row=>'<tr>'+row.map(v=>'<td>'+escapeText(typeof v==='number'?money(Math.round(v*100)):v)+'</td>').join('')+'</tr>').join('')+'</table>'
    document.body.append(paper)
    try{window.print()}finally{paper.remove()}
  }
  get('#pdf').onclick=()=>report(false)
  get('#xlsx').onclick=()=>report(true)
}

// Minimal uncompressed OOXML package. User text is always a string cell.
function downloadBook(rows,period){
  const ns='http://schemas.openxmlformats.org/', rel=ns+'officeDocument/2006/relationships'
  const links=(type,path)=>`<Relationships xmlns="${ns}package/2006/relationships"><Relationship Id="rId1" Type="${rel}/${type}" Target="${path}"/></Relationships>`
  const sheet=rows.map((row,i)=>'<row r="'+(i+1)+'">'+row.map(v=>typeof v==='number'?'<c><v>'+v+'</v></c>':'<c t="inlineStr"><is><t>'+escapeText(v).replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g,'')+'</t></is></c>').join('')+'</row>').join('')
  const files={
    '[Content_Types].xml':`<Types xmlns="${ns}package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>`,
    '_rels/.rels':links('officeDocument','xl/workbook.xml'),
    'xl/workbook.xml':`<workbook xmlns="${ns}spreadsheetml/2006/main" xmlns:r="${rel}"><sheets><sheet name="Gullak" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    'xl/_rels/workbook.xml.rels':links('worksheet','worksheets/sheet1.xml'),
    'xl/worksheets/sheet1.xml':`<worksheet xmlns="${ns}spreadsheetml/2006/main"><cols><col min="1" max="4" width="27" customWidth="1"/></cols><sheetData>${sheet}</sheetData></worksheet>`
  }
  const enc=new TextEncoder(),parts=[],directory=[]
  const word=n=>[n&255,n>>>8&255],long=n=>[...word(n),...word(n>>>16)]
  let offset=0
  for(const [path,xml] of Object.entries(files)){
    const data=enc.encode(xml),name=enc.encode(path)
    let crc=-1
    for(const byte of data){crc^=byte;for(let i=0;i<8;i++)crc=(crc>>>1)^((crc&1)?0xedb88320:0)}
    const meta=[20,0,0,0,0,0,0,0,33,0,...long(~crc),...long(data.length),...long(data.length),...word(name.length),0,0]
    const header=new Uint8Array([80,75,3,4,...meta,...name])
    parts.push(header,data)
    directory.push(80,75,1,2,20,0,...meta,...long(0),...long(0),0,0,...long(offset),...name)
    offset+=header.length+data.length
  }
  parts.push(new Uint8Array(directory),new Uint8Array([80,75,5,6,0,0,0,0,5,0,5,0,...long(directory.length),...long(offset),0,0]))
  const a=document.createElement('a')
  a.href=URL.createObjectURL(new Blob(parts,{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}))
  a.download='Gullak-'+period+'.xlsx';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),30000)
}
//---------------------------------------------------------------------
//
// QR Code Generator for JavaScript
//
// Copyright (c) 2009 Kazuhiko Arase
//
// URL: http://www.d-project.com/
//
// Licensed under the MIT license:
//  http://www.opensource.org/licenses/mit-license.php
//
// The word 'QR Code' is registered trademark of
// DENSO WAVE INCORPORATED
//  http://www.denso-wave.com/qrcode/faqpatent-e.html
//
//---------------------------------------------------------------------

var qrcode = function() {

  //---------------------------------------------------------------------
  // qrcode
  //---------------------------------------------------------------------

  /**
   * qrcode
   * @param typeNumber 1 to 40
   * @param errorCorrectionLevel 'L','M','Q','H'
   */
  var qrcode = function(typeNumber, errorCorrectionLevel) {

    var PAD0 = 0xEC;
    var PAD1 = 0x11;

    var _typeNumber = typeNumber;
    var _errorCorrectionLevel = QRErrorCorrectionLevel[errorCorrectionLevel];
    var _modules = null;
    var _moduleCount = 0;
    var _dataCache = null;
    var _dataList = [];

    var _this = {};

    var makeImpl = function(test, maskPattern) {

      _moduleCount = _typeNumber * 4 + 17;
      _modules = function(moduleCount) {
        var modules = new Array(moduleCount);
        for (var row = 0; row < moduleCount; row += 1) {
          modules[row] = new Array(moduleCount);
          for (var col = 0; col < moduleCount; col += 1) {
            modules[row][col] = null;
          }
        }
        return modules;
      }(_moduleCount);

      setupPositionProbePattern(0, 0);
      setupPositionProbePattern(_moduleCount - 7, 0);
      setupPositionProbePattern(0, _moduleCount - 7);
      setupPositionAdjustPattern();
      setupTimingPattern();
      setupTypeInfo(test, maskPattern);

      if (_typeNumber >= 7) {
        setupTypeNumber(test);
      }

      if (_dataCache == null) {
        _dataCache = createData(_typeNumber, _errorCorrectionLevel, _dataList);
      }

      mapData(_dataCache, maskPattern);
    };

    var setupPositionProbePattern = function(row, col) {

      for (var r = -1; r <= 7; r += 1) {

        if (row + r <= -1 || _moduleCount <= row + r) continue;

        for (var c = -1; c <= 7; c += 1) {

          if (col + c <= -1 || _moduleCount <= col + c) continue;

          if ( (0 <= r && r <= 6 && (c == 0 || c == 6) )
              || (0 <= c && c <= 6 && (r == 0 || r == 6) )
              || (2 <= r && r <= 4 && 2 <= c && c <= 4) ) {
            _modules[row + r][col + c] = true;
          } else {
            _modules[row + r][col + c] = false;
          }
        }
      }
    };

    var getBestMaskPattern = function() {

      var minLostPoint = 0;
      var pattern = 0;

      for (var i = 0; i < 8; i += 1) {

        makeImpl(true, i);

        var lostPoint = QRUtil.getLostPoint(_this);

        if (i == 0 || minLostPoint > lostPoint) {
          minLostPoint = lostPoint;
          pattern = i;
        }
      }

      return pattern;
    };

    var setupTimingPattern = function() {

      for (var r = 8; r < _moduleCount - 8; r += 1) {
        if (_modules[r][6] != null) {
          continue;
        }
        _modules[r][6] = (r % 2 == 0);
      }

      for (var c = 8; c < _moduleCount - 8; c += 1) {
        if (_modules[6][c] != null) {
          continue;
        }
        _modules[6][c] = (c % 2 == 0);
      }
    };

    var setupPositionAdjustPattern = function() {

      var pos = QRUtil.getPatternPosition(_typeNumber);

      for (var i = 0; i < pos.length; i += 1) {

        for (var j = 0; j < pos.length; j += 1) {

          var row = pos[i];
          var col = pos[j];

          if (_modules[row][col] != null) {
            continue;
          }

          for (var r = -2; r <= 2; r += 1) {

            for (var c = -2; c <= 2; c += 1) {

              if (r == -2 || r == 2 || c == -2 || c == 2
                  || (r == 0 && c == 0) ) {
                _modules[row + r][col + c] = true;
              } else {
                _modules[row + r][col + c] = false;
              }
            }
          }
        }
      }
    };

    var setupTypeNumber = function(test) {

      var bits = QRUtil.getBCHTypeNumber(_typeNumber);

      for (var i = 0; i < 18; i += 1) {
        var mod = (!test && ( (bits >> i) & 1) == 1);
        _modules[Math.floor(i / 3)][i % 3 + _moduleCount - 8 - 3] = mod;
      }

      for (var i = 0; i < 18; i += 1) {
        var mod = (!test && ( (bits >> i) & 1) == 1);
        _modules[i % 3 + _moduleCount - 8 - 3][Math.floor(i / 3)] = mod;
      }
    };

    var setupTypeInfo = function(test, maskPattern) {

      var data = (_errorCorrectionLevel << 3) | maskPattern;
      var bits = QRUtil.getBCHTypeInfo(data);

      // vertical
      for (var i = 0; i < 15; i += 1) {

        var mod = (!test && ( (bits >> i) & 1) == 1);

        if (i < 6) {
          _modules[i][8] = mod;
        } else if (i < 8) {
          _modules[i + 1][8] = mod;
        } else {
          _modules[_moduleCount - 15 + i][8] = mod;
        }
      }

      // horizontal
      for (var i = 0; i < 15; i += 1) {

        var mod = (!test && ( (bits >> i) & 1) == 1);

        if (i < 8) {
          _modules[8][_moduleCount - i - 1] = mod;
        } else if (i < 9) {
          _modules[8][15 - i - 1 + 1] = mod;
        } else {
          _modules[8][15 - i - 1] = mod;
        }
      }

      // fixed module
      _modules[_moduleCount - 8][8] = (!test);
    };

    var mapData = function(data, maskPattern) {

      var inc = -1;
      var row = _moduleCount - 1;
      var bitIndex = 7;
      var byteIndex = 0;
      var maskFunc = QRUtil.getMaskFunction(maskPattern);

      for (var col = _moduleCount - 1; col > 0; col -= 2) {

        if (col == 6) col -= 1;

        while (true) {

          for (var c = 0; c < 2; c += 1) {

            if (_modules[row][col - c] == null) {

              var dark = false;

              if (byteIndex < data.length) {
                dark = ( ( (data[byteIndex] >>> bitIndex) & 1) == 1);
              }

              var mask = maskFunc(row, col - c);

              if (mask) {
                dark = !dark;
              }

              _modules[row][col - c] = dark;
              bitIndex -= 1;

              if (bitIndex == -1) {
                byteIndex += 1;
                bitIndex = 7;
              }
            }
          }

          row += inc;

          if (row < 0 || _moduleCount <= row) {
            row -= inc;
            inc = -inc;
            break;
          }
        }
      }
    };

    var createBytes = function(buffer, rsBlocks) {

      var offset = 0;

      var maxDcCount = 0;
      var maxEcCount = 0;

      var dcdata = new Array(rsBlocks.length);
      var ecdata = new Array(rsBlocks.length);

      for (var r = 0; r < rsBlocks.length; r += 1) {

        var dcCount = rsBlocks[r].dataCount;
        var ecCount = rsBlocks[r].totalCount - dcCount;

        maxDcCount = Math.max(maxDcCount, dcCount);
        maxEcCount = Math.max(maxEcCount, ecCount);

        dcdata[r] = new Array(dcCount);

        for (var i = 0; i < dcdata[r].length; i += 1) {
          dcdata[r][i] = 0xff & buffer.getBuffer()[i + offset];
        }
        offset += dcCount;

        var rsPoly = QRUtil.getErrorCorrectPolynomial(ecCount);
        var rawPoly = qrPolynomial(dcdata[r], rsPoly.getLength() - 1);

        var modPoly = rawPoly.mod(rsPoly);
        ecdata[r] = new Array(rsPoly.getLength() - 1);
        for (var i = 0; i < ecdata[r].length; i += 1) {
          var modIndex = i + modPoly.getLength() - ecdata[r].length;
          ecdata[r][i] = (modIndex >= 0)? modPoly.getAt(modIndex) : 0;
        }
      }

      var totalCodeCount = 0;
      for (var i = 0; i < rsBlocks.length; i += 1) {
        totalCodeCount += rsBlocks[i].totalCount;
      }

      var data = new Array(totalCodeCount);
      var index = 0;

      for (var i = 0; i < maxDcCount; i += 1) {
        for (var r = 0; r < rsBlocks.length; r += 1) {
          if (i < dcdata[r].length) {
            data[index] = dcdata[r][i];
            index += 1;
          }
        }
      }

      for (var i = 0; i < maxEcCount; i += 1) {
        for (var r = 0; r < rsBlocks.length; r += 1) {
          if (i < ecdata[r].length) {
            data[index] = ecdata[r][i];
            index += 1;
          }
        }
      }

      return data;
    };

    var createData = function(typeNumber, errorCorrectionLevel, dataList) {

      var rsBlocks = QRRSBlock.getRSBlocks(typeNumber, errorCorrectionLevel);

      var buffer = qrBitBuffer();

      for (var i = 0; i < dataList.length; i += 1) {
        var data = dataList[i];
        buffer.put(data.getMode(), 4);
        buffer.put(data.getLength(), QRUtil.getLengthInBits(data.getMode(), typeNumber) );
        data.write(buffer);
      }

      // calc num max data.
      var totalDataCount = 0;
      for (var i = 0; i < rsBlocks.length; i += 1) {
        totalDataCount += rsBlocks[i].dataCount;
      }

      if (buffer.getLengthInBits() > totalDataCount * 8) {
        throw 'code length overflow. ('
          + buffer.getLengthInBits()
          + '>'
          + totalDataCount * 8
          + ')';
      }

      // end code
      if (buffer.getLengthInBits() + 4 <= totalDataCount * 8) {
        buffer.put(0, 4);
      }

      // padding
      while (buffer.getLengthInBits() % 8 != 0) {
        buffer.putBit(false);
      }

      // padding
      while (true) {

        if (buffer.getLengthInBits() >= totalDataCount * 8) {
          break;
        }
        buffer.put(PAD0, 8);

        if (buffer.getLengthInBits() >= totalDataCount * 8) {
          break;
        }
        buffer.put(PAD1, 8);
      }

      return createBytes(buffer, rsBlocks);
    };

    _this.addData = function(data, mode) {

      mode = mode || 'Byte';

      var newData = null;

      switch(mode) {
      case 'Numeric' :
        newData = qrNumber(data);
        break;
      case 'Alphanumeric' :
        newData = qrAlphaNum(data);
        break;
      case 'Byte' :
        newData = qr8BitByte(data);
        break;
      case 'Kanji' :
        newData = qrKanji(data);
        break;
      default :
        throw 'mode:' + mode;
      }

      _dataList.push(newData);
      _dataCache = null;
    };

    _this.isDark = function(row, col) {
      if (row < 0 || _moduleCount <= row || col < 0 || _moduleCount <= col) {
        throw row + ',' + col;
      }
      return _modules[row][col];
    };

    _this.getModuleCount = function() {
      return _moduleCount;
    };

    _this.make = function() {
      if (_typeNumber < 1) {
        var typeNumber = 1;

        for (; typeNumber < 40; typeNumber++) {
          var rsBlocks = QRRSBlock.getRSBlocks(typeNumber, _errorCorrectionLevel);
          var buffer = qrBitBuffer();

          for (var i = 0; i < _dataList.length; i++) {
            var data = _dataList[i];
            buffer.put(data.getMode(), 4);
            buffer.put(data.getLength(), QRUtil.getLengthInBits(data.getMode(), typeNumber) );
            data.write(buffer);
          }

          var totalDataCount = 0;
          for (var i = 0; i < rsBlocks.length; i++) {
            totalDataCount += rsBlocks[i].dataCount;
          }

          if (buffer.getLengthInBits() <= totalDataCount * 8) {
            break;
          }
        }

        _typeNumber = typeNumber;
      }

      makeImpl(false, getBestMaskPattern() );
    };

    _this.createTableTag = function(cellSize, margin) {

      cellSize = cellSize || 2;
      margin = (typeof margin == 'undefined')? cellSize * 4 : margin;

      var qrHtml = '';

      qrHtml += '<table style="';
      qrHtml += ' border-width: 0px; border-style: none;';
      qrHtml += ' border-collapse: collapse;';
      qrHtml += ' padding: 0px; margin: ' + margin + 'px;';
      qrHtml += '">';
      qrHtml += '<tbody>';

      for (var r = 0; r < _this.getModuleCount(); r += 1) {

        qrHtml += '<tr>';

        for (var c = 0; c < _this.getModuleCount(); c += 1) {
          qrHtml += '<td style="';
          qrHtml += ' border-width: 0px; border-style: none;';
          qrHtml += ' border-collapse: collapse;';
          qrHtml += ' padding: 0px; margin: 0px;';
          qrHtml += ' width: ' + cellSize + 'px;';
          qrHtml += ' height: ' + cellSize + 'px;';
          qrHtml += ' background-color: ';
          qrHtml += _this.isDark(r, c)? '#000000' : '#ffffff';
          qrHtml += ';';
          qrHtml += '"/>';
        }

        qrHtml += '</tr>';
      }

      qrHtml += '</tbody>';
      qrHtml += '</table>';

      return qrHtml;
    };

    _this.createSvgTag = function(cellSize, margin, alt, title) {

      var opts = {};
      if (typeof arguments[0] == 'object') {
        // Called by options.
        opts = arguments[0];
        // overwrite cellSize and margin.
        cellSize = opts.cellSize;
        margin = opts.margin;
        alt = opts.alt;
        title = opts.title;
      }

      cellSize = cellSize || 2;
      margin = (typeof margin == 'undefined')? cellSize * 4 : margin;

      // Compose alt property surrogate
      alt = (typeof alt === 'string') ? {text: alt} : alt || {};
      alt.text = alt.text || null;
      alt.id = (alt.text) ? alt.id || 'qrcode-description' : null;

      // Compose title property surrogate
      title = (typeof title === 'string') ? {text: title} : title || {};
      title.text = title.text || null;
      title.id = (title.text) ? title.id || 'qrcode-title' : null;

      var size = _this.getModuleCount() * cellSize + margin * 2;
      var c, mc, r, mr, qrSvg='', rect;

      rect = 'l' + cellSize + ',0 0,' + cellSize +
        ' -' + cellSize + ',0 0,-' + cellSize + 'z ';

      qrSvg += '<svg version="1.1" xmlns="http://www.w3.org/2000/svg"';
      qrSvg += !opts.scalable ? ' width="' + size + 'px" height="' + size + 'px"' : '';
      qrSvg += ' viewBox="0 0 ' + size + ' ' + size + '" ';
      qrSvg += ' preserveAspectRatio="xMinYMin meet"';
      qrSvg += (title.text || alt.text) ? ' role="img" aria-labelledby="' +
          escapeXml([title.id, alt.id].join(' ').trim() ) + '"' : '';
      qrSvg += '>';
      qrSvg += (title.text) ? '<title id="' + escapeXml(title.id) + '">' +
          escapeXml(title.text) + '</title>' : '';
      qrSvg += (alt.text) ? '<description id="' + escapeXml(alt.id) + '">' +
          escapeXml(alt.text) + '</description>' : '';
      qrSvg += '<rect width="100%" height="100%" fill="white" cx="0" cy="0"/>';
      qrSvg += '<path d="';

      for (r = 0; r < _this.getModuleCount(); r += 1) {
        mr = r * cellSize + margin;
        for (c = 0; c < _this.getModuleCount(); c += 1) {
          if (_this.isDark(r, c) ) {
            mc = c*cellSize+margin;
            qrSvg += 'M' + mc + ',' + mr + rect;
          }
        }
      }

      qrSvg += '" stroke="transparent" fill="black"/>';
      qrSvg += '</svg>';

      return qrSvg;
    };

    _this.createDataURL = function(cellSize, margin) {

      cellSize = cellSize || 2;
      margin = (typeof margin == 'undefined')? cellSize * 4 : margin;

      var size = _this.getModuleCount() * cellSize + margin * 2;
      var min = margin;
      var max = size - margin;

      return createDataURL(size, size, function(x, y) {
        if (min <= x && x < max && min <= y && y < max) {
          var c = Math.floor( (x - min) / cellSize);
          var r = Math.floor( (y - min) / cellSize);
          return _this.isDark(r, c)? 0 : 1;
        } else {
          return 1;
        }
      } );
    };

    _this.createImgTag = function(cellSize, margin, alt) {

      cellSize = cellSize || 2;
      margin = (typeof margin == 'undefined')? cellSize * 4 : margin;

      var size = _this.getModuleCount() * cellSize + margin * 2;

      var img = '';
      img += '<img';
      img += '\u0020src="';
      img += _this.createDataURL(cellSize, margin);
      img += '"';
      img += '\u0020width="';
      img += size;
      img += '"';
      img += '\u0020height="';
      img += size;
      img += '"';
      if (alt) {
        img += '\u0020alt="';
        img += escapeXml(alt);
        img += '"';
      }
      img += '/>';

      return img;
    };

    var escapeXml = function(s) {
      var escaped = '';
      for (var i = 0; i < s.length; i += 1) {
        var c = s.charAt(i);
        switch(c) {
        case '<': escaped += '&lt;'; break;
        case '>': escaped += '&gt;'; break;
        case '&': escaped += '&amp;'; break;
        case '"': escaped += '&quot;'; break;
        default : escaped += c; break;
        }
      }
      return escaped;
    };

    var _createHalfASCII = function(margin) {
      var cellSize = 1;
      margin = (typeof margin == 'undefined')? cellSize * 2 : margin;

      var size = _this.getModuleCount() * cellSize + margin * 2;
      var min = margin;
      var max = size - margin;

      var y, x, r1, r2, p;

      var blocks = {
        '██': '█',
        '█ ': '▀',
        ' █': '▄',
        '  ': ' '
      };

      var blocksLastLineNoMargin = {
        '██': '▀',
        '█ ': '▀',
        ' █': ' ',
        '  ': ' '
      };

      var ascii = '';
      for (y = 0; y < size; y += 2) {
        r1 = Math.floor((y - min) / cellSize);
        r2 = Math.floor((y + 1 - min) / cellSize);
        for (x = 0; x < size; x += 1) {
          p = '█';

          if (min <= x && x < max && min <= y && y < max && _this.isDark(r1, Math.floor((x - min) / cellSize))) {
            p = ' ';
          }

          if (min <= x && x < max && min <= y+1 && y+1 < max && _this.isDark(r2, Math.floor((x - min) / cellSize))) {
            p += ' ';
          }
          else {
            p += '█';
          }

          // Output 2 characters per pixel, to create full square. 1 character per pixels gives only half width of square.
          ascii += (margin < 1 && y+1 >= max) ? blocksLastLineNoMargin[p] : blocks[p];
        }

        ascii += '\n';
      }

      if (size % 2 && margin > 0) {
        return ascii.substring(0, ascii.length - size - 1) + Array(size+1).join('▀');
      }

      return ascii.substring(0, ascii.length-1);
    };

    _this.createASCII = function(cellSize, margin) {
      cellSize = cellSize || 1;

      if (cellSize < 2) {
        return _createHalfASCII(margin);
      }

      cellSize -= 1;
      margin = (typeof margin == 'undefined')? cellSize * 2 : margin;

      var size = _this.getModuleCount() * cellSize + margin * 2;
      var min = margin;
      var max = size - margin;

      var y, x, r, p;

      var white = Array(cellSize+1).join('██');
      var black = Array(cellSize+1).join('  ');

      var ascii = '';
      var line = '';
      for (y = 0; y < size; y += 1) {
        r = Math.floor( (y - min) / cellSize);
        line = '';
        for (x = 0; x < size; x += 1) {
          p = 1;

          if (min <= x && x < max && min <= y && y < max && _this.isDark(r, Math.floor((x - min) / cellSize))) {
            p = 0;
          }

          // Output 2 characters per pixel, to create full square. 1 character per pixels gives only half width of square.
          line += p ? white : black;
        }

        for (r = 0; r < cellSize; r += 1) {
          ascii += line + '\n';
        }
      }

      return ascii.substring(0, ascii.length-1);
    };

    _this.renderTo2dContext = function(context, cellSize) {
      cellSize = cellSize || 2;
      var length = _this.getModuleCount();
      for (var row = 0; row < length; row++) {
        for (var col = 0; col < length; col++) {
          context.fillStyle = _this.isDark(row, col) ? 'black' : 'white';
          context.fillRect(col * cellSize, row * cellSize, cellSize, cellSize);
        }
      }
    }

    return _this;
  };

  //---------------------------------------------------------------------
  // qrcode.stringToBytes
  //---------------------------------------------------------------------

  qrcode.stringToBytesFuncs = {
    'default' : function(s) {
      var bytes = [];
      for (var i = 0; i < s.length; i += 1) {
        var c = s.charCodeAt(i);
        bytes.push(c & 0xff);
      }
      return bytes;
    }
  };

  qrcode.stringToBytes = qrcode.stringToBytesFuncs['default'];

  //---------------------------------------------------------------------
  // qrcode.createStringToBytes
  //---------------------------------------------------------------------

  /**
   * @param unicodeData base64 string of byte array.
   * [16bit Unicode],[16bit Bytes], ...
   * @param numChars
   */
  qrcode.createStringToBytes = function(unicodeData, numChars) {

    // create conversion map.

    var unicodeMap = function() {

      var bin = base64DecodeInputStream(unicodeData);
      var read = function() {
        var b = bin.read();
        if (b == -1) throw 'eof';
        return b;
      };

      var count = 0;
      var unicodeMap = {};
      while (true) {
        var b0 = bin.read();
        if (b0 == -1) break;
        var b1 = read();
        var b2 = read();
        var b3 = read();
        var k = String.fromCharCode( (b0 << 8) | b1);
        var v = (b2 << 8) | b3;
        unicodeMap[k] = v;
        count += 1;
      }
      if (count != numChars) {
        throw count + ' != ' + numChars;
      }

      return unicodeMap;
    }();

    var unknownChar = '?'.charCodeAt(0);

    return function(s) {
      var bytes = [];
      for (var i = 0; i < s.length; i += 1) {
        var c = s.charCodeAt(i);
        if (c < 128) {
          bytes.push(c);
        } else {
          var b = unicodeMap[s.charAt(i)];
          if (typeof b == 'number') {
            if ( (b & 0xff) == b) {
              // 1byte
              bytes.push(b);
            } else {
              // 2bytes
              bytes.push(b >>> 8);
              bytes.push(b & 0xff);
            }
          } else {
            bytes.push(unknownChar);
          }
        }
      }
      return bytes;
    };
  };

  //---------------------------------------------------------------------
  // QRMode
  //---------------------------------------------------------------------

  var QRMode = {
    MODE_NUMBER :    1 << 0,
    MODE_ALPHA_NUM : 1 << 1,
    MODE_8BIT_BYTE : 1 << 2,
    MODE_KANJI :     1 << 3
  };

  //---------------------------------------------------------------------
  // QRErrorCorrectionLevel
  //---------------------------------------------------------------------

  var QRErrorCorrectionLevel = {
    L : 1,
    M : 0,
    Q : 3,
    H : 2
  };

  //---------------------------------------------------------------------
  // QRMaskPattern
  //---------------------------------------------------------------------

  var QRMaskPattern = {
    PATTERN000 : 0,
    PATTERN001 : 1,
    PATTERN010 : 2,
    PATTERN011 : 3,
    PATTERN100 : 4,
    PATTERN101 : 5,
    PATTERN110 : 6,
    PATTERN111 : 7
  };

  //---------------------------------------------------------------------
  // QRUtil
  //---------------------------------------------------------------------

  var QRUtil = function() {

    var PATTERN_POSITION_TABLE = [
      [],
      [6, 18],
      [6, 22],
      [6, 26],
      [6, 30],
      [6, 34],
      [6, 22, 38],
      [6, 24, 42],
      [6, 26, 46],
      [6, 28, 50],
      [6, 30, 54],
      [6, 32, 58],
      [6, 34, 62],
      [6, 26, 46, 66],
      [6, 26, 48, 70],
      [6, 26, 50, 74],
      [6, 30, 54, 78],
      [6, 30, 56, 82],
      [6, 30, 58, 86],
      [6, 34, 62, 90],
      [6, 28, 50, 72, 94],
      [6, 26, 50, 74, 98],
      [6, 30, 54, 78, 102],
      [6, 28, 54, 80, 106],
      [6, 32, 58, 84, 110],
      [6, 30, 58, 86, 114],
      [6, 34, 62, 90, 118],
      [6, 26, 50, 74, 98, 122],
      [6, 30, 54, 78, 102, 126],
      [6, 26, 52, 78, 104, 130],
      [6, 30, 56, 82, 108, 134],
      [6, 34, 60, 86, 112, 138],
      [6, 30, 58, 86, 114, 142],
      [6, 34, 62, 90, 118, 146],
      [6, 30, 54, 78, 102, 126, 150],
      [6, 24, 50, 76, 102, 128, 154],
      [6, 28, 54, 80, 106, 132, 158],
      [6, 32, 58, 84, 110, 136, 162],
      [6, 26, 54, 82, 110, 138, 166],
      [6, 30, 58, 86, 114, 142, 170]
    ];
    var G15 = (1 << 10) | (1 << 8) | (1 << 5) | (1 << 4) | (1 << 2) | (1 << 1) | (1 << 0);
    var G18 = (1 << 12) | (1 << 11) | (1 << 10) | (1 << 9) | (1 << 8) | (1 << 5) | (1 << 2) | (1 << 0);
    var G15_MASK = (1 << 14) | (1 << 12) | (1 << 10) | (1 << 4) | (1 << 1);

    var _this = {};

    var getBCHDigit = function(data) {
      var digit = 0;
      while (data != 0) {
        digit += 1;
        data >>>= 1;
      }
      return digit;
    };

    _this.getBCHTypeInfo = function(data) {
      var d = data << 10;
      while (getBCHDigit(d) - getBCHDigit(G15) >= 0) {
        d ^= (G15 << (getBCHDigit(d) - getBCHDigit(G15) ) );
      }
      return ( (data << 10) | d) ^ G15_MASK;
    };

    _this.getBCHTypeNumber = function(data) {
      var d = data << 12;
      while (getBCHDigit(d) - getBCHDigit(G18) >= 0) {
        d ^= (G18 << (getBCHDigit(d) - getBCHDigit(G18) ) );
      }
      return (data << 12) | d;
    };

    _this.getPatternPosition = function(typeNumber) {
      return PATTERN_POSITION_TABLE[typeNumber - 1];
    };

    _this.getMaskFunction = function(maskPattern) {

      switch (maskPattern) {

      case QRMaskPattern.PATTERN000 :
        return function(i, j) { return (i + j) % 2 == 0; };
      case QRMaskPattern.PATTERN001 :
        return function(i, j) { return i % 2 == 0; };
      case QRMaskPattern.PATTERN010 :
        return function(i, j) { return j % 3 == 0; };
      case QRMaskPattern.PATTERN011 :
        return function(i, j) { return (i + j) % 3 == 0; };
      case QRMaskPattern.PATTERN100 :
        return function(i, j) { return (Math.floor(i / 2) + Math.floor(j / 3) ) % 2 == 0; };
      case QRMaskPattern.PATTERN101 :
        return function(i, j) { return (i * j) % 2 + (i * j) % 3 == 0; };
      case QRMaskPattern.PATTERN110 :
        return function(i, j) { return ( (i * j) % 2 + (i * j) % 3) % 2 == 0; };
      case QRMaskPattern.PATTERN111 :
        return function(i, j) { return ( (i * j) % 3 + (i + j) % 2) % 2 == 0; };

      default :
        throw 'bad maskPattern:' + maskPattern;
      }
    };

    _this.getErrorCorrectPolynomial = function(errorCorrectLength) {
      var a = qrPolynomial([1], 0);
      for (var i = 0; i < errorCorrectLength; i += 1) {
        a = a.multiply(qrPolynomial([1, QRMath.gexp(i)], 0) );
      }
      return a;
    };

    _this.getLengthInBits = function(mode, type) {

      if (1 <= type && type < 10) {

        // 1 - 9

        switch(mode) {
        case QRMode.MODE_NUMBER    : return 10;
        case QRMode.MODE_ALPHA_NUM : return 9;
        case QRMode.MODE_8BIT_BYTE : return 8;
        case QRMode.MODE_KANJI     : return 8;
        default :
          throw 'mode:' + mode;
        }

      } else if (type < 27) {

        // 10 - 26

        switch(mode) {
        case QRMode.MODE_NUMBER    : return 12;
        case QRMode.MODE_ALPHA_NUM : return 11;
        case QRMode.MODE_8BIT_BYTE : return 16;
        case QRMode.MODE_KANJI     : return 10;
        default :
          throw 'mode:' + mode;
        }

      } else if (type < 41) {

        // 27 - 40

        switch(mode) {
        case QRMode.MODE_NUMBER    : return 14;
        case QRMode.MODE_ALPHA_NUM : return 13;
        case QRMode.MODE_8BIT_BYTE : return 16;
        case QRMode.MODE_KANJI     : return 12;
        default :
          throw 'mode:' + mode;
        }

      } else {
        throw 'type:' + type;
      }
    };

    _this.getLostPoint = function(qrcode) {

      var moduleCount = qrcode.getModuleCount();

      var lostPoint = 0;

      // LEVEL1

      for (var row = 0; row < moduleCount; row += 1) {
        for (var col = 0; col < moduleCount; col += 1) {

          var sameCount = 0;
          var dark = qrcode.isDark(row, col);

          for (var r = -1; r <= 1; r += 1) {

            if (row + r < 0 || moduleCount <= row + r) {
              continue;
            }

            for (var c = -1; c <= 1; c += 1) {

              if (col + c < 0 || moduleCount <= col + c) {
                continue;
              }

              if (r == 0 && c == 0) {
                continue;
              }

              if (dark == qrcode.isDark(row + r, col + c) ) {
                sameCount += 1;
              }
            }
          }

          if (sameCount > 5) {
            lostPoint += (3 + sameCount - 5);
          }
        }
      };

      // LEVEL2

      for (var row = 0; row < moduleCount - 1; row += 1) {
        for (var col = 0; col < moduleCount - 1; col += 1) {
          var count = 0;
          if (qrcode.isDark(row, col) ) count += 1;
          if (qrcode.isDark(row + 1, col) ) count += 1;
          if (qrcode.isDark(row, col + 1) ) count += 1;
          if (qrcode.isDark(row + 1, col + 1) ) count += 1;
          if (count == 0 || count == 4) {
            lostPoint += 3;
          }
        }
      }

      // LEVEL3

      for (var row = 0; row < moduleCount; row += 1) {
        for (var col = 0; col < moduleCount - 6; col += 1) {
          if (qrcode.isDark(row, col)
              && !qrcode.isDark(row, col + 1)
              &&  qrcode.isDark(row, col + 2)
              &&  qrcode.isDark(row, col + 3)
              &&  qrcode.isDark(row, col + 4)
              && !qrcode.isDark(row, col + 5)
              &&  qrcode.isDark(row, col + 6) ) {
            lostPoint += 40;
          }
        }
      }

      for (var col = 0; col < moduleCount; col += 1) {
        for (var row = 0; row < moduleCount - 6; row += 1) {
          if (qrcode.isDark(row, col)
              && !qrcode.isDark(row + 1, col)
              &&  qrcode.isDark(row + 2, col)
              &&  qrcode.isDark(row + 3, col)
              &&  qrcode.isDark(row + 4, col)
              && !qrcode.isDark(row + 5, col)
              &&  qrcode.isDark(row + 6, col) ) {
            lostPoint += 40;
          }
        }
      }

      // LEVEL4

      var darkCount = 0;

      for (var col = 0; col < moduleCount; col += 1) {
        for (var row = 0; row < moduleCount; row += 1) {
          if (qrcode.isDark(row, col) ) {
            darkCount += 1;
          }
        }
      }

      var ratio = Math.abs(100 * darkCount / moduleCount / moduleCount - 50) / 5;
      lostPoint += ratio * 10;

      return lostPoint;
    };

    return _this;
  }();

  //---------------------------------------------------------------------
  // QRMath
  //---------------------------------------------------------------------

  var QRMath = function() {

    var EXP_TABLE = new Array(256);
    var LOG_TABLE = new Array(256);

    // initialize tables
    for (var i = 0; i < 8; i += 1) {
      EXP_TABLE[i] = 1 << i;
    }
    for (var i = 8; i < 256; i += 1) {
      EXP_TABLE[i] = EXP_TABLE[i - 4]
        ^ EXP_TABLE[i - 5]
        ^ EXP_TABLE[i - 6]
        ^ EXP_TABLE[i - 8];
    }
    for (var i = 0; i < 255; i += 1) {
      LOG_TABLE[EXP_TABLE[i] ] = i;
    }

    var _this = {};

    _this.glog = function(n) {

      if (n < 1) {
        throw 'glog(' + n + ')';
      }

      return LOG_TABLE[n];
    };

    _this.gexp = function(n) {

      while (n < 0) {
        n += 255;
      }

      while (n >= 256) {
        n -= 255;
      }

      return EXP_TABLE[n];
    };

    return _this;
  }();

  //---------------------------------------------------------------------
  // qrPolynomial
  //---------------------------------------------------------------------

  function qrPolynomial(num, shift) {

    if (typeof num.length == 'undefined') {
      throw num.length + '/' + shift;
    }

    var _num = function() {
      var offset = 0;
      while (offset < num.length && num[offset] == 0) {
        offset += 1;
      }
      var _num = new Array(num.length - offset + shift);
      for (var i = 0; i < num.length - offset; i += 1) {
        _num[i] = num[i + offset];
      }
      return _num;
    }();

    var _this = {};

    _this.getAt = function(index) {
      return _num[index];
    };

    _this.getLength = function() {
      return _num.length;
    };

    _this.multiply = function(e) {

      var num = new Array(_this.getLength() + e.getLength() - 1);

      for (var i = 0; i < _this.getLength(); i += 1) {
        for (var j = 0; j < e.getLength(); j += 1) {
          num[i + j] ^= QRMath.gexp(QRMath.glog(_this.getAt(i) ) + QRMath.glog(e.getAt(j) ) );
        }
      }

      return qrPolynomial(num, 0);
    };

    _this.mod = function(e) {

      if (_this.getLength() - e.getLength() < 0) {
        return _this;
      }

      var ratio = QRMath.glog(_this.getAt(0) ) - QRMath.glog(e.getAt(0) );

      var num = new Array(_this.getLength() );
      for (var i = 0; i < _this.getLength(); i += 1) {
        num[i] = _this.getAt(i);
      }

      for (var i = 0; i < e.getLength(); i += 1) {
        num[i] ^= QRMath.gexp(QRMath.glog(e.getAt(i) ) + ratio);
      }

      // recursive call
      return qrPolynomial(num, 0).mod(e);
    };

    return _this;
  };

  //---------------------------------------------------------------------
  // QRRSBlock
  //---------------------------------------------------------------------

  var QRRSBlock = function() {

    var RS_BLOCK_TABLE = [

      // L
      // M
      // Q
      // H

      // 1
      [1, 26, 19],
      [1, 26, 16],
      [1, 26, 13],
      [1, 26, 9],

      // 2
      [1, 44, 34],
      [1, 44, 28],
      [1, 44, 22],
      [1, 44, 16],

      // 3
      [1, 70, 55],
      [1, 70, 44],
      [2, 35, 17],
      [2, 35, 13],

      // 4
      [1, 100, 80],
      [2, 50, 32],
      [2, 50, 24],
      [4, 25, 9],

      // 5
      [1, 134, 108],
      [2, 67, 43],
      [2, 33, 15, 2, 34, 16],
      [2, 33, 11, 2, 34, 12],

      // 6
      [2, 86, 68],
      [4, 43, 27],
      [4, 43, 19],
      [4, 43, 15],

      // 7
      [2, 98, 78],
      [4, 49, 31],
      [2, 32, 14, 4, 33, 15],
      [4, 39, 13, 1, 40, 14],

      // 8
      [2, 121, 97],
      [2, 60, 38, 2, 61, 39],
      [4, 40, 18, 2, 41, 19],
      [4, 40, 14, 2, 41, 15],

      // 9
      [2, 146, 116],
      [3, 58, 36, 2, 59, 37],
      [4, 36, 16, 4, 37, 17],
      [4, 36, 12, 4, 37, 13],

      // 10
      [2, 86, 68, 2, 87, 69],
      [4, 69, 43, 1, 70, 44],
      [6, 43, 19, 2, 44, 20],
      [6, 43, 15, 2, 44, 16],

      // 11
      [4, 101, 81],
      [1, 80, 50, 4, 81, 51],
      [4, 50, 22, 4, 51, 23],
      [3, 36, 12, 8, 37, 13],

      // 12
      [2, 116, 92, 2, 117, 93],
      [6, 58, 36, 2, 59, 37],
      [4, 46, 20, 6, 47, 21],
      [7, 42, 14, 4, 43, 15],

      // 13
      [4, 133, 107],
      [8, 59, 37, 1, 60, 38],
      [8, 44, 20, 4, 45, 21],
      [12, 33, 11, 4, 34, 12],

      // 14
      [3, 145, 115, 1, 146, 116],
      [4, 64, 40, 5, 65, 41],
      [11, 36, 16, 5, 37, 17],
      [11, 36, 12, 5, 37, 13],

      // 15
      [5, 109, 87, 1, 110, 88],
      [5, 65, 41, 5, 66, 42],
      [5, 54, 24, 7, 55, 25],
      [11, 36, 12, 7, 37, 13],

      // 16
      [5, 122, 98, 1, 123, 99],
      [7, 73, 45, 3, 74, 46],
      [15, 43, 19, 2, 44, 20],
      [3, 45, 15, 13, 46, 16],

      // 17
      [1, 135, 107, 5, 136, 108],
      [10, 74, 46, 1, 75, 47],
      [1, 50, 22, 15, 51, 23],
      [2, 42, 14, 17, 43, 15],

      // 18
      [5, 150, 120, 1, 151, 121],
      [9, 69, 43, 4, 70, 44],
      [17, 50, 22, 1, 51, 23],
      [2, 42, 14, 19, 43, 15],

      // 19
      [3, 141, 113, 4, 142, 114],
      [3, 70, 44, 11, 71, 45],
      [17, 47, 21, 4, 48, 22],
      [9, 39, 13, 16, 40, 14],

      // 20
      [3, 135, 107, 5, 136, 108],
      [3, 67, 41, 13, 68, 42],
      [15, 54, 24, 5, 55, 25],
      [15, 43, 15, 10, 44, 16],

      // 21
      [4, 144, 116, 4, 145, 117],
      [17, 68, 42],
      [17, 50, 22, 6, 51, 23],
      [19, 46, 16, 6, 47, 17],

      // 22
      [2, 139, 111, 7, 140, 112],
      [17, 74, 46],
      [7, 54, 24, 16, 55, 25],
      [34, 37, 13],

      // 23
      [4, 151, 121, 5, 152, 122],
      [4, 75, 47, 14, 76, 48],
      [11, 54, 24, 14, 55, 25],
      [16, 45, 15, 14, 46, 16],

      // 24
      [6, 147, 117, 4, 148, 118],
      [6, 73, 45, 14, 74, 46],
      [11, 54, 24, 16, 55, 25],
      [30, 46, 16, 2, 47, 17],

      // 25
      [8, 132, 106, 4, 133, 107],
      [8, 75, 47, 13, 76, 48],
      [7, 54, 24, 22, 55, 25],
      [22, 45, 15, 13, 46, 16],

      // 26
      [10, 142, 114, 2, 143, 115],
      [19, 74, 46, 4, 75, 47],
      [28, 50, 22, 6, 51, 23],
      [33, 46, 16, 4, 47, 17],

      // 27
      [8, 152, 122, 4, 153, 123],
      [22, 73, 45, 3, 74, 46],
      [8, 53, 23, 26, 54, 24],
      [12, 45, 15, 28, 46, 16],

      // 28
      [3, 147, 117, 10, 148, 118],
      [3, 73, 45, 23, 74, 46],
      [4, 54, 24, 31, 55, 25],
      [11, 45, 15, 31, 46, 16],

      // 29
      [7, 146, 116, 7, 147, 117],
      [21, 73, 45, 7, 74, 46],
      [1, 53, 23, 37, 54, 24],
      [19, 45, 15, 26, 46, 16],

      // 30
      [5, 145, 115, 10, 146, 116],
      [19, 75, 47, 10, 76, 48],
      [15, 54, 24, 25, 55, 25],
      [23, 45, 15, 25, 46, 16],

      // 31
      [13, 145, 115, 3, 146, 116],
      [2, 74, 46, 29, 75, 47],
      [42, 54, 24, 1, 55, 25],
      [23, 45, 15, 28, 46, 16],

      // 32
      [17, 145, 115],
      [10, 74, 46, 23, 75, 47],
      [10, 54, 24, 35, 55, 25],
      [19, 45, 15, 35, 46, 16],

      // 33
      [17, 145, 115, 1, 146, 116],
      [14, 74, 46, 21, 75, 47],
      [29, 54, 24, 19, 55, 25],
      [11, 45, 15, 46, 46, 16],

      // 34
      [13, 145, 115, 6, 146, 116],
      [14, 74, 46, 23, 75, 47],
      [44, 54, 24, 7, 55, 25],
      [59, 46, 16, 1, 47, 17],

      // 35
      [12, 151, 121, 7, 152, 122],
      [12, 75, 47, 26, 76, 48],
      [39, 54, 24, 14, 55, 25],
      [22, 45, 15, 41, 46, 16],

      // 36
      [6, 151, 121, 14, 152, 122],
      [6, 75, 47, 34, 76, 48],
      [46, 54, 24, 10, 55, 25],
      [2, 45, 15, 64, 46, 16],

      // 37
      [17, 152, 122, 4, 153, 123],
      [29, 74, 46, 14, 75, 47],
      [49, 54, 24, 10, 55, 25],
      [24, 45, 15, 46, 46, 16],

      // 38
      [4, 152, 122, 18, 153, 123],
      [13, 74, 46, 32, 75, 47],
      [48, 54, 24, 14, 55, 25],
      [42, 45, 15, 32, 46, 16],

      // 39
      [20, 147, 117, 4, 148, 118],
      [40, 75, 47, 7, 76, 48],
      [43, 54, 24, 22, 55, 25],
      [10, 45, 15, 67, 46, 16],

      // 40
      [19, 148, 118, 6, 149, 119],
      [18, 75, 47, 31, 76, 48],
      [34, 54, 24, 34, 55, 25],
      [20, 45, 15, 61, 46, 16]
    ];

    var qrRSBlock = function(totalCount, dataCount) {
      var _this = {};
      _this.totalCount = totalCount;
      _this.dataCount = dataCount;
      return _this;
    };

    var _this = {};

    var getRsBlockTable = function(typeNumber, errorCorrectionLevel) {

      switch(errorCorrectionLevel) {
      case QRErrorCorrectionLevel.L :
        return RS_BLOCK_TABLE[(typeNumber - 1) * 4 + 0];
      case QRErrorCorrectionLevel.M :
        return RS_BLOCK_TABLE[(typeNumber - 1) * 4 + 1];
      case QRErrorCorrectionLevel.Q :
        return RS_BLOCK_TABLE[(typeNumber - 1) * 4 + 2];
      case QRErrorCorrectionLevel.H :
        return RS_BLOCK_TABLE[(typeNumber - 1) * 4 + 3];
      default :
        return undefined;
      }
    };

    _this.getRSBlocks = function(typeNumber, errorCorrectionLevel) {

      var rsBlock = getRsBlockTable(typeNumber, errorCorrectionLevel);

      if (typeof rsBlock == 'undefined') {
        throw 'bad rs block @ typeNumber:' + typeNumber +
            '/errorCorrectionLevel:' + errorCorrectionLevel;
      }

      var length = rsBlock.length / 3;

      var list = [];

      for (var i = 0; i < length; i += 1) {

        var count = rsBlock[i * 3 + 0];
        var totalCount = rsBlock[i * 3 + 1];
        var dataCount = rsBlock[i * 3 + 2];

        for (var j = 0; j < count; j += 1) {
          list.push(qrRSBlock(totalCount, dataCount) );
        }
      }

      return list;
    };

    return _this;
  }();

  //---------------------------------------------------------------------
  // qrBitBuffer
  //---------------------------------------------------------------------

  var qrBitBuffer = function() {

    var _buffer = [];
    var _length = 0;

    var _this = {};

    _this.getBuffer = function() {
      return _buffer;
    };

    _this.getAt = function(index) {
      var bufIndex = Math.floor(index / 8);
      return ( (_buffer[bufIndex] >>> (7 - index % 8) ) & 1) == 1;
    };

    _this.put = function(num, length) {
      for (var i = 0; i < length; i += 1) {
        _this.putBit( ( (num >>> (length - i - 1) ) & 1) == 1);
      }
    };

    _this.getLengthInBits = function() {
      return _length;
    };

    _this.putBit = function(bit) {

      var bufIndex = Math.floor(_length / 8);
      if (_buffer.length <= bufIndex) {
        _buffer.push(0);
      }

      if (bit) {
        _buffer[bufIndex] |= (0x80 >>> (_length % 8) );
      }

      _length += 1;
    };

    return _this;
  };

  //---------------------------------------------------------------------
  // qrNumber
  //---------------------------------------------------------------------

  var qrNumber = function(data) {

    var _mode = QRMode.MODE_NUMBER;
    var _data = data;

    var _this = {};

    _this.getMode = function() {
      return _mode;
    };

    _this.getLength = function(buffer) {
      return _data.length;
    };

    _this.write = function(buffer) {

      var data = _data;

      var i = 0;

      while (i + 2 < data.length) {
        buffer.put(strToNum(data.substring(i, i + 3) ), 10);
        i += 3;
      }

      if (i < data.length) {
        if (data.length - i == 1) {
          buffer.put(strToNum(data.substring(i, i + 1) ), 4);
        } else if (data.length - i == 2) {
          buffer.put(strToNum(data.substring(i, i + 2) ), 7);
        }
      }
    };

    var strToNum = function(s) {
      var num = 0;
      for (var i = 0; i < s.length; i += 1) {
        num = num * 10 + chatToNum(s.charAt(i) );
      }
      return num;
    };

    var chatToNum = function(c) {
      if ('0' <= c && c <= '9') {
        return c.charCodeAt(0) - '0'.charCodeAt(0);
      }
      throw 'illegal char :' + c;
    };

    return _this;
  };

  //---------------------------------------------------------------------
  // qrAlphaNum
  //---------------------------------------------------------------------

  var qrAlphaNum = function(data) {

    var _mode = QRMode.MODE_ALPHA_NUM;
    var _data = data;

    var _this = {};

    _this.getMode = function() {
      return _mode;
    };

    _this.getLength = function(buffer) {
      return _data.length;
    };

    _this.write = function(buffer) {

      var s = _data;

      var i = 0;

      while (i + 1 < s.length) {
        buffer.put(
          getCode(s.charAt(i) ) * 45 +
          getCode(s.charAt(i + 1) ), 11);
        i += 2;
      }

      if (i < s.length) {
        buffer.put(getCode(s.charAt(i) ), 6);
      }
    };

    var getCode = function(c) {

      if ('0' <= c && c <= '9') {
        return c.charCodeAt(0) - '0'.charCodeAt(0);
      } else if ('A' <= c && c <= 'Z') {
        return c.charCodeAt(0) - 'A'.charCodeAt(0) + 10;
      } else {
        switch (c) {
        case ' ' : return 36;
        case '$' : return 37;
        case '%' : return 38;
        case '*' : return 39;
        case '+' : return 40;
        case '-' : return 41;
        case '.' : return 42;
        case '/' : return 43;
        case ':' : return 44;
        default :
          throw 'illegal char :' + c;
        }
      }
    };

    return _this;
  };

  //---------------------------------------------------------------------
  // qr8BitByte
  //---------------------------------------------------------------------

  var qr8BitByte = function(data) {

    var _mode = QRMode.MODE_8BIT_BYTE;
    var _data = data;
    var _bytes = qrcode.stringToBytes(data);

    var _this = {};

    _this.getMode = function() {
      return _mode;
    };

    _this.getLength = function(buffer) {
      return _bytes.length;
    };

    _this.write = function(buffer) {
      for (var i = 0; i < _bytes.length; i += 1) {
        buffer.put(_bytes[i], 8);
      }
    };

    return _this;
  };

  //---------------------------------------------------------------------
  // qrKanji
  //---------------------------------------------------------------------

  var qrKanji = function(data) {

    var _mode = QRMode.MODE_KANJI;
    var _data = data;

    var stringToBytes = qrcode.stringToBytesFuncs['SJIS'];
    if (!stringToBytes) {
      throw 'sjis not supported.';
    }
    !function(c, code) {
      // self test for sjis support.
      var test = stringToBytes(c);
      if (test.length != 2 || ( (test[0] << 8) | test[1]) != code) {
        throw 'sjis not supported.';
      }
    }('\u53cb', 0x9746);

    var _bytes = stringToBytes(data);

    var _this = {};

    _this.getMode = function() {
      return _mode;
    };

    _this.getLength = function(buffer) {
      return ~~(_bytes.length / 2);
    };

    _this.write = function(buffer) {

      var data = _bytes;

      var i = 0;

      while (i + 1 < data.length) {

        var c = ( (0xff & data[i]) << 8) | (0xff & data[i + 1]);

        if (0x8140 <= c && c <= 0x9FFC) {
          c -= 0x8140;
        } else if (0xE040 <= c && c <= 0xEBBF) {
          c -= 0xC140;
        } else {
          throw 'illegal char at ' + (i + 1) + '/' + c;
        }

        c = ( (c >>> 8) & 0xff) * 0xC0 + (c & 0xff);

        buffer.put(c, 13);

        i += 2;
      }

      if (i < data.length) {
        throw 'illegal char at ' + (i + 1);
      }
    };

    return _this;
  };

  //=====================================================================
  // GIF Support etc.
  //

  //---------------------------------------------------------------------
  // byteArrayOutputStream
  //---------------------------------------------------------------------

  var byteArrayOutputStream = function() {

    var _bytes = [];

    var _this = {};

    _this.writeByte = function(b) {
      _bytes.push(b & 0xff);
    };

    _this.writeShort = function(i) {
      _this.writeByte(i);
      _this.writeByte(i >>> 8);
    };

    _this.writeBytes = function(b, off, len) {
      off = off || 0;
      len = len || b.length;
      for (var i = 0; i < len; i += 1) {
        _this.writeByte(b[i + off]);
      }
    };

    _this.writeString = function(s) {
      for (var i = 0; i < s.length; i += 1) {
        _this.writeByte(s.charCodeAt(i) );
      }
    };

    _this.toByteArray = function() {
      return _bytes;
    };

    _this.toString = function() {
      var s = '';
      s += '[';
      for (var i = 0; i < _bytes.length; i += 1) {
        if (i > 0) {
          s += ',';
        }
        s += _bytes[i];
      }
      s += ']';
      return s;
    };

    return _this;
  };

  //---------------------------------------------------------------------
  // base64EncodeOutputStream
  //---------------------------------------------------------------------

  var base64EncodeOutputStream = function() {

    var _buffer = 0;
    var _buflen = 0;
    var _length = 0;
    var _base64 = '';

    var _this = {};

    var writeEncoded = function(b) {
      _base64 += String.fromCharCode(encode(b & 0x3f) );
    };

    var encode = function(n) {
      if (n < 0) {
        // error.
      } else if (n < 26) {
        return 0x41 + n;
      } else if (n < 52) {
        return 0x61 + (n - 26);
      } else if (n < 62) {
        return 0x30 + (n - 52);
      } else if (n == 62) {
        return 0x2b;
      } else if (n == 63) {
        return 0x2f;
      }
      throw 'n:' + n;
    };

    _this.writeByte = function(n) {

      _buffer = (_buffer << 8) | (n & 0xff);
      _buflen += 8;
      _length += 1;

      while (_buflen >= 6) {
        writeEncoded(_buffer >>> (_buflen - 6) );
        _buflen -= 6;
      }
    };

    _this.flush = function() {

      if (_buflen > 0) {
        writeEncoded(_buffer << (6 - _buflen) );
        _buffer = 0;
        _buflen = 0;
      }

      if (_length % 3 != 0) {
        // padding
        var padlen = 3 - _length % 3;
        for (var i = 0; i < padlen; i += 1) {
          _base64 += '=';
        }
      }
    };

    _this.toString = function() {
      return _base64;
    };

    return _this;
  };

  //---------------------------------------------------------------------
  // base64DecodeInputStream
  //---------------------------------------------------------------------

  var base64DecodeInputStream = function(str) {

    var _str = str;
    var _pos = 0;
    var _buffer = 0;
    var _buflen = 0;

    var _this = {};

    _this.read = function() {

      while (_buflen < 8) {

        if (_pos >= _str.length) {
          if (_buflen == 0) {
            return -1;
          }
          throw 'unexpected end of file./' + _buflen;
        }

        var c = _str.charAt(_pos);
        _pos += 1;

        if (c == '=') {
          _buflen = 0;
          return -1;
        } else if (c.match(/^\s$/) ) {
          // ignore if whitespace.
          continue;
        }

        _buffer = (_buffer << 6) | decode(c.charCodeAt(0) );
        _buflen += 6;
      }

      var n = (_buffer >>> (_buflen - 8) ) & 0xff;
      _buflen -= 8;
      return n;
    };

    var decode = function(c) {
      if (0x41 <= c && c <= 0x5a) {
        return c - 0x41;
      } else if (0x61 <= c && c <= 0x7a) {
        return c - 0x61 + 26;
      } else if (0x30 <= c && c <= 0x39) {
        return c - 0x30 + 52;
      } else if (c == 0x2b) {
        return 62;
      } else if (c == 0x2f) {
        return 63;
      } else {
        throw 'c:' + c;
      }
    };

    return _this;
  };

  //---------------------------------------------------------------------
  // gifImage (B/W)
  //---------------------------------------------------------------------

  var gifImage = function(width, height) {

    var _width = width;
    var _height = height;
    var _data = new Array(width * height);

    var _this = {};

    _this.setPixel = function(x, y, pixel) {
      _data[y * _width + x] = pixel;
    };

    _this.write = function(out) {

      //---------------------------------
      // GIF Signature

      out.writeString('GIF87a');

      //---------------------------------
      // Screen Descriptor

      out.writeShort(_width);
      out.writeShort(_height);

      out.writeByte(0x80); // 2bit
      out.writeByte(0);
      out.writeByte(0);

      //---------------------------------
      // Global Color Map

      // black
      out.writeByte(0x00);
      out.writeByte(0x00);
      out.writeByte(0x00);

      // white
      out.writeByte(0xff);
      out.writeByte(0xff);
      out.writeByte(0xff);

      //---------------------------------
      // Image Descriptor

      out.writeString(',');
      out.writeShort(0);
      out.writeShort(0);
      out.writeShort(_width);
      out.writeShort(_height);
      out.writeByte(0);

      //---------------------------------
      // Local Color Map

      //---------------------------------
      // Raster Data

      var lzwMinCodeSize = 2;
      var raster = getLZWRaster(lzwMinCodeSize);

      out.writeByte(lzwMinCodeSize);

      var offset = 0;

      while (raster.length - offset > 255) {
        out.writeByte(255);
        out.writeBytes(raster, offset, 255);
        offset += 255;
      }

      out.writeByte(raster.length - offset);
      out.writeBytes(raster, offset, raster.length - offset);
      out.writeByte(0x00);

      //---------------------------------
      // GIF Terminator
      out.writeString(';');
    };

    var bitOutputStream = function(out) {

      var _out = out;
      var _bitLength = 0;
      var _bitBuffer = 0;

      var _this = {};

      _this.write = function(data, length) {

        if ( (data >>> length) != 0) {
          throw 'length over';
        }

        while (_bitLength + length >= 8) {
          _out.writeByte(0xff & ( (data << _bitLength) | _bitBuffer) );
          length -= (8 - _bitLength);
          data >>>= (8 - _bitLength);
          _bitBuffer = 0;
          _bitLength = 0;
        }

        _bitBuffer = (data << _bitLength) | _bitBuffer;
        _bitLength = _bitLength + length;
      };

      _this.flush = function() {
        if (_bitLength > 0) {
          _out.writeByte(_bitBuffer);
        }
      };

      return _this;
    };

    var getLZWRaster = function(lzwMinCodeSize) {

      var clearCode = 1 << lzwMinCodeSize;
      var endCode = (1 << lzwMinCodeSize) + 1;
      var bitLength = lzwMinCodeSize + 1;

      // Setup LZWTable
      var table = lzwTable();

      for (var i = 0; i < clearCode; i += 1) {
        table.add(String.fromCharCode(i) );
      }
      table.add(String.fromCharCode(clearCode) );
      table.add(String.fromCharCode(endCode) );

      var byteOut = byteArrayOutputStream();
      var bitOut = bitOutputStream(byteOut);

      // clear code
      bitOut.write(clearCode, bitLength);

      var dataIndex = 0;

      var s = String.fromCharCode(_data[dataIndex]);
      dataIndex += 1;

      while (dataIndex < _data.length) {

        var c = String.fromCharCode(_data[dataIndex]);
        dataIndex += 1;

        if (table.contains(s + c) ) {

          s = s + c;

        } else {

          bitOut.write(table.indexOf(s), bitLength);

          if (table.size() < 0xfff) {

            if (table.size() == (1 << bitLength) ) {
              bitLength += 1;
            }

            table.add(s + c);
          }

          s = c;
        }
      }

      bitOut.write(table.indexOf(s), bitLength);

      // end code
      bitOut.write(endCode, bitLength);

      bitOut.flush();

      return byteOut.toByteArray();
    };

    var lzwTable = function() {

      var _map = {};
      var _size = 0;

      var _this = {};

      _this.add = function(key) {
        if (_this.contains(key) ) {
          throw 'dup key:' + key;
        }
        _map[key] = _size;
        _size += 1;
      };

      _this.size = function() {
        return _size;
      };

      _this.indexOf = function(key) {
        return _map[key];
      };

      _this.contains = function(key) {
        return typeof _map[key] != 'undefined';
      };

      return _this;
    };

    return _this;
  };

  var createDataURL = function(width, height, getPixel) {
    var gif = gifImage(width, height);
    for (var y = 0; y < height; y += 1) {
      for (var x = 0; x < width; x += 1) {
        gif.setPixel(x, y, getPixel(x, y) );
      }
    }

    var b = byteArrayOutputStream();
    gif.write(b);

    var base64 = base64EncodeOutputStream();
    var bytes = b.toByteArray();
    for (var i = 0; i < bytes.length; i += 1) {
      base64.writeByte(bytes[i]);
    }
    base64.flush();

    return 'data:image/gif;base64,' + base64;
  };

  //---------------------------------------------------------------------
  // returns qrcode function.

  return qrcode;
}();

// multibyte support
!function() {

  qrcode.stringToBytesFuncs['UTF-8'] = function(s) {
    // http://stackoverflow.com/questions/18729405/how-to-convert-utf8-string-to-byte-array
    function toUTF8Array(str) {
      var utf8 = [];
      for (var i=0; i < str.length; i++) {
        var charcode = str.charCodeAt(i);
        if (charcode < 0x80) utf8.push(charcode);
        else if (charcode < 0x800) {
          utf8.push(0xc0 | (charcode >> 6),
              0x80 | (charcode & 0x3f));
        }
        else if (charcode < 0xd800 || charcode >= 0xe000) {
          utf8.push(0xe0 | (charcode >> 12),
              0x80 | ((charcode>>6) & 0x3f),
              0x80 | (charcode & 0x3f));
        }
        // surrogate pair
        else {
          i++;
          // UTF-16 encodes 0x10000-0x10FFFF by
          // subtracting 0x10000 and splitting the
          // 20 bits of 0x0-0xFFFFF into two halves
          charcode = 0x10000 + (((charcode & 0x3ff)<<10)
            | (str.charCodeAt(i) & 0x3ff));
          utf8.push(0xf0 | (charcode >>18),
              0x80 | ((charcode>>12) & 0x3f),
              0x80 | ((charcode>>6) & 0x3f),
              0x80 | (charcode & 0x3f));
        }
      }
      return utf8;
    }
    return toUTF8Array(s);
  };

}();

(function (factory) {
  if (typeof define === 'function' && define.amd) {
      define([], factory);
  } else if (typeof exports === 'object') {
      module.exports = factory();
  }
}(function () {
    return qrcode;
}));

/*
MIT License
Copyright (c) 2009 Kazuhiko Arase
Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:
The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.
THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
*/
function calendarFields(){
  for(const input of root.querySelectorAll('input[type=date],input[type=month]')){
    const monthly=input.type==='month'
    const trigger=document.createElement('button')
    trigger.type='button'
    trigger.className='calendar-field'
    trigger.setAttribute('aria-haspopup','dialog')
    input.hidden=true
    input.after(trigger)
    function label(){
      const date=new Date(input.value+(monthly?'-01':'')+'T12:00:00')
      const text=date.toLocaleDateString(locale===1?'hi-IN':'en-IN',{year:'numeric',month:'long',day:monthly?undefined:'numeric'})
      trigger.textContent=text
      trigger.setAttribute('aria-label',translate(monthly?'Month':'Date')+' '+text)
    }
    trigger.refreshLabel=label
    input.addEventListener('change',label)
    label()
    trigger.onclick=()=>{
      const dialog=document.createElement('dialog')
      dialog.className='datebook'
      dialog.id='datebook'
      dialog.setAttribute('aria-label',translate(monthly?'Month':'Date'))
      document.body.append(dialog)
      const today=new Date().toLocaleDateString('sv-SE',{timeZone:'Asia/Kolkata'})
      const lang=locale===1?'hi-IN':'en-IN'
      let cursor=new Date(input.value.slice(0,7)+'-01T12:00:00')
      let months=monthly
      const pad=n=>String(n).padStart(2,'0')
      function pick(value){
        input.value=value
        input.dispatchEvent(new Event('input',{bubbles:true}))
        input.dispatchEvent(new Event('change',{bubbles:true}))
        dialog.close()
      }
      function draw(){
        const year=cursor.getFullYear(),month=cursor.getMonth()
        const period=year+'-'+pad(month+1)
        const title=months?year:cursor.toLocaleDateString(lang,{month:'long',year:'numeric'})
        const cell=(v,text)=>`<button type="button" data-v="${v}" aria-label="${v}" aria-pressed="${v===input.value.slice(0,v.length)}" class="${today.startsWith(v)?'now':''}">${text}</button>`
        const cells=months?Array.from({length:12},(_,i)=>cell(year+'-'+pad(i+1),new Date(year,i,1).toLocaleDateString(lang,{month:'short'}))).join(''):
          Array.from({length:7},(_,i)=>'<small>'+new Date(2024,0,7+i).toLocaleDateString(lang,{weekday:'short'})+'</small>').join('')+
          '<i></i>'.repeat(cursor.getDay())+Array.from({length:new Date(year,month+1,0).getDate()},(_,i)=>cell(period+'-'+pad(i+1),i+1)).join('')
        dialog.innerHTML=`<div class="cal-head"><button data-step="-1" aria-label="${chooseText('Previous','पिछला','Pichhla')}">‹</button>
        <button data-heading ${monthly?'disabled':''}>${title}</button><button data-step="1" aria-label="${chooseText('Next','अगला','Agla')}">›</button></div>
        <div class="cal-grid ${months?'months':''}">${cells}</div>
        <div class="cal-foot"><button data-now>${monthly?chooseText('This month','इस महीने','Ye mahina'):chooseText('Today','आज','Aaj')}</button><button data-close>${chooseText('Close','बंद करें','Band karo')}</button></div>`
      }
      dialog.onclick=e=>{
        if(e.target===dialog){
          const r=dialog.getBoundingClientRect()
          if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)dialog.close()
          return
        }
        const b=e.target.closest('button')
        if(!b)return
        if(b.hasAttribute('data-close'))return dialog.close()
        if(b.hasAttribute('data-now'))return pick(today.slice(0,monthly?7:10))
        const {step,v}=b.dataset
        if(step){
          cursor.setMonth(cursor.getMonth()+Number(step)*(months?12:1))
          cursor.setFullYear(Math.min(9999,Math.max(1000,cursor.getFullYear())))
        }else if(v){
          if(!months||monthly)return pick(v)
          cursor=new Date(v+'-01T12:00:00');months=false
        }else months=!months
        draw()
        dialog.querySelector(step?'[data-step="'+step+'"]':'[aria-pressed=true], [data-v]').focus()
      }
      dialog.onkeydown=e=>{
        const jump={ArrowLeft:-1,ArrowRight:1,ArrowUp:months?-3:-7,ArrowDown:months?3:7}[e.key]
        if(!jump||!e.target.dataset.v)return
        e.preventDefault()
        const list=[...dialog.querySelectorAll('[data-v]')]
        list[list.indexOf(e.target)+jump]?.focus()
      }
      dialog.onclose=()=>dialog.remove()
      draw()
      dialog.showModal()
      dialog.querySelector('[aria-pressed=true]')?.focus()
    }
  }
}
function istHour(){
  return Number(new Intl.DateTimeFormat('en-GB',{hour:'2-digit',hourCycle:'h23',timeZone:'Asia/Kolkata'}).format(new Date()))
}
function sky(){
  const h=istHour()
  document.body.dataset.sky=h<5||h>=20?'stars':h<10?'dawn':h<17?'sun':'dusk'
}
function setupApp(){
  sky()
  setInterval(sky,60000)
  const install=document.querySelector('#install')
  if(!install)return
  let promptEvent
  window.addEventListener('beforeinstallprompt',e=>{e.preventDefault();promptEvent=e;install.hidden=false})
  window.addEventListener('appinstalled',()=>{install.hidden=true;promptEvent=null})
  install.onclick=async()=>{
    if(promptEvent){
      const e=promptEvent
      promptEvent=null
      await e.prompt()
      if((await e.userChoice).outcome==='accepted')install.hidden=true
    }else{
      pop('Install Gullak','Android · Chrome → ⋮ → Install app / Add to Home screen\n\niPhone · Safari → Share → Add to Home Screen → Open as Web App')
    }
  }
  install.hidden=!!(window.matchMedia?.('(display-mode: standalone)').matches||navigator.standalone)
  if('serviceWorker' in navigator)navigator.serviceWorker.register('./config.js?worker=11',{scope:'./'}).catch(()=>{})
}
function privateView(){
  const toggle=document.querySelector('#privacy')
  if(!toggle)return
  toggle.hidden=false
  let active=false
  const cache=new WeakMap()
  const mask=node=>{
    if(node.nodeType===3){
      const full=cache.get(node)||node.data
      if(!/₹\s*\d/.test(full))return
      if(active){
        cache.set(node,full)
        node.data=full.replace(/-?₹\s*[\d,.]+/g,'₹••••')
      }else if(cache.has(node)){node.data=full;cache.delete(node)}
      return
    }
    if(node.nodeType!==1||node.matches('svg,pre,option'))return
    if(node.matches('input[type=number],#pdf,#xlsx')){
      if(active&&!node.disabled){node.disabled=true;node.dataset.locked='yes'}
      else if(!active&&node.dataset.locked){node.disabled=false;delete node.dataset.locked}
    }
    node.childNodes.forEach(mask)
  }
  function set(value){
    active=value
    document.body.classList.toggle('masked',active)
    toggle.setAttribute('aria-pressed',String(active))
    toggle.textContent=active?'Show amounts':'Hide amounts'
    mask(root)
    if(deck?.active)deck.choose(deck.active)
    try{localStorage.setItem('gullak-mask',active?'on':'off')}catch{}
  }
  root.addEventListener('remask',()=>mask(root))
  toggle.onclick=()=>set(!active)
  try{set(localStorage.getItem('gullak-mask')==='on')}catch{set(false)}
  new MutationObserver(records=>{
    if(active)for(const r of records)r.addedNodes.forEach(mask)
  }).observe(root,{subtree:true,childList:true})
  root.addEventListener('submit',e=>{
    if(active&&e.target.querySelector('input[type=number]')){e.preventDefault();e.stopImmediatePropagation();toggle.focus()}
  },true)
  window.addEventListener('storage',e=>{if(e.key==='gullak-mask')set(e.newValue==='on')})
}
const pals={
  bindas:[
    ['Bindaas Bhai','बिंदास भाई','Bindaas Bhai'],
    ['Chai first. Then the maths.','पहले चाय, फिर हिसाब।','Pehle chai, phir hisaab!'],
    ['Who paid for the samosas?','समोसों का पैसा किसने दिया?','Samose ka bill kisne bhara, boss?'],
    ['Even a tenner gets a spot here.','दस का नोट भी चलेगा, भिड़ू!','Dus ka note bhi chalega, bhidu!'],
    ['We went over budget. Let’s check the bills.','बजट पार हो गया। ज़रा बिल देखें?','Budget paar, boss! Bill dekhein?'],
    ['Goal smashed! Time for a little bhangra.','लक्ष्य पूरा! चलो भांगड़ा करें!','Goal poora! Bhangra ho jaaye?']
  ],
  munshi:[
    ['Munshi Ji','मुंशी जी','Munshi Ji'],
    ['Got a receipt? Let’s log it.','रसीद लाए हैं? हिसाब लिख लें।','Raseed laaye? Hisaab likh lein.'],
    ['Check the little expenses too.','छोटे खर्चे भी गिनिए, जनाब।','Chhote kharche bhi giniye, janaab.'],
    ['A tidy ledger makes my day.','बही साफ़, मन साफ़।','Bahi saaf, mann saaf.'],
    ['Over budget. Which category grew most?','बजट पार हुआ। सबसे ज़्यादा खर्च कहाँ बढ़ा?','Budget paar hua. Sabse zyada kharcha kahaan badha?'],
    ['Goal reached. Shall we set the next one?','लक्ष्य पूरा हुआ। अगला तय करें?','Goal poora. Agla tay karein?']
  ],
  gudiya:[
    ['Gudiya','गुड़िया','Gudiya'],
    ['Big dreams start with small coins.','नन्हे सिक्के, बड़े सपने।','Chhote sikke, bade sapne!'],
    ['What are we saving for today?','आज किस सपने के लिए बचत करें?','Aaj kis sapne ke liye bachaayein?'],
    ['One small step still counts.','एक छोटा कदम भी काफ़ी है।','Ek chhota kadam bhi kaafi hai.'],
    ['Over budget? Take a breath. We can adjust.','बजट पार हुआ? कोई बात नहीं, सँभाल लेंगे।','Budget paar? Koi na, sambhaal lenge.'],
    ['You did it! Your dream just got closer.','कर दिखाया! सपना और करीब आ गया।','Kar dikhaaya! Sapna aur kareeb aa gaya.']
  ]
}
for(const line of Object.values(pals).flat())words.set(line[0],line)
for(const line of [
 ['Choose a mascot','अपना साथी चुनें','Apna saathi chuno'],
 ['Saved on this device','इसी डिवाइस पर सहेजा गया','Isi device par save ho gaya'],
 ['Just checking','पक्का ना?','Pakka na?'],
 ['Something went wrong','कुछ गड़बड़ हुई','Kuch gadbad hui'],
 ['Got it','ठीक है','Samajh gaya'],
 ['Cancel','रद्द करें','Rehne do'],
 ['Discard changes','बदलाव हटाएँ','Badlaav hatao']
])words.set(line[0],line)
const palKey=()=>'gullak.pal.'+(current?.id||'guest')
function chosenPal(){
  try{
    const id=localStorage.getItem(palKey())
    if(Object.hasOwn(pals,id))return id
  }catch{}
  return 'bindas'
}
function dress(svg,id){
  svg.dataset.pal=id
  svg.querySelector('.costume')?.remove()
  const art={
    bindas:'<path fill="#173346" d="M36 81H76Q74 108 51 99Q39 97 36 81ZM94 81H134Q131 99 116 100Q97 103 94 81Z"/><path d="M76 85Q85 80 94 85" fill="none"/><path stroke="#8eddd8" d="M46 91L52 85M104 91L110 85"/>',
    munshi:'<g fill="#b2e8fa55"><circle cx="57" cy="90" r="15"/><circle cx="113" cy="90" r="15"/></g><path d="M72 89Q85 79 98 89M42 88L29 82M128 88L141 82" fill="none"/><path fill="#49293a" d="M85 99Q80 91 68 101Q61 104 59 99Q60 114 85 103Q110 114 111 99Q109 104 102 101Q90 91 85 99" stroke-width="2"/>',
    gudiya:'<g stroke="none" fill="#c34956"><ellipse cx="47" cy="102" rx="9" ry="5"/><ellipse cx="123" cy="102" rx="9" ry="5"/></g><g fill="#ff80a5" stroke-width="3"><circle cx="120" cy="46" r="10"/><circle cx="136" cy="46" r="10"/><circle cx="128" cy="36" r="10"/><circle cx="128" cy="56" r="10"/><circle cx="128" cy="46" r="7" fill="#ffdf62"/></g>'
  }
  svg.querySelector('.matka').insertAdjacentHTML('beforeend','<g class="costume">'+art[id]+'</g>')
}
function pop(title,message='',action='',choose=false){
  const opener=document.activeElement
  const d=document.createElement('dialog')
  d.className='g-pop'
  d.setAttribute('aria-labelledby','pop-title')
  d.innerHTML='<div class="pop-band"></div><h3 id="pop-title"></h3><p id="pop-note"></p><div class="pop-options"></div><div class="pop-actions"></div>'
  const heading=d.querySelector('h3'),note=d.querySelector('p')
  heading.textContent=title
  note.textContent=message
  if(message)d.setAttribute('aria-describedby','pop-note')
  if(!choose){drawBank(heading);dress(d.querySelector('svg'),chosenPal())}
  const controls=d.querySelector('.pop-actions')
  const make=(label,value,parent=controls)=>{
    const b=document.createElement('button')
    b.type='button';b.textContent=label
    b.onclick=()=>{d.returnValue=value;d.close()}
    parent.append(b)
    return b
  }
  if(choose)for(const [id,lines] of Object.entries(pals)){
    const b=make('',id,d.querySelector('.pop-options'))
    b.setAttribute('aria-pressed',String(id===chosenPal()))
    b.innerHTML='<span><b></b><span></span></span><strong aria-hidden="true"></strong>'
    b.querySelector('b').textContent=lines[0][0]
    b.querySelector('span span').textContent=lines[1][0]
    b.querySelector('strong').textContent=id===chosenPal()?'✓':''
    drawBank(b.firstChild);dress(b.querySelector('svg'),id)
  }
  make(action||choose?'Cancel':'Got it','').autofocus=true
  if(action)make(action,'yes').className='danger'
  return new Promise(resolve=>{
    d.onclose=()=>{d.remove();if(opener?.isConnected)opener.focus({preventScroll:true});resolve(d.returnValue||'')}
    document.body.append(d);localize(d);d.showModal()
  })
}
const ask=async(message,action='Delete')=>(await pop('Just checking',message,action))==='yes'
const tell=message=>pop('Something went wrong',message)
function palPicker(target){
  const b=document.createElement('button')
  b.className='pal-picker';b.type='button'
  b.innerHTML=path==='/home'?'<span>Choose a mascot</span><b></b><i aria-hidden="true">⌄</i>':'<span>Choose a mascot</span> · <b></b> ▾'
  b.querySelector('b').textContent=pals[chosenPal()][0][0]
  b.onclick=async()=>{
    const id=await pop('Choose a mascot','', '',true)
    if(!id)return
    try{localStorage.setItem(palKey(),id)}catch{return tell('Storage unavailable')}
    b.querySelector('b').textContent=pals[id][0][0]
    const buddy=root.querySelector('#buddy-button')
    if(buddy){dress(buddy.querySelector('svg'),id);buddy.click()}
  }
  target.append(b)
}

function mascotAction(){
  const svg=root.querySelector('.buddy')
  const button=document.createElement('button')
  button.type='button'
  button.id='buddy-button'
  button.setAttribute('aria-label','Tap Gullak')
  svg.replaceWith(button);button.append(svg)
  const bubble=document.createElement('span')
  bubble.setAttribute('role','status')
  button.append(bubble)
  let i=0,timer
  dress(svg,chosenPal())
  let last
  button.onclick=()=>{
    clearTimeout(timer)
    const id=svg.dataset.pal
    if(last!==id){i=0;last=id}
    const mood=button.dataset.mood
    const sequence=mood==='oops'?[4,1,2,3]:mood==='yay'?[5,1,2,3]:[1,2,3]
    bubble.textContent=pals[id][sequence[i++%sequence.length]][0]
    button.classList.remove('happy')
    void button.offsetWidth
    button.classList.add('happy')
    timer=setTimeout(()=>{bubble.textContent='';button.classList.remove('happy')},2800)
  }
}
function analytics(box,expenses,income,chosen){
  const panel=document.createElement('section')
  panel.className='insights'
  box.before(panel)
  const total=list=>list.reduce((n,r)=>n+r.amount,0)
  const period=chosen.value
  const monthRows=(list,m)=>list.filter(r=>r.day.startsWith(m+'-'))
  const credits=monthRows(income,period),debits=monthRows(expenses,period)
  const earned=total(credits),spent=total(debits)
  const months=Array.from({length:6},(_,i)=>{
    const date=new Date(period+'-01T12:00:00')
    date.setMonth(date.getMonth()+i-5)
    const key=date.getFullYear()+'-'+String(date.getMonth()+1).padStart(2,'0')
    return {key,label:date.toLocaleDateString(locale===1?'hi-IN':'en-IN',{month:'short'}),in:total(monthRows(income,key)),out:total(monthRows(expenses,key))}
  })
  const peak=Math.max(1,...months.flatMap(m=>[m.in,m.out]))
  const cats=[...new Set(debits.map(r=>r.category))].map(c=>[c,total(debits.filter(r=>r.category===c))]).sort((a,b)=>b[1]-a[1])
  panel.innerHTML=`<div class="line"><h3>Monthly overview</h3><div class="period-slot"></div></div>
  <div class="cash"><div><span>Income</span><b>${money(earned)}</b></div><div><span>Spent</span><b>${money(spent)}</b></div><div><span>Net balance</span><b>${money(earned-spent)}</b></div></div>
  <div class="analysis"><div><h4>Last six months</h4>
  <div class="key"><span>Income</span><span>Spent</span></div>
  <div class="bars">${months.map(m=>`<button type="button" data-period="${m.key}"><i style="height:${m.in/peak*104}px"></i><i style="height:${m.out/peak*104}px"></i><span>${m.label}</span></button>`).join('')}</div></div>
  <div><h4>Spending by category</h4>${cats.map(([name,n])=>`<div class="line"><span>${escapeText(name)}</span><b>${money(n)}</b></div><progress value="${n}" max="${spent}"></progress>`).join('')||'<p>No expenses this month.</p>'}</div></div>
  <details class="earn"><summary>＋ Add income</summary><form data-action="add">
  <input type="hidden" name="category" value="Income">
  <label>Income source<input required name="title" maxlength="70" placeholder="Salary, freelance, stipend"></label>
  <label>Amount (₹)<input type="number" min=".01" max="1000000000" step=".01" name="amount" required></label>
  <label>Date<input type="date" required name="day" value="${new Date().toLocaleDateString('sv-SE',{timeZone:'Asia/Kolkata'})}"></label>
  <button>Save income</button></form></details>
  <div class="credits">${credits.map(r=>`<article class="line"><b data-original>${escapeText(r.title)}</b><span>${escapeText(r.day)}</span><b>+${money(r.amount)}</b><button data-credit="${Number(r.id)}">Delete</button></article>`).join('')}</div>`
  panel.querySelectorAll('[data-credit]').forEach(b=>b.onclick=async()=>{
    if(!pendingDelete&&await ask(translate('Delete this income?')))stageDelete(Number(b.dataset.credit),period)
  })
  panel.querySelectorAll('[data-period]').forEach(b=>b.onclick=()=>{
    chosen.value=b.dataset.period
    chosen.dispatchEvent(new Event('change',{bubbles:true}))
  })
  return panel
}

// Offline-capable quick entry. Parsing fills the existing form; saving remains explicit.
function parseExpense(text, today=new Date().toLocaleDateString('sv-SE',{timeZone:'Asia/Kolkata'})){
  const s=text.normalize('NFKC').replace(/[०-९]/g,c=>String(c.charCodeAt(0)-0x966)).trim()
  const lower=s.toLowerCase()
  const tokens=[...s.matchAll(/(?:\d{1,3}(?:,\d{2,3})+|\d+)(?:\.\d{1,2})?/g)]
  const marked=tokens.filter(m=>/₹\s*$|(?:\b(?:rs\.?|inr|rupees?|rupaye|rupay|रुपये|रुपए|रुपया))\s*$/i.test(s.slice(0,m.index))||/^\s*(?:₹|rs\b|inr\b|rupees?\b|rupaye\b|rupay\b|रुपये|रुपए|रुपया)/i.test(s.slice(m.index+m[0].length)))
  let chosen=marked.length===1?marked[0]:tokens.length===1?tokens[0]:null
  let amount=chosen?Number(chosen[0].replace(/,/g,'')):null
  const wordValues={ten:10,twenty:20,thirty:30,forty:40,fifty:50,sixty:60,seventy:70,eighty:80,ninety:90,hundred:100,das:10,bees:20,tees:30,chalis:40,pachaas:50,pachas:50,saath:60,sattar:70,assi:80,nabbe:90,sau:100,'दस':10,'बीस':20,'तीस':30,'चालीस':40,'पचास':50,'साठ':60,'सत्तर':70,'अस्सी':80,'नब्बे':90,'सौ':100}
  if(!tokens.length){
    const m=lower.match(/(?:^|\s)([^\s]+)\s+(?:rupees?|rupaye|rupay|रुपये|रुपए|रुपया)(?:\s|$)/i)
    if(m&&Object.hasOwn(wordValues,m[1])&&!/(?:\bhundred\b|\bthousand\b|\blakh\b|\bsau\b|हज़ार|हजार|लाख)/i.test(lower.replace(m[1],'')))amount=wordValues[m[1]]
  }
  if(amount!==null&&(!Number.isFinite(amount)||amount<=0||amount>1e9))amount=null
  const rules=[
    ['Metro',/\b(metro|train|rail|bus)\b|मेट्रो|ट्रेन|रेल|बस/i],
    ['Cab',/\b(cab|taxi|uber|ola|auto|rickshaw)\b|टैक्सी|ऑटो|रिक्शा|कैब/i],
    ['Food',/\b(chai|tea|coffee|food|lunch|dinner|breakfast|samosa|pizza|meal|snack|dhaba|biryani|khana)\b|चाय|खाना|समोसा|नाश्ता|बिरयानी|कॉफी/i],
    ['Shopping',/\b(shopping|clothes|shirt|shoes|grocery|groceries|kapde)\b|कपड़े|किराना|खरीदारी/i],
    ['Entertainment',/\b(movie|cinema|concert|game|film)\b|फिल्म|सिनेमा|मूवी/i],
    ['Bills',/\b(rent|recharge|electricity|bill|water|wifi|internet)\b|किराया|बिजली|रिचार्ज|बिल/i]
  ]
  const category=rules.find(([,pattern])=>pattern.test(lower))?.[0]||'Other'
  const day=new Date(today+'T12:00:00Z')
  if(/\b(day before yesterday|parso|parson)\b|परसों/.test(lower))day.setUTCDate(day.getUTCDate()-2)
  else if(/\b(yesterday|kal)\b|कल/.test(lower))day.setUTCDate(day.getUTCDate()-1)
  let title=s
  if(chosen)title=title.slice(0,chosen.index)+' '+title.slice(chosen.index+chosen[0].length)
  else if(amount!==null)title=title.replace(/[^\s]+\s+(?=rupees?|rupaye|rupay|रुपये|रुपए|रुपया)/i,'')
  title=title.replace(/₹|\b(?:rs\.?|inr|rupees?|rupaye|rupay|spent|paid|spend|on|for|yesterday|today|kal|aaj|mein|me|kharch|kharcha|kiye|kiya|diye|parso|parson)\b|रुपये|रुपए|रुपया|खर्च किए|खर्च किया|खर्च|आज|कल|परसों|में|दिए/gi,' ').replace(/[,.!?]+$/,'').replace(/\s+/g,' ').trim()
  if(!title)title=s
  return {amount,category,day:day.toISOString().slice(0,10),title:(title[0]?.toUpperCase()+title.slice(1)).slice(0,70)}
}
function quickEntry(form){
  if(!form||form.querySelector('.quick-entry'))return
  const box=document.createElement('details')
  box.className='quick-entry'
  box.open=(!group&&launchQuick)||innerWidth>=990&&innerHeight>=810
  box.innerHTML='<summary>Quick expense entry</summary><label>Say or type your expense<textarea rows="2" maxlength="240" placeholder="Kal metro mein 60 rupaye kharch kiye"></textarea></label><div class="quick-buttons"><select aria-label="Voice language"><option value="en-IN">English</option><option value="hi-IN">हिन्दी</option><option value="mixed">Hinglish</option></select><button type="button" class="mic">🎙 <span>Speak</span></button><button type="button" class="parse">Fill details →</button></div><p class="voice-note">Your browser may use an online speech service.</p><p role="status"></p>'
  const heading=form.querySelector('h3')
  ;(heading.parentElement.matches('.line')?heading.parentElement:heading).after(box)
  const text=box.querySelector('textarea'),lang=box.querySelector('select'),status=box.querySelector('[role=status]'),mic=box.querySelector('.mic')
  lang.value=locale===1?'hi-IN':locale===2?'mixed':'en-IN'
  const masked=()=>document.body.classList.contains('masked')
  const fill=()=>{
    if(masked())return
    if(!text.value.trim()){status.textContent='Type or say an expense first.';return}
    const draft=parseExpense(text.value)
    form.elements.title.value=draft.title
    form.elements.category.value=draft.category
    form.elements.day.value=draft.day
    form.elements.day.dispatchEvent(new Event('change',{bubbles:true}))
    form.elements.amount.value=draft.amount??''
    form.querySelectorAll('.calendar-field').forEach(b=>b.refreshLabel?.())
    form.oninput?.()
    dirty=true
    status.textContent=draft.amount===null?'Enter or check the amount manually.':'Review the details below, then save.'
    if(draft.amount!==null)box.open=false
    deck?.refresh()
    form.elements.amount.focus({preventScroll:true})
    if(window.requestAnimationFrame)requestAnimationFrame(()=>deck?.reveal(form.elements.amount))
  }
  box.querySelector('.parse').onclick=fill
  const Speech=window.SpeechRecognition||window.webkitSpeechRecognition
  let recognition=null
  mic.onclick=()=>{
    if(masked())return
    if(!Speech){status.textContent='Voice entry is unavailable here. You can still type your expense.';text.focus();return}
    if(recognition){recognition.stop();return}
    const rec=new Speech()
    recognition=rec;rec.lang=lang.value==='mixed'?'hi-IN':lang.value;rec.interimResults=false;rec.maxAlternatives=1
    rec.onstart=()=>{mic.querySelector('span').textContent='Stop';status.textContent='Listening…'}
    rec.onresult=e=>{if(!box.isConnected||masked())return;text.value=e.results[0][0].transcript;fill()}
    rec.onerror=()=>{if(box.isConnected)status.textContent='Could not recognise speech. Try typing instead.'}
    rec.onend=()=>{recognition=null;mic.querySelector('span').textContent='Speak'}
    try{rec.start()}catch{recognition=null;status.textContent='Could not start microphone. Try typing instead.'}
  }
  // Microphone activation is always a deliberate tap.
  if(!Speech)mic.title='Voice entry is unavailable here. You can still type your expense.'
  if(!group&&new URLSearchParams(location.hash.split('?')[1]).has('quick')){
    history.replaceState(null,'',base+'#personal')
    setTimeout(()=>{if(box.isConnected&&!masked()){text.focus({preventScroll:true});deck?.reveal(text)}},150)
  }
}
function chaiCharcha(target,rows=[]){
  const tips=[
    ['Looks like transport is your biggest category this month. Compare your usual journeys.','इस महीने सफ़र में सबसे ज़्यादा खर्च हुआ। अपने रोज़ के रास्तों का हिसाब देखें।','Iss mahine safar sabse bhaari. Roz ke routes ka hisaab dekho!'],
    ['Food is your biggest category this month. Try planning a few meals ahead.','इस महीने खाने पर सबसे अधिक खर्च हुआ। कुछ खाने पहले से तय करें।','Khaane ka kharcha top pe! Thodi meal planning kar lo.'],
    ['Shopping is your biggest category this month. Try a day to think before optional purchases.','खरीदारी सबसे बड़ा खर्च है। गैर-ज़रूरी खरीद से पहले एक दिन सोचें।','Shopping top pe hai. Zaroorat nahi toh ek din soch lo.'],
    ['Review your recurring bills once a month.','महीने में एक बार नियमित बिलों का हिसाब देखें।','Mahine mein ek baar regular bills ka hisaab dekho.'],
    ['Write down small expenses too. They add up.','छोटे खर्च भी लिखें। धीरे-धीरे जुड़ जाते हैं।','Chhutte ka bhi hisaab rakho, boss!'],
    ['Set a small, realistic savings goal for something you want.','अपनी पसंद की चीज़ के लिए छोटी, आसान बचत का लक्ष्य रखें।','Apne sapne ke liye chhota sa saving goal banao.'],
    ['Check your spending against your own budget before the month ends.','महीना ख़त्म होने से पहले बजट और खर्च मिलाएँ।','Mahina khatam hone se pehle budget ka hisaab dekh lo.']
  ]
  const day=new Date().toLocaleDateString('sv-SE',{timeZone:'Asia/Kolkata'})
  const sums={}
  for(const r of rows)if(r.day.startsWith(day.slice(0,7)))sums[r.category]=(sums[r.category]||0)+r.amount
  const top=Object.keys(sums).sort((a,b)=>sums[b]-sums[a])[0]
  const active=top==='Metro'||top==='Cab'?0:top==='Food'?1:top==='Shopping'?2:3+Number(day.slice(-2))%4
  const card=document.createElement('section')
  card.className='charcha'
  card.innerHTML='<div class="chai-icon" aria-hidden="true">☕</div><div><h3>Chai Pe Charcha</h3><p></p><button type="button">Next tip</button></div>'
  const p=card.querySelector('p')
  let index=active
  for(const line of tips)words.set(line[0],line)
  p.textContent=tips[index][0]
  card.querySelector('button').onclick=()=>{index=index<3?3:3+(index-2)%4;p.textContent=tips[index][0]}
  target.append(card)
}
// Hold the server-side delete until the undo window closes. Never recreate a
// group bill: restoring through a fresh add would change its identity/shares.
let pendingDelete=null
function cancelDelete(){
  if(!pendingDelete)return
  const {timer,box}=pendingDelete;clearTimeout(timer);box.remove();pendingDelete=null
}
function stageDelete(id,month){
  if(pendingDelete)return
  if(!navigator.onLine){tell('Reconnect to make this change.');return}
  if(loading||dirty){tell('Save or reload unsaved changes before deleting.');return}
  const box=document.createElement('aside')
  box.className='undo-toast'
  box.innerHTML='<span role="status">Deletion scheduled. You have 12 seconds to undo.</span><button type="button">Undo</button>'
  const code=team,account=current.id
  document.body.append(box)
  box.querySelector('button').onclick=cancelDelete
  const timer=setTimeout(()=>{
    cancelDelete()
    if(!document.getElementById('outbox')||team!==code||current.id!==account)return
    if(!navigator.onLine||loading||dirty){tell('Deletion cancelled. Please try again.');return}
    update({action:'delete',id,code},month)
  },12000)
  pendingDelete={box,timer}
}

// Feedback is separate from the ledger and never replays during sync.
function coinFlight(incoming){
  if(document.body.classList.contains('still')||window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)return
  document.querySelector('.coin-flight')?.remove()
  const box=document.createElement('div')
  box.className='coin-flight '+(incoming?'deposit':'spend')
  box.setAttribute('aria-hidden','true')
  box.innerHTML='<i></i>'
  drawBank(box.firstChild)
  dress(box.querySelector('svg'),chosenPal())
  for(let i=-2;i<=2;i++){
    const coin=document.createElement('b')
    coin.textContent='₹'
    coin.style.setProperty('--x',i*35+'px')
    coin.style.animationDelay=(i+2)*105+'ms'
    box.append(coin)
  }
  document.body.append(box)
  setTimeout(()=>box.remove(),1480)
}
function remindMember(name,title,amount){
  if(document.body.classList.contains('masked'))return
  const text=chooseText(
    'Hi '+name+'! A friendly reminder that your remaining balance in '+title+' is '+amount+'. Could you settle it when you get a chance? Thanks!',
    'नमस्ते '+name+'! '+title+' में आपके '+amount+' बाकी हैं। समय मिले तो हिसाब पूरा कर देना। शुक्रिया!',
    'Hey '+name+'! '+title+' mein tumhare '+amount+' baaki hain. Time mile toh hisaab clear kar dena, yaar! 🙌')
  const dialog=document.createElement('dialog')
  dialog.className='g-pop reminder'
  dialog.innerHTML='<h3>Payment reminder</h3><label>Message<textarea rows="5" maxlength="800"></textarea></label><div class="pop-actions"><button>Cancel</button><button>Open WhatsApp</button></div>'
  const field=dialog.querySelector('textarea'),buttons=dialog.querySelectorAll('button')
  field.value=text
  buttons[0].onclick=()=>dialog.close()
  field.oninput=()=>buttons[1].disabled=!field.value.trim()
  buttons[1].onclick=()=>{
    if(!document.body.classList.contains('masked')&&field.value.trim())
      window.open('https://wa.me/?text='+encodeURIComponent(field.value.trim()),'_blank','noopener,noreferrer')
    dialog.close()
  }
  dialog.onclose=()=>dialog.remove()
  document.body.append(dialog);localize(dialog);dialog.showModal()
}
function groupPolls(code){
  const panel=document.createElement('section')
  panel.className='polls offpage'
  panel.dataset.views='polls'
  panel.innerHTML='<div class="line"><h3>Group polls</h3><button type="button">↻ Refresh</button></div><form><label>Purchase or budget proposal<input name="question" required maxlength="140" placeholder="₹500 per person for dinner?"></label><button>Create poll</button></form><p role="status"></p><div class="ballots"></div>'
  root.append(panel)
  const form=panel.querySelector('form'),list=panel.querySelector('.ballots'),status=panel.querySelector('p')
  let busy=false
  function show(rows){
    list.replaceChildren()
    if(!rows.length)status.textContent='No polls yet'
    for(const row of rows){
      const card=document.createElement('article')
      card.innerHTML='<h4 data-original></h4><div class="line"></div>'
      card.querySelector('h4').textContent=row.question
      const line=card.querySelector('.line')
      for(const choice of [true,false]){
        const b=document.createElement('button')
        b.type='button'
        b.innerHTML='<span>'+(choice?'Yes':'No')+'</span> · '+Number(choice?row.yes:row.no)
        b.setAttribute('aria-pressed',String(row.mine===choice))
        b.disabled=row.closed
        b.onclick=()=>run('vote',{id:row.id,choice})
        line.append(b)
      }
      if(row.closed||row.owner){
        const close=document.createElement(row.closed?'small':'button')
        close.textContent=row.closed?'Closed':'Close poll'
        if(!row.closed)close.onclick=async()=>{if(await ask(row.question,'Close poll'))run('close',{id:row.id})}
        line.append(close)
      }
      list.append(card)
    }
  }
  async function run(op,extra={}){
    if(busy||!panel.isConnected||code!==team)return
    busy=true;panel.inert=true;status.textContent='Loading…'
    try{
      const {data,error}=await client.rpc('gullak_poll',{payload:{code,op,...extra}})
      if(error||!Array.isArray(data))throw error||new Error()
      form.hidden=false
      if(op==='create')form.reset()
      status.textContent=''
      show(data)
      deck.refresh(op==='create')
    }catch(e){
      if(e?.code==='PGRST202')form.hidden=true
      status.textContent=e?.code==='PGRST202'?'Polls need database setup.':'Could not sync polls. Refresh and try again.'
    }finally{panel.inert=false;busy=false}
  }
  form.onsubmit=e=>{
    e.preventDefault()
    const question=form.elements.question.value.trim()
    if(question)run('create',{question})
  }
  panel.load=panel.querySelector('button').onclick=()=>run('list')
}

// Provider-neutral mobile UI. Enable phonePassword only after configuring
// Supabase Phone, SMS delivery, phone confirmations and rate limits.
function mobileAccess(link=false){
  if(!config.phonePassword||!client||document.querySelector('#mobile-access'))return
  const dialog=document.createElement('dialog')
  dialog.id='mobile-access'
  dialog.className='g-pop'
  dialog.setAttribute('aria-labelledby','mobile-title')
  document.body.append(dialog)
  let phone='',stage='',pending=false,verification=null,verifiedId='',reset=false
  const t=chooseText
  const loginLabel=t('Mobile sign-in','मोबाइल से लॉग इन','Mobile se login')
  const register=t('Create account','खाता बनाएं','Naya account')
  const recovery=t('Forgot password?','पासवर्ड भूल गए?','Password bhool gaye?')
  const connect=t('Link mobile number','मोबाइल नंबर जोड़ें','Number jodo')
  const save=t('Save password','पासवर्ड सेव करें','Password save karo')
  const verify=t('Verify code','कोड जाँचें','Code check karo')
  const send=t('Send SMS code','एसएमएस कोड भेजें','SMS code bhejo')
  const back=t('Back','वापस','Wapas')
  const close=t('Close','बंद करें','Band karo')
  const numberField='<label>'+t('Mobile number','मोबाइल नंबर','Mobile number')+'<input required type="tel" name="number" autocomplete="username" maxlength="24" placeholder="+91 98765 43210"></label>'
  const passwordField=(name,label,create)=>'<label>'+label+'<input type="password" required name="'+name+'" autocomplete="'+(create?'new-password':'current-password')+'" '+(create?'minlength="12"':'')+'></label>'
  const goHome=()=>{dialog.close();location.replace(base+'#home')}
  function clear(){
    verification?.stopAutoRefresh?.()
    verification=null;verifiedId=''
  }
  dialog.oncancel=e=>{if(pending)e.preventDefault()}
  dialog.onclose=()=>{clear();dialog.remove()}
  function draw(next){
    stage=next
    let title,content='',submit='',links=''
    const action=(key,label)=>'<button type="button" data-next="'+key+'">'+label+'</button>'
    if(stage==='login'){
      clear()
      title=loginLabel;submit=t('Sign in','लॉग इन करें','Login karo')
      content=numberField+passwordField('password',t('Password','पासवर्ड','Password'),false)
      links=action('register',register)+action('recover',recovery)
    }else if(['register','recover','link'].includes(stage)){
      clear()
      reset=stage==='recover'
      title=link?connect:reset?recovery:register
      submit=send
      content=numberField+'<p>'+(link?t('Keep your current account and expenses.','आपका खाता और खर्चे वही रहेंगे।','Account aur kharche wahi rahenge.'):reset?t('Verify your number to reset your password.','पासवर्ड बदलने के लिए नंबर सत्यापित करें।','Password badalne ke liye number verify karo.'):t('Already use Google or email? Sign in first and link your number in Profile.','पहले से खाता है? लॉग इन करके प्रोफ़ाइल में नंबर जोड़ें।','Pehle se account hai? Login karke Profile mein number jodo.'))+'</p>'
      if(!link)links=action('login',back)
    }else if(stage==='otp'){
      title=t('Check your SMS','एसएमएस देखें','SMS dekho');submit=verify
      content='<p dir="ltr">'+escapeText(phone)+'</p><label>'+t('One-time code','एक बार का कोड','OTP')+'<input name="code" required autocomplete="one-time-code" inputmode="numeric" pattern="[0-9]{6,10}" maxlength="10"></label>'
      links=action(link?'link':reset?'recover':'register',t('Change number or resend','नंबर बदलें या फिर भेजें','Number badlo ya dobara bhejo'))
    }else if(stage==='password'){
      title=reset?t('Reset password','पासवर्ड बदलें','Password badlo'):t('Create a password','पासवर्ड बनाएं','Password banao')
      submit=save
      content='<input type="hidden" autocomplete="username" value="'+escapeText(phone)+'">'+passwordField('password',t('New password · 12+ characters','नया पासवर्ड · कम से कम 12 अक्षर','Naya password · 12+ characters'),true)+passwordField('confirm',t('Repeat password','पासवर्ड दोहराएं','Phir se password daalo'),true)
    }else{
      title=t('Mobile number linked','मोबाइल नंबर जुड़ गया','Number jud gaya')
      content='<p>'+t('Next time, use your number and password.','अगली बार नंबर और पासवर्ड से लॉग इन करें।','Ab number aur password se login karo.')+'</p>'
      links=action('done',close)
    }
    dialog.innerHTML='<div class="pop-band"></div><div class="line"><h3 id="mobile-title">'+title+'</h3><button type="button" aria-label="'+close+'" data-next="close">×</button></div><form>'+content+'<p role="status" aria-live="polite"></p>'+(submit?'<button type="submit">'+submit+'</button>':'')+'</form><div class="pop-actions">'+links+'</div>'
    const f=dialog.querySelector('form')
    if(f.elements.number)f.elements.number.value=phone
    dialog.querySelectorAll('[data-next]').forEach(b=>b.onclick=()=>{
      if(pending)return
      if(f.elements.number)phone=f.elements.number.value
      if(['close','done'].includes(b.dataset.next))dialog.close()
      else draw(b.dataset.next)
    })
    f.onsubmit=async e=>{
      e.preventDefault()
      if(pending||!submit)return
      pending=true
      const status=f.querySelector('[role=status]')
      const controls=dialog.querySelectorAll('input,button')
      controls.forEach(el=>el.disabled=true)
      status.textContent=t('Please wait…','ज़रा रुकें…','Ek minute…')
      try{await processStep(f.elements)}
      catch(err){
        status.textContent=err.message
        if(f.elements.code)f.elements.code.value=''
        status.scrollIntoView?.({block:'nearest'})
      }finally{pending=false;controls.forEach(el=>el.disabled=false)}
    }
    dialog.scrollTop=0
    f.querySelector('input:not([type=hidden])')?.focus({preventScroll:true})
  }
  function check(result){
    if(result.error)throw result.error
    return result.data
  }
  async function processStep(fields){
    if(fields.number){
      phone=fields.number.value.replace(/[\s()-]/g,'')
      if(/^\d{10}$/.test(phone))phone='+91'+phone
      if(!/^\+[1-9]\d{7,14}$/.test(phone)||phone.startsWith('+91')&&!/^\+91[6-9]\d{9}$/.test(phone))throw Error(translate('Enter a valid mobile number with country code.'))
    }
    if(stage==='login'){
      const {data,error}=await client.auth.signInWithPassword({phone,password:fields.password.value})
      if(error||!data?.session)throw Error(t('Sign-in failed. Check your number and password.','नंबर और पासवर्ड जाँचें।','Number aur password check karo.'))
      return goHome()
    }
    if(stage==='link'){
      check(await client.auth.updateUser({phone}))
      return draw('otp')
    }
    if(stage==='register'||stage==='recover'){
      // Keep the OTP session out of persistent storage until password setup succeeds.
      verification=window.supabase.createClient(config.url,config.key,{auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false,storageKey:'gullak-mobile-setup'}}).auth
      check(await verification.signInWithOtp({phone,options:{shouldCreateUser:!reset,channel:'sms'}}))
      return draw('otp')
    }
    if(stage==='otp'){
      const data=check(await (link?client.auth:verification).verifyOtp({phone,token:fields.code.value,type:link?'phone_change':'sms'}))
      const user=data?.user
      if(!user?.id||!user.phone_confirmed_at||user.phone?.replace(/^\+/,'')!==phone.slice(1)||(link?user.id!==current.id:!data.session))throw Error(t('Could not verify this number.','नंबर सत्यापित नहीं हुआ।','Number verify nahi hua.'))
      verifiedId=user.id
      if(!link&&!reset&&user.user_metadata?.gullak_password_set){
        draw('login')
        dialog.querySelector('[role=status]').textContent=t('Already registered. Sign in or reset your password.','पहले से खाता है। लॉग इन करें या पासवर्ड बदलें।','Account hai. Login karo ya password reset karo.')
        return
      }
      return draw('password')
    }
    if(stage==='password'&&verifiedId){
      const password=fields.password.value
      if(password.length<12||password!==fields.confirm.value)throw Error(t('Use 12 or more characters and match both passwords.','दोनों पासवर्ड एक जैसे और कम से कम 12 अक्षर के हों।','Dono passwords same rakho, 12+ characters.'))
      const auth=link?client.auth:verification
      const session=check(await auth.getSession()).session
      if(session?.user.id!==verifiedId)throw Error(t('Session changed. Start again.','फिर से शुरू करें।','Dobara shuru karo.'))
      const {user}=check(await auth.updateUser({password,data:{gullak_password_set:true}}))
      if(user.id!==verifiedId)throw Error('Session changed.')
      fields.password.value=fields.confirm.value=''
      if(link){current=user;document.getElementById('link-number')?.remove();return draw('done')}
      const signed=check(await auth.getSession()).session
      if(!signed||signed.user.id!==verifiedId)return draw('login')
      const result=await client.auth.setSession({access_token:signed.access_token,refresh_token:signed.refresh_token})
      if(result.error||!result.data?.session)return draw('login')
      goHome()
    }
  }
  draw(link?'link':'login')
  dialog.showModal()
}
