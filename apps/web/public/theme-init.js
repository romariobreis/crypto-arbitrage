(function () {
  function setMeta(name, content) {
    var head = document.head;
    if (!head) return;
    var meta = head.querySelector('meta[name="' + name + '"]');
    if (!meta) {
      meta = document.createElement('meta');
      meta.setAttribute('name', name);
      head.appendChild(meta);
    }
    meta.setAttribute('content', content);
  }

  var theme = 'dark';
  try {
    var saved = localStorage.getItem('arb:theme');
    theme = saved === 'light' || saved === 'dark' ? saved : 'dark';
  } catch (e) {
    theme = 'dark';
  }

  var colorScheme = theme === 'light' ? 'light only' : 'dark';
  var themeColor = theme === 'light' ? '#f4f5f7' : '#090a0d';

  document.documentElement.dataset.theme = theme;
  document.documentElement.style.colorScheme = colorScheme;
  setMeta('color-scheme', colorScheme);
  setMeta('theme-color', themeColor);
})();
