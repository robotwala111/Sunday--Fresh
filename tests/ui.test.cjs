const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM, VirtualConsole } = require(process.env.JSDOM_PATH || 'jsdom');
const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const script = html.split('<script>')[1].split('</script>')[0];
const settle = () => new Promise(resolve => setImmediate(resolve));

test('automatic checkout, owner-only totals, and failed-save retry', async () => {
  const dom = new JSDOM(html, { url:'https://fresh.example/', runScripts:'outside-only', virtualConsole:new VirtualConsole() });
  const w = dom.window;
  const calls=[];
  const catalog={ products:[{ id:'tomato',name:'Tomato',icon:'🍅',unit:'',stock:null }],date:'',notes:'' };
  let failSave=true;
  w.SUNDAY_FRESH_CONFIG={url:'https://db.example',publishableKey:'public-test-key'};
  w.AbortSignal.timeout=()=>undefined;
  w.HTMLElement.prototype.scrollIntoView=()=>{};
  w.prompt=()=> 'private-test-code';
  w.fetch=async (url,options)=> {
    const name=url.split('/').pop(); const body=JSON.parse(options.body); calls.push({name,body});
    if (name==='sf_catalog') return {ok:true,json:async()=>({...catalog,week:'week-one'})};
    if (name==='sf_place_order') return failSave ? {ok:false,json:async()=>({message:'Temporary outage'})} : {ok:true,json:async()=>body.p_id};
    if (name==='sf_admin') return {ok:true,json:async()=>({week:'week-one',catalog:{...catalog,products:[{...catalog.products[0],stock:2}]},orders:[{id:'order-one',customer:'Ananya',flat:'C-101',created_at:new Date().toISOString(),notes:'',items:[{productId:'tomato',name:'Tomato',unit:'',amount:3}]}]})};
    throw new Error('Unexpected request');
  };
  try {
    w.eval(script); await settle();
    const doc=w.document;
    assert.equal(doc.getElementById('manage').hidden,true);
    assert.equal(calls.some(c=>c.name==='sf_admin'),false);
    doc.querySelector('[data-quantity-option="500"]').click();
    doc.getElementById('customer-name').value='Customer'; doc.getElementById('flat-number').value='A-101';
    doc.getElementById('order-form').dispatchEvent(new w.Event('submit',{cancelable:true})); await settle();
    assert.match(doc.getElementById('form-status').textContent,/Order not confirmed/);
    assert.equal(w.location.hostname,'fresh.example');
    const first=calls.find(c=>c.name==='sf_place_order').body;
    assert.deepEqual(first.p_items,[{id:'tomato',amount:0.5}]);
    failSave=false;
    doc.getElementById('order-form').dispatchEvent(new w.Event('submit',{cancelable:true})); await settle();
    assert.match(doc.getElementById('form-status').textContent,/Order saved/);
    assert.equal(calls.filter(c=>c.name==='sf_place_order')[1].body.p_id,first.p_id);
    for(let i=0;i<5;i++) doc.querySelector('.brand').click();
    await settle();
    assert.equal(doc.getElementById('manage').hidden,false);
    assert.match(doc.getElementById('manager-list').textContent,/Ordered: 3 kg/);
    assert.match(doc.getElementById('manager-list').textContent,/Buy more: 1 kg/);
    assert.match(doc.getElementById('recorded-orders').textContent,/Ananya/);
    assert.equal(doc.getElementById('weekly-message'),null);
    doc.getElementById('close-manager').click();
    assert.equal(doc.getElementById('manage').hidden,true);
    assert.doesNotMatch(doc.getElementById('recorded-orders').textContent,/Ananya/);
  } finally { w.close(); }
});

test('WhatsApp-only release works without a database and saves weekly edits locally', async () => {
  const dom = new JSDOM(html, { url:'https://fresh.example/', runScripts:'outside-only', virtualConsole:new VirtualConsole() });
  const w=dom.window;
  let requests=0;
  w.fetch=async()=>{ requests++; throw new Error('No database expected'); };
  w.prompt=()=>{ throw new Error('No owner code expected'); };
  w.HTMLElement.prototype.scrollIntoView=()=>{};
  try {
    w.eval(script); await settle();
    const doc=w.document;
    assert.equal(doc.getElementById('cloud-manager-controls').hidden,true);
    assert.equal(doc.getElementById('form-status').textContent,'');
    for(let i=0;i<5;i++) doc.querySelector('.brand').click();
    assert.equal(doc.getElementById('manage').hidden,false);
    doc.getElementById('vegetable-name').value='Spinach';
    doc.getElementById('vegetable-stock').value='10';
    doc.getElementById('vegetable-form').dispatchEvent(new w.Event('submit',{cancelable:true}));
    assert.equal(doc.getElementById('share-week'),null);
    assert.equal(doc.getElementById('copy-week'),null);
    assert.match(w.localStorage.getItem('sunday-fresh-weekly-v1'),/Spinach/);
    assert.doesNotMatch(doc.getElementById('manager-list').textContent,/Ordered:|Buy more:/);
    doc.querySelector('[data-quantity-option="500"]').click();
    doc.getElementById('customer-name').value='Customer'; doc.getElementById('flat-number').value='A-101';
    doc.getElementById('order-form').dispatchEvent(new w.Event('submit',{cancelable:true})); await settle();
    assert.match(doc.getElementById('form-status').textContent,/Continue in WhatsApp/);
    assert.equal(requests,0);
    const visitor=new JSDOM(html,{url:'https://fresh.example/',runScripts:'outside-only',virtualConsole:new VirtualConsole()});
    visitor.window.localStorage.setItem('sunday-fresh-weekly-v1',w.localStorage.getItem('sunday-fresh-weekly-v1'));
    visitor.window.eval(script);
    assert.match(visitor.window.document.getElementById('product-grid').textContent,/Spinach/);
    assert.equal(visitor.window.document.getElementById('manage').hidden,true);
    visitor.window.close();
  } finally { w.close(); }
});
