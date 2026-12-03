"use strict";

// The page passes its cache-busting version in this worker's URL; pass it on to the scripts.
const version = self.location.search;
importScripts("track.js" + version, "terrain.js" + version);

// Builds one terrain chunk per message.
self.onmessage = ({data: {id, cx, cy}}) => {
  const tile = PassWorld.terrainChunk(cx, cy);
  self.postMessage({id, tile}, [tile.pixels.buffer]);
};
