(() => {
  const svg = document.querySelector('#plot');
  const ns = 'http://www.w3.org/2000/svg';
  const order = ['none', 'minimal', 'low', 'medium', 'default', 'high', 'xhigh', 'max', 'persistent'];
  const hueTable = [0, 180, 60, 240, 120, 300, 30, 210, 90, 270, 150, 330, 15, 195, 75, 255, 135, 315, 45, 225, 105, 285, 165, 345];
  const lightShift = [0, 0.05, -0.04];

  const PRESETS = [
    { id: '200', label: 'USD 200', set: { openai: 'pro20', anthropic: 'max20', google: 'ultra20', go: 'plus', muse: 'maximum' } },
    { id: '100', label: 'USD 100', set: { openai: 'pro5', anthropic: 'max5', google: 'ultra5', go: 'plus', muse: 'power' } },
    { id: '20', label: 'USD 20', set: { openai: 'plus', anthropic: 'pro', google: 'pro', go: 'go', muse: 'high' } },
  ];

  let indexData = null;
  let data = null;
  let activeSnapshotId = null;
  let active = null;
  let core = [];
  let routeRefs = {};
  let publicPlanModels = new Set();
  let stablePalette = new Map();
  let drawnWidth = 0;
  const lens = frontierLens(svg,()=>draw(),new URLSearchParams(location.search));
  const fitCache = new Map();
  const snapshotCache = new Map();

  const state = {
    openai: 'pro20',
    anthropic: 'max20',
    google: 'ultra20',
    muse: 'maximum',
    museMode: 'standard',
    go: 'plus',
    util: 1,
  };

  const round = n => n.toFixed(1);
  const usd = n => (n < 0.01 ? n.toFixed(4) : n.toFixed(3));
  const routeName = r => (
    r === 'codex' ? 'Codex' :
    r === 'claudeAgent' ? 'Claude' :
    r === 'opencode-go' ? 'Go' :
    r === 'antigravity' ? 'Google est.' :
    r === 'muse-code' ? 'Muse est.' :
    'price unknown'
  );
  const seriesKey = d => d.family + '#' + d.route;
  const color = d => stablePalette.get(seriesKey(d)) || 'var(--foreground)';
  const isCore = r => core.includes(r.family) && (!routeRefs[r.family] || routeRefs[r.family].includes(r.route));

  function el(tag, attrs = {}, text, parent = svg) {
    const e = document.createElementNS(ns, tag);
    for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
    if (text !== undefined) e.textContent = text;
    parent.appendChild(e);
    return e;
  }

  function showStatus(msg) {
    const box = document.querySelector('#statusMsg');
    if (!box) return;
    if (!msg) {
      box.hidden = true;
      box.textContent = '';
      return;
    }
    box.hidden = false;
    box.textContent = msg;
  }

  function rebuildPalette() {
    const peak = new Map();
    const add = r => {
      const k = seriesKey(r);
      peak.set(k, Math.max(peak.get(k) || -1, r.score || 0));
    };
    (data.rows || []).filter(r => r.effective > 0).forEach(add);
    Object.values(data.subscription_estimates?.openai || {}).flat().forEach(add);
    Object.values(data.subscription_estimates?.anthropic || {}).flat().forEach(add);
    Object.values(data.subscription_estimates?.google || {}).flat().forEach(add);
    Object.values(data.subscription_estimates?.muse || {}).flat().forEach(add);
    (data.rows || []).filter(r => !(r.effective > 0)).forEach(r => {
      const k = r.family + '#unpriced';
      peak.set(k, Math.max(peak.get(k) || -1, r.score || 0));
    });
    const keys = [...peak.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([k]) => k);
    stablePalette = new Map();
    keys.forEach((k, i) => {
      const h = hueTable[i % hueTable.length] + Math.floor(i / hueTable.length) * 13;
      const dl = lightShift[i % lightShift.length];
      stablePalette.set(k, `oklch(from color-mix(in oklab,var(--chart-1) 78%,var(--foreground)) calc(l + ${dl}) c calc(h + ${h}))`);
    });
  }

  function currentPresetId() {
    const found = PRESETS.find(p => Object.entries(p.set).every(([k, v]) => state[k] === v));
    return found ? found.id : null;
  }

  function syncUrl(pushHistory = false) {
    if (!indexData || !activeSnapshotId) return;
    const params = new URLSearchParams();
    if (activeSnapshotId !== indexData.latest) params.set('snapshot', activeSnapshotId);
    const presetId = currentPresetId();
    if (presetId) {
      if (presetId !== '200') params.set('preset', presetId);
    } else {
      params.set('openai', state.openai);
      params.set('anthropic', state.anthropic);
      params.set('google', state.google);
      params.set('go', state.go);
      params.set('muse', state.muse);
    }
    if (active) params.set('focus', active);
    lens.write(params);
    const qs = params.toString();
    const url = location.pathname + (qs ? '?' + qs : '') + location.hash;
    if (url === location.pathname + location.search + location.hash) return;
    try {
      if (pushHistory) history.pushState({ snapshot: activeSnapshotId }, '', url);
      else history.replaceState({ snapshot: activeSnapshotId }, '', url);
    } catch (_) {
      // file:// preview contexts disallow pushState/replaceState across origins.
    }
  }

  function readQueryIntoState() {
    const params = new URLSearchParams(location.search);
    lens.read(params);
    const presetParam = params.get('preset');
    const presetObj = PRESETS.find(p => p.id === presetParam) || PRESETS[0];
    Object.assign(state, presetObj.set);
    const est = data?.subscription_estimates || {};
    const valid = {
      openai: Object.keys(est.openai_plans || {}),
      anthropic: Object.keys(est.anthropic_plans || {}),
      google: Object.keys(est.google_plans || {}),
      go: ['go', 'plus'],
      muse: Object.keys(est.muse_plans || {}),
    };
    for (const [k, allowed] of Object.entries(valid)) {
      const v = params.get(k);
      if (v && allowed.includes(v)) state[k] = v;
    }
    const focusParam = params.get('focus');
    active = focusParam || null;
  }

  function priced() {
    const util = +state.util;
    const estimates = data.subscription_estimates || {};
    const hasOpenAI = Boolean(estimates.openai?.[state.openai]?.length);
    const hasAnthropic = Boolean(estimates.anthropic?.[state.anthropic]?.length);
    const rows = data.rows
      .filter(r => r.effective > 0 && !(hasOpenAI && r.route === 'codex') && !(hasAnthropic && r.route === 'claudeAgent'))
      .map(r => ({
        ...r,
        c: r.route === 'opencode-go' ? r.go_task_usd * (state.go === 'plus' ? 40 / r.go_plus_allowance : 10 / r.go_allowance) / util : r.effective,
        cLow: r.cost_low,
        cHigh: r.cost_high,
        reference: r.standard,
      }));
    const selected = [
      ...(hasOpenAI ? estimates.openai[state.openai] : []),
      ...(hasAnthropic ? estimates.anthropic[state.anthropic] : []),
      ...(estimates.google?.[state.google] || []),
      ...(estimates.muse?.[state.muse + '-' + state.museMode] || []),
    ];
    rows.push(...selected.map(r => ({
      ...r,
      c: lens.cost(r) / util,
      cLow: r.cost_low / util,
      cHigh: r.cost_high / util,
      reference: r.standard,
    })));
    return rows;
  }

  function capacityText(r) {
    if (!(r.c > 0)) return '';
    const feeVal = r.plan_fee_monthly_usd || (r.route === 'opencode-go' ? (state.go === 'plus' ? 40 : 10) : 0);
    if (r.priors_effective && lens.cost(r) === r.priors_effective)
      return ' · Priors mix ≈' + (feeVal / r.c).toFixed(1) + ' tasks/month for this effort alone';
    const pool = r.pool_monthly_meter_usd || (r.route === 'opencode-go' ? (state.go === 'plus' ? r.go_plus_allowance : r.go_allowance) : 0);
    return feeVal > 0
      ? ' · capacity ≈' + (feeVal / r.c).toFixed(1) + ' tasks/month for this effort alone' +
        (pool > 0 ? ' · full pool USD ' + pool.toFixed(2) + '/month (' + (r.pool_tariff_basis || 'API-equivalent') + ')' : '') +
        ' · shared pool; not additive; 5-hour caps may bind'
      : '';
  }

  function frontier(rows) {
    return rows.filter(r => !rows.some(s => s.c <= r.c && s.score >= r.score && (s.c < r.c || s.score > r.score))).sort((a, b) => a.c - b.c);
  }

  function best(rows) {
    return rows.sort((a, b) => b.score - a.score || a.c - b.c)[0];
  }

  function dedup(rows) {
    return [...new Map(rows.filter(Boolean).map(r => [r.id, r])).values()];
  }

  function nearFamilies(all) {
    const line = frontier(all);
    return new Set(all.filter(r => line.some(s => s.family === r.family) || r.score >= Math.max(...all.filter(s => s.c <= r.c).map(s => s.score)) - 5).map(r => r.family));
  }

  function peerFamilies(key) {
    if (!key) return new Set();
    const selected = data.families.find(f => f.id === key.split('#')[0]);
    if (!selected) return new Set();
    const same = data.families.filter(f => f.lab === selected.lab && f.product === selected.product && f.generation != null);
    const numeric = same.map(f => +f.generation).filter(Number.isFinite);
    const latest = numeric.length ? String(Math.max(...numeric)) : 'current';
    return new Set([selected.id, ...same.filter(f => f.generation === selected.generation || f.generation === latest).map(f => f.id)]);
  }

  function keepUnpricedFamily(family, famRows, top, bar, peers) {
    if (peers.has(family)) return 'peer';
    const peak = Math.max(...famRows.map(r => r.score));
    if (peak >= top - 5) return 'frontier-contender';
    if (publicPlanModels.has(family) && peak >= bar) return 'major-plan-above-bar';
    return null;
  }

  function pickSet() {
    const all = priced();
    const families = nearFamilies(all);
    const peers = peerFamilies(active);
    const references = core.map(f => best(all.filter(r => r.family === f && isCore(r)))).filter(Boolean);
    const line = frontier(all);
    const top = Math.max(...all.map(r => r.score));
    const bar = Math.floor((top - 10) / 5) * 5;
    const pricedRows = dedup([...all.filter(r => families.has(r.family) || isCore(r) || peers.has(r.family) || /^(gemini|muse)-/.test(r.family)), ...references]);
    const unpricedByFam = new Map();
    for (const r of data.rows) {
      if (r.effective || all.some(p => p.family === r.family && p.effort === r.effort)) continue;
      if (!unpricedByFam.has(r.family)) unpricedByFam.set(r.family, []);
      unpricedByFam.get(r.family).push(r);
    }
    const keptUnpriced = [];
    const droppedUnpriced = [];
    for (const [fam, frows] of unpricedByFam) {
      const reason = keepUnpricedFamily(fam, frows, top, bar, peers);
      if (reason) keptUnpriced.push({ fam, reason, rows: frows });
      else droppedUnpriced.push(fam);
    }
    const unknown = dedup(keptUnpriced.flatMap(x => x.rows).map(r => ({ ...r, id: r.id + '#unknown', route: 'unpriced', c: null, reference: r.standard })));
    return { rows: [...pricedRows, ...unknown], line, spots: line.slice(-2), top, bar, keptUnpriced, droppedUnpriced };
  }

  function applyFocus() {
    const models = [...svg.querySelectorAll('.model')];
    if (active && !models.some(e => e.dataset.series === active)) {
      const replacement = models.find(e => e.dataset.series.split('#')[0] === active.split('#')[0]);
      active = replacement ? replacement.dataset.series : null;
    }
    const peers = peerFamilies(active);
    svg.querySelectorAll('[data-series]').forEach(e => {
      e.classList.toggle('dimmed', Boolean(active) && e.dataset.series !== active);
      e.classList.toggle('selected', e.dataset.series === active);
    });
    const selected = data.families.find(f => f.id === active?.split('#')[0]);
    const gaps = data.families.filter(f => peers.has(f.id) && !data.rows.some(r => r.family === f.id));
    const capacityPoint = best(priced().filter(r => seriesKey(r) === active));
    document.querySelector('#selection').textContent = selected
      ? `${selected.lab} · ${selected.product} generation ${selected.generation ?? 'unknown'} + latest · ${peers.size} model families. Highlight: ${selected.full_name || selected.name} · ${routeName(active.split('#')[1])}. ${capacityPoint ? capacityPoint.effort + ' point' + capacityText(capacityPoint) + '. ' : ''}${gaps.length ? 'No comparable score: ' + gaps.map(f => f.full_name || f.name).join(', ') + '. ' : ''}Tap the selected curve again or the background to reset.`
      : '';
    planTable();
    syncUrl(false);
  }

  function focusSeries(key, keep = false) {
    active = active === key && !keep ? null : key;
    draw();
  }

  function draw(growth, detail) {
    if (!data) return;
    const options=priced();
    if(active && lens.mode!=='classic' && !options.some(r=>seriesKey(r)===active))active=null;
    if(lens.paint({all:options,frontier,order,active,focus:focusSeries,personal:false,archive:{snapshot:activeSnapshotId,preset:currentPresetId()},
      unknown:pickSet().keptUnpriced.map(k=>k.rows[0].full_name||k.fam),
      context:()=>{document.querySelector('#selection').textContent='';planTable();syncUrl(false);}}))return;

    const set = pickSet();
    const W = Math.round(svg.clientWidth) || 720;
    const fitKey = activeSnapshotId + ':' + W + ':' + new Set(set.rows.map(seriesKey)).size + ':' + (active || '');
    if (typeof growth !== 'number') [growth, detail] = fitCache.get(fitKey) || [0, 1];
    const maxGrowth = W < 360 ? 8 : 5;
    growth = Math.max(0, Math.min(maxGrowth, Math.round(growth) || 0));
    detail = [0, 1, 2].includes(detail) ? detail : 1;
    if (W < 500) detail = Math.min(detail, 1);
    const H = Math.ceil((W < 500 ? 720 : 600) * (1 + growth * (W < 500 ? 0.2 : 0.15)));
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    svg.style.height = H + 'px';
    svg.replaceChildren();

    const unknownKeys = [...new Set(set.rows.filter(r => !(r.c > 0)).map(seriesKey))].sort();
    const hasUnknown = unknownKeys.length > 0;
    const laneW = hasUnknown ? (W < 500 ? 84 : 96) : 0;
    const plotRight = W - 14 - laneW;
    const costed = set.rows.filter(r => r.c > 0);
    const xmin = Math.min(...costed.map(r => r.cLow || r.c)) * 0.62;
    const xmax = Math.max(...costed.map(r => r.cHigh || r.c)) * 1.65;
    const ymin = Math.max(0, Math.floor((Math.min(...set.rows.map(r => r.score)) - 5) / 5) * 5);
    const ymax = Math.ceil((Math.max(...set.rows.map(r => r.score)) + 5) / 5) * 5;
    const x = c => 46 + (plotRight - 56) * (Math.log(c) - Math.log(xmin)) / (Math.log(xmax) - Math.log(xmin));
    const y = q => H - 62 - (q - ymin) * (H - 110) / (ymax - ymin);

    for (let q = Math.ceil(ymin / 10) * 10; q <= ymax; q += 10) {
      el('path', { d: `M43 ${y(q)}H${W - 10}`, stroke: 'var(--border)', 'stroke-width': 0.7 });
      el('text', { x: 33, y: y(q) + 4, 'text-anchor': 'end', fill: 'var(--muted-foreground)', 'font-size': 11 }, String(q));
    }
    let ticks = [0.001, 0.003, 0.01, 0.03, 0.1, 0.3, 1, 3, 10, 30].filter(c => c >= xmin && c <= xmax);
    if (W < 450 && ticks.length > 5) ticks = ticks.filter((_, i) => i % 2 === 0);
    for (const c of ticks) {
      el('text', { x: x(c), y: H - 37, 'text-anchor': 'middle', fill: 'var(--muted-foreground)', 'font-size': 11 }, String(c));
    }
    el('text', { x: 43, y: 18, fill: 'var(--foreground)', 'font-size': 12 }, 'AA Intelligence Index ↑');
    el('text', { x: (46 + plotRight) / 2, y: H - 12, 'text-anchor': 'middle', fill: 'var(--muted-foreground)', 'font-size': 11 }, W < 500 ? 'Effective USD/task · log ←' : 'Estimated effective USD/task · log · cheaper ←');

    const laneCenter = W - laneW / 2 - 6;
    const pointX = r => (r.c > 0 ? x(r.c) : laneCenter + (unknownKeys.indexOf(seriesKey(r)) - (unknownKeys.length - 1) / 2) * 10);
    if (hasUnknown) {
      el('path', { d: `M${plotRight + 6} 35V${H - 55}`, stroke: 'var(--border)', 'stroke-dasharray': '3 4' });
      el('text', { x: laneCenter, y: 18, 'text-anchor': 'middle', fill: 'var(--muted-foreground)', 'font-size': 10.5 }, 'Cost unmeasured');
      el('text', { x: laneCenter, y: 31, 'text-anchor': 'middle', fill: 'var(--muted-foreground)', 'font-size': 9.5 }, 'frontier/plan ≥ ' + set.bar);
    }

    const groups = new Map();
    for (const r of set.rows) {
      const key = seriesKey(r);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(r);
    }
    const families = [...new Set(set.rows.map(r => r.family))].sort();
    const patterns = ['', '8 3', '2 3', '10 3 2 3'];
    const curveSegs = [];
    for (const [key, rows] of groups) {
      const sorted = rows.filter(r => r.effort !== 'default' || rows.length === 1).sort((a, b) => order.indexOf(a.effort) - order.indexOf(b.effort));
      if (sorted.length < 2) continue;
      const pts = sorted.map(r => ({ x: pointX(r), y: y(r.score) }));
      for (let k = 0; k < pts.length - 1; k++) curveSegs.push({ series: key, x1: pts[k].x, y1: pts[k].y, x2: pts[k + 1].x, y2: pts[k + 1].y });
      const line = el('polyline', {
        class: 'reasoning-line',
        points: pts.map(p => `${p.x},${p.y}`).join(' '),
        fill: 'none',
        stroke: color(sorted[0]),
        'stroke-width': 2.5,
        'stroke-opacity': 0.82,
        'stroke-dasharray': patterns[families.indexOf(sorted[0].family) % patterns.length],
        'stroke-linejoin': 'round',
      });
      line.dataset.series = key;
      line.dataset.ids = JSON.stringify(sorted.map(r => r.id));
      line.addEventListener('click', () => focusSeries(key));
      el('title', {}, sorted[0].name + ' · ' + routeName(sorted[0].route) + ' · ' + sorted.map(r => r.effort).join(' → '), line);
    }

    for (const r of set.rows.filter(r => r.estimated && r.cLow > 0 && r.cHigh > 0)) {
      const key = seriesKey(r);
      const c = color(r);
      const lo = x(r.cLow);
      const hi = x(r.cHigh);
      const yy = y(r.score);
      const w = el('path', { class: 'uncertainty', d: `M${lo} ${yy}H${hi}M${lo} ${yy - 3}V${yy + 3}M${hi} ${yy - 3}V${yy + 3}`, stroke: c, 'stroke-opacity': 0.3, 'stroke-width': 1.1, fill: 'none' });
      w.dataset.series = key;
    }

    el('polyline', {
      class: 'pareto-line',
      points: set.line.map(r => `${pointX(r)},${y(r.score)}`).join(' '),
      fill: 'none',
      stroke: 'var(--foreground)',
      'stroke-opacity': 0.78,
      'stroke-dasharray': '6 4',
      'stroke-width': 1.9,
    });

    const allPts = set.rows.map(d => ({ d, x: pointX(d), y: y(d.score), series: seriesKey(d), id: d.id }));
    const byId = new Map(allPts.map(p => [p.id, p]));
    const labelItems = [];
    for (const [key, rows] of groups) {
      const sorted = [...rows].sort((a, b) => order.indexOf(a.effort) - order.indexOf(b.effort) || a.score - b.score);
      const anchors = sorted.map(d => ({ ...byId.get(d.id), labelName: d.full_name || d.name, labelDetail: d.effort + ' · ' + routeName(d.route) }));
      labelItems.push({ kind: 'series', series: key, anchors });
    }
    const { placed: seriesPlaced, metrics: seriesMetrics } = window.layoutLabels(labelItems, W, H, allPts, curveSegs, { left: 44, right: W - 6, top: 34, bottom: H - 56 });
    const chosenAnchorBySeries = new Map();
    const placedById = new Map();
    seriesPlaced.forEach((choice, i) => {
      if (choice) {
        chosenAnchorBySeries.set(labelItems[i].series, choice.pt.d.id);
        placedById.set(choice.pt.d.id, { ...choice, anchor: true });
      }
    });

    const extraItems = [];
    for (const p of allPts) {
      if (chosenAnchorBySeries.get(p.series) === p.id) continue;
      if (detail === 2 || (detail === 1 && p.series === active)) extraItems.push({ kind: 'effort', series: p.series, anchors: [{ ...p, labelName: p.d.effort, labelDetail: '' }] });
    }
    let finalPlaced = seriesPlaced;
    let metrics = seriesMetrics;
    if (extraItems.length) {
      const combined = [...labelItems.map((it, i) => (seriesPlaced[i] ? { ...it, anchors: [seriesPlaced[i].pt] } : it)), ...extraItems];
      const res = window.layoutLabels(combined, W, H, allPts, curveSegs, { left: 44, right: W - 6, top: 34, bottom: H - 56 });
      finalPlaced = res.placed;
      metrics = res.metrics;
      placedById.clear();
      res.placed.forEach((choice, i) => {
        if (choice) placedById.set(choice.pt.d.id, { ...choice, anchor: i < labelItems.length });
      });
    }

    const spots = new Set(set.spots.map(r => r.id));
    for (const p of allPts) {
      const pl = placedById.get(p.id);
      if (!pl || pl.dist <= 9) continue;
      const c = color(p.d);
      const key = p.series;
      const dPath = `M${pl.leader.x1.toFixed(1)} ${pl.leader.y1.toFixed(1)}L${pl.leader.x2.toFixed(1)} ${pl.leader.y2.toFixed(1)}`;
      const halo = el('path', { class: 'leader-halo', d: dPath });
      halo.dataset.series = key;
      const ln = el('path', { class: 'leader-line', d: dPath, stroke: c });
      ln.dataset.series = key;
      if (pl.dist > 14) {
        const dot = el('circle', { class: 'leader-dot', cx: pl.leader.x2.toFixed(1), cy: pl.leader.y2.toFixed(1), r: 2.1, fill: c });
        dot.dataset.series = key;
      }
    }

    allPts.forEach(p => {
      const pl = placedById.get(p.id);
      const r = pl?.r;
      const isAnchor = Boolean(pl?.anchor);
      const c = color(p.d);
      const g = el('g', {
        class: 'model' + (p.series === active ? ' selected' : ''),
        tabindex: 0,
        role: 'button',
        'aria-label': `${p.d.full_name || p.d.name} ${p.d.effort}, ${round(p.d.score)}, ${p.d.c > 0 ? 'estimated USD ' + usd(p.d.c) + '/task' : 'effective cost unmeasured'}${capacityText(p.d)}`,
      });
      g.dataset.id = p.d.id;
      g.dataset.anchor = String(isAnchor);
      el('circle', { class: 'selection-halo', cx: p.x, cy: p.y, r: 9, fill: 'none', stroke: 'var(--foreground)', 'stroke-width': 2.5 }, undefined, g);
      if (spots.has(p.d.id)) el('circle', { cx: p.x, cy: p.y, r: 9, fill: 'none', stroke: 'var(--foreground)', 'stroke-width': 1.6 }, undefined, g);
      if (p.d.reference) el('path', { d: `M${p.x} ${p.y - 5}l5 5 -5 5 -5 -5Z`, fill: p.d.estimated ? 'var(--surface, #111716)' : c, stroke: c, 'stroke-width': p.d.estimated ? 1.7 : 0 }, undefined, g);
      else el('circle', { cx: p.x, cy: p.y, r: 4.5, fill: p.d.estimated ? 'var(--surface, #111716)' : c, stroke: c, 'stroke-width': p.d.estimated ? 1.7 : 0 }, undefined, g);
      if (r) {
        if (isAnchor) {
          el('rect', { x: r.x, y: r.y + 2, width: 2.8, height: r.h - 4, rx: 1.4, fill: c }, undefined, g);
          el('text', { x: r.x + 6, y: r.y + 12, fill: c, class: 'name', 'font-size': 12 }, pl.pt.labelName, g);
          el('text', { x: r.x + 6, y: r.y + 23.5, fill: c, class: 'effort' }, pl.pt.labelDetail, g);
        } else {
          el('text', { x: r.x + 1, y: r.y + 11.5, fill: c, class: 'level', 'font-size': 11 }, pl.pt.labelName, g);
        }
      }
      g.dataset.series = p.series;
      el('title', {}, `${p.d.full_name || p.d.name} · ${p.d.effort} · ${routeName(p.d.route)}: ${round(p.d.score)}; ${p.d.c > 0 ? 'estimated USD ' + usd(p.d.c) + '/task' : 'effective cost unmeasured'}${capacityText(p.d)}${p.d.estimated && p.d.cLow > 0 ? ' · sensitivity USD ' + usd(p.d.cLow) + '–' + usd(p.d.cHigh) : ''}`, g);
      g.addEventListener('click', () => focusSeries(p.series));
      g.addEventListener('keydown', e => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          focusSeries(p.series);
        }
      });
    });

    const expectedLabels = labelItems.length + extraItems.length;
    const placedCount = finalPlaced.filter(Boolean).length;
    const badLayout = metrics.labelOverlaps > 0 || metrics.leaderCrossings > 0 || metrics.leaderLabelCrossings > 0 || placedCount < expectedLabels || (growth === 0 && (metrics.maxLeaderLen > 110 || metrics.leaderCurveCrossings > 3));
    if (badLayout) {
      if (detail === 2) return draw(growth, 1);
      const within = Math.ceil((W < 500 ? 720 : 600) * (1 + (growth + 1) * (W < 500 ? 0.2 : 0.15))) <= (W < 500 ? 1500 : 700);
      if (detail === 1 && active && !within) return draw(growth, 0);
      if (growth < maxGrowth) return draw(growth + 1, detail);
      if (detail === 1 && active) return draw(growth, 0);
    }
    fitCache.set(fitKey, [growth, detail]);
    const outOfBounds = finalPlaced.filter(p => p && (p.r.x < 0 || p.r.x + p.r.w > W || p.r.y < 0 || p.r.y + p.r.h > H)).length;
    window.chartDiagnostics = {
      snapshot: activeSnapshotId,
      preset: currentPresetId() || 'custom',
      width: W,
      height: H,
      detail,
      labels: placedCount,
      points: expectedLabels,
      markers: allPts.length,
      labelOverlaps: metrics.labelOverlaps,
      leaderCrossings: metrics.leaderCrossings,
      leaderLabelCrossings: metrics.leaderLabelCrossings,
      leaderCurveCrossings: metrics.leaderCurveCrossings,
      maxLeaderLen: metrics.maxLeaderLen,
      outOfBounds,
      series: groups.size,
      connections: svg.querySelectorAll('.reasoning-line').length,
    };

    const keptNames = set.keptUnpriced.map(x => (data.families.find(f => f.id === x.fam)?.full_name || x.fam) + ' (' + x.reason + ')');
    document.querySelector('#gaps').textContent = `Unpriced filter: keeps unpriced models ≥ AA ${(set.top - 5).toFixed(1)} (within 5 of chart top) or major subscription models ≥ AA ${set.bar} (kept: ${keptNames.length ? keptNames.join(', ') : 'none'}; omitted ${set.droppedUnpriced.length} lower-score unpriced models from overview; generation peers still expand on curve tap). Right lane encodes quality only and does not participate in the frontier. Google: dated Huryn/telemetry estimates across Pro ($20), Ultra 5× ($100), and Ultra 20× (USD 200). Muse: Spark-derived scenario in standard private mode. Alternatives share pools, are not additive, and 5-hour caps can bind.`;
    applyFocus();
  }

  function renderPresets() {
    const wrap = document.querySelector('#presets');
    if (!wrap) return;
    wrap.replaceChildren();
    const activePreset = currentPresetId();
    for (const p of PRESETS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.dataset.preset = p.id;
      btn.textContent = p.label;
      if (activePreset === p.id) btn.className = 'on';
      btn.addEventListener('click', () => {
        Object.assign(state, p.set);
        draw();
      });
      wrap.append(btn);
    }
  }

  function planOptions() {
    const all = data.rows.filter(r => r.effective > 0);
    const est = data.subscription_estimates || {};
    const out = [];
    for (const [key, plan] of Object.entries(est.openai_plans || {})) {
      out.push({
        group: 'OpenAI (ChatGPT / Codex)',
        label: plan[2].replace(/ · USD.*$/, ''),
        rows: (est.openai?.[key] || []).map(r => ({ ...r, c: lens.cost(r) })),
        fee: plan[0],
        pick: () => { state.openai = key; },
        on: state.openai === key,
        note: key === 'pro500' ? 'higher tier · estimated' : '',
      });
    }
    for (const [key, plan] of Object.entries(est.anthropic_plans || {})) {
      out.push({
        group: 'Anthropic (Claude)',
        label: plan[2].replace(/ · USD.*$/, ''),
        rows: (est.anthropic?.[key] || []).map(r => ({ ...r, c: lens.cost(r) })),
        fee: plan[0],
        pick: () => { state.anthropic = key; },
        on: state.anthropic === key,
      });
    }
    for (const [key, plan] of Object.entries(est.google_plans || {})) {
      out.push({
        group: 'Google (Antigravity)',
        label: plan[2].replace(/ · USD.*$/, ''),
        rows: (est.google?.[key] || []).map(r => ({ ...r, c: lens.cost(r) })),
        fee: plan[0],
        pick: () => { state.google = key; },
        on: state.google === key,
      });
    }
    for (const [key, v] of [['go', [10, 'Go']], ['plus', [40, 'Go Plus']]]) {
      out.push({
        group: 'OpenCode Go',
        label: v[1],
        rows: all.filter(r => r.route === 'opencode-go').map(r => ({ ...r, c: r.go_task_usd * v[0] / (key === 'plus' ? r.go_plus_allowance : r.go_allowance) })),
        fee: v[0],
        pick: () => { state.go = key; },
        on: state.go === key,
      });
    }
    for (const key of Object.keys(est.muse_plans || {})) {
      out.push({
        group: 'Muse (hypothetical, private mode)',
        label: key[0].toUpperCase() + key.slice(1),
        rows: (est.muse?.[key + '-standard'] || []).map(r => ({ ...r, c: lens.cost(r) })),
        fee: est.muse_plans[key][0],
        pick: () => { state.muse = key; },
        on: state.muse === key,
        contrib: best((est.muse?.[key + '-contributor'] || []).map(r => ({ ...r, c: lens.cost(r) }))),
      });
    }
    return out.filter(o => o.rows.length);
  }

  const fmtTasks = n => (n >= 100 ? String(Math.round(n / 10) * 10) : n.toFixed(0));
  const cellLine = (o, r) => (r ? 'USD ' + usd(r.c) + '/task · ≈' + fmtTasks(o.fee / r.c) + '/mo' : '');

  function planTable() {
    renderPresets();
    let opts = planOptions();
    if (!opts.length) return;
    const top = Math.max(...opts.flatMap(o => o.rows.map(r => r.score)));
    const bar = Math.floor((top - 10) / 5) * 5;
    opts = opts.map(o => {
      const ceiling = best([...o.rows]);
      const ok = o.rows.filter(r => r.score >= bar).sort((a, b) => a.c - b.c || b.score - a.score);
      return { ...o, ceiling, cheap: ok[0], usd: o.fee };
    });
    document.querySelector('#barHead').textContent = 'Cheapest AA ≥ ' + bar;
    const body = document.querySelector('#planRows');
    body.replaceChildren();
    let group = '';
    for (const o of opts) {
      if (o.group !== group) {
        group = o.group;
        const tr = body.insertRow();
        tr.className = 'grp';
        const td = tr.insertCell();
        td.colSpan = 4;
        td.textContent = group;
      }
      const tr = body.insertRow();
      tr.className = 'pick' + (o.on ? ' on' : '');
      tr.tabIndex = 0;
      const onSelect = e => {
        if (e.type === 'keydown' && e.key !== 'Enter' && e.key !== ' ') return;
        if (e.type === 'keydown') e.preventDefault();
        o.pick();
        draw();
      };
      tr.addEventListener('click', onSelect);
      tr.addEventListener('keydown', onSelect);

      const fmtName = r => (r.full_name || r.name) + ' ' + r.effort + ' · ' + Math.round(r.score);
      const cells = [
        [o.label, o.note],
        ['USD ' + (o.usd < 10 ? o.usd.toFixed(2) : Math.round(o.usd))],
        [fmtName(o.ceiling), cellLine(o, o.ceiling)],
        [o.cheap ? fmtName(o.cheap) : '—', o.cheap ? cellLine(o, o.cheap) + (o.contrib ? ' · contributor mode USD ' + usd(o.contrib.c) + '/task' : '') : 'no model reaches the bar'],
      ];
      cells.forEach(([t, sub], i) => {
        const td = tr.insertCell();
        if (i === 1) td.className = 'n';
        td.textContent = t;
        if (sub) {
          const span = document.createElement('span');
          span.className = 'sub';
          span.textContent = sub;
          td.append(span);
        }
      });
    }
    const labelOf = o => o.group.split(' ')[0] + ' ' + o.label;
    const able = opts.filter(o => o.cheap);
    const cheap = able.reduce((a, b) => (a.cheap.c <= b.cheap.c ? a : b));
    const cap = able.reduce((a, b) => (a.usd / a.cheap.c >= b.usd / b.cheap.c ? a : b));
    const ceil = opts.reduce((a, b) => (b.ceiling.score > a.ceiling.score || (b.ceiling.score === a.ceiling.score && b.ceiling.c < a.ceiling.c) ? b : a));
    document.querySelector('#takeaway').textContent = `At AA ≥ ${bar}: cheapest task is ${labelOf(cheap)} (${cheap.cheap.full_name || cheap.cheap.name} ${cheap.cheap.effort}, USD ${usd(cheap.cheap.c)}); most monthly capacity is ${labelOf(cap)} (≈${fmtTasks(cap.usd / cap.cheap.c)} tasks for USD ${Math.round(cap.usd)}). Highest ceiling: ${labelOf(ceil)} (${ceil.ceiling.full_name || ceil.ceiling.name}, AA ${Math.round(ceil.ceiling.score)}).`;
  }

  function renderReleaseBar(meta) {
    const snaps = indexData.snapshots || [];
    const idx = snaps.findIndex(s => s.id === meta.id);
    const isLatest = meta.id === indexData.latest;

    const badge = document.querySelector('#releaseBadge');
    badge.textContent = isLatest ? 'Latest' : 'Archive snapshot';
    badge.className = 'badge ' + (isLatest ? 'badge-latest' : 'badge-archive');

    document.querySelector('#releaseDate').textContent = meta.date || '';
    document.querySelector('#releaseLab').textContent = meta.lab || '';
    document.querySelector('#releaseTitle').textContent = meta.title || meta.id;
    document.querySelector('#releaseSummary').textContent = meta.summary || '';

    const links = document.querySelector('#releaseLinks');
    links.replaceChildren();
    if (meta.tweet_url) {
      const a = document.createElement('a');
      a.href = meta.tweet_url;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.className = 'ext-pill tweet-pill';
      a.textContent = `View ${meta.tweet_author || 'launch'} tweet on X ↗`;
      links.append(a);
    }
    if (meta.source_url) {
      const a = document.createElement('a');
      a.href = meta.source_url;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.className = 'ext-pill';
      a.textContent = meta.lab==='Plan pricing' ? 'Official pricing ↗' : meta.tweet_url ? 'Official announcement ↗' : 'Benchmark source ↗';
      links.append(a);
    }

    const olderBtn = document.querySelector('#olderBtn');
    const newerBtn = document.querySelector('#newerBtn');
    const latestBtn = document.querySelector('#latestBtn');
    olderBtn.disabled = idx < 0 || idx >= snaps.length - 1;
    newerBtn.disabled = idx <= 0;
    latestBtn.hidden = isLatest;

    const chips = document.querySelector('#snapshotChips');
    chips.replaceChildren();
    for (const s of snaps) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'chip-btn' + (s.id === meta.id ? ' on' : '');
      btn.dataset.snapshot = s.id;
      btn.textContent = `${s.date} · ${s.title}`;
      btn.addEventListener('click', () => loadSnapshot(s.id, true));
      chips.append(btn);
    }
  }

  async function fetchJson(path) {
    if (window.__PARETO_BOOTSTRAP__?.[path]) return window.__PARETO_BOOTSTRAP__[path];
    const resp = await fetch(path, { cache: 'no-cache' });
    if (!resp.ok) throw new Error(`HTTP ${resp.status} loading ${path}`);
    return resp.json();
  }

  let requestNumber = 0;
  async function loadSnapshot(id, pushHistory = false, restore = false) {
    const request = ++requestNumber;
    const snaps = indexData.snapshots || [];
    const meta = snaps.find(s => s.id === id) || snaps.find(s => s.id === indexData.latest) || snaps[0];
    if (!meta) {
      showStatus('No frontier snapshots found.');
      return;
    }
    showStatus('');
    let payload = snapshotCache.get(meta.id);
    if (!payload) {
      try {
        payload = await fetchJson('./snapshots/' + meta.file);
        snapshotCache.set(meta.id, payload);
      } catch (err) {
        if(request!==requestNumber)return;
        showStatus('Could not load snapshot ' + meta.id + ': ' + err.message);
        return;
      }
    }
    if(request!==requestNumber)return;
    activeSnapshotId = meta.id;
    data = payload;
    core = (data.families || []).filter(f => f.standard).map(f => f.id);
    routeRefs = Object.fromEntries((data.families || []).filter(f => f.reference_routes).map(f => [f.id, f.reference_routes]));
    publicPlanModels = new Set(data.public_plan_models || []);
    rebuildPalette();

    document.querySelector('#benchmark').textContent = `${data.benchmark.replace(' Intelligence Index','')} · full plan use`;
    document.querySelector('#freshness').textContent = `Snapshot captured: ${data.checked_at || meta.date} · benchmark snapshot: ${data.measurement_snapshot_at || meta.date} · quota evidence dated ${data.subscription_estimates?.evidence_date || '2026-11'}.`;

    if(restore)readQueryIntoState();
    renderReleaseBar(meta);
    window.paretoState = { snapshot: activeSnapshotId, state, index: indexData };
    syncUrl(pushHistory);
    draw();
  }

  async function boot() {
    try {
      indexData = await fetchJson('./snapshots/index.json');
    } catch (err) {
      showStatus('Could not load snapshot index: ' + err.message);
      return;
    }
    const params = new URLSearchParams(location.search);
    const requestedSnap = params.get('snapshot') || indexData.latest;
    await loadSnapshot(requestedSnap, false, true);

    document.querySelector('#olderBtn').addEventListener('click', () => {
      const snaps = indexData.snapshots || [];
      const idx = snaps.findIndex(s => s.id === activeSnapshotId);
      if (idx >= 0 && idx < snaps.length - 1) loadSnapshot(snaps[idx + 1].id, true);
    });
    document.querySelector('#newerBtn').addEventListener('click', () => {
      const snaps = indexData.snapshots || [];
      const idx = snaps.findIndex(s => s.id === activeSnapshotId);
      if (idx > 0) loadSnapshot(snaps[idx - 1].id, true);
    });
    document.querySelector('#latestBtn').addEventListener('click', () => {
      loadSnapshot(indexData.latest, true);
    });
    document.querySelector('#copyLinkBtn').addEventListener('click', async () => {
      const btn = document.querySelector('#copyLinkBtn');
      syncUrl(false);
      try {
        await navigator.clipboard.writeText(location.href);
        btn.textContent = 'Copied!';
        setTimeout(() => { btn.textContent = 'Copy link'; }, 1600);
      } catch (_) {
        btn.textContent = 'Link ready in URL';
        setTimeout(() => { btn.textContent = 'Copy link'; }, 1800);
      }
    });
    svg.addEventListener('click', e => {
      if (!e.target.closest('[data-series]')) {
        active = null;
        draw();
      }
    });
    window.addEventListener('popstate', () => {
      const p = new URLSearchParams(location.search);
      const target = p.get('snapshot') || indexData.latest;
      loadSnapshot(target,false,true);
    });
    new ResizeObserver(() => requestAnimationFrame(() => {
      const w = Math.round(svg.clientWidth);
      if (w && w !== drawnWidth) {
        drawnWidth = w;
        draw();
      }
    })).observe(svg);
  }

  document.fonts.ready.then(boot);
})();
