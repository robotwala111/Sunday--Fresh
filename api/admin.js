const { randomUUID } = require('node:crypto');
const { storage, mutate } = require('../lib/store.cjs');
const { dashboard, statuses } = require('../lib/orders.cjs');
const { authorized, body, headers, fail, errorResponse } = require('../lib/http.cjs');
function createHandler(store) {
  return async (req,res) => {
    headers(res);
    if(!authorized(req)) return res.status(401).json({error:'Incorrect private edit code.'});
    if(!['GET','POST'].includes(req.method))return res.status(405).json({error:'Method not allowed.'});
    try {
      if(req.method==='GET')return res.status(200).json(dashboard((await store.read()).state));
      const data=body(req);
      const result=await mutate(store,state=>{
        if(data.weekId!==state.weekId)fail(409,'The delivery week has changed. Refresh the dashboard.');
        if(data.action==='status'){
          if(!statuses.includes(data.status))fail(400,'Invalid order status.');
          const order=state.orders.find(o=>o.id===data.id&&o.weekId===state.weekId);
          if(!order)fail(404,'Order not found.');
          order.status=data.status;
        } else if(data.action==='new_week'){
          if(state.orders.some(o=>o.weekId===state.weekId&&!['delivered','cancelled'].includes(o.status)))fail(409,'Deliver or cancel pending orders before starting a new week.');
          state.weekId=randomUUID();state.catalogRevision=randomUUID();
          state.catalog.date='';state.catalog.notes='';state.catalog.acceptingOrders=false;
        } else fail(400,'Invalid action.');
        return {value:dashboard(state)};
      });
      return res.status(200).json(result);
    }catch(error){return errorResponse(res,error);}
  };
}
module.exports=createHandler(storage);
module.exports.createHandler=createHandler;
