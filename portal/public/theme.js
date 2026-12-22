(function () {
  var saved = null;
  try {
    saved = localStorage.getItem('sg-theme');
  } catch {
    // Storage can be blocked: follow the system.
  }
  var dark = saved === null ? matchMedia('(prefers-color-scheme: dark)').matches : saved === 'dark';
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
})();
