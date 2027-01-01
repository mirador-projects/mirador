declare module '*.css';
declare module '*.txt' {
  const text: string;
  export default text;
}

declare module 'prettier-plugin-ini';
declare module 'prettier-plugin-properties';
declare module 'prettier-plugin-svelte/browser';
declare module 'prettier-plugin-java';