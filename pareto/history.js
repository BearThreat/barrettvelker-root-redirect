// Priors records grants, never personal redemptions. A plan's provider owns its quota.
// https://github.com/adamholter/priors/blob/main/src/data/plan-resets.ts
function resetHistory(feed, redraw, labColor) {
  const $=id=>document.getElementById(id), day=86400000;
  const titles={openai:'Codex',anthropic:'Claude',google:'Gemini'};
  const providers=Object.keys(titles);
  const modes=[...document.querySelectorAll('[data-basis]')];
  let basis='base', asOf, events, boost;
  const automatic=e=>e.kind!=='banked' && e.scope!=='affected users';
  const banked=e=>e.kind!=='reset' && e.scope!=='affected users';
  const date=t=>new Date(t).toLocaleDateString('en-US',{timeZone:'UTC',month:'short',day:'numeric',year:'numeric'});
  function choose(value){
    basis=feed && ['auto','banked'].includes(value)?value:'base';
    modes.forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.basis===(basis==='base'?'base':'auto'))));
    $('includeBanked').checked=basis==='banked';
  }
  modes.forEach(b=>b.onclick=()=>{
    if(b.dataset.basis==='auto' && basis!=='base')return;
    choose(b.dataset.basis);redraw();
  });
  $('includeBanked').onchange=()=>{choose($('includeBanked').checked?'banked':'auto');redraw()};
  if(feed){modes[1].disabled=false;$('resetContent').hidden=false;}
  else $('resetStatus').textContent='Reset history is unavailable. Prices use the regular allowance.';
  const cell=(parent,tag,text,cls)=>{
    const node=document.createElement(tag);
    node.textContent=text;
    if(cls)node.className=cls;
    parent.append(node);return node;
  };
  function allowance(lab,fable=false){
    const recent=e=>Date.parse(e.at)>asOf-30*day;
    let previous, weeks=0, count=0, credits=0;
    for(const e of events[lab]){
      const t=Date.parse(e.at);
      if(automatic(e)){
        if(recent(e)){
          count++;
          weeks+=lab==='anthropic'?1:(lab==='google'||previous==null) ? .5 : 1-((t-previous)%(7*day))/(7*day);
        }
        previous=t;
      }
      if(recent(e)&&banked(e)){
        credits++;
        if(basis==='banked'){
          weeks+=lab==='anthropic' && (e.refills!=='fable'||fable) ? 1 : .5;
        }
      }
    }
    return {count,credits,factor:1+weeks*7/30};
  }
  function chart(){
    const graph=$('resetGraph'), select=$('resetMonth');
    const last=new Date(asOf), months=[];
    const start=Math.min(...providers.flatMap(k=>events[k].map(e=>Date.parse(e.at))));
    for(let t=new Date(start);t<=last;t=new Date(Date.UTC(t.getUTCFullYear(),t.getUTCMonth()+1,1))){
      const key=t.toISOString().slice(0,7);
      const stats=providers.map(k=>{
        const list=events[k].filter(e=>e.at.startsWith(key));
        return {lab:k,list,a:list.filter(automatic).length,b:list.filter(banked).length,
          missing:!events[k].length||events[k][0].at.slice(0,7)>key};
      });
      months.push({key,stats,label:t.toLocaleDateString('en-US',{timeZone:'UTC',month:'short',year:'numeric'})});
    }
    const peak=Math.max(1,...months.flatMap(m=>m.stats.map(x=>x.a+x.b)));
    $('resetScale').textContent='Shared scale from 0 to '+peak+' grants per month. ';
    const saved=select.value;
    select.replaceChildren();graph.replaceChildren();
    const detail=$('resetEvents');
    function show(key){
      select.value=key;
      graph.querySelectorAll('button').forEach(b=>b.setAttribute('aria-pressed',String(b.value===key)));
      detail.replaceChildren();
      const month=months.find(m=>m.key===key);
      const rows=month.stats.flatMap(x=>x.list.map(e=>({...e,lab:x.lab}))).sort((a,b)=>b.at.localeCompare(a.at));
      cell(detail,'h4',month.label+' · '+rows.length+' records (UTC)');
      cell(detail,'p',month.stats.map(x=>titles[x.lab]+' '+(x.missing?'—':x.a+' auto + '+x.b+' banked')).join(' · '),'month-summary');
      for(const e of rows){
        const row=cell(detail,'div','','event-row');
        const when=cell(row,'time',date(e.at).split(',')[0]);when.dateTime=e.at;
        const name=cell(row,'b',titles[e.lab]);name.style.color=labColor(e.lab);
        const type=e.kind==='both'?'Refill + credit':e.kind==='banked'?'Credit':'Refill';
        const label=type+(e.scope==='all'?'':' · '+e.scope)+(e.scope==='affected users'?' (excluded)':'');
        if(e.source){
          const a=cell(row,'a',label+' ↗');a.href=e.source;a.target='_blank';a.rel='noopener noreferrer';
        }else cell(row,'span',label+' · tracker observation');
      }
    }
    for(const m of months){
      select.add(new Option(m.label,m.key),0);
      const button=cell(graph,'button','');button.type='button';button.value=m.key;
      button.onclick=()=>show(m.key);
      const bars=cell(button,'span','','bars');
      for(const x of m.stats){
        const bar=cell(bars,'span',x.missing?'–':'');
        bar.style.setProperty('--series',labColor(x.lab));
        if(!x.missing){
          cell(bar,'i','','credit').style.height=100*x.b/peak+'%';
          cell(bar,'i','').style.height=100*x.a/peak+'%';
        }
      }
      const caption=m.label.slice(0,3);
      cell(button,'span',caption==='Jan'||m===months[0]?caption+' ’'+m.key.slice(2,4):caption);
      button.title=m.label+' · '+m.stats.map(x=>titles[x.lab]+' '+(x.missing?'no coverage':x.a+' refills, '+x.b+' credits')).join(' · ');
      button.setAttribute('aria-label',button.title);
    }
    select.onchange=()=>show(select.value);
    show(months.some(m=>m.key===saved)?saved:months.at(-1).key);
  }
  function apply(raw,latest){
    if(!feed)return raw;
    const cutoff=latest?Date.parse(feed.asOf):Math.min(Date.parse(feed.asOf),Date.parse(raw.checked_at));
    if(asOf!==cutoff){
      asOf=cutoff;
      events=Object.fromEntries(providers.map(k=>[k,feed.providers[k].filter(e=>Date.parse(e.at)<=asOf)]));
      chart();
    }
    const stamp=new Date(asOf).toISOString().slice(0,10);
    const rates=$('resetRates');rates.replaceChildren();
    boost={};
    $('resetStatus').textContent='30 days through '+date(asOf)+' UTC · at full use. The graph below covers the full record.';
    for(const lab of providers){
      const r=allowance(lab);boost[lab]=r.factor;
      const row=cell(rates,'div','');
      cell(row,'b',titles[lab]).style.color=labColor(lab);
      cell(row,'span',r.count+' auto · '+r.credits+' banked');
      cell(row,'strong',r.factor.toFixed(2)+'× capacity');
    }
    const note=$('basisNote');note.hidden=basis==='base';
    note.textContent=(basis==='banked'?'Automatic + banked':'Automatic refills')+' · 30 days through '+date(asOf)+' · assumes full use';
    if(basis==='base')return raw;
    const result=structuredClone(raw);
    result.resetScenario={basis,stamp};
    const fableBoost=allowance('anthropic',true).factor;
    const adjust=(r,provider)=>{
      if(!r.effective || (provider==='google'&&r.lab!=='google'))return;
      const scale=provider==='anthropic'&&r.family.startsWith('claude-fable-')?fableBoost:boost[provider];
      if(!scale)return;
      r.resetFactor=scale;
      for(const k of ['effective','priors_effective','cost_low','cost_high'])if(r[k]>0)r[k]/=scale;
      for(const k of ['tasks_per_month','pool_monthly_meter_usd'])if(r[k]>0)r[k]*=scale;
    };
    for(const p of providers)for(const r of Object.values(result.subscription_estimates[p]||{}).flat())adjust(r,p);
    for(const r of result.rows)adjust(r,({codex:'openai',claudeAgent:'anthropic',antigravity:'google'})[r.route]);
    return result;
  }
  return {apply,read:params=>choose(params.get('resets')),write:params=>{if(basis!=='base')params.set('resets',basis)}};
}
