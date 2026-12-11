function overlap(a,b,pad=3){return a.x<b.x+b.w+pad&&a.x+a.w+pad>b.x&&a.y<b.y+b.h+pad&&a.y+a.h+pad>b.y}
function segmentRectDistance(px,py,r){let dx=Math.max(r.x-px,0,px-r.x-r.w),dy=Math.max(r.y-py,0,py-r.y-r.h);return Math.hypot(dx,dy)}
function pointSegDistance(px,py,ax,ay,bx,by){let dx=bx-ax,dy=by-ay,l2=dx*dx+dy*dy;if(l2<1e-6)return Math.hypot(px-ax,py-ay);let t=Math.max(0,Math.min(1,((px-ax)*dx+(py-ay)*dy)/l2));return Math.hypot(px-(ax+t*dx),py-(ay+t*dy))}
function ccw(ax,ay,bx,by,cx,cy){return (bx-ax)*(cy-ay)-(by-ay)*(cx-ax)}
function segIntersectsSeg(a,b){
  if(Math.max(a.x1,a.x2)<Math.min(b.x1,b.x2)-.5||Math.max(b.x1,b.x2)<Math.min(a.x1,a.x2)-.5||Math.max(a.y1,a.y2)<Math.min(b.y1,b.y2)-.5||Math.max(b.y1,b.y2)<Math.min(a.y1,a.y2)-.5)return false;
  if((Math.hypot(a.x1-b.x1,a.y1-b.y1)<1.5)||(Math.hypot(a.x1-b.x2,a.y1-b.y2)<1.5)||(Math.hypot(a.x2-b.x1,a.y2-b.y1)<1.5)||(Math.hypot(a.x2-b.x2,a.y2-b.y2)<1.5))return false;
  let d1=ccw(a.x1,a.y1,a.x2,a.y2,b.x1,b.y1),d2=ccw(a.x1,a.y1,a.x2,a.y2,b.x2,b.y2);
  let d3=ccw(b.x1,b.y1,b.x2,b.y2,a.x1,a.y1),d4=ccw(b.x1,b.y1,b.x2,b.y2,a.x2,a.y2);
  return ((d1>0&&d2<0)||(d1<0&&d2>0))&&((d3>0&&d4<0)||(d3<0&&d4>0));
}
function segIntersectsRect(s,r,pad=0){
  let x1=r.x-pad,y1=r.y-pad,x2=r.x+r.w+pad,y2=r.y+r.h+pad;
  if(Math.max(s.x1,s.x2)<x1||Math.min(s.x1,s.x2)>x2||Math.max(s.y1,s.y2)<y1||Math.min(s.y1,s.y2)>y2)return false;
  if((s.x1>=x1&&s.x1<=x2&&s.y1>=y1&&s.y1<=y2)||(s.x2>=x1&&s.x2<=x2&&s.y2>=y1&&s.y2<=y2))return true;
  return segIntersectsSeg(s,{x1,y1,x2,y2:y1})||segIntersectsSeg(s,{x1:x2,y1,x2,y2})||segIntersectsSeg(s,{x1:x2,y1:y2,x2:x1,y2})||segIntersectsSeg(s,{x1,y1:y2,x2:x1,y2:y1});
}
function leaderEdgePoint(px,py,r){
  let ax=Math.max(r.x,Math.min(px,r.x+r.w)),ay=Math.max(r.y,Math.min(py,r.y+r.h));
  let dx=ax-px,dy=ay-py,d=Math.hypot(dx,dy);
  if(d>4){ax-=dx/d*2;ay-=dy/d*2}
  return {ax,ay,dist:d};
}
function layoutLabels(items,W,H,obstacles,curveSegs,bounds){
  const canvas=document.createElement('canvas'),ctx=canvas.getContext('2d'),font=getComputedStyle(document.body).fontFamily;
  const B=bounds||{left:44,right:W-6,top:34,bottom:H-56};
  const measure=(name,detail,isSeries,quote)=>{
    if(quote){
      ctx.font='600 11.5px '+font;
      if(detail)return {w:Math.ceil(Math.max(ctx.measureText(name).width,ctx.measureText(detail).width))+12,h:34};
      return {w:Math.ceil(ctx.measureText(name).width)+16,h:22};
    }
    ctx.font=(isSeries?'650 12px ':'11px ')+font;
    let nw=ctx.measureText(name).width;
    let dw=0;
    if(isSeries&&detail){ctx.font='10px '+font;dw=ctx.measureText(detail).width}
    return {w:Math.ceil(Math.max(nw,dw))+(isSeries?9:4),h:isSeries?27:16};
  };
  // Precompute candidate (anchor point, box, leader, static cost) per label item.
  const allOptions=items.map(item=>{
    let cands=[];
    const isSeries=item.kind==='series', quote=item.kind==='quote';
    const expanded=quote && item.expanded;
    const nPts=item.anchors.length;
    const radii=expanded?[10,16,24,34,46,60,76,96,120,150,190,234,285,350]:(isSeries||quote)?[9,18,30,46,68,96,132,172]:[8,15,24,36,52,72];
    for(let ai=0;ai<nPts;ai++){
      let pt=item.anchors[ai],b=measure(pt.labelName,pt.labelDetail,isSeries,quote);
      // Prefer curve endpoints (top/max first, bottom/low second) so names read naturally off line terminals.
      let endPref=nPts>1?(ai===nPts-1?-18:ai===0?-10:0):0;
      // Isolation bonus: prefer anchoring at a point separated from unrelated series' markers.
      let nearestForeign=999;
      for(let o of obstacles){
        if(o.series===item.series)continue;
        let d=Math.hypot(o.x-pt.x,o.y-pt.y);
        if(d<nearestForeign)nearestForeign=d;
      }
      let isoPenalty=nearestForeign<14?(14-nearestForeign)*12:0;
      // Candidate box offsets around anchor point (8 directions + clean horizontal flanks).
      let seen=new Set();
      for(let rad of radii){
        const offsets=[
          [rad,-b.h/2],[-b.w-rad,-b.h/2],
          [rad,-b.h-rad*0.45],[-b.w-rad,-b.h-rad*0.45],
          [rad,rad*0.45],[-b.w-rad,rad*0.45],
          [-b.w/2,-b.h-rad],[-b.w/2,rad]
        ];
        if(expanded){
          // Dense plots need more than the eight compass directions. Search both flanks
          // of each point without ever putting a label over a marker.
          for(const sx of [-b.w-10,10,-b.w/4,-3*b.w/4]){
            offsets.push([sx,rad],[sx,-rad-b.h]);
          }
        }
        for(let [dx,dy] of offsets){
          let rx=Math.round(Math.max(B.left,Math.min(B.right-b.w,pt.x+dx)));
          let ry=Math.round(Math.max(B.top,Math.min(B.bottom-b.h,pt.y+dy)));
          if(rx<B.left||rx+b.w>B.right||ry<B.top||ry+b.h>B.bottom)continue;
          let key=rx+','+ry;if(seen.has(key))continue;seen.add(key);
          let r={x:rx,y:ry,w:b.w,h:b.h};
          // Hard guard: never cover any plotted data point marker.
          let hitsMarker=false;
          for(let o of obstacles){
            let minGap=quote && o.gap ? o.gap : o.id===pt.d.id?7:8.5;
            if(segmentRectDistance(o.x,o.y,r)<minGap){hitsMarker=true;break}
          }
          if(hitsMarker)continue;
          let {ax,ay,dist}=leaderEdgePoint(pt.x,pt.y,r);
          let leader={x1:pt.x,y1:pt.y,x2:ax,y2:ay};
          // Static geometry score: penalize crossing foreign curves, overlapping curves, and long leaders.
          let foreignCurveCross=0,ownCurveCross=0,boxForeignHit=0,boxOwnHit=0;
          for(let cs of curveSegs){
            let foreign=cs.series!==item.series;
            if(segIntersectsRect(cs,r,2)){if(foreign)boxForeignHit++;else boxOwnHit++}
            if(dist>10&&segIntersectsSeg(leader,cs)){
              if(foreign)foreignCurveCross++;
              else if(Math.hypot(cs.x1-pt.x,cs.y1-pt.y)>2&&Math.hypot(cs.x2-pt.x,cs.y2-pt.y)>2)ownCurveCross++;
            }
          }
          let nearObs=0;
          if(dist>12){
            for(let o of obstacles){
              if(o.id===pt.d.id)continue;
              if(pointSegDistance(o.x,o.y,leader.x1,leader.y1,leader.x2,leader.y2)<6.5)nearObs++;
            }
          }
          let distCost=dist*3.0+(dist>48?(dist-48)*9.0:0);
          let stat=distCost+endPref+isoPenalty+foreignCurveCross*4500+boxForeignHit*1400+nearObs*500+ownCurveCross*320+boxOwnHit*240;
          cands.push({pt,r,leader,dist,stat,foreignCurveCross,boxForeignHit});
        }
      }
    }
    cands.sort((a,b)=>a.stat-b.stat);
    // Guarantee every effort vertex on the curve gets its own top options so crowded endpoints never starve cleaner points.
    let kept=[],perAnchor=new Map();
    for(let c of cands){
      let id=c.pt.d.id,n=perAnchor.get(id)||0;
      if(n<(expanded?48:12)&&kept.length<72){perAnchor.set(id,n+1);kept.push(c)}
    }
    return kept;
  });

  const pairCost=(a,b)=>{
    let cost=0;
    if(overlap(a.r,b.r,3))cost+=1000000;
    if(a.dist>8&&b.dist>8&&segIntersectsSeg(a.leader,b.leader))cost+=80000;
    if(a.dist>8&&segIntersectsRect(a.leader,b.r,2))cost+=60000;
    if(b.dist>8&&segIntersectsRect(b.leader,a.r,2))cost+=60000;
    return cost;
  };
  const totalScore=sol=>{
    let s=0;
    for(let i=0;i<sol.length;i++){
      let a=sol[i];if(!a){s+=5000000;continue}
      s+=a.stat;
      for(let j=i+1;j<sol.length;j++)if(sol[j])s+=pairCost(a,sol[j]);
    }
    return s;
  };

  let bestSol=null,bestScore=Infinity;
  const orderings=[
    items.map((_,i)=>i).sort((a,b)=>(allOptions[a].length-allOptions[b].length)||((allOptions[b][0]?.stat||0)-(allOptions[a][0]?.stat||0))),
    items.map((_,i)=>i).sort((a,b)=>(allOptions[b][0]?.pt.y||0)-(allOptions[a][0]?.pt.y||0)),
    items.map((_,i)=>i).sort((a,b)=>(allOptions[a][0]?.pt.y||0)-(allOptions[b][0]?.pt.y||0)),
    items.map((_,i)=>i).sort((a,b)=>(allOptions[a][0]?.pt.x||0)-(allOptions[b][0]?.pt.x||0)),
    items.map((_,i)=>i).sort((a,b)=>((a*37+19)%items.length)-((b*37+19)%items.length)),
    items.map((_,i)=>i).sort((a,b)=>((a*53+7)%items.length)-((b*53+7)%items.length))
  ];
  for(let ord of orderings){
    let sol=Array(items.length).fill(null);
    for(let i of ord){
      let opts=allOptions[i];if(!opts.length)continue;
      let pick=opts[0],best=Infinity;
      for(let c of opts){
        let v=c.stat;
        for(let j=0;j<sol.length;j++)if(sol[j])v+=pairCost(c,sol[j]);
        if(v<best){best=v;pick=c}
      }
      sol[i]=pick;
    }
    // Coordinate-descent passes to eliminate residual leader crossings and shorten leaders.
    for(let pass=0;pass<4;pass++){
      let improved=false;
      for(let i of ord){
        let opts=allOptions[i],cur=sol[i];if(!opts.length||!cur)continue;
        let curCost=cur.stat;
        for(let j=0;j<sol.length;j++)if(j!==i&&sol[j])curCost+=pairCost(cur,sol[j]);
        let best=curCost,pick=cur;
        for(let c of opts){
          let v=c.stat;
          for(let j=0;j<sol.length;j++)if(j!==i&&sol[j])v+=pairCost(c,sol[j]);
          if(v+0.5<best){best=v;pick=c}
        }
        if(pick!==cur){sol[i]=pick;improved=true}
      }
      if(!improved)break;
    }
    // Targeted pairwise resolution for any remaining overlap or leader crossing.
    for(let i=0;i<sol.length;i++)for(let j=i+1;j<sol.length;j++){
      if(!sol[i]||!sol[j]||pairCost(sol[i],sol[j])===0)continue;
      let oi=allOptions[i].slice(0,16),oj=allOptions[j].slice(0,16);
      let base=sol[i].stat+sol[j].stat+pairCost(sol[i],sol[j]);
      for(let k=0;k<sol.length;k++)if(k!==i&&k!==j&&sol[k])base+=pairCost(sol[i],sol[k])+pairCost(sol[j],sol[k]);
      let bestPair=base,pi=sol[i],pj=sol[j];
      for(let ci of oi)for(let cj of oj){
        let v=ci.stat+cj.stat+pairCost(ci,cj);
        if(v>=bestPair)continue;
        for(let k=0;k<sol.length;k++)if(k!==i&&k!==j&&sol[k]){v+=pairCost(ci,sol[k])+pairCost(cj,sol[k]);if(v>=bestPair)break}
        if(v+0.5<bestPair){bestPair=v;pi=ci;pj=cj}
      }
      sol[i]=pi;sol[j]=pj;
    }
    let sc=totalScore(sol);
    if(sc<bestScore){bestScore=sc;bestSol=sol}
  }
  let metrics={labelOverlaps:0,leaderCrossings:0,leaderLabelCrossings:0,leaderCurveCrossings:0,maxLeaderLen:0};
  for(let i=0;i<bestSol.length;i++){
    let a=bestSol[i];if(!a)continue;
    metrics.leaderCurveCrossings+=a.foreignCurveCross;
    if(a.dist>metrics.maxLeaderLen)metrics.maxLeaderLen=Math.round(a.dist);
    for(let j=i+1;j<bestSol.length;j++){
      let b=bestSol[j];if(!b)continue;
      if(overlap(a.r,b.r,0))metrics.labelOverlaps++;
      if(a.dist>8&&b.dist>8&&segIntersectsSeg(a.leader,b.leader))metrics.leaderCrossings++;
      if(a.dist>8&&segIntersectsRect(a.leader,b.r,0))metrics.leaderLabelCrossings++;
      if(b.dist>8&&segIntersectsRect(b.leader,a.r,0))metrics.leaderLabelCrossings++;
    }
  }
  return {placed:bestSol,metrics};
}
