/* The feedback page: sends a bug report, idea or question to the Listing Studio server
 * (send_feedback in server/schema.sql of the extension repo). No sign-in is needed; the public
 * key can only call that function, and nobody can read the messages through the API.
 */
(function () {
  "use strict";
  var main = document.getElementById("feedback");
  if (!main) return;
  var base = main.dataset.url.replace(/\/$/, "") + "/";
  var key = main.dataset.key;
  var lang = document.body.dataset.lang || "en";
  var EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@.]{2,63}$/;

  var texts = {};
  document.querySelectorAll("#texts [data-k]").forEach(function (el) { texts[el.dataset.k] = el.textContent; });
  function $(id) { return document.getElementById(id); }
  function problem(message) { $("error").textContent = message || ""; $("error").hidden = !message; }

  // The email of a person signed in on the Account page, as a starting value.
  try {
    var session = JSON.parse(localStorage.getItem("ls.account.v1") || "null");
    if (session && typeof session.email === "string" && EMAIL.test(session.email)) $("fb-email").value = session.email;
  } catch (e) {}

  // Which page of this site the person came from (no address outside the site is sent).
  var from = null;
  try {
    var ref = new URL(document.referrer);
    if (ref.origin === location.origin) from = ref.pathname.slice(0, 200);
  } catch (e) {}

  function done() {
    $("fb-form-box").hidden = true;
    $("fb-done").hidden = false;
    problem("");
    window.scrollTo(0, 0);
  }

  $("fb-form").addEventListener("submit", function (event) {
    event.preventDefault();
    var form = event.currentTarget;
    var checked = form.querySelector("input[name=kind]:checked");
    var kind = checked ? checked.value : "other";
    var message = $("fb-message").value.trim();
    var email = $("fb-email").value.trim().toLowerCase();
    if (message.length < 5) { problem(texts.short); $("fb-message").focus(); return; }
    if (email && (email.length > 254 || !EMAIL.test(email))) { problem(texts.email); $("fb-email").focus(); return; }
    if ($("fb-website").value) { done(); return; }
    problem("");
    var controls = form.querySelectorAll("button, input, textarea");
    controls.forEach(function (el) { el.disabled = true; });
    fetch(base + "rest/v1/rpc/send_feedback", {
      method: "POST", credentials: "omit", cache: "no-store",
      headers: { apikey: key, "Content-Type": "application/json" },
      body: JSON.stringify({ kind: kind, message: message.slice(0, 4000), email: email || null, page: from, lang: lang })
    }).then(function (response) {
      return response.text().then(function (body) {
        if (response.ok) return done();
        var text = "";
        try { var data = JSON.parse(body); text = String(data.message || data.msg || ""); } catch (e) {}
        if (response.status === 429 || /too many/i.test(text)) problem(texts.many);
        else if (/between 5/i.test(text)) problem(texts.short);
        else if (/email address is not valid/i.test(text)) problem(texts.email);
        else problem(texts.server);
      });
    }, function () { problem(texts.net); })
      .then(function () { controls.forEach(function (el) { el.disabled = false; }); });
  });

  $("fb-again").addEventListener("click", function () {
    $("fb-message").value = "";
    $("fb-done").hidden = true;
    $("fb-form-box").hidden = false;
    $("fb-message").focus();
  });
})();
