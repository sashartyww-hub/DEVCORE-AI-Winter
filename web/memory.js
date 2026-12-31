(() => {
  const $ = id => document.getElementById(id);
  const canvas = $('brainCanvas');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  let memories = [], legacyMemory = '', nodes = [], width = 0, height = 0, rotY = 0, rotX = 0.12, zoom = 1;
  let dragging = false, lastX = 0, lastY = 0, selected = null, animation = 0;
  const colors = { 'Особисте':'#b9f3d3', 'Вподобання':'#9bd8ff', 'Проєкт':'#c9b6ff', 'Технічне':'#70e0c0', 'Загальне':'#d9e9df', 'Автозапис':'#f3d58c' };
  async function api(payload) {
    const r = await fetch('/api/state', {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(payload)});
    const d = await r.json(); if (!r.ok || !d.ok) throw new Error(d.error || 'Помилка локальної пам’яті'); return d;
  }
  async function refresh() {
    const r = await fetch('/api/state'); const d = await r.json();
    memories = Array.isArray(d.memories) ? d.memories : []; legacyMemory = d.memory || '';
    document.dispatchEvent(new CustomEvent('devcore:memory-updated',{detail:d.memory_context||legacyMemory}));
    renderList(); buildNodes();
  }
  function esc(s) { return String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }
  function renderList() {
    const q = ($('memorySearch').value || '').trim().toLowerCase();
    const list = $('memoryList'); list.innerHTML = '';
    const shown = memories.filter(m => `${m.text} ${m.category} ${m.project}`.toLowerCase().includes(q));
    if (!shown.length) { list.innerHTML = '<p class="memory-empty">Поки немає спогадів. Додай перший — і він з’явиться у 3D-мозку.</p>'; return; }
    shown.forEach(m => {
      const card = document.createElement('article'); card.className = 'memory-item' + (selected === m.id ? ' selected' : ''); card.dataset.id = m.id;
      const top = document.createElement('div'); top.className = 'memory-item-top';
      const tag = document.createElement('span'); tag.className = 'memory-tag'; tag.textContent = m.category || 'Загальне';
      const date = document.createElement('small'); date.textContent = m.updated ? new Date(m.updated*1000).toLocaleDateString('uk-UA') : '';
      top.append(tag,date);
      const body = document.createElement('p'); body.textContent = m.text;
      const meta = document.createElement('div'); meta.className = 'memory-item-meta'; meta.textContent = (m.project ? '📁 '+m.project+' · ' : '') + (m.source === 'auto' ? 'Автоматично з чату' : m.source === 'import' ? 'Імпортовано' : 'Локальний запис');
      const actions = document.createElement('div'); actions.className = 'memory-item-actions';
      const edit = document.createElement('button'); edit.textContent = 'Редагувати'; edit.onclick = () => editMemory(m);
      const del = document.createElement('button'); del.textContent = 'Видалити'; del.className = 'danger'; del.onclick = async () => { if (!confirm('Видалити цей спогад назавжди?')) return; try { await api({action:'delete_memory',id:m.id}); await refresh(); } catch(e) { alert(e.message); } };
      actions.append(edit,del); card.append(top,body,meta,actions); card.onclick = e => { if (!e.target.closest('button')) { selected=m.id; renderList(); highlightNode(m.id); } }; list.append(card);
    });
  }
  function editMemory(m) { $('memoryId').value=m.id; $('memoryTextNew').value=m.text; $('memoryCategory').value=m.category || 'Загальне'; $('memoryProject').value=m.project || ''; $('memorySaveBtn').textContent='Зберегти зміни'; $('memoryCancel').hidden=false; $('memoryTextNew').focus(); }
  function resetForm() { $('memoryId').value=''; $('memoryTextNew').value=''; $('memoryCategory').value='Особисте'; $('memoryProject').value=''; $('memorySaveBtn').textContent='＋ Зберегти спогад'; $('memoryCancel').hidden=true; }
  $('memoryForm').addEventListener('submit', async e => { e.preventDefault(); const text=$('memoryTextNew').value.trim(); if (!text) return; const id=$('memoryId').value; const payload={action:id?'update_memory':'add_memory',text,category:$('memoryCategory').value,project:$('memoryProject').value.trim()}; if(id) payload.id=id; try { await api(payload); resetForm(); await refresh(); } catch(err) { alert(err.message); } });
  $('memoryCancel').onclick=resetForm; $('memorySearch').oninput=renderList;
  $('memoryExport').onclick=()=>{ const blob=new Blob([JSON.stringify({format:'DEVCORE_MEMORY_V1',exported:new Date().toISOString(),memory:legacyMemory,memories},null,2)],{type:'application/json'}); download(blob,'DEVCORE-memory-backup.json'); };
  $('memoryImportBtn').onclick=()=>$('memoryImportFile').click();
  $('memoryImportFile').onchange=async e=>{const f=e.target.files[0]; if(!f)return; try{const d=JSON.parse(await f.text());const arr=Array.isArray(d)?d:d.memories;if(!Array.isArray(arr))throw new Error('У файлі немає списку спогадів');await api({action:'import_memories',memory:d.memory||'',memories:arr});await refresh();alert('Пам’ять імпортовано.');}catch(err){alert('Не вдалося імпортувати: '+err.message)}e.target.value='';};
  function download(blob,name){const u=URL.createObjectURL(blob),a=document.createElement('a');a.href=u;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(u),1000)}
  function buildNodes() {
    nodes=[]; const count=Math.max(1,memories.length); const golden=Math.PI*(3-Math.sqrt(5));
    memories.forEach((m,i)=>{const y=1-(i/(count-1||1))*2,r=Math.sqrt(Math.max(0,1-y*y)),theta=golden*i;nodes.push({id:m.id,x:Math.cos(theta)*r*175,y:y*175,z:Math.sin(theta)*r*175,main:true,color:colors[m.category]||colors['Загальне'],label:m.text,category:m.category});
      for(let j=0;j<4;j++){const a=theta+j*1.57+(i%3)*.23;nodes.push({id:m.id+'-'+j,x:Math.cos(a)*(205+j*13),y:y*155+Math.sin(a*2)*24,z:Math.sin(a)*(205+j*13),main:false,parent:m.id,color:colors[m.category]||colors['Загальне']});}
    });
    if(!memories.length){for(let i=0;i<28;i++){const y=1-(i/27)*2,r=Math.sqrt(1-y*y),a=golden*i;nodes.push({id:'demo'+i,x:Math.cos(a)*r*150,y:y*150,z:Math.sin(a)*r*150,main:i%5===0,color:'#78cbb0'});}}
    $('brainNodeCount').textContent=`${memories.length} MEMORIES · ${nodes.length} NODES`;
  }
  function project(n,t) {const cy=Math.cos(rotY+t),sy=Math.sin(rotY+t),cx=Math.cos(rotX),sx=Math.sin(rotX);const x=n.x*cy-n.z*sy,z=n.x*sy+n.z*cy,y=n.y*cx-z*sx;const zz=n.y*sx+z*cx;const scale=(450/(450+zz))*zoom;return {x:width/2+x*scale,y:height/2+y*scale,scale,z:zz};}
  function draw() {
    const dpr=Math.min(devicePixelRatio||1,2);const rect=canvas.getBoundingClientRect();if(rect.width!==width||Math.round(rect.height)!==height){width=rect.width;height=rect.height;canvas.width=Math.round(width*dpr);canvas.height=Math.round(height*dpr);ctx.setTransform(dpr,0,0,dpr,0,0);}
    ctx.clearRect(0,0,width,height);const t=Date.now()*.00013;const projected=nodes.map(n=>({n,p:project(n,t)}));
    const main=projected.filter(x=>x.n.main), satellites=projected.filter(x=>!x.n.main);
    ctx.lineWidth=.8;for(const s of satellites){const p=projected.find(x=>x.n.id===s.n.parent);if(!p)continue;ctx.beginPath();ctx.moveTo(p.p.x,p.p.y);ctx.lineTo(s.p.x,s.p.y);ctx.strokeStyle=`rgba(126,224,190,${Math.max(.08,.35-s.p.z/1100)})`;ctx.stroke();}
    for(let i=0;i<main.length;i++){for(let j=i+1;j<main.length;j++){const a=main[i],b=main[j];if(a.n.category===b.n.category || (a.n.label||'').toLowerCase().split(/\W+/).some(w=>w.length>4&&(b.n.label||'').toLowerCase().includes(w))){const dist=Math.hypot(a.p.x-b.p.x,a.p.y-b.p.y);if(dist<150){ctx.beginPath();ctx.moveTo(a.p.x,a.p.y);ctx.lineTo(b.p.x,b.p.y);ctx.strokeStyle=`rgba(112,205,174,${(1-dist/150)*.25})`;ctx.stroke();}}}}
    projected.sort((a,b)=>b.p.z-a.p.z).forEach(({n,p})=>{const r=(n.main?5.2:1.6)*p.scale;ctx.beginPath();ctx.arc(p.x,p.y,Math.max(.7,r),0,Math.PI*2);ctx.fillStyle=n.color;ctx.globalAlpha=n.main?.9:.48;ctx.shadowBlur=n.main?17:5;ctx.shadowColor=n.color;ctx.fill();ctx.shadowBlur=0;ctx.globalAlpha=1;if(n.main&&selected===n.id){ctx.beginPath();ctx.arc(p.x,p.y,r+8,0,Math.PI*2);ctx.strokeStyle='#eafff4';ctx.lineWidth=1;ctx.stroke();}});
    animation=requestAnimationFrame(draw);
  }
  function highlightNode(id){selected=id;}
  canvas.addEventListener('pointerdown',e=>{dragging=true;dragged=false;downX=e.clientX;downY=e.clientY;lastX=e.clientX;lastY=e.clientY;canvas.setPointerCapture(e.pointerId)});
  canvas.addEventListener('pointermove',e=>{if(!dragging)return;if(Math.abs(e.clientX-downX)+Math.abs(e.clientY-downY)>4)dragged=true;rotY+=(e.clientX-lastX)*.008;rotX=Math.max(-1.1,Math.min(1.1,rotX+(e.clientY-lastY)*.006));lastX=e.clientX;lastY=e.clientY});
  canvas.addEventListener('pointerup',e=>{if(!dragging)return;const moved=Math.abs(e.clientX-lastX)+Math.abs(e.clientY-lastY);dragging=false;if(!dragged && moved<5){const rect=canvas.getBoundingClientRect();const mx=e.clientX-rect.left,my=e.clientY-rect.top;let best=null,dist=22;nodes.filter(n=>n.main).forEach(n=>{const p=project(n,Date.now()*.00013),d=Math.hypot(p.x-mx,p.y-my);if(d<dist){dist=d;best=n}});if(best){selected=best.id;renderList();const item=memories.find(m=>m.id===best.id);if(item){$('memoryTextNew').value=item.text;}}}});
  canvas.addEventListener('wheel',e=>{e.preventDefault();zoom=Math.max(.55,Math.min(1.8,zoom+(e.deltaY<0?.08:-.08)))},{passive:false});
  $('brainNav').onclick=()=>$('memoryBrain').scrollIntoView({behavior:'smooth',block:'start'});
  // Auto-save only clear, intentional personal facts or explicit remember requests.
  document.addEventListener('devcore:user-message',async e=>{const raw=String(e.detail||'').trim();if(!raw)return;const low=raw.toLowerCase();const triggers=['запам’ятай','запамятай','пам’ятай','памятай','мене звати','я люблю','мій проєкт','моя програма','моє ім’я','моє імʼя'];if(!triggers.some(t=>low.includes(t)))return;let clean=raw.replace(/^(будь ласка[, ]*)?(запам’ятай|запамятай|пам’ятай|памятай)[: ,—-]*/i,'').trim();if(clean.length<4)return;const category=/проєкт|програма|devcore/i.test(clean)?'Проєкт':/люблю|подобається|вподобан/i.test(clean)?'Вподобання':'Особисте';try{await api({action:'add_memory',text:clean,category,source:'auto'});await refresh();}catch{}});
  refresh().catch(e=>{$('memoryList').textContent='Не вдалося завантажити пам’ять: '+e.message});draw();
  window.addEventListener('beforeunload',()=>cancelAnimationFrame(animation));
})();
