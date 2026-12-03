(() => {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const els = {
    name: $('name'), status: $('status'), statusText: $('status-text'),
    peerList: $('peer-list'), peerEmpty: $('peer-empty'),
    text: $('text'), sendText: $('send-text'), file: $('file'),
    pad: $('pad'), clearPad: $('clear-pad'),
    copyBtn: $('copy-text'), selectAllBtn: $('select-all'), pasteBtn: $('paste-text'),
    uploads: $('uploads'), inbox: $('inbox'), inboxEmpty: $('inbox-empty'),
    toast: $('toast'),
  };

  const state = { me: null, peers: [], selected: null, limits: {}, pendingText: null, padRev: 0 };
  let ws = null;
  let attempts = 0;

  // ------------------------------------------------------------- helpers

  let toastTimer;
  function toast(message) {
    els.toast.textContent = message;
    els.toast.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => els.toast.classList.remove('show'), 2600);
  }

  function formatSize(bytes) {
    const units = ['B', 'KB', 'MB', 'GB'];
    let value = bytes, unit = 0;
    while (value >= 1024 && unit < units.length - 1) { value /= 1024; unit++; }
    return `${unit === 0 ? value : value.toFixed(value < 10 ? 1 : 0)} ${units[unit]}`;
  }

  const formatTime = (ms) =>
    new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

  const initials = (name) => name.split(' ').map((w) => w[0] || '').join('').slice(0, 2).toUpperCase();

  function setStatus(stateName, label) {
    els.status.dataset.state = stateName;
    els.statusText.textContent = label;
  }

  function selectedPeer() {
    return state.peers.find((p) => p.id === state.selected) || null;
  }

  function requireTarget() {
    if (selectedPeer()) return true;
    toast('Pick a device first.');
    return false;
  }

  // ------------------------------------------------------------- rendering

  function renderPeers() {
    els.peerList.replaceChildren();
    // Drop a selection whose device has gone away.
    if (state.selected && !selectedPeer()) state.selected = null;

    for (const peer of state.peers) {
      const li = document.createElement('li');
      const button = document.createElement('button');
      button.className = 'peer';
      button.type = 'button';
      button.setAttribute('aria-pressed', String(peer.id === state.selected));

      const avatar = document.createElement('span');
      avatar.className = 'avatar';
      avatar.textContent = initials(peer.name);

      const label = document.createElement('span');
      label.textContent = peer.name;

      button.append(avatar, label);
      if (peer.id === state.selected) {
        const check = document.createElement('span');
        check.className = 'check';
        check.textContent = 'selected';
        button.append(check);
      }

      button.addEventListener('click', () => {
        state.selected = state.selected === peer.id ? null : peer.id;
        renderPeers();
      });

      li.append(button);
      els.peerList.append(li);
    }
    els.peerEmpty.hidden = state.peers.length > 0;
  }

  function addItem(node) {
    els.inbox.prepend(node);
    els.inboxEmpty.hidden = true;
  }

  function itemHeader(item) {
    const head = document.createElement('div');
    head.className = 'item-head';
    const from = document.createElement('span');
    from.className = 'item-from';
    from.textContent = item.from.name;
    const kind = document.createElement('span');
    kind.textContent = item.kind === 'text' ? 'sent text' : 'sent a file';
    const time = document.createElement('span');
    time.className = 'item-time';
    time.textContent = formatTime(item.at);
    head.append(from, kind, time);
    return head;
  }

  function renderText(item) {
    const li = document.createElement('li');
    li.className = 'item';

    const pre = document.createElement('pre');
    pre.textContent = item.text;

    const copy = document.createElement('button');
    copy.className = 'mini';
    copy.type = 'button';
    copy.textContent = 'Copy';
    copy.addEventListener('click', () => copyText(item.text, copy));

    li.append(itemHeader(item), pre, copy);
    addItem(li);
  }

  function renderFile(item) {
    const li = document.createElement('li');
    li.className = 'item';

    const line = document.createElement('div');
    line.className = 'file-line';
    const name = document.createElement('span');
    name.className = 'file-name';
    name.textContent = item.name;
    const size = document.createElement('span');
    size.className = 'file-size';
    size.textContent = formatSize(item.size);
    line.append(name, size);

    const link = document.createElement('a');
    link.className = 'button mini';
    link.href = item.url;
    link.download = item.name;
    link.textContent = 'Download';
    link.addEventListener('click', async (event) => {
      event.preventDefault();
      let alive = false;
      try {
        const response = await fetch(item.url, { method: 'HEAD' });
        alive = response.ok;
      } catch { alive = false; }

      if (!alive) {
        link.remove();
        const gone = document.createElement('span');
        gone.className = 'gone';
        gone.textContent = 'This file has expired and is no longer available.';
        li.append(gone);
        toast('This file has expired.');
        return;
      }
      // Re-trigger as a plain navigation so the browser handles the download.
      const temp = document.createElement('a');
      temp.href = item.url;
      temp.download = item.name;
      document.body.append(temp);
      temp.click();
      temp.remove();
    });

    li.append(itemHeader(item), line, link);
    addItem(li);
  }

  // ------------------------------------------------------------- clipboard

  async function copyText(text, button) {
    const flash = (ok) => {
      button.textContent = ok ? 'Copied' : 'Press Ctrl/Cmd+C';
      setTimeout(() => { button.textContent = 'Copy'; }, 1600);
    };

    if (navigator.clipboard && window.isSecureContext) {
      try {
        await navigator.clipboard.writeText(text);
        return flash(true);
      } catch { /* fall through to the legacy path */ }
    }

    // Plain-HTTP (insecure context) fallback.
    const scratch = document.createElement('textarea');
    scratch.value = text;
    scratch.setAttribute('aria-hidden', 'true');
    scratch.style.cssText = 'position:fixed;top:0;left:0;width:1px;height:1px;opacity:0;';
    document.body.append(scratch);
    scratch.focus();
    scratch.select();
    scratch.setSelectionRange(0, text.length);
    let ok = false;
    try { ok = document.execCommand('copy'); } catch { ok = false; }
    scratch.remove();
    flash(ok);
  }

  /** Append text to the composer on its own line, matching the paste-anywhere rule. */
  function appendToComposer(text) {
    els.text.value = els.text.value ? `${els.text.value}\n${text}` : text;
    els.text.focus();
  }

  /**
   * Clipboard write for the composer's icon buttons. Unlike copyText above it
   * reports back instead of relabelling the button — an icon button has an SVG
   * child, not text, so overwriting textContent would erase the icon for good.
   */
  async function writeClipboard(text) {
    try {
      if (!navigator.clipboard) throw new Error('clipboard unavailable (needs HTTPS)');
      await navigator.clipboard.writeText(text);
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err };
    }
  }

  let copyFlashTimer = null;

  async function copyComposer() {
    const text = els.text.value;
    if (!text.trim()) return toast('Nothing to copy.');
    const { ok, error } = await writeClipboard(text);
    if (!ok) return toast(`Copy failed: ${error?.message || error}`);
    els.copyBtn.classList.add('ok');
    // Restart the flash on a repeat click — the previous timer would otherwise
    // clear the check icon partway through the new one.
    clearTimeout(copyFlashTimer);
    copyFlashTimer = setTimeout(() => els.copyBtn.classList.remove('ok'), 1600);
  }

  function selectComposer() {
    els.text.focus();
    els.text.select();
  }

  async function pasteComposer() {
    let text;
    try {
      if (!navigator.clipboard) throw new Error('clipboard unavailable (needs HTTPS)');
      text = await navigator.clipboard.readText();
    } catch (err) {
      return toast(`Paste failed: ${err?.message || err}`);
    }
    if (!text) return toast('Clipboard is empty.');
    appendToComposer(text);
  }

  // ------------------------------------------------------------- shared pad

  const PAD_DEBOUNCE_MS = 150;
  let padTimer = null;

  /** Write the server's copy into the textarea without stealing the caret. */
  function applyPad(text, rev) {
    state.padRev = rev;
    if (els.pad.value === text) return;

    const start = els.pad.selectionStart;
    const end = els.pad.selectionEnd;
    els.pad.value = text;
    if (document.activeElement === els.pad) {
      els.pad.setSelectionRange(Math.min(start, text.length), Math.min(end, text.length));
    }
  }

  function sendPad() {
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    ws.send(JSON.stringify({ type: 'pad', text: els.pad.value, rev: state.padRev }));
  }

  function clearPad() {
    if (!els.pad.value) return;
    els.pad.value = '';
    sendPad();
    els.pad.focus();
  }

  // ------------------------------------------------------------- sending

  function sendText() {
    if (!requireTarget()) return;
    const text = els.text.value;
    if (!text.trim()) return toast('Nothing to send.');
    if (!ws || ws.readyState !== WebSocket.OPEN) return toast('Not connected.');
    ws.send(JSON.stringify({ type: 'text', to: state.selected, text }));
    // Keep the text in the box until the server acks it — a rejection must not
    // destroy what the user pasted.
    state.pendingText = text;
  }

  function sendFiles(fileList) {
    if (!requireTarget()) return;
    for (const file of fileList) uploadFile(file, state.selected);
  }

  function uploadFile(file, targetId) {
    const li = document.createElement('li');
    const head = document.createElement('div');
    head.className = 'up-head';
    const name = document.createElement('span');
    name.className = 'up-name';
    name.textContent = file.name;
    const status = document.createElement('span');
    status.className = 'up-state';
    status.textContent = '0%';
    head.append(name, status);
    const bar = document.createElement('div');
    bar.className = 'bar';
    const fill = document.createElement('i');
    bar.append(fill);
    li.append(head, bar);
    els.uploads.prepend(li);

    const settle = (text, kind) => {
      status.textContent = text;
      status.className = `up-state ${kind}`;
      bar.remove();
      if (kind === 'ok') setTimeout(() => li.remove(), 4000);
    };

    const limit = state.limits.maxFileBytes;
    if (limit && file.size > limit) {
      return settle(`Too large (max ${formatSize(limit)})`, 'bad');
    }

    const params = new URLSearchParams({ to: targetId, from: state.me?.id || '', name: file.name });
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `/upload?${params}`);

    xhr.upload.addEventListener('progress', (event) => {
      if (!event.lengthComputable || !event.total) return;
      const pct = Math.round((event.loaded / event.total) * 100);
      status.textContent = `${pct}%`;
      fill.style.width = `${pct}%`;
    });

    xhr.addEventListener('load', () => {
      if (xhr.status === 200) return settle('Sent', 'ok');
      let message = `Failed (${xhr.status})`;
      try {
        const body = JSON.parse(xhr.responseText);
        if (body && body.error) message = body.error;
      } catch { /* keep the status-code message */ }
      settle(message, 'bad');
      toast(message);
    });

    xhr.addEventListener('error', () => settle('Upload failed', 'bad'));
    xhr.addEventListener('abort', () => settle('Cancelled', 'bad'));
    xhr.send(file);
  }

  // ------------------------------------------------------------- connection

  /**
   * The server names us from the User-Agent sent with the upgrade, which on
   * Android is only ever the generic "Android". Chromium exposes the actual
   * hardware model to the page, so swap it in when we have it.
   */
  async function refineDeviceName() {
    if (!navigator.userAgentData?.getHighEntropyValues || !state.me) return;
    let model = '';
    try {
      ({ model } = await navigator.userAgentData.getHighEntropyValues(['model']));
    } catch {
      return;
    }
    if (!model) return;
    const better = state.me.name.replace(/^\S+/, model);
    if (better !== state.me.name && ws?.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: 'rename', name: better }));
    }
  }

  function connect() {
    const scheme = location.protocol === 'https:' ? 'wss' : 'ws';
    ws = new WebSocket(`${scheme}://${location.host}/ws`);

    ws.addEventListener('open', () => {
      attempts = 0;
      setStatus('online', 'Connected');
    });

    ws.addEventListener('message', (event) => {
      let message;
      try { message = JSON.parse(event.data); } catch { return; }

      switch (message.type) {
        case 'welcome':
          state.me = message.you;
          state.limits = message.limits || {};
          state.peers = message.peers || [];
          applyPad(message.pad?.text || '', message.pad?.rev || 0);
          if (document.activeElement !== els.name) els.name.value = state.me.name;
          renderPeers();
          refineDeviceName();
          break;
        case 'peers':
          state.peers = message.peers || [];
          renderPeers();
          break;
        case 'renamed':
          if (state.me) state.me.name = message.name;
          if (document.activeElement !== els.name) els.name.value = message.name;
          break;
        case 'pad':
          applyPad(message.text, message.rev);
          break;
        case 'pad-ack':
          state.padRev = message.rev;
          break;
        case 'inbox':
          if (message.item.kind === 'text') renderText(message.item);
          else renderFile(message.item);
          break;
        case 'sent': {
          const to = state.peers.find((p) => p.id === message.to);
          toast(`Sent to ${to?.name || 'device'}.`);
          if (message.kind === 'text' && els.text.value === state.pendingText) {
            els.text.value = '';
          }
          state.pendingText = null;
          break;
        }
        case 'error':
          toast(message.message);
          break;
      }
    });

    ws.addEventListener('close', () => {
      state.peers = [];
      renderPeers();
      const delay = Math.min(5000, 500 * 2 ** attempts++);
      setStatus('offline', 'Disconnected — reconnecting…');
      setTimeout(connect, delay);
    });

    ws.addEventListener('error', () => ws.close());
  }

  // ------------------------------------------------------------- events

  els.sendText.addEventListener('click', sendText);
  els.copyBtn.addEventListener('click', copyComposer);
  els.selectAllBtn.addEventListener('click', selectComposer);
  els.pasteBtn.addEventListener('click', pasteComposer);
  els.clearPad.addEventListener('click', clearPad);

  els.pad.addEventListener('input', () => {
    // Coalesce a burst of keystrokes into a single update.
    padTimer = setTimeout(sendPad, PAD_DEBOUNCE_MS);
  });

  els.text.addEventListener('keydown', (event) => {
    if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
      event.preventDefault();
      sendText();
    }
  });

  els.file.addEventListener('change', () => {
    if (els.file.files.length) sendFiles(els.file.files);
    els.file.value = '';
  });

  function commitName() {
    const name = els.name.value.trim().slice(0, 32);
    if (!name) {
      els.name.value = state.me?.name || '';
      return;
    }
    if (name === state.me?.name) return;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: 'rename', name }));
    }
  }
  els.name.addEventListener('change', commitName);
  els.name.addEventListener('blur', commitName);
  els.name.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') els.name.blur();
  });

  // Paste anywhere outside the textarea drops the text into the composer.
  document.addEventListener('paste', (event) => {
    if (event.target === els.text || event.target === els.name) return;
    const text = event.clipboardData?.getData('text');
    if (!text) return;
    event.preventDefault();
    appendToComposer(text);
  });

  let dragDepth = 0;
  const hasFiles = (event) => [...(event.dataTransfer?.types || [])].includes('Files');

  window.addEventListener('dragenter', (event) => {
    if (!hasFiles(event)) return;
    dragDepth++;
    document.body.classList.add('dragging');
  });
  window.addEventListener('dragover', (event) => {
    if (hasFiles(event)) event.preventDefault();
  });
  window.addEventListener('dragleave', () => {
    if (--dragDepth <= 0) { dragDepth = 0; document.body.classList.remove('dragging'); }
  });
  window.addEventListener('drop', (event) => {
    if (!hasFiles(event)) return;
    event.preventDefault();
    dragDepth = 0;
    document.body.classList.remove('dragging');
    if (event.dataTransfer.files.length) sendFiles(event.dataTransfer.files);
  });

  renderPeers();
  connect();
})();
