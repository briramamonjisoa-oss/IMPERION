"use strict";
// Schematic river corridors and crossing points for strategic gameplay only.
// Neither the rivers nor crossing locations are surveyed geographic data.
const RIVERS=[
{name:"Amazon",line:[[-74,-4],[-68,-3],[-62,-3],[-56,-2],[-50,-1]]},
{name:"Nile",line:[[30,-3],[31,5],[32,15],[31,24]]},
{name:"Congo",line:[[14,-5],[18,-2],[22,0],[25,-4],[29,-6]]},
{name:"Mississippi",line:[[-95,47],[-92,40],[-90,32],[-89,29]]},
{name:"Missouri",line:[[-111,45],[-105,42],[-99,39],[-95,39]]},
{name:"St Lawrence",line:[[-80,45],[-75,46],[-70,48],[-65,49]]},
{name:"Colorado",line:[[-106,40],[-111,36],[-114,33],[-115,32]]},
{name:"Danube",line:[[8,48],[15,48],[20,46],[25,44],[29,45]]},
{name:"Rhine",line:[[9,47],[8,50],[6,52],[4,52]]},
{name:"Volga",line:[[37,57],[45,55],[48,52],[49,47]]},
{name:"Ganges",line:[[78,31],[83,27],[88,25],[91,23]]},
{name:"Brahmaputra",line:[[90,29],[92,27],[95,26],[97,25]]},
{name:"Yangtze",line:[[91,33],[100,30],[108,30],[117,31]]},
{name:"Yellow River",line:[[96,36],[103,37],[110,36],[118,37]]},
{name:"Mekong",line:[[94,33],[101,22],[105,16],[106,10]]},
{name:"Indus",line:[[77,34],[73,30],[70,26],[68,24]]},
{name:"Tigris-Euphrates",line:[[38,38],[42,34],[45,31],[47,30]]},
{name:"Murray-Darling",line:[[145,-34],[142,-35],[139,-35],[138,-35]]},
{name:"Parana",line:[[-54,-15],[-56,-22],[-58,-27],[-59,-34]]}
];
// Illustrative fixed crossing corridors; no claim that these are exact bridge locations.
const BRIDGES=[
{name:"Lower Rhine corridor",x:4.9,y:51.9,radiusKm:35},
{name:"Danube central corridor",x:19.0,y:45.8,radiusKm:35},
{name:"Mississippi central corridor",x:-90.2,y:35.0,radiusKm:40},
{name:"Nile delta corridor",x:31.2,y:30.0,radiusKm:35},
{name:"Yangtze central corridor",x:112.0,y:30.8,radiusKm:40},
{name:"Ganges central corridor",x:85.5,y:25.5,radiusKm:35}
];
function local(p,o){const lat=(p.y+o.y)*Math.PI/360;return{x:(((p.x-o.x+540)%360)-180)*111.32*Math.cos(lat),y:(p.y-o.y)*111.32};}
function intersects(a,b,c,d){
 const p={x:0,y:0},q=local(b,a),r=local(c,a),s=local(d,a);
 const cross=(u,v,w)=>(v.x-u.x)*(w.y-u.y)-(v.y-u.y)*(w.x-u.x);
 const o1=cross(p,q,r),o2=cross(p,q,s),o3=cross(r,s,p),o4=cross(r,s,q);
 return ((o1<=0&&o2>=0)||(o1>=0&&o2<=0))&&((o3<=0&&o4>=0)||(o3>=0&&o4<=0));
}
function distanceKm(a,b){const lat=(a.y+b.y)*Math.PI/360;return Math.hypot((((a.x-b.x+540)%360)-180)*111.32*Math.cos(lat),(a.y-b.y)*111.32);}
function createApproximateRiverSampler(){
 function crossingFactor(a,b){
  let count=0,bridgeNear=false;
  for(const river of RIVERS){
   for(let i=1;i<river.line.length;i++){
    if(intersects(a,b,{x:river.line[i-1][0],y:river.line[i-1][1]},{x:river.line[i][0],y:river.line[i][1]})){count++;break;}
   }
  }
  if(!count)return 1;
  const mid={x:(a.x+(((b.x-a.x+540)%360)-180)/2+540)%360-180,y:(a.y+b.y)/2};
  for(const bridge of BRIDGES)if(distanceKm(mid,{x:bridge.x,y:bridge.y})<=bridge.radiusKm){bridgeNear=true;break;}
  if(bridgeNear)return 1.08;
  return 1+Math.min(1.2,count*.45);
 }
 return {crossingFactor,source:"schematic-major-river-and-crossing-approximation",approximate:true,bridges:BRIDGES};
}
module.exports={createApproximateRiverSampler,RIVERS,BRIDGES};
