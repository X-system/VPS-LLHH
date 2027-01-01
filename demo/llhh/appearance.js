// Blocking head script. Prefer a server-provided theme, then the local preference.
(()=>{
 const root=document.documentElement;
 let mode=root.dataset.theme;
 if(!mode)try{mode=localStorage.getItem('llhh-demo-theme')||sessionStorage.getItem('demoAppearance')}catch{}
 if(!['auto','light','dark'].includes(mode))mode='auto';
 const dark=mode==='dark'||(mode==='auto'&&matchMedia('(prefers-color-scheme: dark)').matches);
 root.dataset.theme=dark?'dark':'light';
 document.querySelector('meta[name="color-scheme"]').content=root.dataset.theme;
 document.querySelector('meta[name="theme-color"]').content=dark?'#0c1220':'#eff4fb';
})();
