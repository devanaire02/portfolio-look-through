// Entry point: draws the frame. Later tasks mount the holdings screen and the views.
import { TOOL_NAME } from './config.js';

document.title = `${TOOL_NAME} · A.A.I. Research Intelligence`;
document.getElementById('tool-name').textContent = TOOL_NAME;

// The A.A.I. seal: three fine rings of silk.
document.getElementById('seal').innerHTML = [[46, 12], [36, 12], [26, 12]].map(([r, n], q) => {
  let d = '';
  for (let k = 0; k <= 720; k++) {
    const a = k / 720 * Math.PI * 2, z = r + 5 * Math.cos(n * a + q * Math.PI);
    d += (k ? 'L' : 'M') + (z * Math.cos(a)).toFixed(1) + ' ' + (z * Math.sin(a)).toFixed(1);
  }
  return `<path d="${d}"/>`;
}).join('');

document.getElementById('foot').textContent = `Educational illustration · Not tax or investment advice · ${new Date().getFullYear()}`;
document.getElementById('print').addEventListener('click', () => window.print());
