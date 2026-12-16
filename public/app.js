const $=id=>document.getElementById(id)
// A private link pasted over the open portal changes only the URL fragment.
window.addEventListener('hashchange',()=>{ if(location.hash) location.reload() })
const fragment=location.hash.slice(1)
if(fragment.startsWith('session=')){
  sessionStorage.keyToken=fragment.slice(8)
  history.replaceState(null,'','/')
}else if(['google-error','invite-required'].includes(fragment)){
  $('error').textContent='Google sign-in failed. First-time users need a role invitation.'
  history.replaceState(null,'','/')
}else if(location.hash) {
  $('quick').hidden=false
  $('token').value=location.hash.slice(1);sessionStorage.removeItem('keyToken')
  history.replaceState(null,'','/')
}
let state,preview,busy=false
const release=document.querySelector('[data-action=release]')
async function api(action,data={}) {
  const response=await fetch('/api/'+action,{method:'POST',headers:{authorization:'Bearer '+sessionStorage.keyToken},
    body:JSON.stringify({...data,lab:$('lab').value})})
  if(response.status===401) {
    sessionStorage.removeItem('keyToken')
    $('workspace').hidden=true
    document.title='MedVeil · Evidence portal'
    $('login').hidden=false
    $('error').textContent='Invalid or expired key. Use a link from the current terminal.'
    throw Error('Sign in again')
  }
  if(response.status===403) throw Error('Action unavailable for this role')
  const body=await response.json()
  if(!response.ok) throw Error(body.error)
  return body
}
function status(message,error=false) {
  $('status').textContent=message
  $('status').className=error?'error':''
}
function scope() {
  const item=state.payer?.requests.find(r=>r.body.id===$('request').value)
  $('scope').textContent=item?item.body.policy.fields.map(f=>f.code+' · '+f.unit).join(' / '):'No requests yet'
  preview=null
  release.disabled=true
}
async function refresh(selected=$('request').value) {
  state=await api('state')
  $('role').textContent=state.role==='demo'?'All roles · synthetic demo':state.role
  document.querySelectorAll('[data-roles]').forEach(el=>el.hidden=state.role!=='demo'&&!el.dataset.roles.split(' ').includes(state.role))
  const {latest,rows}=state.lab
  $('report').textContent=latest?'Report · revision '+latest.revision:'Source report'
  document.querySelector('[data-action=issue]').hidden=!!latest
  $('edit').hidden=!latest
  $('observation').replaceChildren(...(rows||[]).map(r=>new Option(r.id+' · '+r.code+' · '+r.value/1000+' '+r.unit,r.id)))
  const requests=(state.payer?.requests||[]).filter(r=>r.body.policy.issuer===$('lab').value).reverse()
  $('request').replaceChildren(...requests.map(({body:r})=>new Option(r.id.slice(0,8)+' · '+r.policy.mode+' · revision '+r.policy.revision,r.id)))
  if(requests.some(r=>r.body.id===selected)) $('request').value=selected
  $('import').hidden=!!latest
  const receipts=state.payer?.receipts.filter(x=>requests.some(r=>r.body.id===x.id))||[]
  const stats=[['Report',latest?'Signed / r'+latest.revision:'Awaiting signature']]
  if(state.payer) stats.push(['Requests',requests.length],['Receipts',receipts.length],['Needs review',receipts.filter(x=>x.review).length])
  $('stats').replaceChildren(...stats.map(([label,value])=>{
    const cell=document.createElement('div')
    const number=document.createElement('b')
    number.textContent=value
    cell.append(label,number)
    return cell
  }))
  scope()
  $('receipts').replaceChildren()
  for(const item of state.payer?.receipts||[]) {
    if(!requests.some(r=>r.body.id===item.id)) continue
    const row=document.createElement('div')
    row.className='receipt'
    const label=document.createElement('b')
    label.textContent=item.id.slice(0,8)+' · '+item.mode+' · r'+item.revision+(item.review?' · Review required':'')
    if(item.review) label.className='warning'
    row.append(label)
    for(const [action,text] of [['verify','Verify'],['offline','Offline'],['export','Export JSON']]) {
      const button=document.createElement('button')
      button.textContent=text
      button.onclick=()=>act(action,item.id)
      row.append(button)
    }
    $('receipts').append(row)
  }
  if(!$('receipts').children.length) $('receipts').textContent='No receipts for this lab yet.'
}
async function act(action,id=$('request').value) {
  if(busy) return
  busy=true
  status('Working… Range proofs can take several seconds.')
  try {
    if(action==='refresh') {await refresh();status('Workspace updated');return}
    const data={id}
    if(action==='issue' && $('bundle').files.length) data.bundle=JSON.parse(await $('bundle').files[0].text())
    if(action==='revoke') data.id=$('keyId').value.trim()
    if(['rotate','revoke'].includes(action) && !confirm('Confirm '+action+' for the selected laboratory?')) {
      status('Key change cancelled.')
      return
    }
    if(action==='request') {data.id=crypto.randomUUID();data.mode=$('mode').value}
    if(action==='correct') Object.assign(data,{id:$('observation').value,value:$('value').value,revision:state.lab.latest.revision})
    if(action==='release') data.digest=preview?.digest
    if(action==='offline') data.offline=true
    const result=await api(action==='offline'?'verify':action,data)
    if(action==='export') {
      const a=document.createElement('a')
      a.href=URL.createObjectURL(new Blob([JSON.stringify(result)],{type:'application/json'}))
      a.download='receipt-'+id+'.json'
      a.click()
      setTimeout(()=>URL.revokeObjectURL(a.href),2000)
    }
    $('outcome').textContent=action==='verify'||action==='offline'?'Authentic · '+result.currency:action==='audit'?'Witness verified':action==='preview'?'Hospital preview':'Transaction details'
    const summary=action==='audit'?{events:result.events.length,head:result.head,witness:result.witness}:action==='release'?{receipt:result.body.releaseId}:result
    const details=result.summary||result
    const messages={
      issue:'Report signed. An insurer can now request evidence.',
      grant:'One release authorized for 15 minutes.',withdraw:'Authorization withdrawn.',
      request:'Request sent. Patient authorization is required.',
      release:'Evidence released to the insurer.',correct:'Correction signed. Earlier receipts need review.',
      audit:result.events?.length+' events verified against the witness checkpoint.',
      trust:result.trust?.body.keys.length+' keys in the signed registry.',
      export:'Receipt downloaded.',rotate:'Key rotated. Previous ID copied to the retirement field.',revoke:'Retired key revoked.'
    }
    if(action==='rotate') $('keyId').value=result.previous
    $('summary').textContent=messages[action]||details.results?.map(r=>
      (r.code==='1558-6'?'Glucose':'HbA1c')+' / '+(r.satisfied?'Within 100-150 mg/dL. Value hidden.':r.value+' '+r.unit)).join('  |  ')
    $('result').textContent=JSON.stringify(summary,null,2)
    await refresh(action==='request'?result.body.id:id)
    if(action==='preview') {preview=result;release.disabled=false}
    const completion={
      preview:'Preview ready. Check the proof before releasing evidence.',
      verify:'Verification complete. Revision status · '+result.currency,
      offline:'Offline verification complete. Revision status · '+result.currency,
      correct:'Revision signed. Refresh the inbox after delivery.'
    }
    status(completion[action] || messages[action] || 'Action complete.')
  } catch(error) {status(error.message,true)}
  finally {busy=false}
}
document.querySelectorAll('[data-action]').forEach(button=>button.onclick=()=>act(button.dataset.action))
$('request').onchange=scope
$('lab').onchange=$('refresh').onclick=()=>act('refresh')
// Two ribbons share a single helix. Repaint only when a panel changes size.
function draw(canvas) {
  const {width:w,height:h}=canvas.getBoundingClientRect()
  if(!w || !h) return
  const ctx=canvas.getContext('2d')
  const density=Math.min(devicePixelRatio || 1,2)
  canvas.width=Math.round(w*density)
  canvas.height=Math.round(h*density)
  ctx.scale(density,density)
  const banner=canvas.id==='banner'
  const compact=!banner && h<250
  const unit=banner ? Math.min(360,w*.53) : compact ? Math.min(w*.92,380) : Math.min(w,h*.89)
  ctx.translate(w*(banner ? .66 : compact ? .70 : .50),h*(banner ? .53 : compact ? .56 : .385))
  ctx.rotate(banner || compact ? -.33 : -.54)
  ctx.scale(unit,unit)
  const phase=x=>x*7.05+.72
  const strand=(x,a)=>.183*Math.sin(a)+.034*Math.cos(3.9*x)
  const fade=ctx.createRadialGradient(0,0,0,0,0,.73)
  fade.addColorStop(0,'#ff944447')
  fade.addColorStop(1,'#ff4a1500')
  ctx.fillStyle=fade
  ctx.fillRect(-1,-1,2,2)
  let seed=29
  function noise(){
    seed=seed*16807%2147483647
    return seed/2147483647
  }
  function dot(x,y,r,color) {
    ctx.beginPath()
    ctx.arc(x,y,r,0,Math.PI*2)
    ctx.fillStyle=color
    ctx.fill()
  }
  for(let i=0;i<570;i++) {
    const x=noise()*1.9-.95
    const y=(noise()-.5)*.7
    dot(x,y,.00045+noise()**4*.0015,'rgba(255,216,142,'+(.10+.48*noise())+')')
  }
  for(let i=-38;i<=38;i++){
    const x=i*.024
    const y1=strand(x,phase(x)),y2=strand(x,phase(x)+Math.PI)
    ctx.beginPath()
    ctx.moveTo(x,y1)
    ctx.lineTo(x,y2)
    ctx.strokeStyle='#ffbc7c66'
    ctx.lineWidth=.0014
    ctx.stroke()
    for(let j=1;j<16;j++) dot(x,y1+(y2-y1)*j/16,.0012,'#ffe098a1')
  }
  ctx.globalCompositeOperation='screen'
  for(const side of [0,Math.PI]) {
    for(let i=0;i<82;i++) {
      const u=i/81
      ctx.beginPath()
      for(let j=0;j<=400;j++){
        const x=j/200-1
        const a=phase(x)+side
        const offset=(u-.5)*1.03
        const y=strand(x,a+offset)+.036*offset*Math.sin(a+1)
        ctx.lineTo(x,y)
      }
      const edge=i===0||i===81
      ctx.lineWidth=edge ? .0022 : .00095
      ctx.strokeStyle=side===0?'rgba(255,145,50,'+(edge ? .8 : .57)+')':'rgba(255,72,39,'+(edge ? .95 : .72)+')'
      ctx.stroke()
    }
    for(let i=-38;i<=38;i++) {
      const x=i*.024, a=phase(x)+side
      const r=.0028+.0025*(1+Math.cos(a))*.5
      dot(x,strand(x,a),r+.002,'#ff863674')
      dot(x,strand(x,a),r,'#ffe7a4')
    }
  }
}
function paint(){ draw($('art')); draw($('banner')) }
const artObserver=new ResizeObserver(paint)
artObserver.observe($('art'))
artObserver.observe($('banner'))
function theme(dark){
  document.documentElement.dataset.theme=dark?'dark':'light'
  $('theme').setAttribute('aria-pressed',String(dark))
  localStorage.theme=document.documentElement.dataset.theme
}
theme(localStorage.theme==='dark')
$('theme').onclick=()=>theme(localStorage.theme!=='dark')
$('show').onclick=()=>{
  const visible=$('password').type==='password'
  $('password').type=visible?'text':'password'
  $('show').textContent=visible?'Hide':'Show'
}
$('logout').onclick=async()=>{
  try {await fetch('/auth/logout',{method:'POST',headers:{'Content-Type':'application/json',authorization:'Bearer '+sessionStorage.keyToken},body:'{}'})}
  finally{sessionStorage.removeItem('keyToken');location.reload()}
}
async function signIn(key){
  $('enter').disabled=true
  sessionStorage.keyToken=key
  try{
    await refresh()
    $('login').hidden=true
    $('workspace').hidden=false
    document.title='MedVeil · Evidence review'
    $('token').value=''
    $('summary').textContent='Select an action to see its result here.'
    status('Workspace updated')
    paint()
  }catch(error){
    sessionStorage.removeItem('keyToken')
    if(!$('error').textContent) $('error').textContent=error.message
  }finally{$('enter').disabled=false}
}
let registering=false
$('create').onclick=()=>{
  registering=!registering
  $('invitation').hidden=!registering
  $('title').textContent=registering?'Create account':'Welcome back'
  $('hint').textContent=registering?'Use your invitation and a password of 12+ characters.':'Sign in to your MedVeil workspace.'
  $('password').autocomplete=registering?'new-password':'current-password'
  $('prompt').textContent=registering?'Already registered?':'New to MedVeil?'
  $('create').textContent=registering?'Sign in':'Create account'
  $('enter').textContent=registering?'Create account':'Sign in'
  $('error').textContent=''
}
async function authenticate(action){
  $('error').textContent=''
  try{
    const response=await fetch('/auth/'+action,{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({username:$('username').value,password:action==='google'?'':$('password').value,
        invite:$('token').value.trim().split('#').at(-1)})})
    const result=await response.json()
    if(!response.ok) throw Error(result.error)
    if(result.location){location.assign(result.location);return}
    $('password').value=''
    await signIn(result.token)
  } catch(error){$('error').textContent=error.message}
}
$('quick').onclick=()=>authenticate('invite')
$('google').onclick=()=>authenticate('google')
$('auth').onsubmit=e=>{
  e.preventDefault()
  authenticate(registering?'register':'login')
}
paint()
if(sessionStorage.keyToken) signIn(sessionStorage.keyToken)





