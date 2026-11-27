// Theme switch (remembered per visitor) and, on the very first visit to an English page,
// a move to the same page in the visitor's browser language if the site has it.
(function () {
  var root = document.documentElement;
  var dark = window.matchMedia("(prefers-color-scheme: dark)");
  function current() { return root.dataset.theme || (dark.matches ? "dark" : "light"); }
  var button = document.querySelector(".theme");
  if (button) button.addEventListener("click", function () {
    var next = current() === "dark" ? "light" : "dark";
    root.dataset.theme = next;
    try { localStorage.setItem("theme", next); } catch (e) {}
  });

  var languages = ["en", "ru", "de", "cs", "pl", "nl", "sk", "fr", "es"];
  var page = document.body.dataset.lang;
  var chosen = null;
  try { chosen = localStorage.getItem("lang"); } catch (e) {}
  document.querySelectorAll(".lang-menu a").forEach(function (link) {
    link.addEventListener("click", function () {
      try { localStorage.setItem("lang", link.getAttribute("hreflang")); } catch (e) {}
    });
  });
  if (page === "en" && !chosen) {
    var wanted = (navigator.languages || [navigator.language || "en"]).map(function (l) { return String(l).slice(0, 2).toLowerCase(); });
    for (var i = 0; i < wanted.length; i++) {
      if (wanted[i] === "en") break;
      if (languages.indexOf(wanted[i]) > 0) {
        try { localStorage.setItem("lang", wanted[i]); } catch (e) {}
        // The #fragment goes along: a sign-in link from the email carries the sign-in there.
        location.replace(document.body.dataset.root + wanted[i] + "/" + (document.body.dataset.page || "") + location.hash);
        return;
      }
    }
  }

  document.addEventListener("click", function (event) {
    var open = document.querySelector(".lang[open]");
    if (open && !open.contains(event.target)) open.removeAttribute("open");
  });
})();
