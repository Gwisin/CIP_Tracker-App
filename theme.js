/* 화면 테마: 밝게 / 다크 / 기기 설정 따르기 */
(function () {
  var root = document.documentElement;
  var media = window.matchMedia ? window.matchMedia("(prefers-color-scheme: dark)") : null;
  var COLORS = {light: "#173944", dark: "#121b20"};

  function stored() {
    try {
      var value = localStorage.getItem("theme");
      return value === "light" || value === "dark" || value === "auto" ? value : "auto";
    } catch (error) {
      return "auto";
    }
  }
  function resolve(mode) {
    if (mode === "light" || mode === "dark") return mode;
    return media && media.matches ? "dark" : "light";
  }
  function options() {
    return document.querySelectorAll("[data-theme-mode-option]");
  }
  function syncChecks() {
    var mode = stored();
    for (const option of options()) {
      option.setAttribute("aria-checked", String(option.getAttribute("data-theme-mode-option") === mode));
    }
  }
  function apply() {
    var theme = resolve(stored());
    root.setAttribute("data-theme-mode", stored());
    root.setAttribute("data-theme", theme);
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", COLORS[theme] || COLORS.light);
    syncChecks();
  }
  function set(mode) {
    try {
      localStorage.setItem("theme", mode);
    } catch (error) {}
    apply();
  }
  function closeMenu() {
    var menu = document.getElementById("themeMenu");
    if (!menu || menu.hasAttribute("hidden")) return;
    menu.setAttribute("hidden", "");
    var button = document.getElementById("themeButton");
    if (button) button.setAttribute("aria-expanded", "false");
  }
  function toggleMenu() {
    var menu = document.getElementById("themeMenu");
    if (!menu) return;
    if (menu.hasAttribute("hidden")) {
      syncChecks();
      menu.removeAttribute("hidden");
      var button = document.getElementById("themeButton");
      if (button) button.setAttribute("aria-expanded", "true");
    } else {
      closeMenu();
    }
  }

  apply();
  if (media) {
    var onChange = function () {
      if (stored() === "auto") apply();
    };
    if (media.addEventListener) media.addEventListener("change", onChange);
    else if (media.addListener) media.addListener(onChange);
  }
  document.addEventListener("click", function (event) {
    var target = event.target;
    if (!target || !target.closest) return;
    var option = target.closest("[data-theme-mode-option]");
    if (option) {
      set(option.getAttribute("data-theme-mode-option"));
      closeMenu();
      return;
    }
    if (target.closest("#themeButton")) {
      toggleMenu();
      return;
    }
    closeMenu();
  });
  document.addEventListener("keydown", function (event) {
    if (event.key === "Escape") closeMenu();
  });
})();
