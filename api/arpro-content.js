'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const {makeEngine,renderSections,htmlPage,sitemap,llms,escape,langOf,LANGS,SITE,SAFE_ID}=require('../lib/arpro-content.cjs');
const defaultEngine=makeEngine();
const MARKER='<!-- ARPRO_SERVER_CONTENT -->';
const formats=new Set(['html','json','news','fields','sitemap','llms','page','home']);
function makeHandler({engine=defaultEngine,readTemplate=()=>fs.readFile(path.join(process.cwd(),'beta.html'),'utf8')}={}){
  return async function handler(req,res){
    const send=(status,body,type,cache=false)=>{res.statusCode=status;res.setHeader('Content-Type',type+'; charset=utf-8');res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Cache-Control',cache?'public, max-age=0, must-revalidate, s-maxage=15':'no-store');if(cache)res.setHeader('Vercel-CDN-Cache-Control','public, s-maxage=15');res.end(req.method==='HEAD'?'':body);};
    const json=(status,v,cache=false)=>send(status,JSON.stringify(v),'application/json',cache);
    if(!['GET','HEAD'].includes(req.method)){res.setHeader('Allow','GET, HEAD');return json(405,{error:'Method not allowed'});}
    try{
      // Handle Vercel rewrite parameters as well as requests to the direct API URL.
      const u=new URL(req.url||'/',SITE);const q=req.query||{};
      const param=k=>typeof q[k]==='string'?q[k]:u.searchParams.get(k);
      const format=param('format')||'html',rawLang=param('lang')||'en',lang=langOf(rawLang),id=param('id');
      if(!formats.has(format)||!Object.hasOwn(LANGS,rawLang)||id!==null&&id!==undefined&&!SAFE_ID.test(id))return json(400,{error:'Invalid format, language or article ID'});
      if(id&& !['news','html'].includes(format))return json(400,{error:'Article ID is not supported for this format'});
      const s=await engine.snapshot({newsOnly:!!id||['news','llms','sitemap'].includes(format),fieldsOnly:format==='fields',id:id||null});
      if(id&&!s.news.length){const unavailable=s.unavailable.includes('news');return send(unavailable?503:404,format==='news'?JSON.stringify({error:unavailable?'News temporarily unavailable':'Article not found'}):`<!doctype html><meta charset="utf-8"><title>${unavailable?'Temporarily unavailable':'Not found'}</title><h1>${unavailable?'News temporarily unavailable':'Article not found'}</h1><p><a href="/content">Back to public content</a></p>`,format==='news'?'application/json':'text/html');}
      if(format==='news'){
        if(!s.complete)return json(503,{error:'News temporarily unavailable',readAt:s.readAt});
        const l=await engine.localizeNews(s.news,lang,{full:!!id});
        return json(200,{...l,readAt:s.readAt});
      }
      if(format==='fields'){
        const l=await engine.translateTexts(s.fields.map(f=>f.original),lang);
        return json(s.complete?200:503,{status:l.status,language:lang,readAt:s.readAt,unavailable:s.unavailable,fields:s.fields.map(f=>({...f,localized:l.values.get(f.original)??f.original,translated:lang!=='en'&&l.values.has(f.original)}))});
      }
      if(format==='json')return json(s.complete?200:503,s,s.complete);
      if(format==='sitemap')return send(s.complete?200:503,sitemap(s),'application/xml',s.complete);
      if(format==='llms')return send(s.complete?200:503,llms(s),'text/plain',s.complete);
      if(format==='page'||format==='home'){
        let template=await readTemplate();if(!template.includes(MARKER))throw new Error('Missing ARPro template marker');
        // Same server-rendered, human-readable public snapshot for every visitor.
        const contents=`<details class="arpro-live-details"><summary>Read the current public data (no JavaScript required)</summary>${renderSections(s)}</details>`;
        template=template.replace(MARKER,()=>contents);
        if(format==='home')template=template.replace('<meta name="robots" content="noindex, follow" data-arpro-preview>','<meta name="robots" content="index, follow">');
        else res.setHeader('X-Robots-Tag','noindex, follow');
        // Keep the usable interactive UI even during a Firebase outage; show the
        // explicit per-section availability warning in the server-rendered panel.
        return send(200,template,'text/html',s.complete);
      }
      // Only localize news on the public HTML route. Other public records retain exact wording.
      const localization=lang==='en'?null:await engine.localizeNews(s.news,lang,{full:true});
      return send(s.complete?200:503,htmlPage(s,{id:id||null,localization,lang}),'text/html',s.complete&&(!localization||['translated','original','not-configured'].includes(localization.status)));
    }catch(error){console.error('[ARPro Content]',error?.name||'Error');return json(503,{error:'Public content temporarily unavailable'});}
  };
}
module.exports=makeHandler();
module.exports.makeHandler=makeHandler;
