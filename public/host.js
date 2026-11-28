(() => {
  const $ = (id) => document.getElementById(id);
  const els = {
    conn: $('conn'),
    qr: $('qr'),
    url: $('url'),
    copy: $('copyUrl'),
    iface: $('iface'),
    noLan: $('noLan'),
    lanProblem: $('lanProblem'),
    lanProblemTitle: $('lanProblemTitle'),
    lanProblemDetail: $('lanProblemDetail'),
    lanProblemFix: $('lanProblemFix'),
    dir: $('dir'),
    chooseDir: $('chooseDir'),
    openDir: $('openDir'),
    list: $('list'),
    listHint: $('listHint'),
    sessionCount: $('sessionCount'),
    sessionSize: $('sessionSize'),
    toast: $('toast'),
  };

  const ICONS = {
    image: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="8.5" cy="8.5" r="1.8"/><path d="m21 15-5-5L5 21"/></svg>',
    video: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="5" width="14" height="14" rx="2"/><path d="m16 10 6-3v10l-6-3"/></svg>',
    file: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/></svg>',
    reveal: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>',
    inbox: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M22 12h-6l-2 3h-4l-2-3H2"/><path d="M5.5 5.1 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.5-6.9A2 2 0 0 0 16.7 4H7.3a2 2 0 0 0-1.8 1.1z"/></svg>',
  };

  let info = null;
  let files = [];
  let session = { count: 0, size: 0 };
  const fresh = new Set();

  function formatBytes(n) {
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
    toastTimer = setTimeout(() => els.toast.classList.remove('show'), 2400);
  }

  function kindOf(name) {
    if (/\.(heic|heif|jpe?g|png|gif|webp|bmp|tiff?|avif)$/i.test(name)) return 'image';
    if (/\.(mov|mp4|m4v|avi|mkv|webm|3gp)$/i.test(name)) return 'video';
    return 'file';
  }

  function dayLabel(ts) {
    const d = new Date(ts);
    const today = new Date();
    const y = new Date(today);
    y.setDate(today.getDate() - 1);
    if (d.toDateString() === today.toDateString()) return '今天';
    if (d.toDateString() === y.toDateString()) return '昨天';
    return d.toLocaleDateString('zh-CN', { year: 'numeric', month: 'long', day: 'numeric' });
  }

  function timeLabel(ts) {
    return new Date(ts).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });
  }

  // ---------- info / QR ----------

  async function loadInfo() {
    try {
      const res = await fetch('/api/host/info', { cache: 'no-store' });
      if (!res.ok) throw new Error();
      info = await res.json();
      els.dir.textContent = info.dir;
      els.chooseDir.classList.toggle('readonly', !info.canChooseDir);
      document.title = `LanDrop · ${info.device}`;
      renderLanCheck(info.lanCheck);
      if (!info.urls.length) {
        els.noLan.hidden = false;
        els.qr.innerHTML = '';
        els.qr.hidden = true;
        els.url.textContent = '无局域网地址';
        els.copy.disabled = true;
        return;
      }
      els.noLan.hidden = true;
      els.qr.hidden = false;
      const selected = Math.min(Number(els.iface.value) || 0, info.urls.length - 1);
      els.iface.hidden = info.urls.length < 2;
      els.iface.innerHTML = info.urls
        .map((u, i) => `<option value="${i}">${escapeHtml(u.address)} (${escapeHtml(u.iface)})</option>`)
        .join('');
      els.iface.value = String(selected);
      showUrl(selected);
    } catch {
      els.url.textContent = '无法获取地址，请刷新';
    }
  }

  function renderLanCheck(check) {
    const problem = check && check.problem;
    els.lanProblem.hidden = !problem;
    if (problem) {
      els.lanProblemTitle.textContent = problem.title;
      els.lanProblemDetail.textContent = problem.detail;
      els.lanProblemFix.textContent = problem.fix;
    }
    if (check && check.status === 'checking') setTimeout(loadInfo, 1500);
  }

  function showUrl(i) {
    const u = info.urls[i];
    els.qr.innerHTML = u.qr;
    els.url.textContent = u.url;
    els.url.title = u.url;
    els.copy.disabled = false;
  }

  els.iface.addEventListener('change', () => showUrl(Number(els.iface.value)));

  els.copy.addEventListener('click', async () => {
    const text = els.url.textContent;
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
    }
    toast('地址已复制');
  });

  async function reveal(name) {
    try {
      const res = await fetch('/api/host/reveal', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(name ? { name } : {}),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        toast(body.error || '无法打开 Finder');
      }
    } catch {
      toast('LanDrop 已停止运行');
    }
  }

  els.openDir.addEventListener('click', () => reveal());

  els.chooseDir.addEventListener('click', async () => {
    if (!info || !info.canChooseDir) return;
    els.chooseDir.disabled = true;
    try {
      const res = await fetch('/api/host/choose-dir', { method: 'POST' });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) toast(body.error || '无法更改保存位置');
      else if (body.ok) {
        applyDir(body.dir);
        toast('保存位置已更改');
      }
    } catch {
      toast('LanDrop 已停止运行');
    } finally {
      els.chooseDir.disabled = false;
    }
  });

  function applyDir(dir) {
    if (!info || info.dir === dir) return;
    info.dir = dir;
    els.dir.textContent = dir;
    loadFiles();
  }

  // ---------- file list ----------

  async function loadFiles() {
    try {
      const res = await fetch('/api/host/files', { cache: 'no-store' });
      if (!res.ok) throw new Error();
      files = (await res.json()).files;
      renderFiles();
    } catch {
      els.list.innerHTML = `<div class="banner error error-state">读取文件列表失败，请确认 LanDrop 仍在运行后刷新页面。</div>`;
    }
  }

  function renderFiles() {
    if (!files.length) {
      els.list.innerHTML = `<div class="empty">${ICONS.inbox}<strong>还没有收到文件</strong>用手机扫描左侧二维码，选择照片或文件后会出现在这里。</div>`;
      els.listHint.textContent = '新文件会实时出现在这里';
      return;
    }
    els.listHint.textContent = `文件夹中最近的 ${files.length} 个文件`;
    let html = '';
    let lastDay = '';
    for (const f of files) {
      const day = dayLabel(f.ctime);
      if (day !== lastDay) {
        html += `<div class="day">${day}</div>`;
        lastDay = day;
      }
      const kind = kindOf(f.name);
      html += `<div class="file-row${fresh.has(f.name) ? ' fresh' : ''}" data-name="${escapeHtml(f.name)}">
        <div class="thumb">${ICONS[kind]}</div>
        <div class="file-main">
          <div class="file-name" title="${escapeHtml(f.name)}">${escapeHtml(f.name)}</div>
          <div class="file-meta"><span>${formatBytes(f.size)}</span><span>${timeLabel(f.ctime)}</span>${f.from ? `<span>来自 ${escapeHtml(f.from)}</span>` : ''}</div>
        </div>
        <button class="icon-btn" type="button" data-reveal aria-label="在 Finder 中显示" title="在 Finder 中显示">${ICONS.reveal}</button>
      </div>`;
    }
    els.list.innerHTML = html;
    fresh.clear();
  }

  els.list.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-reveal]');
    if (btn) reveal(btn.closest('.file-row').dataset.name);
  });
  els.list.addEventListener('dblclick', (e) => {
    const row = e.target.closest('.file-row');
    if (row) reveal(row.dataset.name);
  });

  // ---------- live events ----------

  function connect() {
    const es = new EventSource('/api/host/events');
    es.onopen = () => setConn(true);
    es.onerror = () => setConn(false);
    es.addEventListener('lan', () => loadInfo());
    es.addEventListener('dir', (ev) => applyDir(JSON.parse(ev.data).dir));
    es.addEventListener('file', (ev) => {
      const f = JSON.parse(ev.data);
      files = [f, ...files.filter((x) => x.name !== f.name)].slice(0, 200);
      fresh.add(f.name);
      session.count++;
      session.size += f.size;
      els.sessionCount.textContent = session.count;
      els.sessionSize.textContent = formatBytes(session.size);
      renderFiles();
      toast(`收到 ${f.name}`);
    });
  }

  let wasOffline = false;
  function setConn(ok) {
    els.conn.classList.remove('checking');
    els.conn.classList.toggle('offline', !ok);
    els.conn.textContent = ok ? '运行中' : 'LanDrop 未运行';
    if (ok && wasOffline) {
      loadInfo();
      loadFiles();
    }
    wasOffline = !ok;
  }

  loadInfo();
  loadFiles();
  connect();
})();
