/* ARPro Content Engine: browser adapter. Firebase remains the source of truth.
   No arbitrary user input is sent to the translation endpoint. */
(function(){
  'use strict';
  const root=document.documentElement;
  const $=id=>document.getElementById(id);
  const activeLang=()=>root.getAttribute('lang')||'en';
  const news=()=>Array.isArray(window.newsData)?window.newsData:[];
  const currentId=()=>window.arproOpenNewsId;
  const labels={
    en:['Translating news…','Machine-translated news','Some text remains in the original language','Original language · translation unavailable'],
    de:['Nachrichten werden übersetzt…','Maschinell übersetzte Nachrichten','Einige Texte bleiben in der Originalsprache','Originalsprache · Übersetzung nicht verfügbar'],
    nl:['Nieuws vertalen…','Automatisch vertaald nieuws','Sommige tekst blijft in de oorspronkelijke taal','Oorspronkelijke taal · vertaling niet beschikbaar'],
    it:['Traduzione notizie…','Notizie tradotte automaticamente','Alcuni testi restano in lingua originale','Lingua originale · traduzione non disponibile'],
    fr:['Traduction des actualités…','Actualités traduites automatiquement','Certains textes restent dans la langue originale','Langue originale · traduction indisponible'],
    es:['Traduciendo noticias…','Noticias traducidas automáticamente','Algunos textos siguen en el idioma original','Idioma original · traducción no disponible'],
    pt:['A traduzir notícias…','Notícias traduzidas automaticamente','Alguns textos permanecem no idioma original','Idioma original · tradução indisponível'],
    ar:['جارٍ ترجمة الأخبار…','أخبار مترجمة آليًا','بعض النصوص باقية بلغتها الأصلية','اللغة الأصلية · الترجمة غير متاحة'],
    ja:['ニュースを翻訳中…','機械翻訳されたニュース','一部の文章は原文のままです','原文 · 翻訳を利用できません'],
    hu:['Hírek fordítása…','Géppel fordított hírek','Egyes szövegek eredeti nyelven maradnak','Eredeti nyelv · a fordítás nem érhető el'],
    tr:['Haberler çevriliyor…','Makine çevirisiyle çevrilen haberler','Bazı metinler özgün dilinde kalıyor','Özgün dil · çeviri kullanılamıyor'],
    pl:['Tłumaczenie wiadomości…','Wiadomości tłumaczone maszynowo','Niektóre teksty pozostają w języku oryginalnym','Język oryginalny · tłumaczenie niedostępne']
  };
  const pendingLabels={en:'Translation pending · original language',de:'Übersetzung ausstehend · Originalsprache',nl:'Vertaling in afwachting · oorspronkelijke taal',it:'Traduzione in attesa · lingua originale',fr:'Traduction en attente · langue originale',es:'Traducción pendiente · idioma original',pt:'Tradução pendente · idioma original',ar:'الترجمة قيد الانتظار · اللغة الأصلية',ja:'翻訳待ち · 原文',hu:'Fordításra vár · eredeti nyelv',tr:'Çeviri bekleniyor · özgün dil',pl:'Oczekiwanie na tłumaczenie · język oryginalny'};
  function label(i){const lang=activeLang().split('-')[0];return i===4?(pendingLabels[lang]||pendingLabels.en):(labels[lang]||labels.en)[i];}
  function status(el,i){if(!el)return;el.hidden=i===null;el.textContent=i===null?'':label(i);}
  function resultStatus(r){return r?.status==='translated'?1:r?.status==='partial'?2:r?.status==='pending'?4:3;}
  function dateText(v){
    if(!v)return '';
    let iso=/^\d{4}-\d{2}-\d{2}(?:T.*)?$/.test(v)?v.slice(0,10):null;
    if(!iso){const months=['January','February','March','April','May','June','July','August','September','October','November','December'];const m=/^([A-Za-z]+) (\d{1,2}),? (\d{4})$/.exec(v);const n=m?months.findIndex(x=>x.toLowerCase()===m[1].toLowerCase()||x.slice(0,3).toLowerCase()===m[1].toLowerCase()):-1;if(n<0)return v;iso=m[3]+'-'+String(n+1).padStart(2,'0')+'-'+m[2].padStart(2,'0');}
    const date=new Date(iso+'T12:00:00Z');if(!Number.isFinite(date.getTime())||date.toISOString().slice(0,10)!==iso)return v;
    try{return new Intl.DateTimeFormat(activeLang(),{day:'numeric',month:'long',year:'numeric',timeZone:'UTC'}).format(date);}catch{return v;}
  }
  function dates(){document.querySelectorAll('[data-arpro-date]').forEach(e=>{const value=dateText(e.dataset.arproDate);if(e.textContent!==value)e.textContent=value;});}
  const clean=x=>typeof x==='string'?x:'';
  function setText(el,t){if(el&&el.textContent!==t)el.textContent=t;}
  function same(a,original,fields){return a&&original&&fields.every(k=>clean(a[k])===clean(original[k]));}
  let newsSeq=0,fieldSeq=0,newsTimer=0,fieldTimer=0,newsController=null,fieldController=null,newsPending=false,fieldsPending=false;
  function updateCard(el,a,t){
    const title=clean(t?.title??a.title),sub=clean(t?.sub??a.sub);
    setText(el.querySelector('.news-title-text'),title);setText(el.querySelector('.news-sub'),sub);
    el.setAttribute('aria-label',title||'News article');
    const date=el.querySelector('.news-date');if(date)setText(date,dateText(a.date));
  }
  function modalOriginal(a,t){
    setText($('nModal-title'),clean(t?.title??a.title));setText($('nModal-text'),clean(t?.text??a.text));setText($('nModal-date'),dateText(a.date));
    const tag=$('nModal-tag');if(tag){const labels=window.translations?.[activeLang()];setText(tag,labels?.[a.tagKey]||a.tag||'');}

  }
  async function get(format,lang,id,signal){const q=new URLSearchParams({format,lang});if(id)q.set('id',id);const response=await fetch('/api/arpro-content?'+q,{signal,cache:'no-store',headers:{Accept:'application/json'}});if(!response.ok)throw new Error('Public content unavailable');return response.json();}
  function scheduleNews(){clearTimeout(newsTimer);newsSeq++;newsController?.abort();newsTimer=setTimeout(refreshNews,70);}
  async function refreshNews(retry=false){
    newsController?.abort();newsPending=false;
    const seq=++newsSeq,lang=activeLang(),items=news(),id=currentId();newsController=new AbortController();const signal=newsController.signal;
    const cards=new Map([...document.querySelectorAll('#newsGrid [data-arpro-news-id]')].map(e=>[e.dataset.arproNewsId,e]));
    const open=items.find(a=>a.id===id);
    if(!retry){for(const a of items){const card=cards.get(a.id);if(card)updateCard(card,a,null);}if(open)modalOriginal(open,null);status($('arpro-news-status'),lang==='en'||!items.length?null:0);status($('arpro-modal-status'),lang==='en'||!open?null:0);}
    if(lang==='en'||!items.length)return;
    const still=()=>seq===newsSeq&&activeLang()===lang&&!signal.aborted;
    const gridTask=(async()=>{try{const r=await get('news',lang,null,signal);if(!still())return;const map=new Map((r.articles||[]).map(x=>[x.id,x]));let mismatch=false;for(const a of news()){const x=map.get(a.id),el=cards.get(a.id);if(el?.isConnected&&same(a,x?.original,['title','sub']))updateCard(el,a,x.localized);else mismatch=true;}newsPending ||= mismatch||r.status!=='translated';status($('arpro-news-status'),mismatch?2:resultStatus(r));}catch(e){if(still()){newsPending=true;status($('arpro-news-status'),3);}}})();
    const modalTask=open?(async()=>{try{const r=await get('news',lang,id,signal);if(!still()||currentId()!==id)return;const a=news().find(a=>a.id===id),x=r.articles?.[0];if(x?.id===id&&same(a,x.original,['title','sub','text'])){modalOriginal(a,x.localized);newsPending ||= r.status!=='translated';status($('arpro-modal-status'),resultStatus(r));}else{newsPending=true;status($('arpro-modal-status'),3);}}catch(e){if(still()&&currentId()===id){newsPending=true;status($('arpro-modal-status'),3);}}})():Promise.resolve();
    await Promise.all([gridTask,modalTask]);
  }
  function scheduleFields(){clearTimeout(fieldTimer);fieldSeq++;fieldController?.abort();fieldTimer=setTimeout(refreshFields,100);}
  async function refreshFields(retry=false){
    fieldController?.abort();fieldsPending=false;
    const seq=++fieldSeq,lang=activeLang();fieldController=new AbortController();const signal=fieldController.signal;
    const nodes=[...document.querySelectorAll('[data-arpro-free]')];if(!retry)nodes.forEach(el=>setText(el,el.dataset.arproSource||''));dates();if(lang==='en'||!nodes.some(el=>el.dataset.arproSource))return;
    try{const r=await get('fields',lang,null,signal);if(seq!==fieldSeq||activeLang()!==lang||signal.aborted)return;
      fieldsPending=r.status!=='translated';const map=new Map((r.fields||[]).map(f=>[f.kind+'\0'+f.id,f]));
      for(const el of nodes){const f=map.get(el.dataset.arproFree+'\0'+el.dataset.arproKey);if(el.isConnected&&f&&f.original===el.dataset.arproSource)setText(el,f.localized);}
    }catch{if(seq===fieldSeq&&activeLang()===lang&&!signal.aborted)fieldsPending=true;}
  }
  window.addEventListener('arpro:news-updated',scheduleNews);
  window.addEventListener('arpro:open-news',scheduleNews);
  window.addEventListener('arpro:close-news',scheduleNews);
  window.addEventListener('arpro:fields-updated',scheduleFields);
  window.addEventListener('arpro:dates-updated',dates);
  new MutationObserver(()=>{scheduleNews();scheduleFields();dates();}).observe(root,{attributes:true,attributeFilter:['lang']});
  window.addEventListener('DOMContentLoaded',()=>{scheduleNews();scheduleFields();dates();});
  // Scheduled offline translations may arrive while the page is already open.
  setInterval(()=>{if(document.hidden||activeLang()==='en')return;if(newsPending)refreshNews(true);if(fieldsPending)refreshFields(true);},120000);
  // Script runs at the end of the document, before deferred Firebase modules.
  scheduleNews();scheduleFields();dates();
})();
