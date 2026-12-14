// ==UserScript==
// @name         Profi Inspector
// @namespace    https://github.com/motostrelok1/BOT-Profi-TG-Profi
// @version      0.4.0
// @description  Local read-only structural diagnostics
// @match        https://profi.ru/*
// @match        https://*.profi.ru/*
// @run-at       document-start
// @grant        GM_getValue
// @grant        GM_setValue
// @noframes
// ==/UserScript==
(() => {
  'use strict';
  const LIMIT = 2000;
  const saved = GM_getValue('inspector-v4', {});
  const events = Array.isArray(saved.events) ? saved.events.slice(-LIMIT) : [];
  const picks = saved.picks && typeof saved.picks === 'object' ? saved.picks : {};
  const session = Date.now();
  let dropped = Number(saved.dropped)||0, dirty=false, overlay, feedback, select, pending=null;
  function persist(){ if(!dirty)return; try{GM_setValue('inspector-v4',{events,picks,dropped});dirty=false;}catch{if(feedback)feedback.textContent='Ошибка сохранения';} }
  setInterval(persist,2000); window.addEventListener('pagehide',persist);
  let refresh=()=>{};let host, status, observer, perf, timer, picking = null, running = false;
  let lastTick = performance.now();
  const names = ['Список бесед','Строка беседы','Элемент с ID беседы','История переписки','Входящее сообщение','Исходящее сообщение','Поле ввода','Кнопка отправки','Вложение','Статус заказа','Раздел','Пагинация'];
  const labels = ['conversation-list','conversation-row','conversation-id','history','incoming-message','outgoing-message','message-input','send-control','attachment','order-status','section','pagination'];
  const knownTags = new Set('a article aside audio button div footer form header img input label li main nav ol p section select span textarea time ul video svg path table tr td h1 h2 h3'.split(' '));
  const knownRoles = new Set('button link list listitem dialog textbox tab tablist tabpanel main navigation region status log alert'.split(' '));
  const tag = el => knownTags.has(el.localName) ? el.localName : 'other';
  const role = el => knownRoles.has(el.getAttribute('role')) ? el.getAttribute('role') : null;
  // Only structural positions and allowlisted metadata; never read text, values, URLs or IDs.
  // Equality aliases are local to a page session; raw values never enter reports.
  const aliases=new Map();
  function alias(value){if(!value)return null;if(!aliases.has(value)){if(aliases.size>=5000)return null;aliases.set(value,'v'+(aliases.size+1));}return aliases.get(value);}
  function shape(value){return value.replace(/[0-9]+/g,'#').replace(/[a-zA-Z]+/g,'a').replace(/[^a#_-]/g,'?').slice(0,80);}
  function technical(n){
    const attrs=Array.from(n.attributes).filter(a=>a.name==='id'||a.name.startsWith('data-')).slice(0,20).map(a=>({name:a.name==='id'?'id':a.name.replace(/[0-9]+/g,'#').replace(/[^a-zA-Z#_-]/g,'?').slice(0,60),alias:alias(a.value),shape:shape(a.value)}));
    const classes=Array.from(n.classList).slice(0,20).map(v=>({alias:alias(v),shape:shape(v)}));
    const candidates=[];
    for(const v of Array.from(n.classList).slice(0,10)){try{const s='.'+CSS.escape(v);candidates.push({alias:alias(v),matches:document.querySelectorAll(s).length});}catch{}}
    return {attrs,classes,candidates};
  }
  function describe(el) {
    const path = [];
    for (let n = el; n && path.length < 12; n = n.parentElement) {
      let index = 1;
      for (let s = n.previousElementSibling; s; s = s.previousElementSibling) index++;
      path.unshift({tag:tag(n),index});
    }
    const ancestors=[]; for(let n=el;n&&ancestors.length<6;n=n.parentElement){ancestors.push({tag:tag(n),role:role(n),classCount:n.classList.length,attributeKinds:Array.from(n.attributes).map(a=>['class','id','role','style','href','type','contenteditable','aria-label','aria-selected','aria-expanded','data-testid','data-test','data-qa'].includes(a.name)?a.name:a.name.startsWith('data-')?'data-*':'other'),children:n.childElementCount,technical:technical(n)});}
    const selector=path.map(p=> (p.tag==='other'?'*':p.tag)+':nth-child('+p.index+')').join(' > ');
    let matches=null;try{matches=document.querySelectorAll(selector).length;}catch{};
    return {tag:tag(el),role:role(el),path,selector,matches,technical:technical(el),area:el.closest('aside')?'aside':el.closest('main')?'main':'other',ancestors,childCount:el.childElementCount,
      flags:{id:el.hasAttribute('id'),href:el.hasAttribute('href'),dataAttributes:Array.from(el.attributes).filter(a=>a.name.startsWith('data-')).length,editable:el.isContentEditable,disabled:el.hasAttribute('disabled'),ariaLabel:el.hasAttribute('aria-label')}};
  }
  function record(kind, data = {}) {
    if (events.length >= LIMIT) {events.shift();dropped++;}
    dirty=true; events.push({session,t:Math.round(performance.now()),kind,...data});
    if(status) status.textContent = (running?'Запись':'Остановлено')+' | '+events.length+' событий';
  }
  function own(n) { return n === overlay || n === host || (host && host.contains(n)); }
  function snapshot() {
    const counts = {};
    let scanned=0;
    const walker=document.createTreeWalker(document.body,NodeFilter.SHOW_ELEMENT);
    while(walker.nextNode() && scanned<10000) {
      const n=walker.currentNode;
      if(own(n)) continue;
      const k=tag(n); counts[k]=(counts[k]||0)+1; scanned++;
    }
    record('snapshot',{counts,scanned,limited:scanned===10000,visibility:document.visibilityState});
  }
  function resources(entries) {
    const allowed=new Set(['fetch','xmlhttprequest','script','img','css','link','other','audio','video','iframe','beacon']);
    for(const e of entries) {
      // Resource names, query strings, headers and bodies are deliberately omitted.
      let scope='unknown',depth=null,route=null;try{const u=new URL(e.name);scope=u.origin===location.origin?'same-origin':'external';depth=u.pathname.split('/').filter(Boolean).length;if(scope==='same-origin')route=u.pathname.split('/').filter(Boolean).map(s=>({alias:alias(s),shape:shape(s)}));}catch{} record('resource',{scope,depth,route,initiator:allowed.has(e.initiatorType)?e.initiatorType:'other',start:Math.round(e.startTime),duration:Math.round(e.duration),status:Number.isInteger(e.responseStatus)?e.responseStatus:null});
    }
  }
  function visibility(){record('visibility',{state:document.visibilityState});persist();}
  let totals={added:0,removed:0,attributes:0,characters:0};
  function flush(){if(Object.values(totals).some(Boolean))record('mutation-batch',totals);totals={added:0,removed:0,attributes:0,characters:0};}
  function start(){
    if(running)return;
    running=true;
    observer=new MutationObserver(records=>{
      let added=0,removed=0,attributes=0,characters=0;
      for(const r of records){
        if(own(r.target))continue;
        if(r.type==='childList'){
          added+=Array.from(r.addedNodes).filter(n=>!own(n)).length;
          removed+=Array.from(r.removedNodes).filter(n=>!own(n)).length;
        }else if(r.type==='attributes')attributes++;
        else characters++;
      }
      if(added||removed||attributes||characters){for(const [k,v] of Object.entries({added,removed,attributes,characters})) totals[k]+=v;}
    });
    observer.observe(document.body,{subtree:true,childList:true,attributes:true,characterData:true});
    try{perf=new PerformanceObserver(list=>resources(list.getEntries()));perf.observe({type:'resource',buffered:false});}catch{record('resource-observer-unavailable');}
    document.addEventListener('visibilitychange',visibility);
    lastTick=performance.now();
    timer=setInterval(()=>{flush();const now=performance.now();record('heartbeat',{interval:Math.round(now-lastTick),visibility:document.visibilityState});lastTick=now;},5000);
    record('start');snapshot();
  }
  function stop(){
    if(!running)return;
    observer.disconnect();flush();if(perf){resources(perf.takeRecords());perf.disconnect();perf=null;}
    clearInterval(timer);document.removeEventListener('visibilitychange',visibility);
    running=false; cancel(); record('stop');persist();
  }
  function cancel(){picking=null;pending=null;if(overlay)overlay.style.display='none';if(feedback)feedback.textContent='Выбор отменён';}
  function arm(label){picking=label;pending=null;overlay.style.display='block';feedback.textContent='Наведи курсор на безопасный элемент и нажми Enter. Escape — отмена.';record('pick-armed',{label:picking});}
  function highlight(el){pending=el;const r=el.getBoundingClientRect();Object.assign(overlay.style,{left:r.left+'px',top:r.top+'px',width:r.width+'px',height:r.height+'px'});feedback.textContent=names[labels.indexOf(picking)]+': '+tag(el)+' | '+(el.closest('aside')?'aside':el.closest('main')?'main':'other')+' | '+el.childElementCount+' дочерних. Enter — сохранить, Alt+↑ — родитель.';}
  function hover(e){if(!picking)return;const el=document.elementFromPoint(e.clientX,e.clientY);if(!el||own(el)||el===overlay)return;highlight(el);}
  function confirm(e){if(!picking||!pending)return;if(e.altKey&&e.key==='ArrowUp'){e.preventDefault();e.stopImmediatePropagation();if(pending.parentElement)highlight(pending.parentElement);return;}if(e.key!=='Enter')return;e.preventDefault();e.stopImmediatePropagation();if(!pending.isConnected){cancel();return;}const label=picking;const element=describe(pending);if(!Array.isArray(picks[label]))picks[label]=[];if(picks[label].length>=20)picks[label].shift();picks[label].push({session,element});record('element',{label,element});cancel();feedback.textContent='Сохранено: '+label+' ('+element.tag+'). Всего: '+Object.keys(picks).length;persist();refresh();}
  function exportReport(){
    flush();persist();const blob=new Blob([JSON.stringify({schema:4,version:'0.4.0',events,picks,dropped},null,2)],{type:'application/json'});
    const url=URL.createObjectURL(blob);const a=document.createElement('a');a.href=url;a.download='profi-inspector-report.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
  }
  function mount(){
    if(host||!document.body)return;
    host=document.createElement('div');host.style.cssText='position:fixed;bottom:12px;right:12px;z-index:2147483647';
    const root=host.attachShadow({mode:'open'});
    const panel=document.createElement('section');panel.style.cssText='background:#fff;color:#222;border:1px solid #888;padding:12px;width:290px;max-height:85vh;overflow:auto;font:13px sans-serif;box-shadow:0 2px 12px #0003';
    const heading=document.createElement('strong');heading.textContent='Profi Inspector 0.4';panel.append(heading);
    status=document.createElement('p');status.textContent='Остановлено';panel.append(status);
    function button(label,fn){const b=document.createElement('button');b.type='button';b.textContent=label;b.style.cssText='display:block;width:100%;margin:5px 0;padding:5px';b.addEventListener('click',fn);panel.append(b);}
    button('Начать запись',start);button('Остановить запись',stop);button('Снимок DOM',snapshot);
    const categoryButtons=[];labels.forEach((l,i)=>{const b=document.createElement('button');b.type='button';b.style.cssText='display:block;width:100%;margin:3px 0;text-align:left';b.addEventListener('click',()=>arm(l));panel.append(b);categoryButtons.push(b);});refresh=()=>categoryButtons.forEach((b,i)=>b.textContent=names[i]+' ('+(picks[labels[i]]?.length||0)+')');refresh();
    feedback=document.createElement('p');feedback.textContent='Выбрано: '+Object.keys(picks).length;panel.append(feedback);
    button('Проверить полноту',()=>{feedback.textContent='Без образцов: '+(labels.filter(l=>!picks[l]?.length).map(l=>names[labels.indexOf(l)]).join(', ')||'нет')+'; наличие образца не подтверждает назначение.';});
    button('Отменить выбор',cancel);
    const marks=['reload-test','switch-chat','open-section','scroll-history','incoming-test','outgoing-test','attachment-test','status-test','background-start','background-end'];
    const mark=document.createElement('select');for(const l of marks){const o=document.createElement('option');o.value=l;o.textContent=l;mark.append(o);}panel.append(mark);
    button('Отметить действие',()=>{record('marker',{label:mark.value});persist();feedback.textContent='Метка: '+mark.value;});
    button('Начать фоновый тест',()=>{start();record('marker',{label:'background-start'});persist();feedback.textContent='Переключись на другую вкладку на 10–15 минут.';});
    button('Завершить фоновый тест',()=>{record('marker',{label:'background-end'});stop();persist();});
    button('Проверка перезагрузки',()=>{record('marker',{label:'reload-test'});persist();feedback.textContent='Теперь обнови страницу вручную.';});
    button('Добавить сетевую схему вручную',()=>{
      const method=window.prompt('HTTP-метод из DevTools: GET, POST, PUT, PATCH, DELETE');
      if(!['GET','POST','PUT','PATCH','DELETE'].includes(method))return;
      const type=window.prompt('Тип ответа: object, array, other');
      if(!['object','array','other'].includes(type))return;
      record('manual-network',{method,type,action:mark.value});persist();feedback.textContent='Метод и тип ответа сохранены. Имена полей запиши отдельно без значений.';
    });
    button('Экспорт JSON',exportReport);button('Очистить журнал',()=>{if(!window.confirm('Удалить журнал и выбранные элементы?'))return;events.length=0;for(const k of Object.keys(picks))delete picks[k];dropped=0;record('clear');persist();feedback.textContent='Журнал очищен';refresh();});
    root.append(panel);document.body.append(host);overlay=document.createElement('div');overlay.style.cssText='display:none;position:fixed;pointer-events:none;z-index:2147483646;outline:3px solid #00aaff;background:#00aaff22;box-sizing:border-box';document.body.append(overlay);document.addEventListener('pointermove',hover,true);window.addEventListener('keydown',confirm,true);
    document.addEventListener('keydown',e=>{if(e.key==='Escape')cancel();},true);
  }
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',mount,{once:true});else mount();
})();
