(function () {
  var LEGACY_KEYS = [
    'lessfile_sheets_db_v1',
    'lessfile_admin_session',
    'lessfile_user_session',
    'lessfile_api_base',
    'lessfile_theme',
    'astryx-theme'
  ];

  try {
    for (var i = 0; i < LEGACY_KEYS.length; i++) {
      window.localStorage.removeItem(LEGACY_KEYS[i]);
    }
    var toRemove = [];
    for (var j = 0; j < window.localStorage.length; j++) {
      var k = window.localStorage.key(j);
      if (k && (k.indexOf('lessfile_cache_v2::') === 0 || k.indexOf('lessfile_wasm_') === 0)) {
        toRemove.push(k);
      }
    }
    for (var m = 0; m < toRemove.length; m++) {
      window.localStorage.removeItem(toRemove[m]);
    }
  } catch (_err) {
    // Ignore storage access errors in restricted modes
  }

  var mode = 'Light';
  try {
    var stored = window.localStorage.getItem('lessfile.theme');
    if (stored === 'Dark' || stored === 'dark') {
      mode = 'Dark';
    } else if (stored === 'Light' || stored === 'light') {
      mode = 'Light';
    } else if (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) {
      mode = 'Dark';
    }
  } catch (_err2) {
    if (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) {
      mode = 'Dark';
    }
  }

  var root = document.documentElement;
  if (mode === 'Dark') {
    root.setAttribute('data-astryx-colors', 'Dark');
  } else {
    root.removeAttribute('data-astryx-colors');
  }

  try {
    var lang = window.localStorage.getItem('lessfile.lang');
    if (lang === 'en' || lang === 'id') {
      root.setAttribute('lang', lang);
    }
  } catch (_err3) {
    // Keep default lang="id"
  }
})();
