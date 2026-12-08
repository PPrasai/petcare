/* eslint-disable no-undef, no-empty, @typescript-eslint/no-unused-vars */
// Boot theme, mirrors lib/theme-schedule.ts (fenced by theme-boot.test.ts). On any error sets nothing.
(function () {
  try {
    var m = 'time';
    try {
      m = localStorage.getItem('petcare-theme');
    } catch (e) {}
    var h = new Date().getHours();
    var l = m;
    if (!/^(light|dawn|dusk|dark)$/.test(m)) {
      l =
        m === 'system'
          ? matchMedia('(prefers-color-scheme: dark)').matches
            ? 'dark'
            : 'light'
          : h >= 20 || h < 5
            ? 'dark'
            : h >= 17
              ? 'dusk'
              : h >= 8
                ? 'light'
                : 'dawn';
    }
    var c = { light: '#f2f1ef', dawn: '#f7e6cc', dusk: '#152039', dark: '#14161c' }[l];
    var t = document.querySelectorAll('meta[name="theme-color"]');
    document.documentElement.dataset.theme = l;
    for (var i = 0; i < t.length; i++) t[i].content = c;
  } catch (e) {}
})();
