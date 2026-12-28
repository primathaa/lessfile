(function () {
  var base = '/lessfile/';
  var pathname = window.location.pathname || '/';
  var search = window.location.search || '';
  var hash = window.location.hash || '';

  if (pathname.indexOf(base) !== 0) {
    window.location.replace(base);
    return;
  }

  var fullTarget = pathname + search + hash;
  try {
    window.sessionStorage.setItem('lessfile.spa.redirect', fullTarget);
  } catch (_err) {
    // Proceed to shell fallback even if sessionStorage is unavailable
  }

  if (pathname.indexOf('/lessfile/admin') === 0) {
    window.location.replace('/lessfile/admin/');
  } else if (pathname.indexOf('/lessfile/kasir') === 0) {
    window.location.replace('/lessfile/kasir/');
  } else {
    window.location.replace('/lessfile/');
  }
})();
