"use strict";

function haversineKm(a,b) {
  const rad=Math.PI/180, lat1=Number(a.y)*rad, lat2=Number(b.y)*rad;
  const dLat=lat2-lat1, dLon=(Number(b.x)-Number(a.x))*rad;
  const h=Math.sin(dLat/2)**2+Math.cos(lat1)*Math.cos(lat2)*Math.sin(dLon/2)**2;
  return 6371*2*Math.atan2(Math.sqrt(h),Math.sqrt(Math.max(0,1-h)));
}

function pointSegmentDistanceKm(point,start,end) {
  const meanLat=(Number(start.y)+Number(end.y)+Number(point.y))/3*Math.PI/180;
  const scaleX=111.32*Math.max(0.01,Math.cos(meanLat)), scaleY=111.32;
  const ax=Number(start.x)*scaleX, ay=Number(start.y)*scaleY;
  let bx=Number(end.x)*scaleX, by=Number(end.y)*scaleY;
  const px=Number(point.x)*scaleX, py=Number(point.y)*scaleY;
  while(bx-ax>20000)bx-=360*scaleX;
  while(bx-ax< -20000)bx+=360*scaleX;
  const dx=bx-ax,dy=by-ay,len=dx*dx+dy*dy;
  const t=len?Math.max(0,Math.min(1,((px-ax)*dx+(py-ay)*dy)/len)):0;
  return Math.hypot(px-(ax+t*dx),py-(ay+t*dy));
}

function measureRouteKm(route) {
  if(!Array.isArray(route)||route.length<2)return Infinity;
  let total=0;
  for(let i=1;i<route.length;i++)total+=haversineKm(route[i-1],route[i]);
  return total;
}

function evaluateSupplyLine(route,enemyGroups=[],maxInterdictionKm=25) {
  const distanceKm=measureRouteKm(route);
  if(!Number.isFinite(distanceKm))return {connected:false,interdicted:false,distanceKm:null,interdictor:null};
  let interdictor=null,nearestEnemyDistance=Infinity;
  for(const enemy of enemyGroups){
    if(!Number.isFinite(Number(enemy.x))||!Number.isFinite(Number(enemy.y)))continue;
    for(let i=1;i<route.length;i++){
      const d=pointSegmentDistanceKm(enemy,route[i-1],route[i]);
      if(d<nearestEnemyDistance){nearestEnemyDistance=d;interdictor=enemy;}
    }
  }
  const interdicted=nearestEnemyDistance<=Math.max(0,Number(maxInterdictionKm)||0);
  return {connected:!interdicted,interdicted,distanceKm,interdictor:interdicted?interdictor:null,nearestEnemyDistanceKm:Number.isFinite(nearestEnemyDistance)?nearestEnemyDistance:null};
}

module.exports={haversineKm,pointSegmentDistanceKm,measureRouteKm,evaluateSupplyLine};
