(function () {
  try {
    var m = (localStorage.getItem("vitals_geist_theme") || "light").toLowerCase();
    if (m !== "light" && m !== "dark" && m !== "auto") m = "light";
    var d = m === "dark" || (m === "auto" && window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches);
    var r = document.documentElement;
    r.classList.toggle("dark", d);
    r.setAttribute("data-theme", d ? "dark" : "light");
    r.setAttribute("data-theme-mode", m);
    var tc = document.querySelector('meta[name="theme-color"]');
    if (tc) tc.setAttribute("content", d ? "#0a0a0a" : "#fafafa");
    var lk = document.querySelector('meta[name="vitals-admin-entry"]') ? "vitals_admin_locale" : "vitals_public_locale";
    var l = localStorage.getItem(lk) || "";
    if (l === "en" || l === "en-US") r.lang = "en-US";
    else if (l === "zh" || l === "zh-CN") r.lang = "zh-CN";
  } catch (_) {}
})();
