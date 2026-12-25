/** vt-pbf ships no types: the one function the tests use to write vector tiles. */
declare module 'vt-pbf' {
  const vtpbf: { fromVectorTileJs(tile: unknown): Uint8Array };
  export default vtpbf;
}
