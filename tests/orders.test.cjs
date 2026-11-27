const {test}=require('node:test');
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {createHandler:ordersHandler}=require('../api/orders');
const {createHandler:adminHandler}=require('../api/admin');
const {createHandler:catalogHandler}=require('../api/catalog');
const {memory,call,catalog}=require('./helpers.cjs');
function setup(){
  process.env.CATALOG_OWNER_CODE='owner-code';const store=memory(catalog);return {store,orders:ordersHandler(store),admin:adminHandler(store),catalog:catalogHandler(store)};
}
async function order(ctx,amount,patch={}){
  const state=(await ctx.store.read()).state;
  return {id:randomUUID(),weekId:state.weekId,customer:'Ananya',flat:'C-101',phone:'9876543210',notes:'',items:[{id:'tomato',amount}],...patch};
}
test('concurrent orders automatically update bookings, shortages and delivery totals without lost writes',async()=>{
  const ctx=setup();const a=await order(ctx,1),b=await order(ctx,2);
  const [one,two,edit]=await Promise.all([call(ctx.orders,'POST',a),call(ctx.orders,'POST',b),call(ctx.catalog,'POST',{catalog:{...catalog,notes:'Delivery Sunday'},revision:'v1'},'owner-code')]);
  assert.equal(one.code,200);assert.equal(two.code,200);assert.equal(edit.code,200);
  let admin=(await call(ctx.admin,'GET',undefined,'owner-code')).body;
  assert.equal(admin.metrics.orders,2);assert.equal(admin.metrics.pending,2);assert.equal(admin.catalog.notes,'Delivery Sunday');
  const tomato=admin.inventory.find(p=>p.id==='tomato');assert.equal(tomato.booked,3);assert.equal(tomato.pending,3);assert.equal(tomato.remaining,0);assert.equal(tomato.shortage,1);
  const duplicate=await call(ctx.orders,'POST',a);assert.equal(duplicate.body.reference,one.body.reference);
  assert.equal((await call(ctx.admin,'GET',undefined,'owner-code')).body.orders.length,2);
  assert.equal((await call(ctx.orders,'POST',{...a,notes:'Changed request'})).code,409);
  let result=await call(ctx.admin,'POST',{action:'status',id:a.id,status:'delivered',weekId:admin.weekId},'owner-code');
  assert.equal(result.code,200);assert.equal(result.body.metrics.delivered,1);assert.equal(result.body.inventory[0].pending,2);assert.equal(result.body.inventory[0].booked,3);
  result=await call(ctx.admin,'POST',{action:'status',id:b.id,status:'cancelled',weekId:admin.weekId},'owner-code');
  assert.equal(result.body.inventory[0].booked,1);assert.equal(result.body.inventory[0].remaining,1);assert.equal(result.body.inventory[0].shortage,0);assert.equal(result.body.metrics.pending,0);
  assert.equal(one.body.total,40);assert.equal(one.body.customer,undefined);assert.equal(one.body.phone,undefined);
});
test('admin stays private and invalid/stale/closed orders never create bookings',async()=>{
  const ctx=setup();const request=await order(ctx,1);
  assert.equal((await call(ctx.admin,'GET')).code,401);assert.equal((await call(ctx.orders,'GET')).code,405);
  for(const patch of [{phone:'bad'},{items:[{id:'corn',amount:1.5}]},{items:[{id:'missing',amount:1}]},{items:[{id:'tomato',amount:-1}]},{items:[{id:'tomato',amount:1},{id:'tomato',amount:1}]}])assert.ok((await call(ctx.orders,'POST',{...request,...patch})).code>=400);
  assert.equal((await call(ctx.orders,'POST',{...request,weekId:randomUUID()})).code,409);
  const state=(await ctx.store.read()).state;
  await call(ctx.catalog,'POST',{catalog:{...state.catalog,acceptingOrders:false},revision:state.catalogRevision},'owner-code');
  assert.equal((await call(ctx.orders,'POST',request)).code,409);
  assert.equal((await call(ctx.admin,'GET',undefined,'owner-code')).body.orders.length,0);
});
test('week rollover archives orders and rejects pending deliveries; active products keep their units',async()=>{
  const ctx=setup();const request=await order(ctx,0.5);await call(ctx.orders,'POST',request);
  const state=(await ctx.store.read()).state;
  assert.equal((await call(ctx.admin,'POST',{action:'new_week',weekId:state.weekId},'owner-code')).code,409);
  assert.equal((await call(ctx.catalog,'POST',{catalog:{...state.catalog,products:state.catalog.products.filter(p=>p.id!=='tomato')},revision:state.catalogRevision},'owner-code')).code,409);
  assert.equal((await call(ctx.catalog,'POST',{catalog:{...state.catalog,products:state.catalog.products.map(p=>({...p,unit:'piece'}))},revision:state.catalogRevision},'owner-code')).code,409);
  await call(ctx.admin,'POST',{action:'status',id:request.id,status:'cancelled',weekId:state.weekId},'owner-code');
  const next=await call(ctx.admin,'POST',{action:'new_week',weekId:state.weekId},'owner-code');assert.equal(next.code,200);assert.notEqual(next.body.weekId,state.weekId);assert.equal(next.body.orders.length,0);assert.equal(next.body.catalog.acceptingOrders,false);
  assert.equal((await ctx.store.read()).state.orders.length,1,'history is preserved');
  assert.equal((await call(ctx.orders,'POST',{...request,id:randomUUID()})).code,409);
});
