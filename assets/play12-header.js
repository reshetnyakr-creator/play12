(function () {
  'use strict';

  function initialize() {
    const header = document.querySelector('[data-play12-header]');
    const navigation = header?.querySelector('nav');
    if (!navigation) return;
    const link = navigation.querySelector('a');
    for (const item of navigation.querySelectorAll(':scope > a')) {
      if (item.origin === location.origin && item.pathname === location.pathname) {
        item.setAttribute('aria-current', 'page');
      }
    }
    const baseline = document.createElement('span');
    baseline.setAttribute('aria-hidden', 'true');
    baseline.style.display = 'inline-block';

    function resize() {
      const height = window.visualViewport?.height || window.innerHeight;
      header.style.setProperty('--play12-header-vh', height / 100 + 'px');
      document.body.style.setProperty('--play12-content-header-height', header.getBoundingClientRect().height + 'px');
      if (!link || !navigation.getClientRects().length) return;
      link.append(baseline);
      const inset = navigation.getBoundingClientRect().bottom - baseline.getBoundingClientRect().bottom;
      baseline.remove();
      header.style.setProperty('--play12-header-baseline', inset + 'px');
    }

    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(navigation);
    window.visualViewport?.addEventListener('resize', resize);
    window.addEventListener('resize', resize);
    document.fonts?.ready.then(resize);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initialize, {once: true});
  else initialize();
})();
