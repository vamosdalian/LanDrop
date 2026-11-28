#!/usr/bin/env node
import http from 'node:http';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { pipeline } from 'node:stream/promises';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { toSvg, toTerminal } from './qr.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, '..', 'public');

// ---------- options ----------

const CONFIG_DIR = path.join(os.homedir(), '.config', 'landrop');
const SAVED_DIR_FILE = path.join(CONFIG_DIR, 'dir');

function loadSavedDir() {
  try {
    const dir = fs.readFileSync(SAVED_DIR_FILE, 'utf8').trim();
    if (dir && path.isAbsolute(dir)) return dir;
  } catch {}
  return null;
}

function saveDir(dir) {
  try {
    fs.mkdirSync(CONFIG_DIR, { recursive: true });
    fs.writeFileSync(SAVED_DIR_FILE, dir);
  } catch {}
}

function parseArgs(argv) {
  const opts = {
    dir: process.env.LANDROP_DIR || loadSavedDir() || path.join(os.homedir(), 'Downloads', 'LanDrop'),
    port: Number(process.env.PORT) || 8848,
    key: true,
    open: true,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--dir' || a === '-d') opts.dir = argv[++i];
    else if (a.startsWith('--dir=')) opts.dir = a.slice(6);
    else if (a === '--port' || a === '-p') opts.port = Number(argv[++i]);
    else if (a.startsWith('--port=')) opts.port = Number(a.slice(7));
    else if (a === '--no-key') opts.key = false;
    else if (a === '--no-open') opts.open = false;
    else if (a === '--help' || a === '-h') {
      console.log(`用法: npm start -- [选项]

  -d, --dir <路径>    文件保存目录 (默认上次在控制台选择的目录，否则 ~/Downloads/LanDrop)
  -p, --port <端口>   监听端口 (默认 8848，被占用时自动顺延)
      --no-key        关闭访问密钥（同一网络内任何人都能上传）
      --no-open       启动后不自动打开浏览器`);
      process.exit(0);
    }
  }
  opts.dir = path.resolve(opts.dir.replace(/^~(?=$|\/)/, os.homedir()));
  return opts;
}

const opts = parseArgs(process.argv.slice(2));
fs.mkdirSync(opts.dir, { recursive: true });

function loadAccessKey() {
  const cfgDir = CONFIG_DIR;
  const file = path.join(cfgDir, 'key');
  try {
    const k = fs.readFileSync(file, 'utf8').trim();
    if (/^[a-z0-9]{6,}$/.test(k)) return k;
  } catch {}
  const k = crypto.randomBytes(6).toString('base64url').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 6).padEnd(6, '7');
  try {
    fs.mkdirSync(cfgDir, { recursive: true });
    fs.writeFileSync(file, k, { mode: 0o600 });
  } catch {}
  return k;
}

const ACCESS_KEY = opts.key ? loadAccessKey() : null;
const DEVICE_NAME = (os.hostname() || 'Mac').replace(/\.local$/, '');

// ---------- network helpers ----------

function lanAddresses() {
  const list = [];
  for (const [name, addrs] of Object.entries(os.networkInterfaces())) {
    if (/^(utun|ipsec|ppp|gpd|tun|tap|awdl|llw|docker|veth|vmnet)/.test(name)) continue;
    for (const a of addrs || []) {
      if (a.family !== 'IPv4' || a.internal) continue;
      if (a.address.startsWith('169.254.')) continue;
      list.push({ iface: name, address: a.address });
    }
  }
  const score = ({ iface, address }) => {
    let s = 0;
    if (/^en\d/.test(iface) || /^wl/.test(iface) || /^eth/.test(iface)) s += 10;
    if (iface === 'en0') s += 5;
    if (address.startsWith('192.168.')) s += 4;
    else if (address.startsWith('10.')) s += 3;
    else if (/^172\.(1[6-9]|2\d|3[01])\./.test(address)) s += 2;
    if (/^bridge/.test(iface)) s -= 5;
    return s;
  };
  return list.sort((a, b) => score(b) - score(a));
}

let PORT = opts.port;

function phoneUrl(address) {
  const base = `http://${address}:${PORT}/`;
  return ACCESS_KEY ? `${base}?k=${ACCESS_KEY}` : base;
}

function isLoopback(req) {
  const ip = req.socket.remoteAddress || '';
  return ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1';
}

