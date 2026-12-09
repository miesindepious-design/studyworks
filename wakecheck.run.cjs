const { chromium } = require('playwright-core');
(async () => {
  const browser = await chromium.launch({
    executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    headless: true,
  });
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  await page.goto('http://localhost:5173/wakecheck.html', { waitUntil: 'load' });
  const result = await page.waitForFunction(
    () => (window.__wakeResults ? window.__wakeResults : false),
    null, { timeout: 1800000, polling: 2000 },
  ).then(h => h.jsonValue());
  if (result.error) { console.log('ERROR', result.error); }
  else {
    console.log('\nphrase:', result.phrase);
    for (const cat of ['bare','punct','request','leading','near','neg']) {
      const b = result.by[cat]; if (!b) continue;
      const p = b.peaks.slice().sort((x,y)=>x-y);
      const mean = p.reduce((a,v)=>a+v,0)/p.length;
      console.log(`  ${cat.padEnd(9)} ${String(b.fired).padStart(2)}/${String(b.n).padEnd(3)} fired   mean ${mean.toFixed(3)}  min ${p[0].toFixed(3)}  max ${p[p.length-1].toFixed(3)}`);
    }
    const worst = Object.entries(result.rows)
      .filter(([, r]) => r.label === 'neg' || r.label === 'near')
      .sort((a, b) => b[1].peak - a[1].peak).slice(0, 6);
    console.log('\n  loudest non-address clips:');
    for (const [n, r] of worst) console.log(`    ${r.peak.toFixed(3)}  ${n}`);
  }
  if (errors.length) console.log('\nerrors:', errors.slice(0,3).join(' | '));
  if (result.rows) {
    const out = require('path').join(require('os').tmpdir(), 'wake-rows.json');
    require('fs').writeFileSync(out, JSON.stringify({ phrase: result.phrase, rows: result.rows }, null, 1));
    console.log('\nwrote', out);
  }
  await browser.close();
})();
