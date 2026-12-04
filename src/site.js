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

  // The header button: "Sign in", or the account (first letter of the email and "Account") when
  // this browser is signed in on the site (account.js keeps that in localStorage).
  var signin = document.querySelector(".signin");
  function showAccount() {
    if (!signin) return;
    var session = null;
    try { session = JSON.parse(localStorage.getItem("ls.account.v1") || "null"); } catch (e) {}
    var on = !!(session && session.refresh);
    signin.classList.toggle("signed", on);
    signin.textContent = "";
    if (on) {
      var email = String(session.email || "");
      var avatar = document.createElement("span");
      avatar.className = "avatar";
      avatar.setAttribute("aria-hidden", "true");
      avatar.textContent = (email.trim().charAt(0) || "?").toUpperCase();
      var label = document.createElement("span");
      label.className = "label";
      label.textContent = signin.dataset.account || "";
      signin.append(avatar, label);
      signin.title = email;
    } else {
      signin.textContent = signin.dataset.signin || "";
      signin.removeAttribute("title");
    }
  }
  showAccount();
  document.addEventListener("ls-account", showAccount);
  window.addEventListener("storage", function (event) { if (!event.key || event.key === "ls.account.v1") showAccount(); });

  // The template on the home page: the visitor edits it and sees the ad text at once. Nothing is
  // saved; the text is shown with textContent only.
  var tpl = document.getElementById("try-template");
  if (tpl) {
    var area = tpl.querySelector("textarea");
    var mirror = tpl.querySelector(".mirror");
    var title = tpl.querySelector(".r-title");
    var body = tpl.querySelector(".r-body");
    var reset = tpl.querySelector(".tpl-reset");
    var initial = area.value;
    // The same syntax as the extension's templates ({{title}}), so the example can be copied there.
    var values = { title: tpl.dataset.title, sizes: tpl.dataset.sizes, price: tpl.dataset.price, condition: tpl.dataset.condition };
    var field = /\{\{([a-z]+)\}\}/g;
    var known = function (name) { return Object.prototype.hasOwnProperty.call(values, name); };
    var draw = function () {
      mirror.textContent = "";
      var text = area.value, last = 0, match;
      field.lastIndex = 0;
      while ((match = field.exec(text))) {
        mirror.appendChild(document.createTextNode(text.slice(last, match.index)));
        var mark = document.createElement(known(match[1]) ? "i" : "span");
        mark.textContent = match[0];
        mirror.appendChild(mark);
        last = match.index + match[0].length;
      }
      // A last empty line needs something to have height, as in the textarea.
      mirror.appendChild(document.createTextNode(text.slice(last) + "​"));
      var filled = text.replace(field, function (all, name) { return known(name) ? values[name] : all; });
      var lines = filled.split("\n");
      title.textContent = lines[0].trim() || "…";
      body.textContent = lines.slice(1).join("\n").trim();
      reset.hidden = text === initial;
      area.style.height = "auto";
      area.style.height = area.scrollHeight + "px";
    };
    tpl.querySelector(".code-edit").classList.add("live");
    area.addEventListener("input", draw);
    tpl.querySelectorAll(".chips button").forEach(function (button) {
      button.addEventListener("click", function () {
        area.focus();
        area.setRangeText("{{" + button.dataset.field + "}}", area.selectionStart, area.selectionEnd, "end");
        draw();
      });
    });
    reset.addEventListener("click", function () { area.value = initial; draw(); area.focus(); });
    window.addEventListener("resize", draw);
    draw();
  }

  // On a phone the extension cannot be installed: the button copies this page's link for a computer
  // (or opens the phone's share sheet when copying is not allowed, or else shows the link itself).
  document.querySelectorAll(".copy-link").forEach(function (button) {
    button.addEventListener("click", function () {
      var url = location.origin + location.pathname;
      var say = function (text) {
        var note = button.parentNode.querySelector(".copied");
        if (!note) {
          note = document.createElement("p");
          note.className = "copied muted";
          note.setAttribute("role", "status");
          button.parentNode.appendChild(note);
        }
        note.textContent = text;
      };
      var share = function () {
        if (navigator.share) navigator.share({ url: url }).catch(function () { say(url); });
        else say(url);
      };
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(url).then(function () { say(button.dataset.done || ""); }, share);
      else share();
    });
  });

  var languages = ["en", "ru", "uk", "de", "cs", "pl", "nl", "sk", "fr", "es"];
  var page = document.body.dataset.lang;
  var chosen = null;
  try { chosen = localStorage.getItem("lang"); } catch (e) {}
  document.querySelectorAll(".lang-menu a").forEach(function (link) {
    link.addEventListener("click", function () {
      try { localStorage.setItem("lang", link.getAttribute("hreflang")); } catch (e) {}
      // The address's query goes along: a link to one product card (?id=…) stays on that card.
      if (location.search) link.href = link.href.split(/[?#]/)[0] + location.search;
    });
  });
  if (page === "en" && !chosen) {
    var wanted = (navigator.languages || [navigator.language || "en"]).map(function (l) { return String(l).slice(0, 2).toLowerCase(); });
    for (var i = 0; i < wanted.length; i++) {
      if (wanted[i] === "en") break;
      if (languages.indexOf(wanted[i]) > 0) {
        try { localStorage.setItem("lang", wanted[i]); } catch (e) {}
        // The query and #fragment go along: a link to one product card (?id=…) and a sign-in link from the email.
        location.replace(document.body.dataset.root + wanted[i] + "/" + (document.body.dataset.page || "") + location.search + location.hash);
        return;
      }
    }
  }

  document.addEventListener("click", function (event) {
    var open = document.querySelector(".lang[open]");
    if (open && !open.contains(event.target)) open.removeAttribute("open");
  });
})();

// Visit counts: Cloudflare Web Analytics (no cookies, nothing stored in the browser). Only on the
// live site, and never on a page whose address carries a sign-in token or code (the sign-in link
// opens the Account page with tokens after "#"), so those never leave the browser.
(function () {
  var meta = document.querySelector('meta[name="ls-stats"]');
  var token = meta && meta.getAttribute("content");
  if (!token || !/^[0-9a-f]{32}$/.test(token)) return;
  if (location.hostname !== "listing-studio.app") return;
  if (/token|code|error/i.test(location.search + location.hash)) return;
  var script = document.createElement("script");
  script.defer = true;
  script.src = "https://static.cloudflareinsights.com/beacon.min.js";
  script.setAttribute("data-cf-beacon", JSON.stringify({ token: token, spa: false }));
  document.head.appendChild(script);
})();