// Host-only endpoints also require a localhost Host header so that a web page
// in the Mac's browser can't reach them through DNS rebinding.
function isHostRequest(req) {
  if (!isLoopback(req)) return false;
  const host = (req.headers.host || '').replace(/:\d+$/, '').replace(/^\[|\]$/g, '');
  return host === 'localhost' || host === '127.0.0.1' || host === '::1';
}

function parseCookies(req) {
  const out = {};
  for (const part of (req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

function safeEqual(a, b) {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

function isAuthorized(req, url) {
  if (!ACCESS_KEY || isLoopback(req)) return true;
  const k = url.searchParams.get('k') || parseCookies(req).ld_key || req.headers['x-access-key'];
  return !!k && safeEqual(k.toLowerCase(), ACCESS_KEY);
}

// ---------- file helpers ----------

function sanitizeName(raw) {
  let name = String(raw || '')
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/[\/\\:]/g, '_')
    .trim();
  name = path.basename(name).replace(/^\.+/, '');
  if (!name) name = `file-${Date.now()}`;
  while (Buffer.byteLength(name) > 200) {
    const ext = path.extname(name);
    const stem = name.slice(0, name.length - ext.length);
    name = stem.slice(0, Math.max(1, stem.length - 10)) + ext;
  }
  return name;
}

async function reserveFinalPath(dir, name) {
  const ext = path.extname(name);
  const stem = name.slice(0, name.length - ext.length);
  for (let i = 0; i < 10000; i++) {
    const candidate = i === 0 ? name : `${stem} (${i})${ext}`;
    const full = path.join(dir, candidate);
    try {
      const fh = await fsp.open(full, 'wx');
      await fh.close();
      return full;
    } catch (err) {
      if (err.code !== 'EEXIST') throw err;
    }
  }
  throw new Error('无法生成不重复的文件名');
}

async function listRecentFiles(limit = 200) {
  const entries = await fsp.readdir(opts.dir, { withFileTypes: true });
  const files = [];
  await Promise.all(
    entries
      .filter((e) => e.isFile() && !e.name.startsWith('.'))
      .map(async (e) => {
        try {
          const st = await fsp.stat(path.join(opts.dir, e.name));
          files.push({ name: e.name, size: st.size, mtime: st.mtimeMs, ctime: st.ctimeMs });
        } catch {}
      }),
  );
  files.sort((a, b) => b.ctime - a.ctime);
  return files.slice(0, limit);
}

// ---------- server-sent events for the Mac dashboard ----------

const sseClients = new Set();
function broadcast(event, data) {
  const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const res of sseClients) res.write(payload);
}
setInterval(() => {
  for (const res of sseClients) res.write(': ping\n\n');
}, 25000).unref();

// ---------- response helpers ----------

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Frame-Options': 'DENY',
};

function sendJson(res, status, body) {
  res.writeHead(status, { ...SECURITY_HEADERS, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webmanifest': 'application/manifest+json',
};

const STATIC_FILES = new Set(['style.css', 'upload.js', 'host.js', 'icon.svg', 'manifest.webmanifest']);

async function sendStatic(res, file, extraHeaders = {}) {
  try {
    const data = await fsp.readFile(path.join(PUBLIC_DIR, file));
    res.writeHead(200, {
      ...SECURITY_HEADERS,
      'Content-Type': MIME[path.extname(file)] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
      ...extraHeaders,
    });
    res.end(data);
  } catch {
    res.writeHead(404, SECURITY_HEADERS);
    res.end('Not found');
  }
}

function readJsonBody(req, limit = 64 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) {
        reject(new Error('body too large'));
        req.destroy();
      } else chunks.push(c);
    });
    req.on('end', () => {
      try {
        resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {});
      } catch (e) {
        reject(e);
      }
    });
    req.on('error', reject);
  });
}

// ---------- upload ----------

