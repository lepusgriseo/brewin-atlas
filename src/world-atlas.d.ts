// esbuild inlines this TopoJSON into main.js, so the plugin needs no files beyond the three the
// community directory installs. TypeScript only needs to know the module exists.
declare module "world-atlas/countries-50m.json" {
  const topology: unknown;
  export default topology;
}
