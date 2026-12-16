// Both renderers use the snapshot's own fees, ratios and effort estimates.
// Keep all reference efforts available for inspection, including those above a personal cap.
function priceOptions(data,state,cost,eligible){
  const est=data.subscription_estimates||{}, plans=[];
  const withPrice=r=>({...r,c:cost(r)});
  function add(provider,key,group,label,fee,multiple,all,contributors=[]){
    all=all.filter(r=>r.c>0 && Number.isFinite(r.c) && Number.isFinite(r.score));

    plans.push({provider,key,group,label,fee,multiple,all,contributors,
      rows:eligible?all.filter(eligible):all,on:state[provider]===key,
      pick:()=>{state[provider]=key}});
  }
  for(const [provider,group] of Object.entries({openai:'OpenAI',anthropic:'Claude',google:'Google'})){
    for(const [key,[fee,multiple,title]] of Object.entries(est[provider+'_plans']||{})){
      add(provider,key,group,title.split(' · ')[0],fee,multiple,(est[provider][key]||[]).map(withPrice));
    }
  }
  for(const [key,fee,label] of [['go',10,'Go'],['plus',40,'Go Plus']]){
    const rows=data.rows.filter(r=>r.route==='opencode-go'&&r.effective>0).map(r=>{
      const pool=key==='go'?r.go_allowance:r.go_plus_allowance;
      return {...r,c:fee*r.go_task_usd/pool,pool_monthly_meter_usd:pool,pool_task_meter_usd:r.go_task_usd};
    });
    add('go',key,'OpenCode',label,fee,null,rows);
  }
  for(const [key,[fee,multiple]] of Object.entries(est.muse_plans||{})){
    add('muse',key,'Muse',key[0].toUpperCase()+key.slice(1),fee,multiple,
      (est.muse[key+'-standard']||[]).map(withPrice),(est.muse[key+'-contributor']||[]).map(withPrice));
  }
  return plans;
}

