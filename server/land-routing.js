"use strict";

// First-pass land navigation on the real Natural Earth coastline.
// Verified elevation grids are optional; uncovered areas retain the provisional cost.
const GRID={step:2.5,width:144,height:72};
function pointInRing(lon,lat,ring){
  let inside=false;
  for(let i=0,j=ring.length-1;i<ring.length;j=i++){
    const a=ring[i],b=ring[j];
    if(((a[1]>lat)!==(b[1]>lat))&&(lon<(b[0]-a[0])*(lat-a[1])/(b[1]-a[1])+a[0]))inside=!inside;
  }
  return inside;
}
function isLand(lon,lat,features){
  for(const feature of features){
    const geometry=feature.geometry;if(!geometry)continue;
    const polygons=geometry.type==="Polygon"?[geometry.coordinates]:geometry.type==="MultiPolygon"?geometry.coordinates:[];
    for(const polygon of polygons){
      if(!polygon.length||!pointInRing(lon,lat,polygon[0]))continue;
      let inHole=false;
      for(let h=1;h<polygon.length;h++)if(pointInRing(lon,lat,polygon[h])){inHole=true;break;}
      if(!inHole)return true;
    }
  }
  return false;
}
function nodePoint(index){
  return{x:-178.75+(index%GRID.width)*GRID.step,y:-88.75+Math.floor(index/GRID.width)*GRID.step};
}
function longitudeDelta(a,b){return ((b-a+540)%360)-180;}
function midpoint(a,b){return{x:((a.x+longitudeDelta(a.x,b.x)/2+540)%360)-180,y:(a.y+b.y)/2};}
function distance(a,b){
  const dx=longitudeDelta(a.x,b.x);
  return Math.hypot(dx*Math.cos((a.y+b.y)*Math.PI/360),b.y-a.y);
}
// Provisional roughness cost; used wherever no verified elevation sample exists.
function terrainFactor(point){
  const lon=point.x*Math.PI/180,lat=point.y*Math.PI/180;
  const broad=Math.sin(lon*2.7+Math.cos(lat*3.1))*Math.cos(lat*4.2);
  const detail=Math.sin(lon*8.1+lat*5.3)*Math.cos(lat*7.4);
  return 1+Math.max(0,(broad*.65+detail*.35))*.65;
}
function createLandRouter(features,options={}){
  const elevationSampler=options.elevationSampler||null;
  const riverSampler=options.riverSampler||null;
  function segmentFactor(a,b){
    let baseFactor=terrainFactor(midpoint(a,b));
    if(elevationSampler){
      const start=elevationSampler.sample(a.x,a.y);
      const end=elevationSampler.sample(b.x,b.y);
      if(Number.isFinite(start)&&Number.isFinite(end)){
        // Approximate grade over the segment. This is a strategic movement
        // penalty, not a physical simulation; missing coverage falls back.
        const km=distance(a,b)*111.32;
        if(km>0.01){
          const grade=Math.abs(end-start)/km;
          baseFactor=1+Math.min(2,grade*8);
        }
      }
    }
    }
    const riverFactor=riverSampler?riverSampler.crossingFactor(a,b):1;
    return baseFactor*riverFactor;
  }
  function routeCost(route){
    let total=0;
    for(let i=1;i<route.length;i++)total+=distance(route[i-1],route[i])*segmentFactor(route[i-1],route[i]);
    return total;
  }
  function positionAtCost(route,cost){
    let remaining=Math.max(0,cost);
    for(let i=1;i<route.length;i++){
      const a=route[i-1],b=route[i],dx=longitudeDelta(a.x,b.x);
      const d=distance(a,b),segmentCost=d*segmentFactor(a,b);
      if(remaining<=segmentCost||i===route.length-1){
        const t=segmentCost?Math.min(1,remaining/segmentCost):1;
        return{x:((a.x+dx*t+540)%360)-180,y:a.y+(b.y-a.y)*t};
      }
      remaining-=segmentCost;
    }
    return route[route.length-1];
  }
  const land=new Uint8Array(GRID.width*GRID.height);
  for(let y=0;y<GRID.height;y++)for(let x=0;x<GRID.width;x++){
    const p=nodePoint(y*GRID.width+x);land[y*GRID.width+x]=isLand(p.x,p.y,features)?1:0;
  }
  function nearestLand(point){
    let best=-1,bestDistance=Infinity;
    for(let i=0;i<land.length;i++)if(land[i]){
      const d=distance(point,nodePoint(i));
      if(d<bestDistance){bestDistance=d;best=i;}
    }
    return bestDistance<=9?best:-1;
  }
  function buildRoute(origin,target){
    if(!origin||!target||![origin.x,origin.y,target.x,target.y].every(Number.isFinite))return null;
    const start=nearestLand(origin),goal=nearestLand(target);
    if(start<0||goal<0)return null;
    const count=land.length,came=new Int32Array(count).fill(-1);
    const g=new Float64Array(count).fill(Infinity),f=new Float64Array(count).fill(Infinity);
    const closed=new Uint8Array(count),heap=[];
    const push=(id,score)=>{
      let i=heap.length;heap.push({id,score});
      while(i>0){const parent=(i-1)>>1;if(heap[parent].score<=score)break;heap[i]=heap[parent];i=parent;}
      heap[i]={id,score};
    };
    const pop=()=>{
      const first=heap[0],last=heap.pop();
      if(heap.length){let i=0;while(true){let child=i*2+1;if(child>=heap.length)break;if(child+1<heap.length&&heap[child+1].score<heap[child].score)child++;if(heap[child].score>=last.score)break;heap[i]=heap[child];i=child;}heap[i]=last;}
      return first;
    };
    const heuristic=(a,b)=>distance(nodePoint(a),nodePoint(b));
    g[start]=0;f[start]=heuristic(start,goal);push(start,f[start]);
    let visited=0;
    while(heap.length&&visited<25000){
      const entry=pop(),current=entry.id;
      if(closed[current]||entry.score>f[current]+1e-9)continue;
      if(current===goal){
        const nodes=[];for(let n=current;n!==-1;n=came[n])nodes.push(nodePoint(n));nodes.reverse();
        const route=[origin,...nodes,target].filter((p,i,a)=>i===0||distance(a[i-1],p)>.001);
        return route;
      }
      closed[current]=1;visited++;
      const x=current%GRID.width,y=Math.floor(current/GRID.width);
      for(let oy=-1;oy<=1;oy++)for(let ox=-1;ox<=1;ox++){
        if(!ox&&!oy)continue;
        const ny=y+oy;if(ny<0||ny>=GRID.height)continue;
        const nx=(x+ox+GRID.width)%GRID.width,next=ny*GRID.width+nx;
        if(!land[next]||closed[next])continue;
        if(ox&&oy){
          const sideA=y*GRID.width+nx,sideB=ny*GRID.width+x;
          if(!land[sideA]||!land[sideB])continue;
        }
        const a=nodePoint(current),b=nodePoint(next),step=distance(a,b);
        const score=g[current]+step*segmentFactor(a,b);
        if(score<g[next]){came[next]=current;g[next]=score;f[next]=score+heuristic(next,goal);push(next,f[next]);}
      }
    }
    return null;
  }
  return {buildRoute,terrainFactor,segmentFactor,routeCost,positionAtCost,distance,elevationEnabled:Boolean(elevationSampler),riverApproximationEnabled:Boolean(riverSampler)};
}
function routeCost(route,costFactor){
  let total=0;
  for(let i=1;i<route.length;i++){
    const factor=costFactor?costFactor(route[i-1],route[i]):terrainFactor(midpoint(route[i-1],route[i]));
    total+=distance(route[i-1],route[i])*factor;
  }
  return total;
}
function positionAtCost(route,cost,costFactor){
  let remaining=Math.max(0,cost);
  for(let i=1;i<route.length;i++){
    const a=route[i-1],b=route[i],dx=longitudeDelta(a.x,b.x);
    const d=distance(a,b),factor=costFactor?costFactor(a,b):terrainFactor(midpoint(a,b));
    const segmentCost=d*factor;
    if(remaining<=segmentCost||i===route.length-1){
      const t=segmentCost?Math.min(1,remaining/segmentCost):1;
      return{x:((a.x+dx*t+540)%360)-180,y:a.y+(b.y-a.y)*t};
    }
    remaining-=segmentCost;
  }
  return route[route.length-1];
}
module.exports={createLandRouter,routeCost,positionAtCost,terrainFactor,GRID};
