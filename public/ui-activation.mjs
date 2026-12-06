// Original monoline Chinese lettering. Each path follows a pen movement;
// this is vector artwork, not a remotely loaded font or a fade-in text effect.
const strokes = [
  'M83 39 C76 63 60 90 42 103',
  'M69 77 C65 108 62 142 65 162',
  'M125 39 C119 59 111 76 100 87',
  'M117 65 C140 60 164 57 179 60 C182 64 174 76 168 81',
  'M145 78 C146 99 147 132 143 155 C141 166 132 161 123 152',
  'M118 98 C111 118 102 132 91 140',
  'M162 102 C171 111 181 126 185 137 C192 147 205 130 214 111',
  'M245 42 C241 70 231 99 221 115 C237 117 257 130 271 145',
  'M219 87 C239 83 260 80 276 77 C274 112 254 148 224 158',
  'M286 57 C302 52 324 48 337 52 C334 65 320 79 307 87 C314 99 318 123 314 151 C312 165 300 161 290 152',
  'M275 108 C299 104 322 100 345 100 C357 101 366 97 374 90'
];
export function handwriting() {
  return `<svg class="hello-lettering" viewBox="20 15 380 180" role="img" aria-label="你好"><defs><linearGradient id="hello-ink" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#589fe8"/><stop offset=".42" stop-color="#536ed0"/><stop offset=".76" stop-color="#9c79ce"/><stop offset="1" stop-color="#d899b8"/></linearGradient><linearGradient id="hello-sheen"><stop stop-color="#ffffff" stop-opacity=".85"/><stop offset=".5" stop-color="#ffffff" stop-opacity=".08"/><stop offset="1" stop-color="#ffffff" stop-opacity=".6"/></linearGradient></defs>${strokes.map((d,i)=>`<g class="hello-pen"><path class="hello-stroke" pathLength="1" d="${d}"/><path class="hello-highlight" pathLength="1" d="${d}"/></g>`).join('')}</svg>`;
}

export function welcomeActivation(root, {activate, advance}) {
  root.innerHTML = `<main class="activation-welcome"><div class="activation-halo" aria-hidden="true"></div><div class="activation-ripple" aria-hidden="true"></div><section><div class="activation-hello">${handwriting()}</div><div class="activation-copy"><span class="activation-eyebrow">LLHH · 从此连接</span><h1>欢迎使用 LLHH</h1><p>从这里开始，让每一条线路尽在掌握。</p></div><button type="button" class="activation-start"><span>立即激活</span></button><p class="activation-error" role="alert" hidden></p><span class="activation-live" role="status" aria-live="polite"></span></section></main>`;
  const welcome = root.querySelector('.activation-welcome'), button = root.querySelector('.activation-start'), error = root.querySelector('[role=alert]'), live = root.querySelector('[role=status]');
  let confirmed = false;
  button.onclick = async () => {
    if (button.disabled) return;button.disabled = true;button.setAttribute('aria-busy', 'true');error.hidden = true;welcome.classList.add('is-activating');live.textContent = '正在激活面板';
    try {
      if (!confirmed) {await activate();confirmed = true;}if (!welcome.isConnected) return;
      welcome.classList.add('is-activated');live.textContent = '激活成功，正在进入设置';
      if (!matchMedia('(prefers-reduced-motion: reduce)').matches) await new Promise(resolve => setTimeout(resolve, 850));
      if (welcome.isConnected) await advance();
    } catch (e) {
      if (!welcome.isConnected) return;welcome.classList.remove('is-activating', 'is-activated');button.disabled = false;button.removeAttribute('aria-busy');error.hidden = false;error.textContent = confirmed ? '面板已激活，暂未取得配置页，请重试。' : e.message || '激活未完成，请重试';if (confirmed) button.querySelector('span').textContent = '继续配置';live.textContent = '';
    }
  };
}

// Loading lives in an absolute overlay, so it never participates in menu layout.
export async function navigationFeedback(root, page, operation) {
  let owner;
  const clear = button => {button?.removeAttribute('data-nav-loading');button?.removeAttribute('aria-busy');button?.style.removeProperty('--nav-loading-color');};
  const mark = () => {const next = [...root.querySelectorAll('.nav [data-page]')].find(b => b.dataset.page === page);if (next && next !== owner) {clear(owner);owner = next;}if (owner) {if(!owner.hasAttribute('data-nav-loading'))owner.style.setProperty('--nav-loading-color',getComputedStyle(owner).color);owner.dataset.navLoading = '';owner.setAttribute('aria-busy', 'true');}};
  mark();const watcher = new MutationObserver(mark);watcher.observe(root, {childList: true, subtree: true});
  try {return await operation();} finally {watcher.disconnect();clear(owner);}
}