// One equation above the fold, with the inputs and evidence available on demand.
// https://developers.cloudflare.com/workers/platform/pricing/#examples
// https://www.backblaze.com/cloud-storage/pricing
function priceCalculator(root,draw){
  root.innerHTML=`
    <div class="calc-title"><h2>Price per task</h2><button id="exportCosts" type="button">Download CSV ↓</button></div>
    <p class="calc-intro">Pick a point above to load its plan, or choose a different example here.</p>
    <div class="calc-fields">
      <label>Monthly plan<select id="calcPlan"></select></label>
      <label>Model<select id="calcModel"></select></label>
      <label>Reasoning<select id="calcEffort"></select></label>
      <label id="calcModeLabel" hidden>Muse scenario<select id="calcMode"><option>Standard</option><option>Contributor</option></select></label>
    </div>
    <div class="cost-answer">
      <label>Allowance used <output for="calcUse" id="used"></output>
        <input id="calcUse" type="range" min="1" max="100" value="100" step="1">
      </label>
      <div class="equation" aria-live="polite">
        <span><b id="calcFee"></b>per month</span> ÷
        <span><b id="calcTasks"></b>tasks used</span> ≈
        <span><b id="calcPrice"></b>per task</span>
      </div>
    </div>
    <p id="calcNote"></p>
    <details id="work"><summary>Show the math and sources</summary>
      <dl id="calcSteps"></dl><p id="calcBasis"></p><p id="calcLinks"></p>
    </details>
    <p id="missing" hidden></p>
    <details id="compare"><summary><span><span id="compareTitle"></span><span id="comparisonPreview"></span></span></summary>
      <p>Pick a plan to update the chart. Blue marks the current plans. The last column shows the lowest price that meets your score target.</p>
      <label>Minimum AA score <input id="minScore" type="number" min="0" max="100" step="1"></label>
      <table class="plans"><thead><tr><th>Plan</th><th class="n">USD/mo</th><th>Top score</th><th id="barHead"></th></tr></thead><tbody id="planRows"></tbody></table>
    </details>`;
  const $=id=>root.querySelector('#'+id);
  const plan=$('calcPlan'), model=$('calcModel'), effort=$('calcEffort'), mode=$('calcMode'), use=$('calcUse');
  const num=(n,d=2)=>n.toLocaleString('en-US',{maximumFractionDigits:d});
  const usd=n=>'USD '+num(n,Math.max(2,4-Math.floor(Math.log10(n))));
  const price=n=>n>=1?'USD '+n.toFixed(2):n<.0001?'<0.01¢':num(n*100)+'¢';
  const name=r=>r.full_name||r.name;
  const title=o=>o.group+' '+o.label.replace(/ \(formerly.*$/,'');
  const groups=['none','minimal','low','medium','default','high','xhigh','max','persistent'];
  const top=rows=>[...rows].sort((a,b)=>b.score-a.score||a.c-b.c)[0];
  const source=r=>r.route==='opencode-go'?'https://opencode.ai/docs/go/':r.price_source?.replace(/^(https:\/\/x\.com\/(?:PawelHuryn|AdamHoltererer))\/status\/.+$/,'$1');
  const priors=r=>r.priors_effective>0 && r.c===r.priors_effective;
  const priorLink='https://github.com/adamholter/priors/blob/main/src/data/subscription.ts';
  let options=[],snapshot,signature,threshold;
  const selected=()=>options[plan.selectedIndex];
  const currentRows=()=>mode.selectedIndex?selected().contributors:selected().all;
  const current=()=>currentRows().find(r=>r.id===effort.value);
  const fraction=()=>Number(use.value)/100;
  const planId=o=>o.provider+'/'+o.key;
  function amounts(o,r){
    const pool=r.pool_monthly_meter_usd, unit=r.pool_task_meter_usd;
    // Priors is an independent price ratio. Reusing the meter here would double-count it.
    const hasPool=!priors(r)&&pool>0&&unit>0;
    const tasks=(hasPool?pool/unit:o.fee/r.c)*fraction();
    return {tasks,effective:o.fee/tasks,pool:hasPool?pool:null,unit:hasPool?unit:null};
  }
  function units(o,r){
    if(priors(r))return 'Priors token mix';
    if(!r.pool_monthly_meter_usd)return 'Saved price only';
    if(o.provider==='google')return 'Google meter at the study’s fixed token rates';
    if(o.provider==='go')return 'Go model allowance at Go rates';
    if(o.provider==='muse')return r.plan_scenario.endsWith('contributor')&&r.family==='muse-spark-1-3'?'Spark contributor rates':'Muse standard-equivalent rates';
    return 'API-equivalent value';
  }
  function assumption(o,r){
    if(!priors(r)&&!r.pool_monthly_meter_usd)return 'No meter data. Task count comes from the saved price.';
    if(o.provider==='google'&&snapshot.subscription_estimates.evidence_date==='2026-12-11'){
      if(r.family.startsWith('claude-'))return 'Separate third-party allowance. The estimate scales one Sonnet observation of USD 5 per week by '+o.multiple+'×. Transfer to other models is uncertain.';
      if(r.family.includes('neon'))return 'Each tier was measured separately. Token rates per million are USD 3 for input, USD 0.15 for cached reads and USD 15 for output.';
      if(r.family.includes('hydrogen')||r.family.includes('flash'))return 'The Pro estimate of USD 114 a week sits between observations of USD 105 and USD 123. This tier uses '+o.multiple+'× Pro.';
      if(r.family.includes('argon')&&o.multiple===1)return 'An observed separate Pro allowance of USD 15 a week. Earlier readings were lower.';
      if(r.family.includes('carbon')||r.family.includes('argon'))return 'The Ultra 20× study estimated USD 2,400 a week. This tier uses '+o.multiple+' ÷ 20 of that allowance.';
    }
    if(priors(r))return 'Priors models a cache-heavy mix of 97% reads, 2.5% new input and 0.5% output. Capacity here follows from that price ratio.';
    switch(o.provider){
      case 'openai':return 'This snapshot models '+o.multiple+'× Plus capacity. The USD 100 tier supplies the mixed-model calibration. Tier ratios and workload transfers are estimates.';
      case 'anthropic':return o.multiple+'× Pro weekly capacity in this snapshot. '+(r.family.includes('fable')?'Fable uses a separate, smaller weekly limit. ':r.priors_effective?'The meter sample is mostly Opus coding sessions. ':'The estimate uses a shared Claude meter. ')+'Session limits can cut usable capacity.';
      case 'go':return 'Go assigns a monthly allowance by model. Task usage uses Go token rates. Cache use and peak pricing can change it.';
      case 'muse':return 'Spark High on the USD 15 plan supplies the starting value. The tier ratio is relative to its 5× allowance. '+(r.family!=='muse-spark-1-3'?'Applying that experiment to this model is speculative. ':'')+(r.price_proxy?'Wonder Full uses the Wonder Max price scaled by output tokens. ':'')+(r.plan_scenario.endsWith('contributor')?'Contributor pricing applies only here.':'The chart uses standard pricing.');
      default:return r.cost_basis||'Estimated from a model-specific allowance.';
    }
  }
  function explain(o,r,{tasks,effective,pool,unit}){
    const steps=$('calcSteps'),links=$('calcLinks');
    steps.replaceChildren();links.replaceChildren();
    function step(label,text){
      const dt=document.createElement('dt'),dd=document.createElement('dd');
      dt.textContent=label;dd.textContent=text;steps.append(dt,dd);
    }
    function link(label,url){
      if(!/^https:\/\//.test(url))return;
      const a=document.createElement('a');a.href=url;a.textContent=label;
      a.target='_blank';a.rel='noopener noreferrer';links.append(a);
    }
    const per=use.value+'%', ratio=o.multiple;
    const scale=r.resetFactor||1;
    if(snapshot.resetScenario){
      step('Reset estimate',r.resetFactor
        ? price(r.c*scale)+' per task before resets. Capacity × '+scale.toFixed(3)+' over 30 days through '+snapshot.resetScenario.stamp+'.'
        : 'No comparable grants for this plan and model. The base cost stays the same.');
    }
    if(priors(r)){
      const rate=r.c*scale/r.api*.419;
      step('Cost at full use',usd(r.api)+' per AA task × '+usd(rate)+' ÷ USD 0.419 per million tokens'+(scale===1?'':' ÷ '+scale.toFixed(3))+' = '+usd(r.c));
      step('Tasks used',usd(o.fee)+' ÷ '+usd(r.c)+' × '+per+' ≈ '+num(tasks));
      link('Priors token mix',priorLink);
    }else if(pool){
      step('Measurement basis',units(o,r));
      if(o.provider==='go')step('Monthly allowance',usd(pool)+' at Go rates');
      else if(o.provider==='muse'){
        const factor=pool/(15*ratio/5);
        step('Monthly allowance','USD 15 × '+ratio+' ÷ 5 × '+num(factor)+' = '+usd(pool)+' at '+(factor<6?'contributor':'standard')+' rates');
      }else{
        const week=pool/scale*12/52, base={openai:'pro5',anthropic:'max20'}[o.provider];
        if(base && base!==o.key){
          const anchor=options.find(p=>p.provider===o.provider&&p.key===base);
          if(anchor)step('Weekly estimate',usd(week*anchor.multiple/ratio)+' on '+title(anchor)+' × '+ratio+' ÷ '+anchor.multiple+' ≈ '+usd(week));
        }
        step('Monthly allowance',usd(week)+' per week × 52 ÷ 12'+(scale===1?'':' × '+scale.toFixed(3))+' ≈ '+usd(pool));
      }
      step('Usage per task',usd(unit)+' · AA '+num(r.score));
      step('Tasks used',usd(pool)+' ÷ '+usd(unit)+' × '+per+' ≈ '+num(tasks));
    }else step('Tasks used',usd(o.fee)+' ÷ '+usd(r.c)+' × '+per+' ≈ '+num(tasks)+' (archived price only)');
    step('Effective cost',usd(o.fee)+' ÷ '+num(tasks)+' ≈ '+usd(effective)+' per task');
    if(!priors(r)&&r.cost_high>r.cost_low&&o.provider!=='go')step('Sensitivity',price(r.cost_low/fraction())+' to '+price(r.cost_high/fraction())+' per task under alternate assumptions');
    $('calcBasis').textContent=assumption(o,r)+' '+'One task is the average workload in the Artificial Analysis benchmark. Intermediate values are rounded.';
    link('Benchmark',r.source||'https://artificialanalysis.ai/');
    link(o.provider==='google'||o.provider==='muse'?'Allowance evidence':'Plan terms',source(r));
    if(r.priors_effective&&!priors(r))link('Independent estimate','https://wokey.ai/claude-max-limits');
  }
  function calculate(){
    const o=selected(),r=current(),a=amounts(o,r);
    $('used').textContent=use.value+'%';
    use.setAttribute('aria-valuetext',use.value+' percent');
    $('calcFee').textContent=usd(o.fee);
    $('calcTasks').textContent=num(a.tasks,a.tasks>=100?0:2);
    $('calcPrice').textContent=price(a.effective);
    $('calcNote').textContent=(snapshot.resetScenario?(r.resetFactor?'With resets · '+r.resetFactor.toFixed(2)+'× capacity. ':'No matching reset data. '):'')+(priors(r)?'Priors mix. ':r.priors_effective?'Opus meter. ':o.provider==='muse'?'Muse scenario. ':'')+
      (fraction()===1?'The chart uses 100% of the allowance. Change usage here to see your own cost.':'The monthly fee stays fixed. The chart and plan comparison still use 100%.');
    explain(o,r,a);
  }
  function choose(reference){
    const o=selected();
    $('calcModeLabel').hidden=!o.contributors.length;
    if(!o.contributors.length)mode.selectedIndex=0;
    const rows=currentRows(),fallback=top(rows.filter(r=>o.rows.some(t=>t.id===r.id)))||top(rows);
    const family=rows.some(r=>r.family===reference?.family)?reference.family:fallback.family;
    model.replaceChildren();
    for(const [id,label] of new Map(rows.map(r=>[r.family,name(r)])))model.add(new Option(label,id));
    model.value=family;
    const levels=rows.filter(r=>r.family===family).sort((a,b)=>groups.indexOf(a.effort)-groups.indexOf(b.effort));
    effort.replaceChildren();
    for(const r of levels)effort.add(new Option(r.effort,r.id));
    effort.value=(levels.find(r=>r.effort===reference?.effort)||levels.find(r=>r.effort==='high')||top(levels)).id;
    calculate();
  }
  function follow(r){
    const match=options.find(o=>o.on&&o.all.some(p=>p.route===r.route&&p.id===r.id));
    if(!match)return false;
    plan.value=planId(match);mode.selectedIndex=0;choose(r);
    return true;
  }
  function compare(){
    const bar=Number($('minScore').value),body=$('planRows');
    $('barHead').textContent='Lowest cost at AA ≥ '+bar;
    body.replaceChildren();
    let group, best;
    for(const o of options){
      if(group!==o.group){
        group=o.group;
        const heading=body.insertRow();heading.className='grp';
        const td=heading.insertCell();td.colSpan=4;
        td.textContent=group+(o.provider==='muse'?' · standard scenario':'');
      }
      const tr=body.insertRow();tr.className='pick'+(o.on?' on':'');
      const label=tr.insertCell(),button=document.createElement('button');
      button.type='button';button.textContent=o.label;
      button.setAttribute('aria-pressed',String(o.on));label.append(button);
      tr.onclick=()=>{
        o.pick();draw();
        plan.value=planId(o);mode.selectedIndex=0;choose(top(selected().rows)||top(selected().all));
        $('planRows').querySelectorAll('button')[plan.selectedIndex]?.focus({preventScroll:true});
      };

      const fee=tr.insertCell();fee.className='n';fee.textContent=usd(o.fee);
      const high=top(o.rows);
      const low=o.rows.filter(r=>r.score>=bar).sort((a,b)=>a.c-b.c||b.score-a.score)[0];
      if(low && (!best || low.c<best.row.c))best={plan:o,row:low};
      for(const [r,ceiling] of [[high,true],[low,false]]){
        const cell=tr.insertCell();
        if(!r){cell.textContent='—';continue}
        cell.textContent=ceiling?'AA '+num(r.score,1)+' · '+price(r.c):price(r.c)+' / task';
        const sub=document.createElement('span');sub.className='sub';
        sub.textContent=r.name+' · '+r.effort+(ceiling?'':' · ≈'+num(o.fee/r.c,0)+'/mo');cell.append(sub);
      }
    }
    $('comparisonPreview').textContent=best
      ? 'Lowest cost at AA ≥ '+bar+' with full use · '+price(best.row.c)+'/task on '+title(best.plan)+' ('+usd(best.plan.fee)+'/mo)'
      : 'No plan reaches AA '+bar+' for the selected labs.';
  }
  function update(plans,data,active,includes){
    const filtered=plans.some(o=>o.all.some(r=>!includes(r)));
    if(filtered)plans=plans.filter(o=>o.all.some(includes)).map(o=>({...o,
      all:o.all.filter(includes),rows:o.rows.filter(includes),contributors:o.contributors.filter(includes)}));
    $('exportCosts').title=filtered?'Download prices for the selected labs':'Download all prices';
    const missing=plans.filter(o=>!o.all.length);
    $('missing').hidden=!missing.length;
    $('missing').textContent=missing.length?'No comparable price for '+missing.map(o=>title(o)+' ('+usd(o.fee)+'/month)').join(', ')+'.':'';
    const switching=data!==snapshot && snapshot?.checked_at===data.checked_at &&
      data.resetScenario?.basis!==snapshot?.resetScenario?.basis;
    const preserve=switching&&selected()?{plan:plan.value,row:current()}:null;
    options=plans.filter(o=>o.all.length);
    for(const child of root.children)if(child!==$('missing'))child.hidden=!options.length;
    if(!options.length){signature=null;return}
    const point=api.point||top(options.filter(o=>o.on).flatMap(o=>o.rows).filter(r=>r.family+'#'+r.route===active));
    const key=JSON.stringify([options.filter(o=>o.on).map(planId),active,point?.id,point?.c,options.map(o=>[planId(o),o.rows.length,...new Set(o.all.map(r=>r.lab))])]);
    if(data===snapshot&&signature===key)return;
    signature=key;
    const changed=snapshot!==data;
    snapshot=data;
    if(changed&&!switching){
      threshold=Math.floor((Math.max(...options.flatMap(o=>o.rows.map(r=>r.score)))-10)/5)*5;
      $('minScore').value=threshold;
    }
    plan.replaceChildren();
    for(const o of options)plan.add(new Option(title(o)+' · '+usd(o.fee),planId(o)));
    if(preserve && options.some(o=>planId(o)===preserve.plan)){
      plan.value=preserve.plan;choose(preserve.row);
    }else if(!point||!follow(point)){
      plan.selectedIndex=Math.max(0,options.findIndex(o=>o.on));mode.selectedIndex=0;choose(top(selected().rows));
    }
    $('compareTitle').textContent=(filtered?'Compare ':'Compare all ')+options.length+(options.length===1?' plan':' plans');
    compare();
  }
  function download(){
    const rows=[['benchmark','evidence_date','provider','plan','scenario','monthly_fee_usd','model','effort','aa_score','meter_basis','monthly_meter_usd','task_meter_usd','use_percent','tasks_used','effective_usd_per_task','assumptions','source','benchmark_source','reset_basis','reset_as_of','capacity_multiplier','base_usd_per_task']];
    for(const o of options)for(const r of [...o.all,...o.contributors]){
      const a=amounts(o,r);
      rows.push([snapshot.benchmark,snapshot.subscription_estimates.evidence_date,o.group,o.label,
        priors(r)?'Priors':o.provider==='go'?o.key:r.plan_scenario||o.key,o.fee,name(r),r.effort,r.score,units(o,r),a.pool,a.unit,use.value,a.tasks,
        a.effective,assumption(o,r),priors(r)?priorLink:source(r),r.source,
        snapshot.resetScenario?.basis||'base',snapshot.resetScenario?.stamp||'',r.resetFactor||1,a.effective*(r.resetFactor||1)]);
    }
    const quote=v=>'"'+String(v??'').replace(/^[=+@-]/,"'$&").replaceAll('"','""')+'"';
    const csv=rows.map(row=>row.map(quote).join(',')).join('\r\n');
    const a=document.createElement('a');
    a.href=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8'}));
    a.download='plan-prices-'+use.value+'pct.csv';a.click();
    setTimeout(()=>URL.revokeObjectURL(a.href),1000);
  }
  const reference=()=>({family:model.value,effort:effort.selectedOptions[0]?.text});
  plan.onchange=()=>{mode.selectedIndex=0;choose(reference())};
  model.onchange=mode.onchange=()=>choose(reference());
  effort.onchange=calculate;use.oninput=calculate;
  $('minScore').onchange=()=>{if(!$('minScore').value||!$('minScore').validity.valid)$('minScore').value=threshold;compare()};
  $('exportCosts').onclick=download;
  const api={update,point:null,follow(r){api.point=r;follow(r)},reveal(r){
    if(!follow(r))return;
    $('work').open=true;plan.focus({preventScroll:true});root.scrollIntoView({block:'start'});
  }};
  return api;
}
