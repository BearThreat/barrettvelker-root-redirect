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
  const publicPage=document.body.classList.contains('pareto-page');
  const modes = publicPage?{hybrid:'Hybrid',classic:'Original'}:{hybrid:'Hybrid', steps:'Steps', curves:'Curves', dots:'Dots', classic:'Original'};
  const $ = id => document.getElementById(id);
  setupAppearance($('theme'));
  const pricing=priceCalculator($('pricing'),draw);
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
  // Model creators can span several subscriptions. Discover them from priced rows,
  // before applying the selected tier, personal effort cap or frontier calculation.
  const labs=document.createElement('div');
  labs.className='lab-filter';
  labs.setAttribute('role','group');
  labs.setAttribute('aria-label','Model labs');
  nav.before(labs);
  const names={openai:'OpenAI',anthropic:'Anthropic',google:'Google',meta:'Meta',alibaba:'Alibaba',
    deepseek:'DeepSeek',kimi:'Moonshot (Kimi)',minimax:'MiniMax',stepfun:'StepFun',tencent:'Tencent',
    xai:'xAI',xiaomi:'Xiaomi',zai:'Z.ai'};
  let mode, full, priors, chosen, selectedLabs, labIds=[], expanded=false;
  const includes=r=>!selectedLabs||selectedLabs.has(r.lab);
  function setLabs(ids){
    selectedLabs=ids.size&&ids.size<labIds.length?ids:null;
    draw();
  }
  function prepareLabs(plans,rows){
    register([...rows,...plans.flatMap(p=>p.all)]);
    const available=new Set(rows.map(r=>r.lab));
    for(const plan of plans)for(const r of plan.all)available.add(r.lab);
    const primary=['openai','anthropic','google'];
    const ids=[...primary.filter(id=>available.has(id)),...[...available].filter(id=>id&&!primary.includes(id)).sort()];
    if(selectedLabs){
      selectedLabs=new Set(ids.filter(id=>selectedLabs.has(id)));
      if(!selectedLabs.size||selectedLabs.size===ids.length)selectedLabs=null;
    }
    if(ids.join()!==labIds.join()){
      labIds=ids;
      labs.replaceChildren();
      const insert=id=>{
        const label=names[id]||id, pair=document.createElement('span');
        if(!primary.includes(id))pair.className='lab-extra';
        labs.append(pair);
        const toggle=btn(pair,label,true,()=>{
          const next=new Set(selectedLabs||labIds);
          if(next.has(id))next.delete(id);else next.add(id);
          setLabs(next);
        });
        toggle.dataset.lab=id;
        toggle.style.setProperty('--lab',labColor(id));
        const only=btn(pair,'Only',null,()=>setLabs(new Set([id])));
        only.dataset.only=id;
        only.setAttribute('aria-label','Only '+label);
      };
      ids.filter(id=>primary.includes(id)).forEach(insert);
      const actions=document.createElement('span');
      actions.className='lab-actions';labs.append(actions);
      const more=btn(actions,'',null,()=>{expanded=!expanded;syncLabs()});
      more.className='lab-more';
      btn(actions,'All labs',null,()=>setLabs(new Set())).className='lab-reset';
      ids.filter(id=>!primary.includes(id)).forEach(insert);
    }
    syncLabs();
  }
  function syncLabs(){
    labs.hidden=labIds.length<2;
    if(labs.hidden)return;
    labs.classList.toggle('expanded',expanded);
    labs.querySelector('.lab-reset').disabled=!selectedLabs;
    const more=labs.querySelector('.lab-more');
    const count=selectedLabs?.size||labIds.length;
    more.replaceChildren(document.createTextNode(expanded?'Fewer labs':'More labs'));
    const tally=document.createElement('span');tally.textContent=' · '+count+'/'+labIds.length;
    more.append(tally);more.setAttribute('aria-label',more.textContent);
    for(const pair of labs.querySelectorAll('.lab-extra')){
      pair.classList.toggle('pinned',count<=3&&selectedLabs?.has(pair.firstChild.dataset.lab));
    }
    more.setAttribute('aria-expanded',String(expanded));
    for(const b of labs.querySelectorAll('[data-lab]')){
      const on=!selectedLabs||selectedLabs.has(b.dataset.lab);
      b.setAttribute('aria-pressed',String(on));
      b.disabled=on&&selectedLabs?.size===1;
    }
  }
  function read(params){
    selectedLabs=params.has('labs')?new Set(params.get('labs').split(',')):null;
    const v=params.get('view');
    mode=Object.hasOwn(modes,v)?v:'hybrid';
    full=params.get('scores')==='all';
    priors=params.get('opus')==='priors';
    chosen=null;
  }
  read(initialQuery);
  function write(params){
    if(selectedLabs)params.set('labs',[...selectedLabs].join(','));
    if(mode!=='hybrid')params.set('view',mode);
    if(full)params.set('scores','all');
    if(priors)params.set('opus','priors');
  }
  const cost = r => priors && r.priors_effective ? r.priors_effective : r.effective;
  const cents = n => !(n>0)?'unpriced':n>=1?'USD '+n.toFixed(2):n<.0001?'<0.01¢':Number((100*n).toFixed(2))+'¢';
  const family = r => r.family+'#'+r.route;
  const name = r => (r.full_name||r.name).replace(/^Claude /,'').replace(/^Gemini 4 /,'Gemini ');
  const chars = {codex:'Codex',claudeAgent:'Claude',antigravity:'Google', 'muse-code':'Muse','opencode-go':'Go'};
  const ink='var(--foreground)', faint='var(--muted-foreground)', paper='var(--plot-paper,var(--background))';
  // Color follows the creator even when another subscription sells the model.
  const inks={openai:'--sol',anthropic:'--peach',google:'--ocean',meta:'--blue',alibaba:'--gold',
    deepseek:'--orchid',kimi:'--cyan',minimax:'--violet',stepfun:'--slate',tencent:'--jade',
    xai:'--graphite',xiaomi:'--vermilion',zai:'--plum'};
  const labColor=lab=>'var('+(inks[lab]||'--muted-foreground')+')';
  const color=r=>labColor(r.lab);
  const ns='http://www.w3.org/2000/svg';
  const marks=['circle','square','triangle','diamond','cross','down','hex','star','plus','left','right'];
  const shapes=new Map(), labsByFamily=new Map(), labCounts=new Map();
  function register(rows){
    const priority=['gpt-6-3-astra','gpt-6-2-sol','gpt-6-1-terra','gpt-6-2-astra','gpt-6-1-sol',
      'claude-opus-5-5','claude-fable-5-2','claude-sonnet-5-5','gemini-4-neon','gemini-4-carbon','gemini-4-hydrogen'];
    const key=r=>r.family||r.id;
    for(const r of [...rows].sort((a,b)=>(priority.indexOf(key(a))+1||100)-(priority.indexOf(key(b))+1||100)||key(a).localeCompare(key(b)))){
      if(!r.lab || labsByFamily.has(key(r)))continue;
      labsByFamily.set(key(r),r.lab);
      const n=labCounts.get(r.lab)||0;
      shapes.set(key(r),marks[n%marks.length]);labCounts.set(r.lab,n+1);
    }
  }
  const seriesColor=k=>labColor(labsByFamily.get(k.split('#')[0]));
  const paths={square:'M-4 -4H4V4H-4Z',triangle:'M0 -5.6L5 4H-5Z',diamond:'M0 -6L5 0 0 6 -5 0Z',
    cross:'M-5 -3L-3 -5L0 -2L3 -5L5 -3L2 0L5 3L3 5L0 2L-3 5L-5 3L-2 0Z',
    down:'M-5 -4H5L0 5.6Z',hex:'M-5 0L-2.5 -4.3H2.5L5 0L2.5 4.3H-2.5Z',
    star:'M0 -6L1.8 -2L6 -2L2.6 1L3.6 5.2L0 3L-3.6 5.2L-2.6 1L-6 -2L-1.8 -2Z',
    plus:'M-2 -5H2V-2H5V2H2V5H-2V2H-5V-2H-2Z',left:'M-5 0L4 -5V5Z',right:'M5 0L-4 -5V5Z'};
  function marker(g,r,x,y,radius,attrs){
    const shape=shapes.get(r.family)||'circle';
    g.dataset.lab=r.lab;g.dataset.shape=shape;
    const ink={class:'model-mark','stroke-linejoin':'round',...attrs};
    if(shape==='circle')return el('circle',{cx:x,cy:y,r:radius,...ink},null,g);
    return el('path',{d:paths[shape],transform:'translate('+x+' '+y+') scale('+radius/5+')',
      'vector-effect':'non-scaling-stroke',...ink},null,g);
  }
  const el=(tag,attrs,txt,parent=svg)=>{
    const e=document.createElementNS(ns,tag);
    for(const [k,v] of Object.entries(attrs))e.setAttribute(k,v);
    if(txt!=null)e.textContent=txt;
    parent.append(e);return e;
  };
  // A selection owns every effort annotation. Overview labels are restored on clear.
  // Give the layout solver one mandatory anchor per point, never a choice of endpoints.
  function annotate(series,points,segments,W,H,bounds,activate){
    const picked=points.filter(p=>p.series===series);
    if(!picked.length)return null;
    const items=picked.map(p=>({kind:'quote',series,anchors:[{...p,
      labelName:p.d.effort+' · '+cents(p.d.c)}]}));
    const solve=()=>layoutLabels(items,W,H,points,segments,bounds);
    let result=solve();
    const hasConflict=()=>!result.placed.every(Boolean)||result.metrics.labelOverlaps||
      result.metrics.leaderLabelCrossings||result.metrics.leaderCrossings;
    if(hasConflict() || (W<420 && result.metrics.maxLeaderLen>80)){
      // Where dots are dense, a two-line tag can sit closer than a wide label.
      for(const item of items){
        item.expanded=true;
        const p=item.anchors[0];
        item.anchors.push({...p,labelName:p.d.effort,labelDetail:cents(p.d.c)});
      }
      result=solve();
      if(hasConflict()){
        // Keep all selected markers clear even in exceptionally dense background clouds.
        result=layoutLabels(items,W,H,picked,segments,bounds);
      }
    }
    const tint=color(picked[0].d);
    key.replaceChildren();
    const heading=document.createElement('strong');
    heading.textContent=name(picked[0].d);
    key.append(heading);
    if(picked.some(p=>p.d.inspectionOnly)){
      const note=document.createElement('span');
      note.textContent='Above High · reference only';
      key.append(note);
    }
    const reset=btn(key,'Clear ×',null,()=>activate(null));
    reset.setAttribute('aria-label','Clear model selection');
    for(const placement of result.placed){
      if(!placement)continue;
      const {pt,r,leader}=placement;
      const g=el('g',{class:'quote-label','data-series':series,'data-id':pt.id,
        'data-effort':pt.d.effort,'data-cost':pt.d.c});
      const dx=leader.x2-pt.x,dy=leader.y2-pt.y,at=6/Math.max(6,Math.hypot(dx,dy));
      el('path',{d:'M'+(pt.x+at*dx)+' '+(pt.y+at*dy)+'L'+leader.x2+' '+leader.y2,
        stroke:tint,'stroke-width':1.25,fill:'none'},null,g);
      el('rect',{x:r.x,y:r.y,width:r.w,height:r.h,rx:4,fill:paper,stroke:tint,'stroke-opacity':.45},null,g);
      el('text',{x:r.x+r.w/2,y:r.y+(pt.labelDetail?14:15),'font-size':11.5,
        'font-weight':600,fill:ink,'text-anchor':'middle'},pt.labelName,g);
      if(pt.labelDetail)el('text',{x:r.x+r.w/2,y:r.y+28,'font-size':11.5,
        'font-weight':600,fill:tint,'text-anchor':'middle'},pt.labelDetail,g);
      g.onclick=()=>activate(pt.d);
    }
    return result;
  }
  function paint({all,market=all,frontier,order,active,focus,context,archive,personal,unknown}){
    svg.onkeydown=event=>{if(active && event.key==='Escape'){chosen=null;focus(null)}};
    nav.replaceChildren();key.replaceChildren();rail.replaceChildren();info.replaceChildren();
    const views=document.createElement('div');
    if(publicPage && matchMedia('(max-width:620px)').matches){
      $('phoneView').replaceChildren(views);
    }else{
      if(publicPage)$('phoneView').replaceChildren();
      nav.append(views);
    }
    views.setAttribute('role','group');views.setAttribute('aria-label','Chart design');
    for(const [v,label] of Object.entries(modes)){
      const b=btn(views,label,v===mode,()=>{if(mode!==v){mode=v;chosen=null;focus(null)}});
      b.dataset.view=v;
    }
    const compare=all.some(r=>r.priors_effective);
    if(!compare&&!selectedLabs)priors=false;
    if(!all.length && (!publicPage || !market.length)){
      svg.replaceChildren();svg.style.height='0px';
      pricing.point=null;context();
      info.textContent=personal?'No models from these labs are on My plans. Choose a budget preset or show all labs.':'No comparable prices for this selection.';
      $('gaps').textContent='';
      window.chartDiagnostics={mode,points:0,labels:0,frontier:[],...archive};
      return true;
    }
    if(mode!=='classic'){
      btn(nav,full?'All AA scores':'AA score ≥ 30',full,()=>{full=!full;draw()}).title='Switch between AA 30+ and all measured scores';
    }
    if(compare){
      const b=btn(nav,priors?'Opus cost · Priors':'Opus cost · Meter',priors,()=>{
        priors=!priors;
        const k='claude-opus-5-5#claudeAgent';
        if(active===k)draw();else {chosen=null;focus(k)}
      });
      b.dataset.opus=priors?'priors':'meter';
      b.title='Compare the Opus meter estimate with the December 10 Priors token mix';
    }
    if(mode==='classic'){
      pricing.point=null;
      key.textContent=publicPage?'Steps · all labs. Shapes · models. Whiskers · price range.':'Full comparison · diamonds mark reference models, whiskers show sensitivity. Tap a curve to expand.';
      svg.setAttribute('aria-label','All reference and nearby models with connected efforts');
      return false;
    }
    svg.replaceChildren();
    const visible=all.filter(r=>r.c>0 && Number.isFinite(r.c) && Number.isFinite(r.score));
    const eligible=visible.filter(r=>!r.inspectionOnly);
    const line=frontier(eligible), groups=new Map();
    const universe=market.filter(r=>!r.inspectionOnly && r.c>0 && Number.isFinite(r.c) && Number.isFinite(r.score));
    const globalLine=frontier(universe), winners=new Set(globalLine), local=new Set(line);
    for(const r of visible){
      if(!groups.has(family(r)))groups.set(family(r),[]);
      groups.get(family(r)).push(r);
    }
    for(const rows of groups.values())rows.sort((a,b)=>order.indexOf(a.effort)-order.indexOf(b.effort));
    const peak=g=>g.reduce((a,b)=>a.score>b.score?a:b);
    const main=['gpt-6-3-astra#codex','gemini-4-neon#antigravity','claude-opus-5-5#claudeAgent',
      'claude-fable-5-2#claudeAgent','gpt-6-1-terra#codex'].filter(k=>groups.has(k));
    const selected=groups.has(active)?active:null;
    const references=new Set(main);
    const otherWinners=[...new Set(line.filter(r=>r.score>=30).map(family))].filter(k=>!main.includes(k));
    for(const k of otherWinners)main.push(k);
    const W=Math.round(svg.clientWidth)||700, phone=W<520, H=phone?445:476;
    svg.setAttribute('viewBox','0 0 '+W+' '+H);svg.style.height=H+'px';
    svg.setAttribute('aria-label','Artificial Analysis score by estimated subscription cost per task. '+modes[mode]+' view.');
    const step=mode!=='curves', cloud=mode==='dots';
    const floor=full||!line.some(p=>p.score>=30)?0:30;
    const floorVisible=selected?Math.min(floor,...groups.get(selected).map(r=>r.score)):floor;
    // A single-lab comparison includes its dominated models as well.
    if(publicPage && selectedLabs?.size===1){
      for(const [k,group] of groups){
        if(!group.some(r=>r.score>=floorVisible))continue;
        references.add(k);
        if(!main.includes(k))main.push(k);
      }
    }
    const winningCounts=new Map();
    for(const r of line)if(r.score>=floorVisible){
      const k=family(r);
      winningCounts.set(k,(winningCounts.get(k)||0)+1);
    }
    const show = r => family(r)===selected || (r.score>=floorVisible &&
      (cloud || local.has(r) || (mode!=='steps' && references.has(family(r)))));
    const rows=visible.filter(show);
    const pathPoints=globalLine.filter(r=>r.score>=floorVisible);
    const domain=rows.concat(pathPoints);
    const costs=domain.map(r=>r.c);
    const min=Math.min(...costs)/1.29, max=Math.max(...costs)*1.32;
    const y0=Math.floor(Math.min(floor,...domain.map(r=>r.score))/5)*5;
    const y1=Math.ceil((Math.max(...domain.map(r=>r.score))+1)/5)*5;
    const L=32,R=W-20,T=42,B=H-51;
    const x=c=>L+Math.log(c/min)/Math.log(max/min)*(R-L), y=s=>B-(s-y0)/(y1-y0)*(B-T);
    const text=(x,y,t,fill=faint,size=11,anchor='start',weight=500)=>el('text',{x,y,fill,'font-size':size,'text-anchor':anchor,'font-weight':weight},t);
    const segment=(d,stroke,w,opacity=1)=>el('path',{d,stroke,'stroke-width':w,'stroke-opacity':opacity,fill:'none','stroke-linejoin':'round','stroke-linecap':'round'});
    const white=paper;
    text(L,18,'AA Intelligence Index ↑',ink,12,'start',650);
    text(R,18,'Lower cost ←',faint,12,'end');
    for(let s=y0;s<=y1;s+=y1-y0>50?10:5){
      segment('M'+L+' '+y(s)+'H'+R,faint,1,.18);
      text(L-9,y(s)+4,s,faint,12,'end');
    }
    let last=-100;
    for(let d=-5;d<5;d++)for(const n of [1,2,5]){
      const c=n*10**d, px=x(c);
      if(px<L-1||px>R+1||px-last<(phone?51:53)||px>W-28)continue;
      last=px;
      segment('M'+px+' '+T+'V'+B,faint,1,.11);
      text(px,B+18,c<1?Number((100*c).toPrecision(3))+'¢':c+' USD',faint,12,'middle');
    }
    text((L+R)/2,H-6,publicPage?'USD per task at full use · log scale':'Estimated USD per task · log scale',ink,12,'middle',600);
    const visibleLine=line.filter(show);
    const segs=[],pts=rows.map(d=>({x:x(d.c),y:y(d.score),id:d.id,series:family(d),d}));
    const makeSeg=(series,p,q)=>segs.push({series,x1:p.x,y1:p.y,x2:q.x,y2:q.y});
    let staircase;
    if(step&&pathPoints.length){
      const p=pathPoints[0];
      let prev={x:x(p.c),y:y(p.score)},path='M'+prev.x+' '+prev.y;
      for(const r of pathPoints.slice(1)){
        const h={x:x(r.c),y:prev.y},v={x:h.x,y:y(r.score)};
        path+='H'+h.x+'V'+v.y;makeSeg('front',prev,h);makeSeg('front',h,v);prev=v;
      }
      staircase=path+'H'+R;
    }
    for(const [k,g] of groups){
      if(k!==selected && (cloud||mode==='steps'))continue;
      const points=g.filter(show).map(d=>({x:x(d.c),y:y(d.score),extra:d.inspectionOnly}));
      if(points.length<2)continue;
      const stroke=color(g[0]);
      for(let i=1;i<points.length;i++)makeSeg(k,points[i-1],points[i]);
      const chunks=[points.filter(p=>!p.extra)];
      if(points.some(p=>p.extra))chunks.push(points.slice(Math.max(0,points.findIndex(p=>p.extra)-1)));
      chunks.forEach((chunk,i)=>{
        if(chunk.length<2)return;
        const c=segment('M'+chunk.map(p=>p.x+' '+p.y).join('L'),stroke,k===selected?3:2,selected&&k!==selected?.17:.84);
        if(i)c.setAttribute('stroke-dasharray','2 4');
        c.dataset.series=k;c.classList.add('effort-line');c.onclick=()=>focus(k);
      });
    }
    // Draw over model curves, below the markers. The narrow paper border
    // separates crossings and lets pointer input reach the curves underneath.
    if(staircase){
      const halo=segment(staircase,paper,5.6,1);
      halo.setAttribute('pointer-events','none');
      halo.setAttribute('aria-hidden','true');
      const edge=segment(staircase,ink,3.2,1);
      edge.setAttribute('class','staircase');
      edge.setAttribute('pointer-events','none');
    }
    // Keep the decision boundary global even when the reader selects a single family.
    const inspect=r=>{
      const current=family(r);
      const cheaper=universe.filter(t=>t.score>=r.score&&t.c<r.c).sort((a,b)=>a.c-b.c)[0];
      info.replaceChildren();
      const header=document.createElement('strong');
      header.textContent=(r.full_name||r.name)+' · '+r.effort+' · '+chars[r.route]+'   '+cents(r.c)+'   /   AA '+r.score.toFixed(2);
      info.append(header);
      const detail=document.createElement('div');
      detail.textContent=(r.inspectionOnly?'Above the High limit. Shown for comparison only. ':winners.has(r)?'On the frontier. ':cheaper?name(cheaper)+' '+cheaper.effort+' reaches AA '+cheaper.score.toFixed(2)+' for '+cents(cheaper.c)+'. ':'Dominated at this price. ');
      btn(detail,'See price calculation',null,()=>pricing.reveal(r)).className='see-price';
      if(publicPage && !winners.has(r)){
        const best=globalLine.filter(q=>q.c<=r.c).at(-1);
        if(best && best.score>r.score)detail.prepend((best.score-r.score).toFixed(2)+' AA below the all-lab frontier. ');
      }
      info.append(detail);
      if(selected===current){
        const strip=document.createElement('div');strip.className='effort-choices';info.append(strip);
        for(const p of groups.get(current)){
          const label=(p.inspectionOnly?'◌ ':winners.has(p)?'● ':'○ ')+p.effort+' '+cents(p.c);
          const choice=btn(strip,p.effort,r===p,()=>{chosen=p.id;inspect(p);pricing.follow(p)});
          choice.title=label;
          choice.setAttribute('aria-label',label+(p.inspectionOnly?', reference only':winners.has(p)?', frontier':', dominated'));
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
    // At chart scale two distinct winners can land on the same pixel. Leave
    // the outer ring clickable and draw the selected model on top, without jitter.
    const layers=p=>p.series===selected?2:winners.has(p.d)?1:0;
    const ordered=[...pts].sort((a,b)=>layers(a)-layers(b));
    const coincident=new Map(), pairs=[];
    const peaks=ordered.filter(p=>winners.has(p.d));
    for(const [i,p] of peaks.entries()){
      if(coincident.has(p))continue;
      const match=peaks.find((q,j)=>j>i && q.series!==p.series && Math.hypot(p.x-q.x,p.y-q.y)<1);
      if(match){
        coincident.set(p,'outer');coincident.set(match,'inner');
        pairs.push([p.d,match.d]);
      }
    }
    for(const p of ordered){
      const r=p.d,w=winners.has(r), hot=p.series===selected, tint=color(r);
      const g=el('g',{class:'decision-point',role:'button',tabindex:0,
        'aria-label':(r.full_name||r.name)+' '+r.effort+', '+chars[r.route]+', '+cents(r.c)+', AA '+r.score.toFixed(2),
        'data-id':r.id,'data-winner':w,'data-cost':r.c,'data-score':r.score});
      action(g,r);
      const muted=(cloud&&!w&&!hot)||(selected&&!hot&&!w);
      const pair=coincident.get(p);
      const radius=pair==='outer'?8.5:pair==='inner'?4:hot?6:w?5.7:muted?2.4:4.5;
      p.gap=radius+1.6;
      el('circle',{cx:p.x,cy:p.y,r:pair==='inner'?radius:radius+3,fill:'transparent'},null,g);
      marker(g,r,p.x,p.y,radius,{fill:w?tint:muted?faint:white,stroke:w?white:tint,
        'stroke-width':muted?0:2,opacity:muted?.45:publicPage&&selected&&!hot?.5:1});
      el('title',{},g.getAttribute('aria-label'),g);
    }
    if(!rows.length){
      pricing.point=null;context();info.textContent='No matching prices at this tier. The steps show all labs.';
      window.chartDiagnostics={mode,points:0,labels:0,frontier:globalLine.map(r=>r.id),...archive};
      return true;
    }
    const labels=selected?[]:(mode==='steps'?[...new Set([...pathPoints].reverse().map(family))]:[...new Set([family(visibleLine.at(-1)),...main])]);
    if(mode==='hybrid'||mode==='curves'){
      // Prioritize labels for models that contribute several steps.
      const weight=k=>Math.max(1,winningCounts.get(k)||0);
      labels.sort((a,b)=>weight(b)-weight(a));
      if(publicPage&&!selected){
        // Label a representative of each visible lab before additional siblings.
        const reps=new Map();
        for(const k of labels){
          const lab=groups.get(k)[0].lab;
          if(!reps.has(lab))reps.set(lab,k);
        }
        labels.splice(0,labels.length,...new Set([...reps.values(),...labels]));
      }
    }
    const items=labels.slice(0,phone?5:7).map(k=>{
      let anchors=pts.filter(p=>p.series===k).sort((a,b)=>a.d.score-b.d.score);
      if(!phone && anchors.length>1 && k.includes('opus'))anchors=anchors.slice(-1);
      return {kind:'series',series:k,anchors:anchors.map(p=>({...p,
        labelName:name(p.d),labelDetail:p.d.effort+' · '+cents(p.d.c)}))};
    }).filter(item=>item.anchors.length);
    let out;
    if(selected){
      out=annotate(selected,pts,segs,W,H,{left:L+1,right:W-3,top:26,bottom:B-2},
        r=>r?activate(r):focus(null));
    }else do{
      out=layoutLabels(items,W,H,pts,segs,{left:L+1,right:W-3,top:24,bottom:B-3});
      if(!out.metrics.labelOverlaps&&!out.metrics.leaderCrossings&&!out.metrics.leaderLabelCrossings&&out.placed.every(Boolean))break;
      items.pop();
    }while(items.length);
    const placed=(selected||items.length)?out.placed.filter(Boolean):[];
    // Avoid interrupting a line with another model's label. Model selectors
    // remain available below the chart when an overview label cannot fit.
    const shown=selected?placed:placed.filter(item=>!item.boxForeignHit);
    if(!shown.length&&placed.length)shown.push(placed[0]);
    if(!selected)for(const {pt,r,leader} of shown){
      const c=color(pt.d),g=el('g',{class:'decision-label'});
      action(g,pt.d);
      el('path',{d:'M'+leader.x1+' '+leader.y1+'L'+leader.x2+' '+leader.y2,stroke:c,'stroke-width':1.4,fill:'none'},null,g);
      el('rect',{x:r.x,y:r.y,width:r.w,height:r.h,rx:3,fill:paper,'fill-opacity':.96},null,g);
      el('text',{x:r.x+4,y:r.y+11,'font-size':12,'font-weight':650,fill:c},pt.labelName,g);
      el('text',{x:r.x+4,y:r.y+24,'font-size':11.5,'font-weight':500,fill:ink},pt.labelDetail,g);
    }
    if(publicPage)main.sort((a,b)=>{
      const first=groups.get(a)[0], second=groups.get(b)[0];
      return labIds.indexOf(first.lab)-labIds.indexOf(second.lab) ||
        marks.indexOf(shapes.get(first.family))-marks.indexOf(shapes.get(second.family));
    });
    let section=rail, previousLab;
    for(const k of main){
      const r=groups.get(k)[0];
      if(publicPage && r.lab!==previousLab){
        previousLab=r.lab;
        section=document.createElement('div');
        section.className='model-group';rail.append(section);
        const lab=document.createElement('strong');lab.textContent=names[r.lab]||r.lab;
        lab.style.color=color(r);section.append(lab);
      }
      const duplicate=main.some(other=>other!==k && groups.get(other)[0].family===r.family);
      const b=btn(section,duplicate?name(r)+' · '+chars[r.route]:name(r),selected===k,()=>{chosen=null;focus(k)});
      const icon=el('svg',{viewBox:'-7 -7 14 14',width:14,height:14,'aria-hidden':'true'},null,b);
      marker(icon,r,0,0,5,{fill:color(r)});b.prepend(icon);
      b.title=(names[r.lab]||r.lab)+' · '+name(r)+' · '+chars[r.route];
      b.style.setProperty('--series',color(r));b.dataset.series=k;
    }
    const defaultPoint=groups.get(selected)?.find(p=>p.id===chosen) ||
      (selected?peak(groups.get(selected).filter(p=>!p.inspectionOnly)):visibleLine.at(-1));
    inspect(defaultPoint);
    pricing.point=defaultPoint;
    if(!selected){
      const legend=document.createElement('div');
      legend.className='plot-key';
      const entry=(type,label)=>{
        const span=document.createElement('span');
        span.className=type;span.textContent=label;legend.append(span);return span;
      };
      if(step)entry('front-key',publicPage?'All-lab frontier':'Frontier');
      if(svg.querySelector('.effort-line'))entry('effort-key','Model curve');
      entry('winner-key','On frontier');
      if(pairs.length){
        const [outer,inner]=pairs[0];
        const mark=entry('pair-key',pairs.length===1?'Overlap · '+name(outer)+' + '+name(inner):'Overlapping models');
        mark.dataset.shape=shapes.get(outer.family);
        mark.style.setProperty('--outer',color(outer));
        mark.style.setProperty('--inner',color(inner));
        mark.title=pairs.map(pair=>pair.map(r=>name(r)+' '+r.effort).join(' + ')).join(' / ');
      }
      if(rows.some(r=>!winners.has(r)))entry('other-key','Other effort');
      key.append(legend);
    }
    if(personal)key.title='Enabled Codex, Claude and Google routes excluding restricted models. Original includes all reference routes.';
    context();
    $('gaps').textContent=unknown.length?'Price unavailable for '+unknown.join(', ')+'. See Original for unpriced scores.':'Only measured scores with positive cost estimates enter the frontier.';
    window.chartDiagnostics={...out.metrics,width:W,height:H,mode,labels:shown.length,points:pts.length,markers:pts.length,
      frontier:globalLine.map(r=>r.id),visibleFrontier:line.map(r=>r.id),outOfBounds:shown.filter(p=>p.r.x<0||p.r.y<0||p.r.x+p.r.w>W||p.r.y+p.r.h>H).length,...archive};
    return true;
  }
  return {pricing,paint,cost,read,write,annotate,seriesColor,labColor,register,marker,prepareLabs,includes,get mode(){return mode}};
}
