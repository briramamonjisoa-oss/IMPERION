"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {createUrbanStreetGraph,findUrbanRoute}=require("../server/urban-routing");
test("urban street graph connects opposite districts",()=>{
 const graph=createUrbanStreetGraph("battle-1");
 const route=findUrbanRoute(graph,"street-0-2","street-4-2");
 assert.deepEqual(route,["street-0-2","street-1-2","street-2-2","street-3-2","street-4-2"]);
});
test("urban routing rejects unknown intersections",()=>{
 const graph=createUrbanStreetGraph("battle-2");
 assert.equal(findUrbanRoute(graph,"street-0-0","unknown"),null);
});
test("urban route is deterministic and traverses adjacent streets",()=>{
 const graph=createUrbanStreetGraph("battle-3");
 const route=findUrbanRoute(graph,"street-4-4","street-0-1");
 assert.ok(route);
 for(let i=1;i<route.length;i++){
  const a=graph.nodes.find(n=>n.id===route[i-1]),b=graph.nodes.find(n=>n.id===route[i]);
  assert.equal(Math.abs(a.x-b.x)+Math.abs(a.y-b.y),1);
 }
});


test("urban graph returns a one-node route when origin equals destination",()=>{
 const graph=createUrbanStreetGraph("same-node");
 assert.deepEqual(findUrbanRoute(graph,"street-3-3","street-3-3"),["street-3-3"]);
});

test("urban graph does not invent a route when the destination is disconnected",()=>{
 const graph=createUrbanStreetGraph("disconnected");
 graph.edges=graph.edges.filter(edge=>edge.from!=="street-4-4"&&edge.to!=="street-4-4");
 assert.equal(findUrbanRoute(graph,"street-0-0","street-4-4"),null);
});
