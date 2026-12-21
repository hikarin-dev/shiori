// source-paste-preload.cjs — the preload of the window a source's sign-in cookies are pasted in (source-sign-in.js,
// source-paste.html): one password field for each cookie the source names, each labelled by its name. Keep hands what
// was typed to the main process once (its one message) and empties the fields; once it is kept the window says so,
// and nothing more. Cancel, or Close, closes the window.
const { ipcRenderer } = require('electron');

window.addEventListener('DOMContentLoaded', () => {
  const asked = new URLSearchParams(location.search);
  const names = (asked.get('names') || '').split(' ').filter(Boolean);
  document.getElementById('site').textContent = asked.get('site') || '';
  const fields = names.map((name, at) => {
    const label = document.createElement('label');
    label.htmlFor = `cookie-${at}`;
    label.textContent = name;
    const input = document.createElement('input');
    Object.assign(input, { id: `cookie-${at}`, type: 'password', autocomplete: 'off', spellcheck: false, required: true });
    document.getElementById('fields').append(label, input);
    return [name, input];
  });
  fields[0]?.[1].focus();
  const form = document.getElementById('paste');
  const failed = document.getElementById('failed');
  for (const id of ['cancel', 'close']) document.getElementById(id).addEventListener('click', () => window.close());
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const values = Object.fromEntries(fields.map(([name, input]) => [name, input.value]));
    for (const [, input] of fields) input.value = '';
    failed.hidden = true;
    ipcRenderer.invoke('shiori:source-paste', values).then((out) => {
      if (out?.kept) {
        form.hidden = true;
        document.getElementById('kept').hidden = false;
        document.getElementById('close').focus();
      } else {
        failed.textContent = `Not kept: ${out?.says ?? 'try again'}.`;
        failed.hidden = false;
      }
    });
  });
});
