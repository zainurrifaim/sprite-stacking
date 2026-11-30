"use strict";

importScripts("world.js");

self.onmessage = ({data:{id, cx, cy}}) => {
  const tile = CoastWorld.terrainChunk(cx, cy);
  self.postMessage({id, tile}, [tile.pixels.buffer]);
};
