// Preferences, greetings and the clay bank
function setupPlus(){
  const theme=document.createElement('select')
  theme.id='theme'
  theme.setAttribute('aria-label','Theme')
  theme.innerHTML='<option value="chai">☀ Chai</option><option value="rose">✿ Jaipur</option><option value="sea">≈ Goa</option><option value="night">☾ Raat ki shift</option>'
  picker.after(theme)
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
  const h=new Date().getHours()
  const phrase=h<5?'Night owl':h<12?'Good morning':h<17?'Good afternoon':h<21?'Good evening':'Still up'
  root.querySelector('.hello [lang]').textContent=phrase
  root.querySelector('.hello').lastChild.textContent=h<5||h>=21?'?':'!'
  root.querySelector('.hello').insertAdjacentHTML('beforebegin',`<svg class="buddy" aria-hidden="true" viewBox="0 0 170 160">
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
  const all=[...people.values()]
  form.querySelector('.fields').insertAdjacentHTML('afterend',`<label>Split method<select id="method"><option value="even">Equal shares</option><option value="exact">Exact amounts</option></select></label>
  <div class="fields" id="shares" hidden>${all.map(p=>`<label><span>${p.label}</span> ₹<input type="number" inputmode="decimal" min="0" step="0.01" value="0" disabled required></label>`).join('')}</div>`)
  const method=form.querySelector('#method'),fields=[...form.querySelectorAll('#shares input')]
  const parts=()=>fields.map(input=>Math.round(Number(input.value)*100))
  form.oninput=method.onchange=()=>{
    const equal=method.value==='even'
    form.querySelector('#shares').hidden=equal
    fields.forEach(input=>input.disabled=equal)
    const diff=Math.round(Number(form.elements.amount.value)*100)-parts().reduce((a,b)=>a+b,0)
    const msg=diff?chooseText('Unallocated','बाकी','Baaki')+' '+money(diff):translate('Balanced')
    form.elements.amount.setCustomValidity(equal||!diff?'':msg)
    if(equal)preview()
    else form.querySelector('output').textContent=msg
  }
  form.splitData=()=>method.value==='exact'?{parts:parts(),ids:all.map(p=>p.id)}:{}
  const receivers=all.filter(p=>p.balance>0)
  const repay=net<0&&receivers.length
  const panel=document.createElement('div')
  panel.className='extras'
  panel.innerHTML=`<section><h3>Repayments</h3>
    ${repay?`<form data-action="repay"><label>Paid to<select name="recipient">${receivers.map(p=>`<option value="${p.id}">${p.label}</option>`).join('')}</select></label>
    <label>Amount (₹)<input type="number" name="amount" required step=".01" min=".01"></label>
    <p>Record only payments already made. No money is sent.</p><button>Record repayment</button></form>`:'<p>No repayment due from you.</p>'}
    </section><section><h3>Group activity</h3><div class="feed">${events.map(e=>`<article>
    <b>${people.get(e.actor)?.label||'Former member'}</b> <span>${({create:'Created group',join:'Joined group',add:'Added bill',delete:'Removed bill',repay:'Recorded payment'})[e.kind]}</span>
    ${e.recipient?' → <b>'+people.get(e.recipient)?.label+'</b>':''}
    ${e.title?'<span data-original>'+escapeText(e.title)+'</span>':''}
    ${e.amount?money(e.amount):''}<time>${new Date(e.stamp).toLocaleString('en-IN',{timeZone:'Asia/Kolkata'})} IST</time></article>`).join('')||'<p>New activity will appear here.</p>'}</div></section>`
  root.querySelector('.toli-layout').after(panel)
  if(repay){
    const f=panel.querySelector('form').elements
    f.recipient.onchange=()=>f.amount.value=f.amount.max=(Math.min(-net,receivers[f.recipient.selectedIndex].balance)/100).toFixed(2)
    f.recipient.onchange()
  }
}

function planner(rows,plan={},month){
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
  const selected=()=>rows.filter(r=>r.day.startsWith(chosen.value+'-'))
  const sum=list=>list.reduce((n,r)=>n+r.amount,0)
  chosen.onchange=()=>{
    if(!chosen.value)chosen.value=month
    const spent=sum(selected()),cap=Number(plan.limits?.[chosen.value])||0
    get('#budget').elements.limit.value=cap?cap/100:''
    get('#monthStats').innerHTML='<p><span>Spent</span> <b>'+money(spent)+'</b></p>'+(cap?`<progress max="${cap}" value="${spent}"></progress><span>${spent>cap?'Over budget':'Remaining'}</span> ${money(Math.abs(cap-spent))}`:'')
  }
  chosen.onchange()
  const save=changes=>update({action:'plan',plan:{...plan,...changes}},chosen.value)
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
    item.lastElementChild.onclick=()=>{if(confirm(translate('Remove goal')+'?'))save({goals:goals.filter((_,j)=>j!==i)})}
    get('#goals').append(item)
  })
  function report(excel){
    const all=get('#range').value==='all',list=all?rows:selected(),period=all?'All':chosen.value
    const table=[['Gullak',period,'INR','Amount'],['Date','Description','Category','INR'],...list.map(r=>[r.day,r.title,translate(r.category),r.amount/100]),['','','Total',sum(list)/100]]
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
