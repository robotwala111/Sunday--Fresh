const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM, VirtualConsole } = require('jsdom');
const { publicCatalog } = require('../lib/catalog.cjs');
const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const script = html.split('<script>')[1].split('</script>')[0];
const settle = () => new Promise(resolve => setImmediate(resolve));
function store() {
  return { revision: 'v1', catalog: { products:[{id:'tomato',name:'Tomato',icon:'🍅',unit:'',stock:5}],date:'',notes:'' }, fail:false, posts:0 };
}
async function app(shared, code='owner-code') {
  const dom = new JSDOM(html,{url:'https://fresh.example/',runScripts:'outside-only',pretendToBeVisual:true,virtualConsole:new VirtualConsole()});
  const w=dom.window;
  w.AbortSignal.timeout=()=>undefined;
  w.HTMLElement.prototype.scrollIntoView=()=>{};
  w.prompt=()=>code;
  w.fetch=async(url,options)=>{
    assert.equal(url,'/api/catalog');
    const owner=options.headers.Authorization==='Bearer owner-code';
    if (options.method==='POST') {
      shared.posts++;
      if(shared.fail) return {ok:false,json:async()=>({error:'Temporary outage'})};
      if(!owner) return {ok:false,json:async()=>({error:'Incorrect private edit code.'})};
      const data=JSON.parse(options.body);
      if(data.revision!==shared.revision) return {ok:false,json:async()=>({error:'List changed; reopen manager'})};
      shared.catalog=data.catalog;shared.revision='v'+(Number(shared.revision.slice(1))+1);
    } else if(options.headers.Authorization && !owner) return {ok:false,json:async()=>({error:'Incorrect private edit code.'})};
    return {ok:true,json:async()=>JSON.parse(JSON.stringify({catalog:owner?shared.catalog:publicCatalog(shared.catalog),revision:shared.revision}))};
  };
  w.eval(script);await settle();
  return dom;
}
async function unlock(w){for(let i=0;i<5;i++)w.document.querySelector('.brand').click();await settle();}
test('owner additions, edits, and removals reach independent customer browsers',async()=>{
  const shared=store();const owner=await app(shared);let customer;
  try{
    const w=owner.window,doc=w.document;
    assert.equal(doc.getElementById('manage').hidden,true);
    await unlock(w);
    doc.getElementById('vegetable-name').value='Spinach';
    doc.getElementById('vegetable-stock').value='10';
    doc.getElementById('vegetable-form').dispatchEvent(new w.Event('submit',{cancelable:true}));await settle();
    assert.match(doc.getElementById('manager-status').textContent,/Saved/);
    assert.equal(shared.posts,1);
    customer=await app(shared);
    const c=customer.window.document;
    assert.match(c.getElementById('product-grid').textContent,/Spinach/);
    assert.equal(c.getElementById('manage').hidden,true);
    assert.equal(c.getElementById('share-week'),null);
    assert.doesNotMatch(c.getElementById('product-grid').textContent,/10 kg/);
    doc.querySelector('[aria-label="Edit Spinach"]').click();
    doc.getElementById('vegetable-name').value='Fresh spinach';
    doc.getElementById('vegetable-form').dispatchEvent(new w.Event('submit',{cancelable:true}));await settle();
    customer.window.document.dispatchEvent(new customer.window.Event('visibilitychange'));await settle();
    assert.match(c.getElementById('product-grid').textContent,/Fresh spinach/);
    c.querySelector('[data-quantity-option="500"]').click();
    c.getElementById('customer-name').value='Ananya';c.getElementById('flat-number').value='C-101';
    c.getElementById('order-form').dispatchEvent(new customer.window.Event('submit',{cancelable:true}));await settle();
    assert.match(c.getElementById('form-status').textContent,/Continue in WhatsApp/);
    doc.querySelector('[aria-label="Remove Fresh spinach"]').click();await settle();
    c.dispatchEvent(new customer.window.Event('visibilitychange'));await settle();
    assert.doesNotMatch(c.getElementById('product-grid').textContent,/spinach/i);
  }finally{owner.window.close();customer?.window.close();}
});
test('failed shared save stays clearly unsaved and supports retry',async()=>{
  const shared=store();const owner=await app(shared);
  try{
    const w=owner.window,doc=w.document;await unlock(w);shared.fail=true;
    doc.getElementById('vegetable-name').value='Carrot';
    doc.getElementById('vegetable-form').dispatchEvent(new w.Event('submit',{cancelable:true}));await settle();
    assert.match(doc.getElementById('manager-status').textContent,/Not saved for customers/);
    assert.equal(shared.catalog.products.length,1);
    assert.equal(doc.getElementById('retry-save').hidden,false);
    shared.fail=false;doc.getElementById('retry-save').click();await settle();
    assert.equal(shared.catalog.products.length,2);
    assert.equal(doc.getElementById('retry-save').hidden,true);
  }finally{owner.window.close();}
});
test('wrong owner code cannot enable catalog edits',async()=>{
  const dom=await app(store(),'wrong');
  try{await unlock(dom.window);assert.equal(dom.window.document.getElementById('save-vegetable').disabled,true);assert.match(dom.window.document.getElementById('manager-status').textContent,/Incorrect/);}
  finally{dom.window.close();}
});
