/* BytestormARPro Navigation Motion 1.2
   Animate document scrolling rather than relying on native anchor animation.
   No fades, network access, data writes, or perpetual animation loop. */
(function () {
  'use strict';
  var root = document.documentElement;
  var reduced = matchMedia('(prefers-reduced-motion: reduce)');
  var frame = 0, active = null;

  function cancel() {
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
    active = null;
    delete root.dataset.arproScrolling;
  }
  function scrollInstant(y) {
    // Explicit instant writes prevent a native smooth-scroll from restarting
    // for every frame. The scoped CSS also covers older CSSOM implementations.
    window.scrollTo({ top: y, left: window.scrollX, behavior: 'instant' });
  }
  function resolve(run) {
    return run.element && !run.element.isConnected && run.element.id
      ? document.getElementById(run.element.id) : run.element;
  }
  function destination(run) {
    if (!run.element) return 0;
    var el = resolve(run);
    if (!el || !el.getClientRects().length) return null;
    var nav = document.querySelector('body > nav');
    var navBottom = nav ? Math.max(0, nav.getBoundingClientRect().bottom + 12) : 0;
    var padding = parseFloat(getComputedStyle(root).scrollPaddingTop) || 0;
    var topInset = Math.max(navBottom, padding);
    var rect = el.getBoundingClientRect();
    var max = Math.max(0, (document.scrollingElement || root).scrollHeight - innerHeight);
    var top = rect.top + scrollY - topInset;
    if (run.block === 'nearest') {
      var dock = document.getElementById('mTabbar');
      var bottomInset = dock && dock.getClientRects().length
        ? Math.max(0, innerHeight - dock.getBoundingClientRect().top + 8) : 8;
      var bottomEdge = innerHeight - bottomInset;
      if (rect.top >= topInset && rect.bottom <= bottomEdge) return scrollY;
      if (rect.top <= topInset && rect.bottom >= bottomEdge) return scrollY;
      if (rect.top >= topInset && rect.height <= bottomEdge - topInset) {
        top = rect.bottom + scrollY - bottomEdge;
      }
    }
    return Math.max(0, Math.min(max, top));
  }
  function focusDestination(run) {
    var el = resolve(run);
    if (!run.focus || !el || !el.isConnected) return;
    var added = !el.hasAttribute('tabindex') && el.tabIndex < 0;
    if (added) {
      el.setAttribute('tabindex', '-1');
      el.addEventListener('blur', function () { el.removeAttribute('tabindex'); }, { once: true });
    }
    try { el.focus({ preventScroll: true }); } catch (_) { /* Older browser: keep link focus. */ }
  }
  function finish(run, y) {
    scrollInstant(y);
    cancel();
    focusDestination(run);
  }
  function move(el, options) {
    options = options || {};
    cancel();
    var run = {element:el, block:options.block || 'start', focus:!!options.focus};
    var to = destination(run);
    if (to === null) return false;
    // Preserve native same-document link history without triggering an anchor jump.
    if (options.hash != null && location.hash !== options.hash) {
      try { history.pushState(history.state, '', options.hash); } catch (_) { /* e.g. local fixture */ }
    }
    root.dataset.arproScrolling = 'true';
    var from = window.scrollY, distance = Math.abs(to - from);
    if (reduced.matches || distance < 2) { finish(run, to); return true; }
    run.from = from;
    run.duration = Math.max(420, Math.min(1100, 360 + Math.sqrt(distance) * 12));
    run.start = performance.now();
    // Nearest is evaluated once: reevaluating it while moving can change the
    // requested alignment mid-flight. Section-start destinations track layout.
    run.to = to;
    active = run;
    function step(now) {
      if (active !== run) return;
      var target = run.block === 'nearest' ? run.to : destination(run);
      if (target === null) { cancel(); return; }
      if (reduced.matches) { finish(run, target); return; }
      var t = Math.max(0, Math.min(1, (now - run.start) / run.duration));
      // Smoothstep: continuous velocity, zero velocity at both endpoints.
      // It accelerates and settles without overshoot, bounce, or opacity changes.
      var ease = t * t * (3 - 2 * t);
      if (t >= 1) { finish(run, target); return; }
      scrollInstant(run.from + (target - run.from) * ease);
      frame = requestAnimationFrame(step);
    }
    frame = requestAnimationFrame(step);
    return true;
  }
  window.arproScrollTo = move;
  // Bubble phase respects the existing onclick handlers on modal/apply links.
  // Delegation also covers mobile dock anchors created dynamically.
  document.addEventListener('click', function (e) {
    if (e.defaultPrevented || e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
    var a = e.target && e.target.closest ? e.target.closest('a[href^="#"]') : null;
    if (!a || a.hasAttribute('download') || (a.target && a.target !== '_self')) return;
    var hash = a.getAttribute('href'), id;
    if (hash === '#') {
      if (!a.classList.contains('nav-logo')) return;
      e.preventDefault(); move(null, {hash:hash}); return;
    }
    try { id = decodeURIComponent(hash.slice(1)); } catch (_) { return; }
    var target = document.getElementById(id);
    if (!target || !target.getClientRects().length) return;
    e.preventDefault();
    move(target, { hash: hash, focus: e.detail === 0 });
  });
  // The user always retains control of scrolling. New navigation clicks start
  // from the current scroll position instead of competing with the old motion.
  ['wheel','touchstart','pointerdown'].forEach(function (name) {
    window.addEventListener(name, cancel, {passive:true,capture:true});
  });
  window.addEventListener('keydown', function (e) {
    if (['Escape','ArrowUp','ArrowDown','PageUp','PageDown','Home','End',' ','Spacebar'].includes(e.key)) cancel();
  }, true);
  window.addEventListener('popstate', cancel);
  window.addEventListener('hashchange', cancel);
  window.addEventListener('pagehide', cancel);
  document.addEventListener('visibilitychange', function () { if (document.hidden) cancel(); });
})();
