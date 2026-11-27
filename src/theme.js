// Applies the remembered light or dark theme before the page is drawn. Loaded without defer, for
// pages whose security policy forbids inline scripts (the account page).
try { var t = localStorage.getItem("theme"); if (t === "light" || t === "dark") document.documentElement.dataset.theme = t; } catch (e) {}
