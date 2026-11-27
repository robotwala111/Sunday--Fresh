const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { PGlite } = require(process.env.PGLITE_PATH || '@electric-sql/pglite');

test('orders, private totals, retries, cancellation, and weekly isolation', async () => {
  const db = new PGlite();
  try {
    await db.exec('create role anon; create role authenticated;');
    await db.exec(fs.readFileSync(path.join(__dirname, '..', 'database.sql'), 'utf8'));
    await db.query("update public.sf_settings set owner_hash=sha256(convert_to($1,'UTF8'))", ['test-private-owner-code-123456789012345']);
    await db.exec('set role anon');
    const call = async (name, values) => (await db.query(`select public.${name}(${values.map((_,i) => '$' + (i+1)).join(',')}) as result`, values)).rows[0].result;
    const admin = (action='load', data={}) => call('sf_admin', ['test-private-owner-code-123456789012345', action, JSON.stringify(data)]);
    await assert.rejects(call('sf_admin', ['wrong','load','{}']), /Incorrect owner code/);
    await assert.rejects(db.query('select * from public.sf_orders'), /permission denied/);
    await assert.rejects(db.query('select * from public.sf_settings'), /permission denied/);
    const catalog = { products: [{ id:'tomato', name:'Tomato', unit:'', stock:2 }, { id:'eggs',name:'Eggs',unit:'egg',stock:10 }], date:'2026-11-29',notes:'' };
    let state = await admin('save',catalog);
    const pub = await call('sf_catalog',[]);
    assert.equal(pub.products[0].stock,null);
    assert.equal(pub.orders,undefined);
    const id1='00000000-0000-4000-8000-000000000001';
    const id2='00000000-0000-4000-8000-000000000002';
    const order=(id,items,week=state.week) => call('sf_place_order',[id,week,'Customer','A-101','',JSON.stringify(items)]);
    await order(id1,[{id:'tomato',amount:1}]);
    await order(id1,[{id:'tomato',amount:1}]);
    await order(id2,[{id:'tomato',amount:2}]);
    state=await admin();
    assert.equal(state.orders.length,2,'retry must not duplicate the order');
    assert.equal(state.orders.flatMap(o=>o.items).reduce((sum,i)=>sum+i.amount,0),3);
    const freshId='00000000-0000-4000-8000-000000000003';
    await assert.rejects(order(freshId,[{id:'eggs',amount:1.5}]),/Invalid quantity/);
    await assert.rejects(order(freshId,[{id:'tomato',amount:-1}]),/Invalid quantity/);
    await assert.rejects(order(freshId,[{id:'missing',amount:1}]),/unavailable/);
    await assert.rejects(order(freshId,[{id:'tomato',amount:1},{id:'tomato',amount:1}]),/Duplicate/);
    await assert.rejects(admin('save',{...catalog,products:[catalog.products[1]]}),/Cannot remove/);
    state=await admin('cancel',{id:id1});
    assert.equal(state.orders.length,1);
    const oldWeek=state.week;
    state=await admin('new_week');
    assert.notEqual(state.week,oldWeek);
    assert.equal(state.orders.length,0);
    await assert.rejects(order(freshId,[{id:'tomato',amount:1}],oldWeek),/weekly list has changed/);
    await assert.rejects(admin('save',{products:[{id:'x',name:'X',stock:-1}]}),/Invalid stock/);
  } finally { await db.close(); }
});