async function handleUpload(req, res) {
  let rawName = req.headers['x-file-name'];
  try {
    rawName = decodeURIComponent(rawName || '');
  } catch {}
  const name = sanitizeName(rawName);
  const declared = Number(req.headers['content-length']);
  // The save folder can change mid-upload; keep each upload in the folder it started in.
  const dir = opts.dir;

  if (Number.isFinite(declared) && fsp.statfs) {
    try {
      const st = await fsp.statfs(dir);
      if (declared > st.bavail * st.bsize) {
        req.resume();
        return sendJson(res, 507, { error: 'Mac 磁盘空间不足' });
      }
    } catch {}
  }

  const tmp = path.join(dir, `.landrop-${crypto.randomUUID()}.part`);
  try {
    await pipeline(req, fs.createWriteStream(tmp, { flags: 'wx' }));
    const { size } = await fsp.stat(tmp);
    if (Number.isFinite(declared) && size !== declared) throw new Error('文件不完整，传输中断');

    const finalPath = await reserveFinalPath(dir, name);
    await fsp.rename(tmp, finalPath);

    const mtime = Number(req.headers['x-file-mtime']);
    if (Number.isFinite(mtime) && mtime > 0) {
      const d = new Date(mtime);
      await fsp.utimes(finalPath, d, d).catch(() => {});
    }

    const savedName = path.basename(finalPath);
    const ip = (req.socket.remoteAddress || '').replace(/^::ffff:/, '');
    const info = { name: savedName, size, mtime: Number.isFinite(mtime) && mtime > 0 ? mtime : Date.now(), ctime: Date.now(), from: ip };
    if (dir === opts.dir) broadcast('file', info);
    console.log(`  ✓ 已接收 ${savedName}  (${formatBytes(size)})  来自 ${ip}  → ${dir}`);
    sendJson(res, 200, { ok: true, name: savedName, size });
  } catch (err) {
    await fsp.unlink(tmp).catch(() => {});
    if (!res.headersSent && !res.destroyed) sendJson(res, 500, { error: err.message || '保存失败' });
  }
}

