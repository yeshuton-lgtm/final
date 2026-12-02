const fs = require('node:fs');
const vm = require('node:vm');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
const root = path.resolve(__dirname, '..');
const context = vm.createContext({ require, console, Buffer, URL, URLSearchParams, setTimeout, clearTimeout,
  process: { env: { DATA_DIR: fs.mkdtempSync(path.join(os.tmpdir(), 'reclaim-test-')) } }, __dirname: root });
vm.runInContext(fs.readFileSync(path.join(root, 'server.js'), 'utf8').split('const server = http.createServer')[0], context);
const url = 'https://vinfax.co/reports/index/TEST123';
function fixture() {
  return {orders:{a:{id:'a',status:'fulfilled',resultType:'single',resultUrl:url,sessionId:'cs_a'}},
    inventory:[{id:'stock',url,status:'assigned',assignedBundle:'single-sale',assignedAt:'before'}],bundles:{}};
}
(async () => {
  assert.equal(context.isUnusedReportPage(url, "data: { apply: '0',"), true);
  assert.equal(context.isUnusedReportPage(url, "data: { apply: '1',"), false);
  assert.equal(context.isUnusedReportPage(url, 'Unavailable'), false);
  assert.equal(context.isUnusedReportPage('https://evil.test', "data: { apply: '0',"), false);
  let d = fixture();
  assert.equal(context.reclaimReplacedOrder(d,'a',url+'wrong'),false);
  d.orders.b={id:'b',resultUrl:url};
  assert.equal(context.reclaimReplacedOrder(d,'a',url),false);
  d=fixture(); d.bundles.x={reports:[{url}]};
  assert.equal(context.reclaimReplacedOrder(d,'a',url),false);
  d=fixture(); d.inventory[0].assignedBundle='customer-bundle';
  assert.equal(context.reclaimReplacedOrder(d,'a',url),false);
  d=fixture();
  assert.equal(context.reclaimReplacedOrder(d,'a',url),true);
  assert.equal(context.reclaimReplacedOrder(d,'a',url),false);
  assert.equal(d.orders.a.reclaimedDelivery.url,url);
  assert.equal(d.orders.a.status,'fulfilled');
  assert.equal(d.inventory[0].status,'available');
  assert.ok(!context.orderHtml(d.orders.a).includes(url));
  context.writeData(d);
  await context.fulfillPaidOrderOnce({headers:{host:'localhost'}},'a','cs_a',{id:'cs_a',payment_status:'paid',metadata:{order_id:'a'}});
  assert.equal(context.readData().inventory[0].status,'available');
  console.log('PASS: fail-closed status checks, ownership guards, preserved audit trail, duplicate reclaim blocked, old order link removed, webhook replay does not allocate');
})().catch(e=>{console.error(e);process.exitCode=1;});
