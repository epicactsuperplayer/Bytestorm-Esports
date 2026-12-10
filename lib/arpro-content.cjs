'use strict';
const { createHash } = require('node:crypto');
const DB = 'https://bytestorm-friebase-server-default-rtdb.europe-west1.firebasedatabase.app';
const SITE = 'https://bytestorm-esports.vercel.app';
const VERSION = 'ARPro Content 1.0-beta';
const LANGS = Object.freeze({en:'en',de:'de','de-at':'de',ar:'ar','ar-sy':'ar',it:'it',nl:'nl',ja:'ja',hu:'hu',fr:'fr',es:'es',pt:'pt','pt-br':'pt',tr:'tr',pl:'pl'});
const TAGS = Object.freeze({tagRoster:'Roster Update',tagAcademy:'Academy',tagSponsorship:'Sponsorship',tagNewGame:'New Game',tagAnnouncement:'Announcement'});
const ROLES = Object.freeze({ceo:'CEO',captain:'Team Captain',esports:'Esports Player',reserve:'Reserve Player',normal:'Normal Player','academy-esports':'Academy Esports Player','academy-reserve':'Academy Reserve Player','academy-normal':'Academy Normal Player',editor:'Editor',recruiter:'Recruiter',moderator:'Moderator',trainer:'Trainer',trainee:'Trainee',open:'Position Open'});
const PATHS = ['games','tournaments','news','earnings','rankedTeams','rankedMeta/leaderTitle','liveMatch/current'];
const SAFE_GAME = /^[A-Za-z0-9_-]{1,100}$/;
const SAFE_ID = /^[^\u0000-\u0020.#$\[\]/?%\\\u007f]{1,180}$/u;
const own = (o,k) => Object.prototype.hasOwnProperty.call(o,k);
const str = x => typeof x === 'string' ? x : typeof x === 'number' && Number.isFinite(x) ? String(x) : '';
const num = x => (typeof x==='number'||typeof x==='string'&&x.trim()!=='') && Number.isFinite(Number(x)) ? Number(x) : null;
const order = x => num(x) ?? 0;
const obj = x => x && typeof x === 'object' && !Array.isArray(x) ? x : {};
const entries = x => x && typeof x==='object' ? Object.entries(x).filter(([id,v])=>SAFE_ID.test(id) && v && typeof v==='object' && !Array.isArray(v)) : [];
const hidden = x => x.hidden===true || x.published===false || x.draft===true || ['draft','private','hidden','unpublished'].includes(x.visibility) || ['draft','private','hidden','unpublished'].includes(x.status);
const list = x => entries(x).filter(([,v])=>!hidden(v));
function escape(s){return str(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));}
function langOf(s){return own(LANGS,s)?s:'en';}
function articleURL(id,lang='en'){return `${SITE}/content?id=${encodeURIComponent(id).replace(/[!'()*]/g,c=>'%'+c.charCodeAt(0).toString(16).toUpperCase())}${lang==='en'?'':'&lang='+encodeURIComponent(lang)}`;}
function safeImage(s){try{let u=new URL(s);return u.protocol==='https:' && !u.username && !u.password ? u.href : '';}catch{return '';}}
function member(id,p){const roleKey=str(p.roleKey)||'esports';return {id,name:str(p.name)||'Unnamed',num:str(p.num),role:own(ROLES,roleKey)?ROLES[roleKey]:roleKey,region:str(p.region),plays:str(p.plays),status:str(p.status),suspendedUntil:p.status==='suspended'?str(p.suspendedUntil):'',flag:/^[a-z]{2}(?:-[a-z]{2,3})?$/i.test(str(p.flag))?str(p.flag):''};}
function newsItem(id,a){return {id,title:str(a.title),sub:str(a.sub),text:str(a.text),date:str(a.date),tag:own(TAGS,a.tagKey)?TAGS[a.tagKey]:'Announcement',tagKey:own(TAGS,a.tagKey)?a.tagKey:'tagAnnouncement',img:safeImage(a.img),img2:safeImage(a.img2),order:order(a.order)};}
function tournament(id,t){return {id,name:str(t.name),team:t.team==='BYTS Suzume Academy'?t.team:'Bytestorm Esports',opponent:str(t.opponent),status:str(t.status),game:str(t.game),date:str(t.date),startTime:str(t.startTime),round:num(t.round),byts:num(t.byts),opp:num(t.opp),note:str(t.note)};}
function match(t){return ['live','upcoming','finished'].includes(t?.status) && !hidden(t) ? {status:t.status,tournament:str(t.tournament),round:str(t.round),opponent:str(t.opponent),byts:num(t.byts),opp:num(t.opp)} : null;}
function rankTeam(id,t){return {id,name:str(t.name)||'Ranked Squad',players:list(t.players).sort(([a],[b])=>Number(b===t.leaderId)-Number(a===t.leaderId)).slice(0,3).map(([id,p])=>({id,name:str(p.name)||'Unnamed',num:str(p.num),region:str(p.region),leader:id===t.leaderId}))};}
async function boundedJSON(response,maxBytes=16*1024*1024){
  if(!response.ok) throw new Error('HTTP '+response.status);
  if(Number(response.headers.get('content-length'))>maxBytes)throw new Error('Response too large');
  if(!response.body)throw new Error('Missing response body');
  const reader=response.body.getReader(), chunks=[];let size=0;
  try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>maxBytes){await reader.cancel();throw new Error('Response too large');}chunks.push(Buffer.from(value));}}finally{reader.releaseLock();}
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}
function makeEngine({fetchImpl=globalThis.fetch,translateKey=process.env.ARPRO_TRANSLATE_KEY||'',now=()=>Date.now()}={}){
  const translations=new Map(), inFlight=new Map();let hour=0, spent=0;
  async function read(path){
    if(!PATHS.includes(path) && !(path.startsWith('roster/') && SAFE_GAME.test(path.slice(7))))throw new Error('Nonpublic path rejected');
    const url=DB+'/'+path.split('/').map(encodeURIComponent).join('/')+'.json?timeout=5s';
    const response=await fetchImpl(url,{headers:{Accept:'application/json'},signal:AbortSignal.timeout(6500)});
    const value=await boundedJSON(response);if(value&&typeof value==='object'&&typeof value.error==='string')throw new Error('Firebase rejected read');return value;
  }
  async function snapshot({newsOnly=false,fieldsOnly=false,id=null}={}){
    const errors=[];const raw=Object.create(null);
    const get=async path=>{try{raw[path]=await read(path);}catch{errors.push(path);raw[path]=null;}};
    await Promise.all((newsOnly?['news']:fieldsOnly?['tournaments','liveMatch/current','rankedMeta/leaderTitle']:PATHS).map(get));
    if(fieldsOnly){
      const fields=list(raw.tournaments).filter(([,t])=>t.status==='dsq'&&str(t.note)).map(([id,t])=>({kind:'tournament-note',id,original:str(t.note)}));
      const live=match(raw['liveMatch/current']);if(live?.round)fields.push({kind:'live-round',id:'current',original:live.round});
      const leader=str(raw['rankedMeta/leaderTitle']);if(leader)fields.push({kind:'ranked-leader',id:'title',original:leader});
      return {version:VERSION,readAt:new Date(now()).toISOString(),complete:errors.length===0,unavailable:errors,fields};
    }
    const news=list(raw.news).sort((a,b)=>order(a[1].order)-order(b[1].order)).map(([i,a])=>newsItem(i,a));
    if(newsOnly)return {version:VERSION,readAt:new Date(now()).toISOString(),complete:errors.length===0,unavailable:errors,news:id?news.filter(a=>a.id===id):news};
    const games=list(raw.games).filter(([id])=>SAFE_GAME.test(id)&&!['staff','academy','__proto__','constructor','prototype'].includes(id)).sort((a,b)=>order(a[1].order)-order(b[1].order)).map(([key,g])=>({key,name:str(g.name)||key,img:safeImage(g.img)}));
    const groups=[...games,{key:'staff',name:'Staff'},{key:'academy',name:'Academy'}];
    // Limit parallel reads, never read the whole roster tree or arbitrary DB paths.
    if(groups.length>32){errors.push('roster: group limit exceeded');groups.length=32;}
    for(let i=0;i<groups.length;i+=8)await Promise.all(groups.slice(i,i+8).map(g=>get('roster/'+g.key)));
    const rosters=groups.map(g=>({...g,available:!errors.includes('roster/'+g.key),players:list(raw['roster/'+g.key]).map(([id,p])=>member(id,p))}));
    const earnings=list(raw.earnings).map(([id,p])=>({id,name:str(p.name)||'Unnamed',num:str(p.num),total:num(p.total)??0})).sort((a,b)=>b.total-a.total);
    const tournaments=list(raw.tournaments).map(([id,t])=>tournament(id,t));
    return {version:VERSION,source:SITE,readAt:new Date(now()).toISOString(),complete:errors.length===0,unavailable:errors.sort(),games,rosters,tournaments,news,earnings,earningsTotal:errors.includes('earnings')?null:earnings.reduce((a,p)=>a+p.total,0),rankedTeams:list(raw.rankedTeams).sort((a,b)=>order(a[1].order)-order(b[1].order)).map(([id,t])=>rankTeam(id,t)),rankedLeaderTitle:str(raw['rankedMeta/leaderTitle'])||'Squad Leader',liveMatch:match(raw['liveMatch/current'])};
  }
  // Google Cloud Translation Basic; key stays on server. Requests contain only published fields.
  const keyFor=(text,target)=>createHash('sha256').update(target+'\0'+text).digest('hex');
  function cachePut(key,value){if(translations.size>=1024)translations.delete(translations.keys().next().value);translations.set(key,{value,expires:now()+86400000});}
  function decode(s){return s.replace(/&(?:amp|lt|gt|quot|apos|#\d+|#x[0-9a-f]+);/gi,m=>{const t=m.slice(1,-1),dict={amp:'&',lt:'<',gt:'>',quot:'"',apos:"'"};if(own(dict,t))return dict[t];const n=t[0]==='#'?(t[1]?.toLowerCase()==='x'?parseInt(t.slice(2),16):Number(t.slice(1))):NaN;return Number.isInteger(n)&&n>=0&&n<=0x10ffff&&!(n>=0xd800&&n<=0xdfff)?String.fromCodePoint(n):m;});}
  async function translateTexts(texts,lang){
    const target=LANGS[langOf(lang)], out=new Map();
    const unique=[...new Set(texts.filter(x=>typeof x==='string'&&x.trim()))];
    if(target==='en')return {values:new Map(unique.map(t=>[t,t])),status:'original'};
    if(!translateKey)return {values:out,status:'not-configured'};
    // Per-instance guard; configure a hard provider quota for cross-instance cost control.
    const h=Math.floor(now()/3600000);if(h!==hour){hour=h;spent=0;}
    const maxHour=200000,maxRequest=24000;let used=0;const batches=[];let batch=[],size=0;const waiting=[];
    for(const text of unique){const k=keyFor(text,target),hit=translations.get(k);if(hit&&hit.expires>now()){out.set(text,hit.value);continue;}if(inFlight.has(k)){waiting.push(inFlight.get(k).then(v=>{if(v)out.set(text,v);}));continue;}
      const n=[...text].length;if(n>12000||used+n>maxRequest||spent+n>maxHour)continue;
      if(batch.length>=40||size+n>12000){if(batch.length)batches.push(batch);batch=[];size=0;}
      batch.push(text);size+=n;used+=n;spent+=n;
    }if(batch.length)batches.push(batch);
    // Share an in-flight batch across overlapping requests; failures leave original text.
    const jobs=batches.map(group=>{
      const promise=(async()=>{try{const url='https://translation.googleapis.com/language/translate/v2?key='+encodeURIComponent(translateKey);const res=await fetchImpl(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({q:group,target,format:'text'}),signal:AbortSignal.timeout(8000)});const result=await boundedJSON(res,1024*1024);const rows=result?.data?.translations;if(!Array.isArray(rows)||rows.length!==group.length)return [];return rows.map(r=>typeof r.translatedText==='string'&&r.translatedText.trim()?decode(r.translatedText):null);}catch{return [];}})();
      group.forEach((text,i)=>{const k=keyFor(text,target);const p=promise.then(values=>{const v=values[i];if(v){cachePut(k,v);out.set(text,v);}return v;}).finally(()=>inFlight.delete(k));inFlight.set(k,p);waiting.push(p);});return promise;
    });
    await Promise.all([...jobs,...waiting]);return {values:out,status:unique.every(t=>out.has(t))?'translated':out.size?'partial':'unavailable'};
  }
  async function localizeNews(news,lang,{full=false}={}){
    const fields=full?['title','sub','text']:['title','sub'];const strings=news.flatMap(a=>fields.map(k=>a[k]));
    const {values,status}=await translateTexts(strings,lang);
    return {status,language:langOf(lang),providerLanguage:LANGS[langOf(lang)],articles:news.map(a=>{const localized={},translatedFields=[];for(const k of fields){localized[k]=values.get(a[k])??a[k];if(lang!=='en'&&a[k]&&values.has(a[k]))translatedFields.push(k);}return {id:a.id,original:Object.fromEntries(fields.map(k=>[k,a[k]])),localized,translatedFields};})};
  }
  return {snapshot,localizeNews,translateTexts};
}
function lines(s){return escape(s).replace(/\r?\n/g,'<br>');}
const labels={games:'Games and rosters',tournaments:'Tournaments',news:'News',earnings:'Earnings',rankedTeams:'Ranked teams','rankedMeta/leaderTitle':'Ranked leader title','liveMatch/current':'Live match'};
function renderSections(s,{id=null,localization=null,lang='en'}={}){
  const missing=new Set(s.unavailable);const errors=s.unavailable.length?`<p class="arpro-warning" role="status">Some live data could not be retrieved: ${escape(s.unavailable.map(k=>labels[k]||k).join(', '))}. Unavailable information is not treated as an empty result.</p>`:'';
  const lmap=new Map((localization?.articles||[]).map(x=>[x.id,x]));
  const newsHtml=s.news.map(a=>{const l=lmap.get(a.id),loc=l?.localized||a;const tag=a.tag;const title=loc.title||a.title||'Untitled article';const full=l?.translatedFields?.includes('text')&&l?.translatedFields?.includes('title');return `<article id="news-${escape(a.id)}" class="arpro-article"${full?` lang="${escape(lang)}"`:''}><h3><a href="${escape(articleURL(a.id,lang))}">${escape(title)}</a></h3><p class="arpro-meta">${escape(tag)}${a.date?' · '+escape(a.date):''}</p>${a.img?`<img loading="lazy" src="${escape(a.img)}" alt="" width="320">`:''}${a.img2?`<img loading="lazy" src="${escape(a.img2)}" alt="" width="320">`:''}${loc.sub?`<p><strong>${lines(loc.sub)}</strong></p>`:''}${loc.text?`<p>${lines(loc.text)}</p>`:''}${lang!=='en'?`<p class="arpro-meta">${l?.translatedFields?.length?'Machine-translated fields: '+escape(l.translatedFields.join(', ')):'Original text (translation unavailable)'} · <a href="${escape(articleURL(a.id))}">Original article</a></p>`:''}</article>`;}).join('');
  const news=`<section id="public-news"><h2>News</h2>${missing.has('news')?'<p>News unavailable.</p>':newsHtml||'<p>No published news.</p>'}</section>`;
  const stamp=`<p class="arpro-meta">Firebase read completed: <time datetime="${escape(s.readAt)}">${escape(s.readAt)}</time> · ${s.complete?'All requested public sections retrieved.':'Partial snapshot.'}</p>`;
  if(id)return stamp+errors+news;
  const rosters=s.rosters.map(g=>`<article><h3>${escape(g.name)}${g.available?' · '+g.players.length+' roster entries':''}</h3>${!g.available?'<p>Roster unavailable.</p>':g.players.length?`<ul>${g.players.map(p=>`<li><strong>${escape(p.name)}</strong>${p.num?' · '+escape(p.num):''} · ${escape(p.role)}${p.plays?' · Plays: '+escape(p.plays):''}${p.region?' · '+escape(p.region):''}${p.status?' · '+escape(p.status):''}${p.suspendedUntil?' until '+escape(p.suspendedUntil):''}</li>`).join('')}</ul>`:'<p>No roster entries.</p>'}</article>`).join('');
  const ts=[...s.tournaments].sort((a,b)=>(b.date||b.startTime).localeCompare(a.date||a.startTime));
  const tournaments=ts.map(t=>`<li><strong>${escape(t.name||'Tournament')}</strong> · ${escape(t.status||'scheduled')} · ${escape(t.team)}${t.opponent?' vs '+escape(t.opponent):''}${t.byts!==null&&t.opp!==null?' · '+t.byts+'–'+t.opp:''}${t.game?' · '+escape(t.game):''}${t.date?' · '+escape(t.date):''}${t.startTime?' · Starts '+escape(t.startTime):''}${t.round!==null?' · Round '+t.round:''}${t.note?' · '+escape(t.note):''}</li>`).join('');
  const m=s.liveMatch;
  const live=missing.has('liveMatch/current')?'<p>Live match unavailable.</p>':m?`<p><strong>${escape(m.status)} — ${escape(m.tournament)}</strong>${m.round?' · '+escape(m.round):''} · Bytestorm ${m.byts??'—'} – ${m.opp??'—'} ${escape(m.opponent||'TBA')}</p>`:'<p>No public live match.</p>';
  const earnings=missing.has('earnings')?'<p>Earnings unavailable.</p>':`<p>Total: $${s.earningsTotal.toLocaleString('en-US',{maximumFractionDigits:2})}</p><ul>${s.earnings.map(p=>`<li>${escape(p.name)}${p.num?' · '+escape(p.num):''}: $${p.total.toLocaleString('en-US',{maximumFractionDigits:2})}</li>`).join('')}</ul>`;
  const ranked=s.rankedTeams.map(t=>`<article><h3>${escape(t.name)}</h3><ul>${t.players.map(p=>`<li>${escape(p.name)}${p.num?' · '+escape(p.num):''}${p.region?' · '+escape(p.region):''}${p.leader?' · '+escape(s.rankedLeaderTitle):''}</li>`).join('')}</ul></article>`).join('');
  return `${stamp}${errors}<section id="public-rosters"><h2>Games and rosters</h2>${missing.has('games')?'<p>Game list unavailable.</p>':''}${rosters}</section><section id="public-live"><h2>Live match</h2>${live}</section><section id="public-tournaments"><h2>Tournaments and results</h2>${missing.has('tournaments')?'<p>Tournaments unavailable.</p>':tournaments?'<ul>'+tournaments+'</ul>':'<p>No tournament records.</p>'}</section><section id="public-earnings"><h2>Earnings</h2>${earnings}</section><section id="public-ranked"><h2>Ranked teams</h2>${missing.has('rankedTeams')?'<p>Ranked teams unavailable.</p>':ranked||'<p>No ranked teams.</p>'}</section>${news}`;
}
function htmlPage(s,{id=null,localization=null,lang='en'}={}){
  const a=id&&s.news[0],local=localization?.articles?.[0]?.localized;const title=a?(local?.title||a.title||'News article')+' | Bytestorm Esports':'Live public content | Bytestorm Esports';const url=id?articleURL(id,lang):SITE+'/content'+(lang==='en'?'':'?lang='+encodeURIComponent(lang));
  const links=Object.keys(LANGS).map(l=>`<a href="${escape(id?articleURL(id,l):SITE+'/content'+(l==='en'?'':'?lang='+l))}" hreflang="${escape(l)}"${l===lang?' aria-current="page"':''}>${escape(l.toUpperCase())}</a>`).join(' ');
  const schema=a?{'@context':'https://schema.org','@type':'NewsArticle',headline:local?.title||a.title,articleBody:local?.text||a.text,mainEntityOfPage:url,publisher:{'@type':'Organization',name:'Bytestorm Esports',url:SITE},...(a.img?{image:[a.img,...(a.img2?[a.img2]:[])]}:{})}:{'@context':'https://schema.org','@type':'CollectionPage',name:'Bytestorm Esports live public content',url,publisher:{'@type':'Organization',name:'Bytestorm Esports',url:SITE}};
  if(a&&/^\d{4}-\d{2}-\d{2}(?:T[^\s]+)?$/.test(a.date)&&Number.isFinite(Date.parse(a.date)))schema.datePublished=a.date;
  const schemaJSON=JSON.stringify(schema).replace(/</g,'\\u003c');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escape(title)}</title><link rel="canonical" href="${escape(url)}"><meta name="description" content="Current publicly published Bytestorm Esports information directly from Firebase. No JavaScript required."><script type="application/ld+json">${schemaJSON}</script><style>body{margin:0;background:#101117;color:#e9e9ee;font:16px/1.65 system-ui,sans-serif}main,header,footer{max-width:980px;margin:auto;padding:20px}header{border-bottom:1px solid #353943}a{color:#b4d2ff}h1,h2,h3{line-height:1.2}h2{border-top:1px solid #353943;padding-top:24px}article{padding:16px;border:1px solid #353943;border-radius:12px;margin:12px 0;overflow-wrap:anywhere}img{max-width:100%;height:auto;border-radius:8px;margin:4px}li{margin:6px 0}.arpro-meta{color:#b4b8c5;font-size:.88em}.arpro-warning{color:#ffd2a0}.languages{display:flex;flex-wrap:wrap;gap:12px}.languages [aria-current]{color:white;font-weight:700}</style></head><body><header><a href="${SITE}/">Bytestorm Esports</a> · <a href="${SITE}/content">Public content</a> · <a href="${SITE}/api/arpro-content?format=json">JSON</a><h1>${escape(a?(local?.title||a.title||'News article'):'Live public information')}</h1><p class="arpro-meta">ARPro Content Engine · Public information only · No JavaScript required.</p><nav class="languages" aria-label="News language">${links}</nav>${lang!=='en'?'<p class="arpro-meta">News translation uses machine translation when available. Other public records retain their original wording.</p>':''}</header><main>${renderSections(s,{id,localization,lang})}</main><footer><a href="${SITE}/">Return to the official website</a></footer></body></html>`;
}
function sitemap(s){return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>${SITE}/content</loc></url>${s.news.map(a=>`<url><loc>${escape(articleURL(a.id))}</loc></url>`).join('')}</urlset>`;}
function llms(s){return `# Bytestorm Esports\n\n> Official public esports content. The live feed reads Firebase on request; use the linked sources rather than cached historical descriptions.\n\n- [Official website](${SITE}/)\n- [Live public data (HTML)](${SITE}/content)\n- [Live public data (JSON)](${SITE}/api/arpro-content?format=json)\n- [News sitemap](${SITE}/arpro-sitemap.xml)\n\nSnapshot fetched: ${s.readAt}. ${s.complete?'News list retrieved.':'News unavailable; retry the live feed.'}\n\n## Published news\n${s.news.map(a=>'- ['+a.title.replace(/[\r\n\[\]]/g,' ')+']('+articleURL(a.id)+')').join('\n')}\n`;}
module.exports={makeEngine,renderSections,htmlPage,sitemap,llms,escape,langOf,LANGS,SITE,VERSION,SAFE_ID};
