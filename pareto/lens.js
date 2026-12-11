// Keep appearance separate from shared URLs, pricing state and historical snapshots.
function setupAppearance(group){
  if(!group)return;
  const storageKey='pareto.appearance', device=matchMedia('(prefers-color-scheme: dark)');
  const modes=['light','dark'];
  let preference;
  try{preference=localStorage.getItem(storageKey)}catch{} // Sandboxed attachments
  function apply(){
    const theme=modes.includes(preference)?preference:device.matches?'dark':'light';
    document.documentElement.dataset.appearance=theme;
    if(document.body.classList.contains('pareto-page'))document.body.classList.toggle('home-page',theme==='dark');
    for(const b of group.children)b.setAttribute('aria-pressed',String(b.dataset.theme===theme));
  }
  for(const t of modes){
    const b=document.createElement('button');
    b.type='button';
    b.dataset.theme=t;
    b.title=t==='light'?'Light mode':'Dark mode';
    b.setAttribute('aria-label',b.title);
    const icon=document.createElementNS('http://www.w3.org/2000/svg','svg');
    icon.setAttribute('viewBox','0 0 24 24');
    icon.setAttribute('aria-hidden','true');
    const path=document.createElementNS(icon.namespaceURI,'path');
    path.setAttribute('d',t==='light'?
      'M16 12a4 4 0 1 1-8 0 4 4 0 1 1 8 0M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5':
      'M20.5 14A9 9 0 0 1 10 3.5 9 9 0 1 0 20.5 14Z');
    icon.append(path);b.append(icon);
    b.onclick=()=>{preference=t;apply();try{localStorage.setItem(storageKey,t)}catch{}};
    group.append(b);
  }
  device.addEventListener('change',apply);
  apply();
}

