(() => {
  const CONCURRENCY = 3;
  const $ = (id) => document.getElementById(id);

  const els = {
    conn: $('conn'),
    device: $('device'),
    photoInput: $('photoInput'),
    fileInput: $('fileInput'),
    dropzone: $('dropzone'),
    offline: $('offlineBanner'),
    queue: $('queue'),
    list: $('list'),
    qTitle: $('qTitle'),
    qSub: $('qSub'),
    qBar: $('qBar'),
    retryAll: $('retryAll'),
    clearDone: $('clearDone'),
    toast: $('toast'),
  };

  const ICONS = {
    image: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="8.5" cy="8.5" r="1.8"/><path d="m21 15-5-5L5 21"/></svg>',
    video: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="5" width="14" height="14" rx="2"/><path d="m16 10 6-3v10l-6-3"/></svg>',
    file: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/></svg>',
    retry: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12a9 9 0 0 1 15.5-6.2L21 8"/><path d="M21 3v5h-5"/></svg>',
    cancel: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 6l12 12M18 6 6 18"/></svg>',
  };

  const tasks = [];
  let nextId = 1;
  let active = 0;
  let wakeLock = null;
  let speedSamples = [];

  // ---------- helpers ----------

  function formatBytes(n) {
    if (!Number.isFinite(n)) return '';
    if (n < 1024) return `${n} B`;
    const units = ['KB', 'MB', 'GB', 'TB'];
    let i = -1;
    do { n /= 1024; i++; } while (n >= 1024 && i < units.length - 1);
    return `${n.toFixed(n < 10 ? 1 : 0)} ${units[i]}`;
  }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  let toastTimer;
  function toast(msg) {
    els.toast.textContent = msg;
    els.toast.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => els.toast.classList.remove('show'), 2600);
  }

  function kindOf(file) {
    if (file.type.startsWith('image/') || /\.(heic|heif|jpe?g|png|gif|webp)$/i.test(file.name)) return 'image';
    if (file.type.startsWith('video/') || /\.(mov|mp4|m4v)$/i.test(file.name)) return 'video';
    return 'file';
  }

  // ---------- connection ----------

  let online = null;
  async function ping() {
    try {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), 5000);
      const res = await fetch('/api/ping', { cache: 'no-store', signal: ctrl.signal });
      clearTimeout(t);
      if (res.status === 401) {
        location.reload();
        return;
      }
      const data = await res.json();
      if (data.device) els.device.textContent = data.device;
      setOnline(true);
    } catch {
      setOnline(false);
    }
  }

  function setOnline(v) {
    if (online === v) return;
    online = v;
    els.conn.classList.remove('checking');
    els.conn.classList.toggle('offline', !v);
    els.conn.textContent = v ? '已连接' : '未连接';
    els.offline.hidden = v;
  }

  ping();
  setInterval(ping, 8000);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) {
      ping();
      pump();
    }
  });

  // ---------- picking ----------

  $('pickPhotos').addEventListener('click', () => els.photoInput.click());
  $('pickFiles').addEventListener('click', () => els.fileInput.click());
  for (const input of [els.photoInput, els.fileInput]) {
    input.addEventListener('change', () => {
      addFiles(input.files);
      input.value = '';
    });
  }

  const dz = els.dropzone;
  ['dragenter', 'dragover'].forEach((ev) =>
    document.addEventListener(ev, (e) => {
      if (!e.dataTransfer || !Array.from(e.dataTransfer.types).includes('Files')) return;
      e.preventDefault();
      dz.classList.add('over');
    }),
  );
  ['dragleave', 'drop'].forEach((ev) =>
    document.addEventListener(ev, (e) => {
      if (ev === 'dragleave' && e.relatedTarget) return;
      dz.classList.remove('over');
    }),
  );
  document.addEventListener('drop', (e) => {
    if (!e.dataTransfer || !e.dataTransfer.files.length) return;
    e.preventDefault();
    addFiles(e.dataTransfer.files);
  });

  function addFiles(fileList) {
    const files = Array.from(fileList || []);
    if (!files.length) return;
    for (const file of files) {
      const task = { id: nextId++, file, kind: kindOf(file), status: 'queued', loaded: 0, xhr: null, error: '', savedAs: '' };
      task.el = renderTask(task);
      els.list.prepend(task.el);
      tasks.push(task);
    }
    els.queue.hidden = false;
    pump();
    updateSummary();
  }

  // ---------- rendering ----------

  function renderTask(task) {
    const row = document.createElement('div');
    row.className = 'file-row';
    const thumb = document.createElement('div');
    thumb.className = 'thumb';
    if (task.kind === 'image' && task.file.size < 60 * 1024 * 1024) {
      const img = document.createElement('img');
      img.alt = '';
      img.loading = 'lazy';
      img.decoding = 'async';
      task.objectUrl = URL.createObjectURL(task.file);
      img.src = task.objectUrl;
      img.onerror = () => { thumb.innerHTML = ICONS.image; };
      thumb.appendChild(img);
    } else {
      thumb.innerHTML = ICONS[task.kind];
    }
    row.appendChild(thumb);

    const main = document.createElement('div');
    main.className = 'file-main';
    main.innerHTML = `<div class="file-name">${escapeHtml(task.file.name || '未命名文件')}</div>
      <div class="file-meta"><span class="size">${formatBytes(task.file.size)}</span><span class="state">等待中</span></div>
      <div class="progress"><span></span></div>`;
    row.appendChild(main);

    const action = document.createElement('button');
    action.className = 'icon-btn';
    action.type = 'button';
    action.addEventListener('click', () => {
      if (task.status === 'error' || task.status === 'canceled') retry(task);
      else if (task.status === 'uploading' || task.status === 'queued') cancel(task);
    });
    row.appendChild(action);

    task.refs = {
      state: main.querySelector('.state'),
      bar: main.querySelector('.progress'),
      fill: main.querySelector('.progress > span'),
      action,
      name: main.querySelector('.file-name'),
    };
    paintTask(task);
    return row;
  }

  function paintTask(task) {
    const r = task.refs;
    const pct = task.file.size ? Math.min(100, (task.loaded / task.file.size) * 100) : task.status === 'done' ? 100 : 0;
    r.fill.style.width = `${pct}%`;
    r.bar.classList.toggle('done', task.status === 'done');
    r.bar.classList.toggle('error', task.status === 'error');
    r.bar.hidden = task.status === 'done';

    let text = '';
    let cls = '';
    if (task.status === 'queued') text = '等待中';
    else if (task.status === 'uploading') text = `${Math.floor(pct)}%`;
    else if (task.status === 'done') {
      text = task.savedAs && task.savedAs !== task.file.name ? `已保存为 ${task.savedAs}` : '已保存到 Mac';
      cls = 'ok';
    } else if (task.status === 'error') {
      text = task.error || '发送失败';
      cls = 'err';
    } else if (task.status === 'canceled') text = '已取消';
    r.state.textContent = text;
    r.state.className = `state ${cls}`;

    const showAction = task.status !== 'done';
    r.action.hidden = !showAction;
    if (task.status === 'error' || task.status === 'canceled') {
      r.action.innerHTML = ICONS.retry;
      r.action.setAttribute('aria-label', '重试');
    } else {
      r.action.innerHTML = ICONS.cancel;
      r.action.setAttribute('aria-label', '取消');
    }
  }

  function updateSummary() {
    const relevant = tasks.filter((t) => t.status !== 'canceled');
    const total = relevant.reduce((s, t) => s + t.file.size, 0);
    const loaded = relevant.reduce((s, t) => s + (t.status === 'done' ? t.file.size : t.loaded), 0);
    const done = relevant.filter((t) => t.status === 'done').length;
    const failed = relevant.filter((t) => t.status === 'error').length;
    const pending = relevant.filter((t) => t.status === 'queued' || t.status === 'uploading').length;

    const pct = total ? (loaded / total) * 100 : relevant.length && done === relevant.length ? 100 : 0;
    els.qBar.querySelector('span').style.width = `${pct}%`;
    els.qBar.classList.toggle('done', pending === 0 && failed === 0 && done > 0);
    els.qBar.classList.toggle('error', pending === 0 && failed > 0);

    if (pending > 0) {
      els.qTitle.textContent = `正在发送 · 已完成 ${done} / ${relevant.length}`;
      const speed = currentSpeed();
      const remain = speed > 0 ? Math.ceil((total - loaded) / speed) : 0;
      els.qSub.textContent = `${formatBytes(loaded)} / ${formatBytes(total)}${speed > 0 ? ` · ${formatBytes(speed)}/s` : ''}${remain > 0 ? ` · 约 ${formatDuration(remain)}` : ''}`;
    } else if (failed > 0) {
      els.qTitle.textContent = `${failed} 个文件发送失败`;
      els.qSub.textContent = `成功 ${done} 个 · ${formatBytes(loaded)}`;
    } else if (done > 0) {
      els.qTitle.textContent = `全部完成，共 ${done} 个文件`;
      els.qSub.textContent = `${formatBytes(total)} 已保存到 Mac`;
    } else {
      els.qTitle.textContent = '没有正在发送的文件';
      els.qSub.textContent = '';
    }

    els.retryAll.hidden = failed === 0 || pending > 0;
    els.clearDone.hidden = pending > 0 || relevant.length === 0;
    els.queue.hidden = tasks.length === 0;
  }

  function formatDuration(s) {
    if (s < 60) return `${s} 秒`;
    const m = Math.floor(s / 60);
    if (m < 60) return `${m} 分 ${s % 60} 秒`;
    return `${Math.floor(m / 60)} 小时 ${m % 60} 分`;
  }

  // ---------- upload engine ----------

  function totalLoaded() {
    return tasks.reduce((s, t) => s + (t.status === 'done' ? t.file.size : t.loaded), 0);
  }

  function currentSpeed() {
    if (speedSamples.length < 2) return 0;
    const a = speedSamples[0];
    const b = speedSamples[speedSamples.length - 1];
    const dt = (b.t - a.t) / 1000;
    return dt > 0 ? Math.max(0, (b.bytes - a.bytes) / dt) : 0;
  }

  setInterval(() => {
    if (active === 0) {
      speedSamples = [];
      return;
    }
    speedSamples.push({ t: performance.now(), bytes: totalLoaded() });
    if (speedSamples.length > 6) speedSamples.shift();
    updateSummary();
  }, 1000);

  function pump() {
    while (active < CONCURRENCY) {
      const task = tasks.find((t) => t.status === 'queued');
      if (!task) break;
      start(task);
    }
    if (active > 0) acquireWakeLock();
    else releaseWakeLock();
  }

  function start(task) {
    active++;
    task.status = 'uploading';
    task.loaded = 0;
    task.error = '';
    paintTask(task);

    const xhr = new XMLHttpRequest();
    task.xhr = xhr;
    xhr.open('POST', '/api/upload');
    xhr.setRequestHeader('X-File-Name', encodeURIComponent(task.file.name || 'file'));
    if (task.file.lastModified) xhr.setRequestHeader('X-File-Mtime', String(task.file.lastModified));
    xhr.setRequestHeader('Content-Type', 'application/octet-stream');

    let lastPaint = 0;
    xhr.upload.onprogress = (e) => {
      task.loaded = e.loaded;
      const now = performance.now();
      if (now - lastPaint > 120) {
        lastPaint = now;
        paintTask(task);
        updateSummary();
      }
    };

    const finish = (status, error, savedAs) => {
      if (task.xhr !== xhr) return;
      task.xhr = null;
      active--;
      task.status = status;
      task.error = error || '';
      if (status === 'done') {
        task.loaded = task.file.size;
        task.savedAs = savedAs || '';
      }
      paintTask(task);
      updateSummary();
      pump();
      if (active === 0 && !tasks.some((t) => t.status === 'queued')) onBatchFinished();
    };

    xhr.onload = () => {
      let body = {};
      try { body = JSON.parse(xhr.responseText); } catch {}
      if (xhr.status >= 200 && xhr.status < 300) finish('done', '', body.name);
      else finish('error', body.error || `发送失败 (${xhr.status})`);
    };
    xhr.onerror = () => finish('error', '网络中断，请确认仍在同一 Wi-Fi');
    xhr.onabort = () => finish('canceled');
    xhr.send(task.file);
  }

  function cancel(task) {
    if (task.status === 'uploading' && task.xhr) task.xhr.abort();
    else if (task.status === 'queued') {
      task.status = 'canceled';
      paintTask(task);
      updateSummary();
    }
  }

  function retry(task) {
    task.status = 'queued';
    task.loaded = 0;
    paintTask(task);
    updateSummary();
    pump();
  }

  els.retryAll.addEventListener('click', () => {
    tasks.filter((t) => t.status === 'error').forEach((t) => {
      t.status = 'queued';
      t.loaded = 0;
      paintTask(t);
    });
    updateSummary();
    pump();
  });

  els.clearDone.addEventListener('click', () => {
    for (let i = tasks.length - 1; i >= 0; i--) {
      const t = tasks[i];
      if (t.status === 'done' || t.status === 'canceled') {
        if (t.objectUrl) URL.revokeObjectURL(t.objectUrl);
        t.el.remove();
        tasks.splice(i, 1);
      }
    }
    updateSummary();
  });

  function onBatchFinished() {
    const failed = tasks.filter((t) => t.status === 'error').length;
    const done = tasks.filter((t) => t.status === 'done').length;
    if (failed) toast(`${failed} 个文件发送失败，可点击重试`);
    else if (done) toast('全部发送完成');
    if (navigator.vibrate) navigator.vibrate(40);
  }

  window.addEventListener('beforeunload', (e) => {
    if (active > 0 || tasks.some((t) => t.status === 'queued')) {
      e.preventDefault();
      e.returnValue = '';
    }
  });

  async function acquireWakeLock() {
    if (wakeLock || !('wakeLock' in navigator) || document.hidden) return;
    try {
      wakeLock = await navigator.wakeLock.request('screen');
      wakeLock.addEventListener('release', () => { wakeLock = null; });
    } catch {}
  }

  function releaseWakeLock() {
    if (wakeLock) {
      wakeLock.release().catch(() => {});
      wakeLock = null;
    }
  }
})();
