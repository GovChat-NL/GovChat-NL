// Compatibility entry point for installations still using the published loader.
// The module is the single implementation; ES module caching prevents duplicates.
(() => {
  const minimal = Boolean(document.querySelector('link[href*="/govchat-overlay/minimal.css"]'));
  if (!document.querySelector('link[href*="/govchat-overlay/src/launcher.css"]')) {
    const css = document.createElement('link'); css.rel = 'stylesheet';
    css.href = '/govchat-overlay/src/launcher.css?v=2'; document.head.append(css);
  }
  void import('/govchat-overlay/src/overlay.js?' + (minimal ? 'minimal=1&' : '') + 'v=2');
})();
