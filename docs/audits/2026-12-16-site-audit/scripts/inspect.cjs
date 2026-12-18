const path=require("path");const {handler}=require(path.join(process.argv[2],"netlify/functions/rss-aggregator-impl.cjs"));
const call=async q=>{const r=await handler({queryStringParameters:q,httpMethod:"GET",headers:{}},{});const b=JSON.parse(r.body);return Array.isArray(b)?b:b.data||b.items||[];};
(async()=>{const now=Date.now();
const show=(lbl,items,f)=>{console.error("=="+lbl);items.slice(0,10).filter(f).forEach(i=>console.error(JSON.stringify({s:i.source,t:(i.title||"").slice(0,70),age:((now-(Number(i.publishedAtEpoch)||Date.parse(i.publishedAt)))/864e5).toFixed(0),img:(i.image||"").slice(0,140),link:(i.link||i.url||"").slice(0,120)})));};
const news=await call({type:"news",category:"news"});show("news %2F",news,i=>/%2F/i.test(i.image||""));
for(const q of ["u.s. news","artificial intelligence","food and drink"]){show(q+" old/ad",await call({search:q}),i=>(now-(Number(i.publishedAtEpoch)||Date.parse(i.publishedAt)))>7*864e5||/iplayer|at_campaign/i.test(i.link||i.url||""));}
process.exit(0);})();
