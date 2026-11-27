const {test}=require('node:test');
const assert=require('node:assert/strict');
const {createHandler}=require('../api/catalog');
const {validateCatalog}=require('../lib/catalog.cjs');
const {memory,call,catalog}=require('./helpers.cjs');
test('shared catalog protects edits, hides stock, and prevents stale updates',async()=>{
  process.env.CATALOG_OWNER_CODE='owner-code';const store=memory(catalog),handler=createHandler(store);
  const pub=await call(handler,'GET');assert.equal(pub.code,200);assert.equal(pub.body.catalog.products[0].stock,null);assert.equal(pub.body.orders,undefined);assert.equal(pub.headers['Cache-Control'],'no-store');
  assert.equal((await call(handler,'POST',{catalog,revision:'v1'})).code,401);
  assert.equal((await call(handler,'GET',undefined,'wrong')).code,401);
  assert.equal((await call(handler,'GET',undefined,'owner-code')).body.catalog.products[0].stock,2);
  assert.equal((await call(handler,'POST',{catalog,revision:'old'},'owner-code')).code,409);
  const next={...catalog,products:[...catalog.products,{id:'spinach',name:'Spinach',unit:'bunch',stock:0,available:true}]};
  const saved=await call(handler,'POST',{catalog:next,revision:'v1'},'owner-code');assert.equal(saved.code,200);assert.notEqual(saved.body.revision,'v1');
  assert.equal((await call(handler,'GET')).body.catalog.products.length,3);
  assert.equal((await call(handler,'POST',{catalog:next,revision:'v1'},'owner-code')).code,409);
  const hidden={...next,products:next.products.map(p=>({...p,available:false}))};
  await call(handler,'POST',{catalog:hidden,revision:saved.body.revision},'owner-code');assert.equal((await call(handler,'GET')).body.catalog.products.length,0);
});
test('catalog validation rejects invalid stock, dates, prices and duplicates',()=>{
  assert.equal(validateCatalog(catalog).products[0].price,40);
  for(const patch of [{stock:-1},{stock:1.2345},{stock:'2'},{price:-1},{price:1.234},{unit:'piece',stock:1.5}])assert.throws(()=>validateCatalog({...catalog,products:[{...catalog.products[0],...patch}]}));
  assert.throws(()=>validateCatalog({...catalog,date:'2026-02-31'}));
  assert.throws(()=>validateCatalog({...catalog,products:[catalog.products[0],catalog.products[0]]}));
});
