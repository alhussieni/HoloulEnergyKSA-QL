// اختبار منطق تقييم الوسطاء (buildLeaderboard) بـ supabase مزيّف — node tests/regression/brokers-leaderboard.test.js
const fs = require('fs'), path = require('path'), assert = require('assert');
const src = fs.readFileSync(path.join(__dirname, '../../supabase/functions/brokers-api/index.ts'), 'utf8');
const start = src.indexOf('const TIER_SCORE'), end = src.indexOf('Deno.serve(');
let code = src.slice(start, end)
  .replace(/: Record<string, number>/g, '').replace(/: Record<number, [^=]+>/g, '')
  .replace(/\(raw: any\)|\(rawWeights: any\)/g, m => m.replace(': any', ''))
  .replace(/\(score: number\)/g, '(score)').replace(/\(n: number\)/g, '(n)')
  .replace(/\(a, id\)/g, '(a, id)').replace(/: any\[\]/g, '').replace(/: any/g, '').replace(/ as number/g, '')
  .replace(/\{ open: 0, weighted: 0, openCount: 0, won: false \}\)/g, '{ open: 0, weighted: 0, openCount: 0, won: false })')
  .replace(/const (\w+): Record<[^>]*>\s*=/g, 'const $1 =')
  .replace(/= \(b\) =>/g, '= (b) =>');
// إزالة أي type annotation متبقية بسيطة
code = code.replace(/\(x, y\)/g, '(x, y)');
const T = {
  brokers: [
    { id: 1, name: 'A', network_tier: 'large', purchasing_power: 'high' },
    { id: 2, name: 'B', network_tier: 'small', purchasing_power: 'low' },
    { id: 3, name: 'C', network_tier: null, purchasing_power: null },
  ],
  customers: [
    { id: 10, name: 'c10', status: 'won', broker_id: 1 }, { id: 11, name: 'c11', status: 'contacted', broker_id: 1 },
    { id: 20, name: 'c20', status: 'won', broker_id: 2 },
  ],
  projects: [{ id: 100, customer_id: 10, contract_value: 100000 }, { id: 200, customer_id: 20, contract_value: 50000 }],
  payments: [{ project_id: 100, amount: 40000 }, { project_id: 200, amount: 50000 }],
  opportunities: [{ customer_id: 11, stage: 'quotation_sent', estimated_value: 200000, probability: 50 }, { customer_id: 11, stage: 'lost', estimated_value: 999, probability: 0 }],
};
function qb(table) {
  const q = { select() { return q; }, not() { return q; }, is() { return q; }, in() { return q; }, limit() { return q; },
    then(res, rej) { return Promise.resolve({ data: T[table], error: null }).then(res, rej); } };
  return q;
}
const supabase = { from: qb };
const fn = new Function('supabase', code + '; return buildLeaderboard;')(supabase);
(async () => {
  const r = await fn(null);
  const [a, b, c] = r.brokers;
  assert.strictEqual(a.name, 'A'); assert.strictEqual(a.rank, 1);
  assert.strictEqual(a.realized_value, 100000); assert.strictEqual(a.collected, 40000);
  assert.strictEqual(a.weighted_pipeline, 100000);            // 200000 × 50%
  assert.strictEqual(a.conversion_pct, 50);                   // 1 من 2
  // A: results 100, pipeline 100, conv 50, power 100, network 100 → 35+15+5+20+20 = 95
  assert.strictEqual(a.score, 95); assert.strictEqual(a.grade, 'A');
  // B: results 50, pipeline 0, conv 100, power 30, network 30 → 17.5+0+10+6+6 = 39.5
  assert.strictEqual(b.name, 'B'); assert.strictEqual(b.score, 39.5); assert.strictEqual(b.grade, 'C');
  assert.strictEqual(c.score, 0); assert.strictEqual(c.unrated, true); assert.strictEqual(c.customers_count, 0);
  assert.strictEqual(a.small_sample, true);
  const w = await fn({ results: 100, pipeline: 0, conversion: 0, power: 0, network: 0 });
  assert.strictEqual(w.weights.results, 100); assert.strictEqual(w.brokers[0].score, 100);
  console.log('brokers-leaderboard: all assertions passed');
})().catch(e => { console.error(e); process.exit(1); });
