const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {JSDOM,VirtualConsole}=require('jsdom');
const {memory,call,catalog}=require('./helpers.cjs');
const {createHandler:catalogHandler}=require('../api/catalog');
const {createHandler:ordersHandler}=require('../api/orders');
const {createHandler:adminHandler}=require('../api/admin');
const root=path.join(__dirname,'..');
const wait=async predicate=>{const deadline=Date.now()+4000;while(!predicate()){if(Date.now()>deadline)throw Error('UI condition timed out');await new Promise(r=>setTimeout(r,10));}};
function server(){process.env.CATALOG_OWNER_CODE='owner-code';const store=memory(catalog);return {store,handlers:{'/api/catalog':catalogHandler(store),'/api/orders':ordersHandler(store),'/api/admin':adminHandler(store)},failOrder:false,failAfterSave:false,requests:[]};}
function app(server,admin=false){
 const html=fs.readFileSync(path.join(root,admin?'admin.html':'index.html'),'utf8');
 const dom=new JSDOM(html,{url:'https://fresh.example/'+(admin?'admin.html':''),runScripts:'outside-only',pretendToBeVisual:true,virtualConsole:new VirtualConsole()});const w=dom.window;
 w.AbortSignal.timeout=()=>undefined;w.structuredClone=structuredClone;w.HTMLElement.prototype.scrollIntoView=()=>{};w.confirm=()=>true;
 w.HTMLDialogElement.prototype.showModal=function(){this.setAttribute('open','');};w.HTMLDialogElement.prototype.close=function(){this.removeAttribute('open');};
 w.fetch=async(url,options)=>{
   server.requests.push({url,options});
   if(url==='/api/orders'&&server.failOrder)return {ok:false,status:503,json:async()=>({error:'Temporary connection issue'})};
   const res=await call(server.handlers[url],options.method,options.body,options.headers.Authorization?.replace('Bearer ',''));
   if(url==='/api/orders'&&server.failAfterSave){server.failAfterSave=false;return {ok:false,status:503,json:async()=>({error:'Response lost after saving'})};}
   return {ok:res.code>=200&&res.code<300,status:res.code,json:async()=>JSON.parse(JSON.stringify(res.body))};
 };
 w.eval(fs.readFileSync(path.join(root,admin?'admin.js':'storefront.js'),'utf8'));
 return dom;
}
async function unlock(dom,code='owner-code'){const d=dom.window.document;d.getElementById('owner-code').value=code;d.getElementById('unlock-form').dispatchEvent(new dom.window.Event('submit',{cancelable:true}));await wait(()=>d.getElementById('workspace').hidden===false||/Incorrect/.test(d.getElementById('unlock-status').textContent));}
function fillCustomer(dom){const d=dom.window.document;d.querySelector('[data-quantity-option="500"]').click();d.getElementById('customer-name').value='Ananya';d.getElementById('flat-number').value='C-101';d.getElementById('customer-phone').value='9876543210';}
test('professional admin catalog syncs to customer and submitted requirements update private stock totals',async()=>{
 const shared=server(),owner=app(shared,true);let customer;
 try{
  const a=owner.window.document;assert.equal(a.getElementById('workspace').hidden,true);await unlock(owner);assert.equal(a.getElementById('metric-orders').textContent,'0');
  a.getElementById('add-product').click();a.getElementById('product-name').value='Spinach';a.getElementById('product-stock').value='10';a.getElementById('product-price').value='60';a.getElementById('product-form').dispatchEvent(new owner.window.Event('submit',{cancelable:true}));await wait(()=>!a.getElementById('product-dialog').open);
  customer=app(shared);const c=customer.window.document;await wait(()=>c.getElementById('product-grid').textContent.includes('Spinach'));
  assert.equal(c.getElementById('workspace'),null);assert.doesNotMatch(c.getElementById('product-grid').textContent,/Booked|Remaining|10 kg/);
  fillCustomer(customer);c.getElementById('order-form').dispatchEvent(new customer.window.Event('submit',{cancelable:true}));await wait(()=>!c.getElementById('order-confirmation').hidden);
  assert.match(c.getElementById('receipt-reference').textContent,/^SF-/);assert.match(c.getElementById('receipt-items').textContent,/500 g/);assert.match(c.getElementById('receipt-whatsapp').href,/wa.me/);
  owner.window.document.dispatchEvent(new owner.window.Event('visibilitychange'));await wait(()=>a.getElementById('metric-orders').textContent==='1');
  assert.equal(a.getElementById('metric-pending').textContent,'1');assert.match(a.getElementById('orders-list').textContent,/Ananya/);
  const stock=a.querySelector('[aria-label="Total stock for Tomato in kg"]');stock.value='0';stock.dispatchEvent(new owner.window.Event('change'));await wait(()=>a.getElementById('metric-shortages').textContent==='1');
  const select=a.querySelector('[aria-label^="Status for"]');select.value='cancelled';select.dispatchEvent(new owner.window.Event('change'));await wait(()=>a.getElementById('metric-pending').textContent==='0');assert.equal(a.getElementById('metric-shortages').textContent,'0');
 }finally{owner.window.close();customer?.window.close();}
});
test('lost response after saving retries the same reference and records only one order',async()=>{
 const shared=server(),customer=app(shared);
 try{
  const w=customer.window,d=w.document;await wait(()=>d.querySelector('[data-quantity-option="500"]'));
  fillCustomer(customer);d.getElementById('customer-phone').value='';assert.equal(d.getElementById('customer-phone').required,false);shared.failAfterSave=true;
  d.getElementById('order-form').dispatchEvent(new w.Event('submit',{cancelable:true}));await wait(()=>d.getElementById('form-status').textContent.includes('Not confirmed'));
  assert.equal(d.getElementById('order-confirmation').hidden,true);
  assert.equal((await shared.store.read()).state.orders.length,1,'the first request was saved before its response failed');
  const first=JSON.parse(shared.requests.filter(r=>r.url==='/api/orders')[0].options.body);
  shared.failOrder=false;d.getElementById('order-form').dispatchEvent(new w.Event('submit',{cancelable:true}));await wait(()=>!d.getElementById('order-confirmation').hidden);
  const second=JSON.parse(shared.requests.filter(r=>r.url==='/api/orders')[1].options.body);assert.equal(first.id,second.id);assert.equal((await shared.store.read()).state.orders.length,1);
 }finally{customer.window.close();}
});
test('wrong owner code reveals no private order or inventory data',async()=>{
 const dom=app(server(),true);try{await unlock(dom,'wrong');assert.equal(dom.window.document.getElementById('workspace').hidden,true);assert.equal(dom.window.document.getElementById('inventory-body').textContent,'');assert.match(dom.window.document.getElementById('unlock-status').textContent,/Incorrect/);}finally{dom.window.close();}
});
