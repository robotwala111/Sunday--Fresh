const { randomUUID } = require('node:crypto');
const { storage, mutate } = require('../lib/store.cjs');
const { validateCatalog, publicCatalog } = require('../lib/catalog.cjs');
const { authorized, body, headers, fail, errorResponse } = require('../lib/http.cjs');
function createHandler(store) {
  return async (req,res) => {
    headers(res);
    if (!['GET','POST'].includes(req.method)) { res.setHeader('Allow','GET, POST'); return res.status(405).json({error:'Method not allowed.'}); }
    const owner=authorized(req);
    if ((req.method==='POST'||req.headers.authorization)&&!owner) return res.status(401).json({error:'Incorrect private edit code.'});
    try {
      if(req.method==='GET') {
        const {state}=await store.read();
        return res.status(200).json({catalog:owner?state.catalog:publicCatalog(state.catalog),revision:state.catalogRevision,weekId:state.weekId});
      }
      const data=body(req);const catalog=validateCatalog(data?.catalog);
      const result=await mutate(store,state=>{
        if(!data.revision||data.revision!==state.catalogRevision) fail(409,'The list changed in another session. Refresh the dashboard before saving.');
        const active=state.orders.filter(o=>o.weekId===state.weekId&&o.status!=='cancelled');
        for(const order of active) for(const item of order.items){
          const p=catalog.products.find(p=>p.id===item.productId);
          if(!p) fail(409,'This vegetable has orders. Hide it from customers instead of removing it.');
          if(p.unit!==item.unit) fail(409,'Cannot change quantity units while orders exist for this vegetable.');
        }
        state.catalog=catalog;state.catalogRevision=randomUUID();
        return {value:{catalog,revision:state.catalogRevision,weekId:state.weekId}};
      });
      return res.status(200).json(result);
    } catch(error){return errorResponse(res,error);}
  };
}
module.exports=createHandler(storage);
module.exports.createHandler=createHandler;