// One renderer for the private report, the public archive and the chat attachment.
function frontierLens(svg, draw, initialQuery) {
  const modes = {hybrid:'Hybrid', steps:'Steps', curves:'Curves', dots:'Dots', classic:'Original'};
  const $ = id => document.getElementById(id);
  setupAppearance($('theme'));
  const nav = document.createElement('div'), key = document.createElement('div');
  const info = document.createElement('div'), rail = document.createElement('div');
  nav.className='view-nav'; key.className='shape-key'; rail.className='choices'; info.className='point-note';
  info.setAttribute('role','status');
  svg.before(nav,key);
  svg.after(rail,info);
  const btn=(parent,text,pressed,fn)=>{
    const b=document.createElement('button');
    b.type='button'; b.textContent=text;
    if(pressed!==null)b.setAttribute('aria-pressed',String(pressed));
    b.onclick=fn;
    parent.append(b);
    return b;
  };
  let mode, full, priors, chosen;
  function read(params){
    const v=params.get('view');
    mode=Object.hasOwn(modes,v)?v:'hybrid';
    full=params.get('scores')==='all';
    priors=params.get('opus')==='priors';
    chosen=null;
  }
  read(initialQuery);
  function write(params){
    if(mode!=='hybrid')params.set('view',mode);
    if(full)params.set('scores','all');
    if(priors)params.set('opus','priors');
  }
  const cost = r => priors && r.priors_effective ? r.priors_effective : r.effective;
  const cents = n => n>=1?'USD '+n.toFixed(2):(100*n).toFixed(n<.1?2:1).replace(/\.?0+$/,'')+'¢';
  const family = r => r.family+'#'+r.route;
  const name = r => (r.full_name||r.name).replace(/^Claude /,'').replace(/^Gemini 4 /,'Gemini ');
  const chars = {codex:'Codex',claudeAgent:'Claude',antigravity:'Google', 'muse-code':'Muse','opencode-go':'Go'};
  const ink='var(--foreground)', faint='var(--muted-foreground)', paper='var(--plot-paper,var(--background))';
  const color = r => {
    const f=r.family;
    if(f.includes('opus'))return 'var(--peach)';
    if(f.includes('fable'))return 'var(--orchid)';
    if(f.includes('hydrogen'))return 'var(--cyan)';
    if(f.includes('terra'))return 'var(--gold)';
    if(f.includes('6-2-astra'))return 'var(--slate)';
    if(f.includes('sol'))return 'var(--violet)';
    if(f.includes('neon'))return 'var(--blue)';
    if(f.includes('astra'))return 'var(--teal)';
    return faint;
  };
  const ns='http://www.w3.org/2000/svg';
  const el=(tag,attrs,txt,parent=svg)=>{
    const e=document.createElementNS(ns,tag);
    for(const [k,v] of Object.entries(attrs))e.setAttribute(k,v);
    if(txt!=null)e.textContent=txt;
    parent.append(e);return e;
  };
  function paint({all,frontier,order,active,focus,context,archive,personal,unknown}){
    nav.replaceChildren();key.replaceChildren();rail.replaceChildren();info.replaceChildren();
    const views=document.createElement('div'); nav.append(views);
    views.setAttribute('role','group');views.setAttribute('aria-label','Chart design');
    for(const [v,label] of Object.entries(modes)){
      const b=btn(views,label,v===mode,()=>{mode=v;chosen=null;draw()});
      b.dataset.view=v;
    }
    const compare=all.some(r=>r.priors_effective);
    if(!compare)priors=false;
    if(mode!=='classic'){
      btn(nav,full?'All scores':'AA 30+',full,()=>{full=!full;draw()}).title='Switch between AA 30+ and all measured scores';
    }
    if(compare){
      const b=btn(nav,priors?'Opus · Priors':'Opus · Meter',priors,()=>{
        priors=!priors;
        const k='claude-opus-5-5#claudeAgent';
        if(active===k)draw();else {chosen=null;focus(k)}
      });
      b.dataset.opus=priors?'priors':'meter';
      b.title='Compare the Opus meter estimate with the December 10 Priors token mix';
    }
    if(mode==='classic'){
      key.textContent='Full comparison · diamonds mark reference models, whiskers show sensitivity. Tap a curve to expand.';
      svg.setAttribute('aria-label','All reference and nearby models with connected efforts');
      return false;
    }
    svg.replaceChildren();
    const visible=all.filter(r=>r.c>0 && Number.isFinite(r.c) && Number.isFinite(r.score));
    const line=frontier(visible), winners=new Set(line), groups=new Map();
    for(const r of visible){
      if(!groups.has(family(r)))groups.set(family(r),[]);
      groups.get(family(r)).push(r);
    }
    for(const rows of groups.values())rows.sort((a,b)=>order.indexOf(a.effort)-order.indexOf(b.effort));
    const peak=g=>g.reduce((a,b)=>a.score>b.score?a:b);
    const main=['gpt-6-3-astra#codex','gemini-4-neon#antigravity','claude-opus-5-5#claudeAgent',
      'claude-fable-5-2#claudeAgent','gpt-6-1-terra#codex'].filter(k=>groups.has(k));
    const selected=groups.has(active)?active:null;
    const otherWinners=[...new Set(line.filter(r=>r.score>=30).map(family))].filter(k=>!main.includes(k));
    for(const k of otherWinners)main.push(k);
    const important=new Set(main.slice(0,5));
    if(selected)important.add(selected);
    const W=Math.round(svg.clientWidth)||700, phone=W<520, H=phone?445:476;
    svg.setAttribute('viewBox','0 0 '+W+' '+H);svg.style.height=H+'px';
    svg.setAttribute('aria-label','Artificial Analysis score by estimated subscription cost per task. '+modes[mode]+' view.');
    const step=mode!=='curves', cloud=mode==='dots';
    const floor=full||!line.some(p=>p.score>=30)?0:30;
    const floorVisible=selected?Math.min(floor,...groups.get(selected).map(r=>r.score)):floor;
    const show = r => family(r)===selected || (r.score>=floorVisible &&
      (cloud || winners.has(r) || (mode!=='steps' && important.has(family(r)))));
    const rows=visible.filter(show);
    if(!rows.length){info.textContent='No comparable prices in this snapshot.';return true}
    const costs=rows.map(r=>r.c);
    const min=Math.min(...costs)/1.29, max=Math.max(...costs)*1.32;
    const y0=Math.floor(Math.min(floor,...rows.map(r=>r.score))/5)*5;
    const y1=Math.ceil((Math.max(...rows.map(r=>r.score))+1)/5)*5;
    const L=32,R=W-20,T=42,B=H-51;
    const x=c=>L+Math.log(c/min)/Math.log(max/min)*(R-L), y=s=>B-(s-y0)/(y1-y0)*(B-T);
    const text=(x,y,t,fill=faint,size=11,anchor='start',weight=500)=>el('text',{x,y,fill,'font-size':size,'text-anchor':anchor,'font-weight':weight},t);
    const segment=(d,stroke,w,opacity=1)=>el('path',{d,stroke,'stroke-width':w,'stroke-opacity':opacity,fill:'none','stroke-linejoin':'round'});
    const white=paper;
    text(L,18,'AA Intelligence Index ↑',ink,12,'start',650);
    text(R,18,'Lower cost ←',faint,11,'end');
    for(let s=y0;s<=y1;s+=y1-y0>50?10:5){
      segment('M'+L+' '+y(s)+'H'+R,faint,1,.18);
      text(L-9,y(s)+4,s,faint,11,'end');
    }
    let last=-100;
    for(let d=-5;d<5;d++)for(const n of [1,2,5]){
      const c=n*10**d, px=x(c);
      if(px<L-1||px>R+1||px-last<(phone?51:53)||px>W-28)continue;
      last=px;
      segment('M'+px+' '+T+'V'+B,faint,1,.11);
      text(px,B+18,c<1?Number((100*c).toPrecision(3))+'¢':c+' USD',faint,11,'middle');
    }
    text((L+R)/2,H-6,'Estimated USD per task · log scale',ink,12,'middle',600);
    const pathPoints=line.filter(show);
    const segs=[],pts=rows.map(d=>({x:x(d.c),y:y(d.score),id:d.id,series:family(d),d}));
    const makeSeg=(series,p,q)=>segs.push({series,x1:p.x,y1:p.y,x2:q.x,y2:q.y});
    if(step&&pathPoints.length){
      const p=pathPoints[0];
      let prev={x:x(p.c),y:y(p.score)},path='M'+prev.x+' '+prev.y;
      for(const r of pathPoints.slice(1)){
        const h={x:x(r.c),y:prev.y},v={x:h.x,y:y(r.score)};
        path+='H'+h.x+'V'+v.y;makeSeg('front',prev,h);makeSeg('front',h,v);prev=v;
      }
      const edge=segment(path,ink,mode==='steps'?2.2:1.8,.84);
      edge.setAttribute('class','staircase');
      if(mode!=='steps')edge.setAttribute('stroke-dasharray','5 3');
    }
    for(const [k,g] of groups){
      if(k!==selected && ((cloud||mode==='steps')||!important.has(k)))continue;
      const points=g.filter(show).map(d=>({x:x(d.c),y:y(d.score)}));
      if(points.length<2)continue;
      const stroke=color(g[0]);
      for(let i=1;i<points.length;i++)makeSeg(k,points[i-1],points[i]);
      const c=segment('M'+points.map(p=>p.x+' '+p.y).join('L'),stroke,k===selected?3:2.1,selected&&k!==selected?.17:.65);
      c.dataset.series=k;c.classList.add('effort-line');c.onclick=()=>focus(k);
    }
    // Keep the decision boundary global even when the reader selects a single family.
    const inspect=r=>{
      const current=family(r);
      const cheaper=visible.filter(t=>t.score>=r.score&&t.c<r.c).sort((a,b)=>a.c-b.c)[0];
      const fee=r.plan_fee_monthly_usd, count=fee?Math.round(fee/r.c):0;
      info.replaceChildren();
      const header=document.createElement('strong');
      header.textContent=(r.full_name||r.name)+' · '+r.effort+' · '+chars[r.route]+'   '+cents(r.c)+'   /   AA '+r.score.toFixed(2);
      info.append(header);
      const detail=document.createElement('div');
      detail.textContent=(winners.has(r)?'On the frontier. ':cheaper?name(cheaper)+' '+cheaper.effort+' reaches AA '+cheaper.score.toFixed(2)+' for '+cents(cheaper.c)+'. ':'Dominated at this price. ')+(count?'≈ '+count.toLocaleString('en-US')+' tasks/month if used alone. ':'')+(r.priors_effective?
        'Opus estimates at full use · meter '+cents(r.effective)+' / Priors '+cents(r.priors_effective)+'.':'');
      info.append(detail);
      if(selected===current){
        const strip=document.createElement('div');strip.className='effort-choices';info.append(strip);
        for(const p of groups.get(current)){
          const label=(winners.has(p)?'● ':'○ ')+p.effort+' '+cents(p.c);
          const choice=btn(strip,label,r===p,()=>{chosen=p.id;inspect(p)});
          choice.setAttribute('aria-label',label+(winners.has(p)?', frontier':', dominated'));
        }
      }
    };
    function activate(r){chosen=r.id;focus(family(r),true)}
    function action(e,r){
      e.dataset.series=family(r);
      e.onclick=()=>activate(r);
      e.onkeydown=evt=>{if(evt.key==='Enter'||evt.key===' '){evt.preventDefault();activate(r)}};
      e.onpointerenter=()=>{if(!selected)inspect(r)};
      e.onfocus=()=>{if(!selected)inspect(r)};
    }
    for(const p of [...pts].sort((a,b)=>Number(winners.has(a.d))-Number(winners.has(b.d)))){
      const r=p.d,w=winners.has(r), hot=p.series===selected, tint=color(r);
      const g=el('g',{class:'decision-point',role:'button',tabindex:0,
        'aria-label':(r.full_name||r.name)+' '+r.effort+', '+chars[r.route]+', '+cents(r.c)+', AA '+r.score.toFixed(2),
        'data-id':r.id,'data-winner':w,'data-cost':r.c,'data-score':r.score});
      action(g,r);
      const muted=(cloud&&!w&&!hot)||(selected&&!hot&&!w);
      const radius=hot?6:w?5.4:muted?2.4:4;
      el('circle',{cx:p.x,cy:p.y,r:radius+3,fill:'transparent'},null,g);
      el('circle',{cx:p.x,cy:p.y,r:radius,fill:w?tint:muted?faint:white,stroke:w?white:tint,
        'stroke-width':muted?0:2,opacity:muted?.45:1},null,g);
      el('title',{},g.getAttribute('aria-label'),g);
    }
    const labels=selected?[selected,...main.filter(k=>k!==selected).slice(0,phone?1:3)]:
      (mode==='steps'?[...new Set([...pathPoints].reverse().map(family))]:[...new Set([family(pathPoints.at(-1)),...main])]);
    const items=labels.slice(0,phone?5:7).map(k=>{
      let anchors=pts.filter(p=>p.series===k).sort((a,b)=>a.d.score-b.d.score);
      if(!phone && anchors.length>1 && k.includes('opus'))anchors=anchors.slice(-1);
      return {kind:'series',series:k,anchors:anchors.map(p=>({...p,
        labelName:name(p.d),labelDetail:p.d.effort+' · '+cents(p.d.c)}))};
    }).filter(item=>item.anchors.length);
    let out;
    do{
      out=layoutLabels(items,W,H,pts,segs,{left:L+1,right:W-3,top:24,bottom:B-3});
      if(!out.metrics.labelOverlaps&&!out.metrics.leaderCrossings&&!out.metrics.leaderLabelCrossings&&out.placed.every(Boolean))break;
      items.pop();
    }while(items.length);
    const shown=items.length?out.placed.filter(Boolean):[];
    for(const {pt,r,leader} of shown){
      const c=color(pt.d),g=el('g',{class:'decision-label'});
      action(g,pt.d);
      el('path',{d:'M'+leader.x1+' '+leader.y1+'L'+leader.x2+' '+leader.y2,stroke:c,'stroke-width':1.4,fill:'none'},null,g);
      el('rect',{...r,rx:3,fill:paper,'fill-opacity':.96},null,g);
      el('text',{x:r.x+4,y:r.y+11,'font-size':12,'font-weight':650,fill:c},pt.labelName,g);
      el('text',{x:r.x+4,y:r.y+24,'font-size':10.7,'font-weight':500,fill:ink},pt.labelDetail,g);
    }
    for(const k of main){
      const r=groups.get(k)[0],b=btn(rail,name(r),selected===k,()=>{chosen=null;focus(k)});
      b.style.setProperty('--series',color(r));b.dataset.series=k;
    }
    if(selected&&!main.includes(selected))btn(rail,'Clear selection',true,()=>focus(selected));
    const defaultPoint=groups.get(selected)?.find(p=>p.id===chosen) ||
      (selected?peak(groups.get(selected)):pathPoints.at(-1));
    inspect(defaultPoint);
    key.textContent=(step?'─┘ Best score within budget   ':'')+'● Frontier   ○ Other effort'+(cloud?' · All routes':'');
    if(personal)key.title='Enabled Codex, Claude and Google routes excluding restricted models. Original includes all reference routes.';
    context();
    $('gaps').textContent=unknown.length?'Price unavailable for '+unknown.join(', ')+'. See Original for unpriced scores.':'Only measured scores with positive cost estimates enter the frontier.';
    window.chartDiagnostics={...out.metrics,width:W,height:H,mode,labels:shown.length,points:pts.length,markers:pts.length,
      frontier:line.map(r=>r.id),outOfBounds:shown.filter(p=>p.r.x<0||p.r.y<0||p.r.x+p.r.w>W||p.r.y+p.r.h>H).length,...archive};
    return true;
  }
  return {paint,cost,read,write,get mode(){return mode}};
}
