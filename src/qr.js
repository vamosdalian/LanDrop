import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const QRCode = require('./vendor/qrcode/index.js');
const QRErrorCorrectLevel = require('./vendor/qrcode/QRErrorCorrectLevel.js');

function matrix(text, level = 'M') {
  const qr = new QRCode(-1, QRErrorCorrectLevel[level]);
  qr.addData(text);
  qr.make();
  const n = qr.getModuleCount();
  const rows = [];
  for (let r = 0; r < n; r++) {
    const row = [];
    for (let c = 0; c < n; c++) row.push(qr.isDark(r, c));
    rows.push(row);
  }
  return rows;
}

export function toSvg(text, { margin = 1 } = {}) {
  const m = matrix(text);
  const size = m.length + margin * 2;
  let d = '';
  m.forEach((row, r) => {
    row.forEach((dark, c) => {
      if (dark) d += `M${c + margin} ${r + margin}h1v1h-1z`;
    });
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" shape-rendering="crispEdges"><rect width="${size}" height="${size}" fill="#fff"/><path d="${d}" fill="#000"/></svg>`;
}

// Uses explicit ANSI colors so the code scans on both light and dark terminal themes.
// Each character cell draws two module rows with the upper-half block.
export function toTerminal(text, { margin = 2 } = {}) {
  const m = matrix(text, 'L');
  const n = m.length + margin * 2;
  const dark = (r, c) => {
    const rr = r - margin;
    const cc = c - margin;
    return rr >= 0 && cc >= 0 && rr < m.length && cc < m.length && m[rr][cc];
  };
  const fg = (isDark) => (isDark ? '30' : '97');
  const bg = (isDark) => (isDark ? '40' : '107');
  const lines = [];
  for (let r = 0; r < n; r += 2) {
    let line = '  ';
    for (let c = 0; c < n; c++) {
      line += `\x1b[${fg(dark(r, c))};${bg(r + 1 < n ? dark(r + 1, c) : false)}m▀`;
    }
    lines.push(`${line}\x1b[0m`);
  }
  return lines.join('\n');
}
