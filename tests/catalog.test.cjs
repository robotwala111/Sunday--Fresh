const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createHandler } = require('../api/catalog');
const { validateCatalog } = require('../lib/catalog.cjs');

test('shared catalog protects edits, hides stock, and prevents lost updates', async () => {
  process.env.CATALOG_OWNER_CODE = 'owner-code';
  let current = { catalog: { products:[{id:'tomato',name:'Tomato',unit:'',stock:10,icon:'🍅'}],date:'',notes:'' }, revision:'v1' };
  const handler = createHandler({ read: async()=>current, write:async(catalog,revision)=>{
    assert.equal(revision,current.revision); current={catalog,revision:'v2'}; return current.revision;
  }});
  async function call(method, body, code) {
    const req={method,body,headers:code?{authorization:'Bearer '+code}:{}};
    const res={headers:{},setHeader(k,v){this.headers[k]=v;},status(n){this.code=n;return this;},json(data){this.body=data;return this;}};
    await handler(req,res);return res;
  }
  const pub=await call('GET');
  assert.equal(pub.code,200);assert.equal(pub.body.catalog.products[0].stock,null);
  assert.equal(pub.headers['Cache-Control'],'no-store');
  assert.equal((await call('POST',{catalog:current.catalog,revision:'v1'})).code,401);
  assert.equal((await call('GET',undefined,'wrong')).code,401);
  assert.equal((await call('GET',undefined,'owner-code')).body.catalog.products[0].stock,10);
  assert.equal((await call('POST',{catalog:current.catalog,revision:'old'},'owner-code')).code,409);
  const updated={...current.catalog,products:[...current.catalog.products,{id:'spinach',name:'Spinach',unit:'bunch',stock:20}]};
  const saved=await call('POST',{catalog:updated,revision:'v1'},'owner-code');
  assert.equal(saved.code,200);assert.equal(saved.body.revision,'v2');
  assert.equal((await call('GET')).body.catalog.products.length,2);
  assert.equal((await call('POST',{catalog:updated,revision:'v1'},'owner-code')).code,409);
  assert.equal((await call('DELETE')).code,405);
});

test('catalog validation rejects corrupt quantities and duplicate vegetables',()=>{
  const catalog={products:[{id:'carrot',name:'Carrot',unit:'',stock:2}],date:'',notes:''};
  assert.equal(validateCatalog(catalog).products[0].stock,2);
  assert.throws(()=>validateCatalog({...catalog,products:[{...catalog.products[0],stock:-1}]}));
  assert.throws(()=>validateCatalog({...catalog,products:[{...catalog.products[0],unit:'piece',stock:1.5}]}));
  assert.throws(()=>validateCatalog({...catalog,products:[catalog.products[0],catalog.products[0]]}));
  assert.throws(()=>validateCatalog({...catalog,products:[{...catalog.products[0],stock:'2'}]}));
});
