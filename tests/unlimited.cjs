const fs = require('node:fs');
const vm = require('node:vm');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
const root = path.resolve(__dirname, '..');
const context = vm.createContext({ require, console, Buffer, URL, URLSearchParams,
  setTimeout, clearTimeout, process: { env: { DATA_DIR: fs.mkdtempSync(path.join(os.tmpdir(), 'unlimited-test-')) } }, __dirname: root });
const source = fs.readFileSync(path.join(root, 'server.js'), 'utf8');
vm.runInContext(source.split('const server = http.createServer')[0], context);
const req = { headers: { host: 'localhost' } };
const order = { id: 'abcdef0123456789', plan: 'unlimited', sessionId: 'cs_test', status: 'pending' };
const session = { id: 'cs_test', payment_status: 'paid', metadata: { order_id: order.id } };
function reset(stock) {
  context.writeData({ orders: { [order.id]: { ...order } }, bundles: {}, inventory: Array.from({length:stock}, (_, i) => ({
    id: `stock${i}`, url: `https://example.test/report/${i}`, status: 'available'
  })) });
}
(async () => {
  let params;
  context.stripeRequest = async (method, url, body) => { params = body; return {id:'cs_test'}; };
  await context.createStripeCheckoutSession(req, order);
  assert.equal(params.mode, 'payment');
  assert.equal(params['line_items[0][price_data][unit_amount]'], '13000');
  assert.equal(params['line_items[0][quantity]'], '1');
  assert.ok(!Object.keys(params).some(k => /recurring|subscription_data/.test(k)));
  reset(2);
  await context.fulfillPaidOrderOnce(req, order.id, session.id, {...session, payment_status:'unpaid'});
  assert.equal(context.readData().inventory.filter(x=>x.status==='available').length, 2);
  await Promise.all(Array.from({length:50}, ()=>context.fulfillPaidOrderOnce(req, order.id, session.id, session)));
  const data = context.readData();
  assert.equal(data.orders[order.id].status, 'fulfilled');
  assert.equal(data.orders[order.id].resultType, 'single');
  assert.equal(data.inventory.filter(x=>x.status==='assigned').length, 1);
  assert.equal(Object.keys(data.bundles).length, 0);
  assert.match(context.orderHtml(data.orders[order.id]), /Open Report/);
  reset(0);
  await context.fulfillPaidOrderOnce(req, order.id, session.id, session);
  assert.equal(context.readData().orders[order.id].status, 'manual');
  const html = context.landingHtml();
  assert.equal((html.match(/href="\/checkout\/unlimited"/g)||[]).length, 2);
  assert.match(html, /No automatic renewal/);
  assert.match(source, /custom\|unlimited/);
  console.log('PASS: $130 one-time payment, no recurrence, unpaid no allocation, 50 duplicates allocate one link, empty stock manual, two purchase options');
})().catch(e=>{console.error(e);process.exitCode=1;});
