// ==UserScript==
// @name         Profi Inspector
// @namespace    https://github.com/motostrelok1/BOT-Profi-TG-Profi
// @version      0.1.0
// @description  Local read-only structural diagnostics
// @match        https://profi.ru/*
// @match        https://*.profi.ru/*
// @run-at       document-start
// @grant        none
// @noframes
// ==/UserScript==
(() => {
  'use strict';
  const LIMIT = 2000;
  const events = [];
  let host, status, observer, perf, timer, picking = null, running = false;
  let lastTick = performance.now();
  const labels = ['conversation-list','conversation-row','conversation-id','history','incoming-message','outgoing-message','message-input','send-control','attachment','order-status','section','pagination'];
  const knownTags = new Set('a article aside audio button div footer form header img input label li main nav ol p section select span textarea time ul video svg path table tr td h1 h2 h3'.split(' '));
  const knownRoles = new Set('button link list listitem dialog textbox tab tablist tabpanel main navigation region status log alert'.split(' '));
  const tag = el => knownTags.has(el.localName) ? el.localName : 'other';
  const role = el => knownRoles.has(el.getAttribute('role')) ? el.getAttribute('role') : null;
  // Only structural positions and allowlisted metadata; never read text, values, URLs or IDs.
  function describe(el) {
    const path = [];
    for (let n = el; n && path.length < 12; n = n.parentElement) {
      let index = 1;
      for (let s = n.previousElementSibling; s; s = s.previousElementSibling) index++;
      path.unshift({tag:tag(n),index});
    }
    return {tag:tag(el),role:role(el),path,childCount:el.childElementCount,
      flags:{id:el.hasAttribute('id'),href:el.hasAttribute('href'),dataAttributes:Array.from(el.attributes).filter(a=>a.name.startsWith('data-')).length,editable:el.isContentEditable,disabled:el.hasAttribute('disabled'),ariaLabel:el.hasAttribute('aria-label')}};
  }
  function record(kind, data = {}) {
    if (events.length >= LIMIT) events.shift();
    events.push({t:Math.round(performance.now()),kind,...data});
    if(status) status.textContent = (running?'Recording':'Stopped')+' | '+events.length+' events';
  }
  function own(n) { return n === host || (host && host.contains(n)); }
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
      record('resource',{initiator:allowed.has(e.initiatorType)?e.initiatorType:'other',start:Math.round(e.startTime),duration:Math.round(e.duration),status:Number.isInteger(e.responseStatus)?e.responseStatus:null});
    }
  }
  function visibility(){record('visibility',{state:document.visibilityState});}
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
      if(added||removed||attributes||characters)record('mutation',{added,removed,attributes,characters});
    });
    observer.observe(document.body,{subtree:true,childList:true,attributes:true,characterData:true});
    try{perf=new PerformanceObserver(list=>resources(list.getEntries()));perf.observe({type:'resource',buffered:false});}catch{record('resource-observer-unavailable');}
    document.addEventListener('visibilitychange',visibility);
    lastTick=performance.now();
    timer=setInterval(()=>{const now=performance.now();record('heartbeat',{interval:Math.round(now-lastTick),visibility:document.visibilityState});lastTick=now;},5000);
    record('start');snapshot();
  }
  function stop(){
    if(!running)return;
    observer.disconnect();if(perf){resources(perf.takeRecords());perf.disconnect();perf=null;}
    clearInterval(timer);document.removeEventListener('visibilitychange',visibility);
    running=false; picking=null; record('stop');
  }
  function pick(e){
    if(!picking||own(e.target)||!(e.target instanceof Element))return;
    e.preventDefault();e.stopImmediatePropagation();
    record('element',{label:picking,element:describe(e.target)});picking=null;
  }
  function exportReport(){
    const blob=new Blob([JSON.stringify({schema:1,version:'0.1.0',events},null,2)],{type:'application/json'});
    const url=URL.createObjectURL(blob);const a=document.createElement('a');a.href=url;a.download='profi-inspector-report.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
  }
  function mount(){
    if(host||!document.body)return;
    host=document.createElement('div');host.style.cssText='position:fixed;bottom:12px;right:12px;z-index:2147483647';
    const root=host.attachShadow({mode:'open'});
    const panel=document.createElement('section');panel.style.cssText='background:#fff;color:#222;border:1px solid #888;padding:12px;width:250px;font:13px sans-serif;box-shadow:0 2px 12px #0003';
    const heading=document.createElement('strong');heading.textContent='Profi Inspector 0.1';panel.append(heading);
    status=document.createElement('p');status.textContent='Stopped';panel.append(status);
    function button(label,fn){const b=document.createElement('button');b.type='button';b.textContent=label;b.style.cssText='display:block;width:100%;margin:5px 0;padding:5px';b.addEventListener('click',fn);panel.append(b);}
    button('Start recording',start);button('Stop recording',stop);button('DOM snapshot',snapshot);
    const select=document.createElement('select');for(const l of labels){const o=document.createElement('option');o.value=l;o.textContent=l;select.append(o);}panel.append(select);
    button('Pick element (next click)',()=>{picking=select.value;status.textContent='Pick: '+picking;});
    button('Cancel pick',()=>{picking=null;record('pick-cancel');});
    const marks=['switch-chat','open-section','scroll-history','incoming-test','outgoing-test','attachment-test','status-test','background-start','background-end'];
    const mark=document.createElement('select');for(const l of marks){const o=document.createElement('option');o.value=l;o.textContent=l;mark.append(o);}panel.append(mark);
    button('Mark test action',()=>record('marker',{label:mark.value}));
    button('Export JSON',exportReport);button('Clear report',()=>{events.length=0;record('clear');});
    root.append(panel);document.body.append(host);document.addEventListener('click',pick,true);
    document.addEventListener('keydown',e=>{if(e.key==='Escape')picking=null;},true);
  }
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',mount,{once:true});else mount();
})();
