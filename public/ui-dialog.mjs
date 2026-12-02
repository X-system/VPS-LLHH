let nextTitleId = 0;

export function frameDialog(dialog, {dismissible = true} = {}) {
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