function formatBytes(n) {
  if (n < 1024) return `${n} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let i = -1;
  do {
    n /= 1024;
    i++;
  } while (n >= 1024 && i < units.length - 1);
  return `${n.toFixed(n < 10 ? 1 : 0)} ${units[i]}`;
}

// ---------- LAN reachability self-check ----------

const FIREWALL_TOOL = '/usr/libexec/ApplicationFirewall/socketfilterfw';
const MANAGED_FIREWALL_PLIST = '/Library/Managed Preferences/com.apple.security.firewall.plist';

let lanCheck = { status: 'checking' };

function probeAddress(address) {
  return new Promise((resolve) => {
    const req = http.get(
      {
        host: address,
        port: PORT,
        path: '/api/ping',
        headers: ACCESS_KEY ? { 'x-access-key': ACCESS_KEY } : {},
        timeout: 3000,
        agent: false,
      },
      (res) => {
        res.resume();
        resolve(res.statusCode === 200 ? null : `HTTP ${res.statusCode}`);
      },
    );
    req.on('timeout', () => req.destroy(Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' })));
    req.on('error', (err) => resolve(err.code || err.message));
  });
}

function run(cmd, args) {
  return new Promise((resolve) => execFile(cmd, args, { timeout: 3000 }, (err, stdout) => resolve(err ? '' : String(stdout))));
}

async function firewallBlocksAll() {
  if (process.platform !== 'darwin') return { blockAll: false, managed: false };
  const [state, managed] = await Promise.all([
    run(FIREWALL_TOOL, ['--getblockall']),
    fs.existsSync(MANAGED_FIREWALL_PLIST) ? run('/usr/bin/plutil', ['-extract', 'BlockAllIncoming', 'raw', MANAGED_FIREWALL_PLIST]) : '',
  ]);
  return { blockAll: /blocking all/i.test(state), managed: managed.trim() === 'true' };
}

async function checkLanReachability() {
  const addr = lanAddresses()[0];
  if (!addr) return { status: 'no-lan' };
  const error = await probeAddress(addr.address);
  if (!error) return { status: 'ok', address: addr.address };
  return { status: 'blocked', address: addr.address, error, ...(await firewallBlocksAll()) };
}

function describeLanCheck(check) {
  if (check.status !== 'blocked') return null;
  if (check.managed) {
    return {
      title: '手机无法连接到这台 Mac',
      detail: '这台 Mac 的防火墙被公司管理配置设为“阻止所有传入连接”，无法在系统设置中关闭。LanDrop 本身运行正常，但手机打开地址会提示“无法访问此网站”。',
      fix: '可以改用 AirDrop、在未受公司管理的 Mac 上运行 LanDrop，或联系 IT 放开该限制。',
    };
  }
  if (check.blockAll) {
    return {
      title: '手机无法连接到这台 Mac',
      detail: 'macOS 防火墙开启了“阻止所有传入连接”。',
      fix: '打开 系统设置 → 网络 → 防火墙 → 选项，关闭“阻止所有传入连接”，并允许 node 接受传入连接，然后重启 LanDrop。',
    };
  }
  return {
    title: '手机可能无法连接到这台 Mac',
    detail: `连接本机局域网地址 ${check.address} 失败（${check.error}）。`,
    fix: '可能被防火墙、VPN（如 GlobalProtect）或安全软件拦截。请在 系统设置 → 网络 → 防火墙 → 选项 中允许 node，或暂时断开 VPN 后重启 LanDrop。',
  };
}

// ---------- save folder ----------

const CHOOSE_FOLDER_SCRIPT = [
  'on run argv',
  'activate',
  'return POSIX path of (choose folder with prompt "选择 LanDrop 的保存位置" default location (POSIX file (item 1 of argv)))',
  'end run',
];

let folderPickerOpen = false;

function chooseFolderDialog(current) {
  return new Promise((resolve, reject) => {
    const args = CHOOSE_FOLDER_SCRIPT.flatMap((line) => ['-e', line]);
    execFile('/usr/bin/osascript', [...args, current], (err, stdout, stderr) => {
      if (err) {
        if (/-128/.test(stderr)) resolve(null);
        else reject(new Error(String(stderr).trim() || err.message));
      } else resolve(String(stdout).trim());
    });
  });
}

async function setSaveDir(dir) {
  const resolved = path.resolve(dir);
  await fsp.mkdir(resolved, { recursive: true });
  await fsp.access(resolved, fs.constants.W_OK);
  opts.dir = resolved;
  saveDir(resolved);
  await cleanupStaleParts();
  broadcast('dir', { dir: resolved });
  console.log(`  保存目录已更改为 ${resolved}`);
  return resolved;
}

function revealInFinder(target, select) {
  return new Promise((resolve, reject) => {
    let cmd;
    let args;
    if (process.platform === 'darwin') {
      cmd = 'open';
      args = select ? ['-R', target] : [target];
    } else if (process.platform === 'win32') {
      cmd = 'explorer';
      args = select ? [`/select,${target}`] : [target];
    } else {
      cmd = 'xdg-open';
      args = [select ? path.dirname(target) : target];
    }
    execFile(cmd, args, (err) => (err ? reject(err) : resolve()));
  });
}

// ---------- routes ----------

async function handle(req, res) {
  const url = new URL(req.url, 'http://localhost');
  const p = url.pathname;

  if (req.method === 'GET' && p.startsWith('/static/')) {
    const file = p.slice('/static/'.length);
    if (!STATIC_FILES.has(file)) {
      res.writeHead(404, SECURITY_HEADERS);
      return res.end('Not found');
    }
    return sendStatic(res, file);
  }

  if (req.method === 'GET' && (p === '/' || p === '/send')) {
    if (p === '/' && isHostRequest(req) && !url.searchParams.has('k')) return sendStatic(res, 'host.html');
    if (!isAuthorized(req, url)) return sendStatic(res, 'locked.html');
    const headers = {};
    if (ACCESS_KEY && !isLoopback(req)) {
      headers['Set-Cookie'] = `ld_key=${ACCESS_KEY}; Path=/; Max-Age=31536000; HttpOnly; SameSite=Strict`;
    }
    return sendStatic(res, 'upload.html', headers);
  }

  if (p === '/api/upload' && req.method === 'POST') {
    if (!isAuthorized(req, url)) {
      req.resume();
      return sendJson(res, 401, { error: '访问密钥无效，请重新扫描 Mac 上的二维码' });
    }
    return handleUpload(req, res);
  }

  if (p === '/api/ping' && req.method === 'GET') {
    if (!isAuthorized(req, url)) return sendJson(res, 401, { error: 'unauthorized' });
    return sendJson(res, 200, { ok: true, device: DEVICE_NAME });
  }

  // ---- host-only (Mac dashboard) ----
  if (p.startsWith('/api/host/')) {
    if (!isHostRequest(req)) return sendJson(res, 403, { error: '仅限 Mac 本机访问' });

    if (p === '/api/host/info' && req.method === 'GET') {
      const addrs = lanAddresses();
      const urls = addrs.map((a) => ({ ...a, url: phoneUrl(a.address), qr: toSvg(phoneUrl(a.address)) }));
      return sendJson(res, 200, {
        device: DEVICE_NAME,
        dir: opts.dir,
        canChooseDir: process.platform === 'darwin',
        port: PORT,
        keyEnabled: !!ACCESS_KEY,
        urls,
        lanCheck: { status: lanCheck.status, problem: describeLanCheck(lanCheck) },
      });
    }

    if (p === '/api/host/files' && req.method === 'GET') {
      return sendJson(res, 200, { files: await listRecentFiles() });
    }

    if (p === '/api/host/events' && req.method === 'GET') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-store',
        Connection: 'keep-alive',
      });
      res.write('retry: 2000\n\n');
      sseClients.add(res);
      req.on('close', () => sseClients.delete(res));
      return;
    }

    if (p === '/api/host/choose-dir' && req.method === 'POST') {
      if (process.platform !== 'darwin') return sendJson(res, 501, { error: '仅支持在 macOS 上选择文件夹，请用 --dir 指定' });
      if (folderPickerOpen) return sendJson(res, 409, { error: '选择窗口已经打开' });
      folderPickerOpen = true;
      try {
        const picked = await chooseFolderDialog(opts.dir);
        if (!picked) return sendJson(res, 200, { canceled: true, dir: opts.dir });
        return sendJson(res, 200, { ok: true, dir: await setSaveDir(picked) });
      } catch (err) {
        const msg = err.code === 'EACCES' || err.code === 'EPERM' ? '没有写入该文件夹的权限，请换一个' : '无法打开选择窗口';
        return sendJson(res, 400, { error: msg });
      } finally {
        folderPickerOpen = false;
      }
    }

    if (p === '/api/host/reveal' && req.method === 'POST') {
      try {
        const body = await readJsonBody(req);
        let target = opts.dir;
        let select = false;
        if (body.name) {
          const candidate = path.join(opts.dir, path.basename(String(body.name)));
          await fsp.access(candidate);
          target = candidate;
          select = true;
        }
        await revealInFinder(target, select);
        return sendJson(res, 200, { ok: true });
      } catch (err) {
        return sendJson(res, 400, { error: err.code === 'ENOENT' ? '文件已不存在' : '无法打开 Finder' });
      }
    }
  }

  sendJson(res, 404, { error: 'Not found' });
}

const server = http.createServer((req, res) => {
  handle(req, res).catch((err) => {
    console.error(err);
    if (!res.headersSent) sendJson(res, 500, { error: '服务器错误' });
    else res.destroy();
  });
});
server.requestTimeout = 0;
server.headersTimeout = 60_000;

async function cleanupStaleParts() {
  try {
    for (const name of await fsp.readdir(opts.dir)) {
      if (name.startsWith('.landrop-') && name.endsWith('.part')) await fsp.unlink(path.join(opts.dir, name)).catch(() => {});
    }
  } catch {}
}

function listen(port, attemptsLeft = 20) {
  return new Promise((resolve, reject) => {
    const onError = (err) => {
      server.off('listening', onListening);
      if (err.code === 'EADDRINUSE' && attemptsLeft > 0) resolve(listen(port + 1, attemptsLeft - 1));
      else reject(err);
    };
    const onListening = () => {
      server.off('error', onError);
      resolve(port);
    };
    server.once('error', onError);
    server.once('listening', onListening);
    server.listen(port, '0.0.0.0');
  });
}

await cleanupStaleParts();
PORT = await listen(opts.port);

const addrs = lanAddresses();
const hostUrl = `http://localhost:${PORT}/`;
console.log('\n  LanDrop 局域网快传已启动\n');
console.log(`  保存目录:   ${opts.dir}`);
console.log(`  Mac 控制台: ${hostUrl}`);
if (addrs.length === 0) {
  console.log('\n  ⚠ 没有检测到局域网地址，请确认 Mac 已连接 Wi-Fi。');
} else {
  console.log(`  手机访问:   ${phoneUrl(addrs[0].address)}`);
  for (const a of addrs.slice(1)) console.log(`              ${phoneUrl(a.address)}  (${a.iface})`);
  console.log('\n  用手机相机扫描下方二维码（手机和 Mac 需连接同一个 Wi-Fi）:\n');
  console.log(toTerminal(phoneUrl(addrs[0].address)));
  console.log();
}
if (opts.open && process.platform === 'darwin') {
  execFile('open', [hostUrl], () => {});
}

lanCheck = await checkLanReachability();
const problem = describeLanCheck(lanCheck);
if (problem) {
  console.log(`  \x1b[33m⚠ ${problem.title}\x1b[0m`);
  console.log(`    ${problem.detail}`);
  console.log(`    ${problem.fix}\n`);
}
console.log('  按 Ctrl+C 退出\n');

setInterval(async () => {
  const prev = lanCheck.status;
  lanCheck = await checkLanReachability();
  if (lanCheck.status !== prev) broadcast('lan', { status: lanCheck.status });
}, 30_000).unref();

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => {
    console.log('\n  已停止 LanDrop');
    for (const res of sseClients) res.end();
    server.close();
    process.exit(0);
  });
}
