const { BlobPreconditionFailedError } = require('@vercel/blob');
const { normalize } = require('../lib/store.cjs');
function memory(catalog) {
  let state=normalize(catalog,'v1'),revision=1;
  return {
    async read(){return {state:structuredClone(state),revision:'v'+revision};},
    async write(next,expected){
      await new Promise(resolve=>setImmediate(resolve));
      if(expected!=='v'+revision)throw new BlobPreconditionFailedError();
      state=structuredClone(next);revision++;return 'v'+revision;
    }
  };
}
async function call(handler,method,body,code) {
  const req={method,body,headers:code?{authorization:'Bearer '+code}:{}};
  const res={headers:{},setHeader(k,v){this.headers[k]=v;},status(n){this.code=n;return this;},json(data){this.body=data;return this;}};
  await handler(req,res);return res;
}
const catalog={products:[{id:'tomato',name:'Tomato',unit:'',stock:2,price:40},{id:'corn',name:'Sweet corn',unit:'piece',stock:4,price:20}],date:'2026-11-29',notes:''};
module.exports={memory,call,catalog};
