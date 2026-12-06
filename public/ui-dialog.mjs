let nextTitleId = 0;
let scrollLockInstalled = false;

function installModalScrollLock() {
  if (scrollLockInstalled) return;
  scrollLockInstalled = true;
  let saved = null, opened = [];
  const root = document.documentElement, body = document.body;
  function sync() {
    const current = [...document.querySelectorAll('dialog[open]')];
    opened = opened.filter(d => current.includes(d));
    for (const d of current) if (!opened.includes(d)) opened.push(d);
    if (opened.length && !saved) {
      saved = {x: scrollX, y: scrollY, root: Object.fromEntries(['overflow','scrollbarGutter','scrollBehavior'].map(k=>[k,root.style[k]])), body: Object.fromEntries(['position','top','left','width','overflow'].map(k=>[k,body.style[k]]))};
      const width = root.clientWidth;
      root.style.overflow = 'hidden';
      root.style.scrollbarGutter = 'stable';
      root.style.scrollBehavior = 'auto';
      Object.assign(body.style, {position: 'fixed', top: -saved.y + 'px', left: -saved.x + 'px', width: width + 'px', overflow: 'hidden'});
    } else if (!opened.length && saved) {
      const previous = saved; saved = null;
      Object.assign(root.style, previous.root);
      Object.assign(body.style, previous.body);
      const behavior = root.style.scrollBehavior;
      root.style.scrollBehavior = 'auto';
      window.scrollTo(previous.x, previous.y);
      root.style.scrollBehavior = behavior;
    }
  }
  const guard = event => {
    const top = opened.at(-1);
    if (top && !top.contains(event.target)) event.preventDefault();
  };
  new MutationObserver(sync).observe(body, {subtree: true, childList: true, attributes: true, attributeFilter: ['open']});
  document.addEventListener('close', sync, true);
  document.addEventListener('wheel', guard, {capture: true, passive: false});
  document.addEventListener('touchmove', guard, {capture: true, passive: false});
  window.addEventListener('resize', () => {if (saved) body.style.width = root.clientWidth + 'px';});
  sync();
}

export function frameDialog(dialog, {dismissible = true} = {}) {
  installModalScrollLock();
  let header = dialog.querySelector(':scope > .dialog-heading, :scope > header');
  if (!header) {
    header = document.createElement('header');
    const title = dialog.querySelector(':scope > h2');
    if (title) header.append(title);
    dialog.prepend(header);
  }
  dialog.classList.add('panel-dialog');
  header.classList.add('panel-dialog-header');
  const title = header.querySelector('h2');
  if (title) {
    title.id ||= 'panel-dialog-title-' + ++nextTitleId;
    dialog.setAttribute('aria-labelledby', title.id);
  }
  let close = header.querySelector('button');
  if (!close && dismissible) {
    close = document.createElement('button');
    close.type = 'button';
    close.setAttribute('aria-label', '关闭弹窗');
    close.textContent = '×';
    close.addEventListener('click', () => {
      // Run the same cleanup and guards as the Escape key.
      if (typeof dialog.requestClose === 'function') dialog.requestClose();
      else if (dialog.dispatchEvent(new Event('cancel', {cancelable: true}))) dialog.close();
    });
    header.append(close);
  }
  close?.classList.add('panel-dialog-close');

  const body = document.createElement('div');
  body.className = 'panel-dialog-body';
  for (const node of [...dialog.childNodes]) if (node !== header) body.append(node);
  dialog.append(body);
}

export function pinUserEditorActions(dialog) {
  const form = dialog.querySelector('form');
  const actions = form.querySelector('.user-detail-footer');
  form.id = dialog.getAttribute('aria-labelledby') + '-form';
  actions.querySelector('[type=submit]').setAttribute('form', form.id);
  actions.classList.add('panel-dialog-footer');
  dialog.append(actions);
}
