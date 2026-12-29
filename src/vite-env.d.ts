declare module '*.svg' {
  const src: string;
  export default src;
}

declare module '*.css?inline' {
  const css: string;
  export default css;
}
