/* ARPro Clear Glass: the mobile selection lens follows the active tab.
   Observes only tab class changes and layout; no network, timers or Firebase writes. */
(function(){
  'use strict';
  var root=document.documentElement, dock=document.getElementById('mTabbar');
  if(!dock||!window.MutationObserver)return;
  var frame=0, first=true, prev='';
  function update(){
    frame=0;
    var tab=dock.querySelector('.m-tab.active');
    if(root.dataset.arproWide!=='on'||root.dataset.arproGlass==='off'||!tab||!dock.offsetWidth){
      delete dock.dataset.agLens;delete dock.dataset.agLensReady;first=true;prev='';return;
    }
    var x=tab.offsetLeft,y=tab.offsetTop,w=tab.offsetWidth,h=tab.offsetHeight;
    if(!w||!h)return;
    var key=[x,y,w,h].join(':');if(key===prev)return;prev=key;
    dock.style.setProperty('--ag-lens-x',x+'px');dock.style.setProperty('--ag-lens-y',y+'px');
    dock.style.setProperty('--ag-lens-h',h+'px');dock.style.setProperty('--ag-lens-width',w+'px');
    dock.dataset.agLens='on';
    if(first){first=false;requestAnimationFrame(function(){if(dock.dataset.agLens==='on')dock.dataset.agLensReady='yes';});}
  }
  function schedule(){if(!frame)frame=requestAnimationFrame(update);}
  new MutationObserver(schedule).observe(dock,{attributes:true,attributeFilter:['class'],subtree:true,childList:true});
  new MutationObserver(schedule).observe(root,{attributes:true,attributeFilter:['data-arpro-wide','data-arpro-glass','dir','lang']});
  if(window.ResizeObserver)new ResizeObserver(schedule).observe(dock);
  addEventListener('resize',schedule,{passive:true});schedule();
})();
