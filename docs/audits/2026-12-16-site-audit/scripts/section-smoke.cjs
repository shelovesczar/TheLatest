const path=require("path");const fn=process.argv[2];
const {getSectionFeed}=require(path.join(fn,"section-feed-core.cjs"));
const {outletKey,itemEpoch}=require(path.join(fn,"content-curation.cjs"));
const slugs=process.argv[3].split(",");const types=(process.argv[4]||"news,opinions,videos,podcasts").split(",");
(async()=>{for(const slug of slugs){for(const type of types){const t0=Date.now();const p=await getSectionFeed(slug,type,{deadlineMs:9000,forceRefresh:true});
const top=p.data.slice(0,10);const c={};top.forEach(i=>{const k=outletKey(i);c[k]=(c[k]||0)+1});const maxC=Math.max(0,...Object.values(c));
const ages=top.map(i=>(Date.now()-itemEpoch(i))/864e5);const borrowed=p.data.filter(i=>i.borrowedFrom).length;
console.error(`${slug.padEnd(14)} ${type.padEnd(9)} n=${String(p.count).padStart(2)} outlets=${Object.keys(c).length} maxPerOutlet=${maxC} maxAge=${ages.length?Math.max(...ages).toFixed(1):"-"}d borrowed=${borrowed} ${Date.now()-t0}ms | ${top.slice(0,3).map(i=>(i.source||"").slice(0,16)+": "+(i.title||"").slice(0,45)).join(" || ")}`);}}process.exit(0)})();
