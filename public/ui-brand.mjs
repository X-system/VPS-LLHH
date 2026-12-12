const base=new URL('.',import.meta.url).href;
export function logoLoader(){return `<picture class="brand-loader" aria-hidden="true"><source media="(prefers-reduced-motion: reduce)" srcset="${base}app-icon.png"><img src="${base}app-loader.svg" width="110" height="110" alt=""></picture>`;}
