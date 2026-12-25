"use strict";
// Approximate strategic mountain-pass corridors. Coordinates are illustrative,
// not verified trail, road, or elevation survey data.
const PASSES=[
{name:"Col du Mont Cenis",x:6.9,y:45.2,radiusKm:38},
{name:"Col du Brenner",x:11.5,y:47.0,radiusKm:38},
{name:"Grand-Saint-Bernard",x:7.2,y:45.9,radiusKm:32},
{name:"Somport",x:-0.4,y:42.8,radiusKm:28},
{name:"Khyber Pass",x:71.1,y:34.1,radiusKm:45},
{name:"Bolan Pass",x:67.4,y:29.5,radiusKm:42},
{name:"Karakoram corridor",x:76.5,y:36.4,radiusKm:55},
{name:"Salang corridor",x:68.9,y:35.3,radiusKm:45},
{name:"Tian Shan corridor",x:79.0,y:42.0,radiusKm:55},
{name:"Andes central corridor",x:-70.5,y:-33.5,radiusKm:55},
{name:"Rockies southern corridor",x:-106.5,y:39.0,radiusKm:45},
{name:"Atlas Tizi n'Tichka",x:-7.4,y:31.3,radiusKm:35}
];
function distanceKm(a,b){
 const lat=(a.y+b.y)*Math.PI/360;
 return Math.hypot((((a.x-b.x+540)%360)-180)*111.32*Math.cos(lat),(a.y-b.y)*111.32);
}
function createApproximatePassSampler(){
 function costFactor(a,b){
  const mid={x:(a.x+(((b.x-a.x+540)%360)-180)/2+540)%360-180,y:(a.y+b.y)/2};
  let best=Infinity;
  for(const pass of PASSES)best=Math.min(best,distanceKm(mid,{x:pass.x,y:pass.y})/pass.radiusKm);
  // A pass eases, but never eliminates, the surrounding terrain movement cost.
  return best<=1?0.35:1;
 }
 return {costFactor,source:"schematic-mountain-pass-corridors",approximate:true,passes:PASSES};
}
module.exports={createApproximatePassSampler,PASSES};
