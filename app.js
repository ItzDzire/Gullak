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
  if(sessionStorage.getItem('gullak-invite')&&path!=='/groups'){
    location.replace(base+'#groups');return
  }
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
  motion.title=translate(paused?'Play animations':'Pause animations')
  motion.setAttribute('aria-label',motion.title)
}
motion.onclick=()=>{paused=!paused;setMotion();try{localStorage.setItem('gullak-motion',paused?'off':'on')}catch{}}
const words=new Map([["</> Source code", ["</> Source code", "</> सोर्स कोड", "</> Code dekho"]],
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
["Your name and avatar are private. Groups still use member numbers.", ["Your name and avatar are private. Groups still use member numbers.", "नाम और तस्वीर निजी हैं। टोली में सिर्फ़ सदस्य संख्या दिखती है।", "Naam aur avatar private hain. Group mein sirf member number dikhega."]],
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
  setMotion()
}
picker.onchange=()=>{
  locale=picker.selectedIndex
  try{localStorage.setItem('gullak-language',languages[locale])}catch{}
  applyLocale()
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
setupPlus()
start().catch(error=>{login();root.querySelector('[role=status]').textContent=error.message})
function renderPage(){
if (path === '/home') {
  const parts=profileName().split(/\s+/)
  const greetingName=parts.length<=3?parts[0]:profileName()
  root.innerHTML = '<small class="hello">✦ <span lang="hi">क्या हाल है</span>'+(greetingName?', <span data-original>'+escapeText(greetingName)+'</span>':'')+'?</small><h2 class="desi" lang="hi">आज किसका हिसाब करें?</h2><div class="grid spaces">' +
    '<section><small><span lang="hi">अपनी जेब</span> · PRIVATE</small><h3>Personal spending</h3><p><span class="bol" lang="hi">समोसे में गया या सफ़र में?</span> Track your daily spending by category.</p><a class="button" href="#personal">Open personal <span>→</span></a></section>' +
    '<section><small><span lang="hi">अपनी टोली</span> · SHARED</small><h3>Group spending</h3><p><span class="bol" lang="hi">बिल एक, हिस्से अनेक!</span> Join with a code, split bills and check balances.</p><a class="button" href="#groups">Open groups <span>→</span></a></section></div>'
  welcome()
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
    ['plus.js','JavaScript','JS','#ffd35b'],['config.js','JavaScript','{}','#82e3bf']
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
      pre.scrollTop=pre.scrollLeft=0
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

async function update(values = {},month) {
  if (loading) return
  loading = true
  root.inert = true
  try {
    const {data,error} = await during("चिल्लर गिन रहे हैं…",()=>client.rpc('gullak',{payload:{code:team,space:group?'groups':'personal',...values}}))
    if(error) throw error
    team = data.team
    render(data,month)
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
function showGroups({groups,members,rows,events=[],allocations={}}){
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
  const people=new Map(members.map((m,i)=>[m.id,{...m,label:m.me?'You':'Member '+(i+1),number:i+1,paid:0,share:0}]))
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
  setupGroup(people,me,events,net,form,preview)
  preview()
  function filter(){
    const query=get('find-bill').value.trim().toLowerCase(),cat=get('category-filter').value
    const filtered=bills.filter(b=>(!cat||b.category===cat)&&(b.title+' '+translate(b.by)).toLowerCase().includes(query))
    get('bill-count').textContent=filtered.length+' of '+bills.length
    get('bill-list').innerHTML=filtered.map(b=>{
      const date=new Date(b.day+'T12:00:00Z').toLocaleDateString(locale===1?'hi-IN':'en-IN',{day:'numeric',month:'short',year:'numeric',timeZone:'Asia/Kolkata'})
      const mine=b.ids.indexOf(me)
      return `<details class="bill"><summary>
        <span class="token" aria-hidden="true">${billIcons[categories.indexOf(b.category)]||'🧾'}</span>
        <span><b>${esc(b.title)}</b><sub>${date} · ${b.by==='You'?translate('You paid'):chooseText('Paid by '+b.by,translate(b.by)+' ने दिए',b.by+' ne diye')}</sub></span>
        <span class="right"><b>${money(b.amount)}</b><sub>${esc(b.category)}</sub></span>
      </summary><div class="receipt"><b>${allocations[b.id]?'Exact amounts':'Equal shares'}</b>
        ${b.ids.map((id,i)=>`<div class="line"><span>${people.get(id)?.label||'Former member'}</span><b>${money(allocations[b.id]?.[i]??portion(b.amount,b.ids.length,i))}</b></div>`).join('')}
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
  const {rows,plan}=data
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
  planner(rows,plan,month||today.slice(0,7))
}

root.addEventListener('submit', event=>{
  event.preventDefault()
  if(!event.target.dataset.action)return
  if(event.target.id==='auth'||event.target.id==='profile-form')return
  const values = Object.fromEntries(new FormData(event.target))
  if (values.code) values.code = values.code.trim().toUpperCase()
  if (values.amount) values.amount = Math.round(Number(values.amount)*100)
  update({...values,...event.target.splitData?.(),action:event.target.dataset.action})
})
root.addEventListener('click', event=>{
  const action = event.target.closest('button')?.dataset
  if (action?.team !== undefined) update({code:action.team})
  if (action?.delete && confirm(translate('Delete this expense?'))) update({action:'delete',id:Number(action.delete)})
})

