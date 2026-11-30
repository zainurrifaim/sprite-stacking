"use strict";

importScripts("world.js");

// Builds one terrain chunk or one navigation-map tile per message.
self.onmessage = ({data:{id, kind, cx, cy}}) => {
  if (kind === "map") {
    const tile = CoastWorld.mapTile(cx, cy);
    self.postMessage({id, tile}, [tile.pixels.buffer]);
    return;
  }
  const tile = CoastWorld.terrainChunk(cx, cy);
  self.postMessage({id, tile}, [tile.pixels.buffer, tile.rows.buffer]);
};
