const { storage, mutate } = require('../lib/store.cjs');
const { parseOrder, placeOrder } = require('../lib/orders.cjs');
const { body, headers, errorResponse } = require('../lib/http.cjs');
function createHandler(store) {
  return async (req,res) => {
    headers(res);
    if(req.method!=='POST'){res.setHeader('Allow','POST');return res.status(405).json({error:'Method not allowed.'});}
    try {
      const request=parseOrder(body(req));
      const result=await mutate(store,state=>placeOrder(state,request));
      return res.status(200).json(result);
    } catch(error){return errorResponse(res,error);}
  };
}
module.exports=createHandler(storage);
module.exports.createHandler=createHandler;
