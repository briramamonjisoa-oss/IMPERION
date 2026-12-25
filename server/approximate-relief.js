"use strict";

// Coarse, hand-authored strategic mountain-belt approximation.
// These are illustrative ridge envelopes, not measured elevation data.
// Replace with validated Copernicus DEM grids when available.
const BELTS = [
  {name:"Andes",peak:5200,widthKm:170,line:[[-80,-55],[-75,-35],[-72,-15],[-76,2],[-78,10]]},
  {name:"Rockies",peak:3600,widthKm:180,line:[[-112,30],[-115,40],[-120,50],[-130,60]]},
  {name:"Alaska Range",peak:3000,widthKm:130,line:[[-155,58],[-145,63],[-135,60]]},
  {name:"Appalachians",peak:1800,widthKm:110,line:[[-82,34],[-80,40],[-74,46]]},
  {name:"Alps",peak:3500,widthKm:95,line:[[5,44],[8,46],[12,47],[16,47]]},
  {name:"Pyrenees",peak:2800,widthKm:65,line:[[-2,42],[1,42.5],[3,42.5]]},
  {name:"Carpathians",peak:2300,widthKm:130,line:[[18,48],[23,47],[27,46]]},
  {name:"Caucasus",peak:3600,widthKm:90,line:[[39,42],[44,43],[48,42]]},
  {name:"Urals",peak:1700,widthKm:120,line:[[59,50],[60,58],[61,66]]},
  {name:"Atlas",peak:2600,widthKm:130,line:[[-10,31],[-5,32],[0,33],[8,34]]},
  {name:"Himalaya",peak:6000,widthKm:220,line:[[70,35],[78,31],[86,28],[94,28],[100,30]]},
  {name:"Karakoram",peak:6500,widthKm:120,line:[[72,37],[77,36],[81,35]]},
  {name:"Tian Shan",peak:4200,widthKm:170,line:[[70,42],[80,42],[90,43]]},
  {name:"Altai",peak:3000,widthKm:170,line:[[85,49],[95,49],[103,50]]},
  {name:"Zagros",peak:2800,widthKm:130,line:[[45,30],[48,33],[52,30]]},
  {name:"Ethiopian Highlands",peak:2600,widthKm:180,line:[[36,8],[39,12],[40,15]]},
  {name:"Drakensberg",peak:2200,widthKm:100,line:[[27,-30],[29,-28],[30,-26]]},
  {name:"Great Dividing Range",peak:1800,widthKm:130,line:[[145,-38],[150,-30],[151,-23],[146,-17]]},
  {name:"Southern Alps",peak:2600,widthKm:90,line:[[166,-46],[169,-43],[171,-40]]}
];
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
function lonDelta(a,b){return ((b-a+540)%360)-180;}
function distanceToSegmentKm(point,a,b){
  const lat0=point.y*Math.PI/180;
  const scaleX=111.32*Math.max(0.08,Math.cos(lat0));
  const ax=lonDelta(point.x,a[0])*scaleX, ay=(a[1]-point.y)*111.32;
  const bx=lonDelta(point.x,b[0])*scaleX, by=(b[1]-point.y)*111.32;
  const dx=bx-ax,dy=by-ay,den=dx*dx+dy*dy;
  const t=den?clamp(-(ax*dx+ay*dy)/den,0,1):0;
  return Math.hypot(ax+t*dx,ay+t*dy);
}
function createApproximateReliefSampler(){
  function sample(lon,lat){
    if(!Number.isFinite(lon)||!Number.isFinite(lat)||lat < -90||lat>90)return null;
    let height=0;
    for(const belt of BELTS){
      let nearest=Infinity;
      for(let i=1;i<belt.line.length;i++){
        nearest=Math.min(nearest,distanceToSegmentKm({x:lon,y:lat},belt.line[i-1],belt.line[i]));
      }
      const influence=Math.exp(-0.5*(nearest/belt.widthKm)**2);
      height=Math.max(height,belt.peak*influence);
    }
    return Math.round(height);
  }
  return {sample,source:"hand-authored-mountain-belt-approximation",approximate:true};
}
module.exports={createApproximateReliefSampler,BELTS};
