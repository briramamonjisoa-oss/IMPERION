"use strict";

const SIZE = 5;
const nodeId = (x,y) => `street-${x}-${y}`;
function createUrbanStreetGraph(seed="imperion") {
  // A compact gameplay arena: intersections form a connected street grid.
  // Seed is retained for future visual variation; it never encodes real geography.
  const nodes=[];
  for(let y=0;y<SIZE;y++)for(let x=0;x<SIZE;x++)nodes.push({id:nodeId(x,y),x,y});
  const edges=[];
  for(const node of nodes){
    for(const [dx,dy] of [[1,0],[-1,0],[0,1],[0,-1]]){
      const x=node.x+dx,y=node.y+dy;
      if(x>=0&&x<SIZE&&y>=0&&y<SIZE)edges.push({from:node.id,to:nodeId(x,y),cost:1});
    }
  }
  return {id:String(seed),nodes,edges};
}
function findUrbanRoute(graph,startId,targetId){
  const nodeMap=new Map(graph.nodes.map(n=>[n.id,n]));
  if(!nodeMap.has(startId)||!nodeMap.has(targetId))return null;
  const adjacency=new Map(graph.nodes.map(n=>[n.id,[]]));
  for(const edge of graph.edges||[])if(adjacency.has(edge.from)&&adjacency.has(edge.to)&&Number.isFinite(edge.cost)&&edge.cost>0)adjacency.get(edge.from).push(edge);
  const distance=new Map([[startId,0]]),previous=new Map(),open=new Set([startId]);
  const heuristic=id=>{const a=nodeMap.get(id),b=nodeMap.get(targetId);return Math.abs(a.x-b.x)+Math.abs(a.y-b.y)};
  while(open.size){
    let current=null,best=Infinity;
    for(const id of open){const score=distance.get(id)+heuristic(id);if(score<best){best=score;current=id}}
    if(current===targetId){const path=[current];while(previous.has(path[0]))path.unshift(previous.get(path[0]));return path}
    open.delete(current);
    for(const edge of adjacency.get(current)||[]){
      const candidate=distance.get(current)+edge.cost;
      if(candidate<(distance.get(edge.to)??Infinity)){distance.set(edge.to,candidate);previous.set(edge.to,current);open.add(edge.to)}
    }
  }
  return null;
}
module.exports={createUrbanStreetGraph,findUrbanRoute,nodeId};
