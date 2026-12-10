'use strict';
// Reuse the exact public projection already used by the website. No Firebase writes.
const {makeEngine,LANGS}=require('../lib/arpro-content.cjs');
async function exportPublic(engine=makeEngine()){
  const [news,fields]=await Promise.all([engine.snapshot({newsOnly:true}),engine.snapshot({fieldsOnly:true})]);
  if(!news.complete||!fields.complete)throw new Error('Public Firebase read incomplete; keeping previous cache. '+[...news.unavailable,...fields.unavailable].join(', '));
  const texts=[...new Set([...news.news.flatMap(a=>[a.title,a.sub,a.text]),...fields.fields.map(f=>f.original)].filter(t=>typeof t==='string'&&t.trim()))];
  return {schema:1,source:'en',targets:[...new Set(Object.values(LANGS))].filter(l=>l!=='en'),texts};
}
if(require.main===module)exportPublic().then(s=>process.stdout.write(JSON.stringify(s))).catch(e=>{console.error(e.message);process.exitCode=1;});
module.exports={exportPublic};
