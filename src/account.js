/* The account page: sign-in with a code sent by email, then the team, its plan and its members.
 *
 * It talks to the same Supabase project as the extension, with the public key only; row-level
 * security limits every answer to the person's own team. Only people who already have an
 * account (made in the extension) can sign in here: the site never creates accounts or teams.
 *
 * The sign-in is kept in this browser's localStorage. Signing out here ends only this sign-in
 * (scope=local), so the extension stays signed in. Page and server data never go through
 * innerHTML.
 */
(function () {
  "use strict";
  var main = document.getElementById("account");
  if (!main) return;

  var base = main.dataset.url.replace(/\/$/, "") + "/";
  var key = main.dataset.key;
  var lang = document.body.dataset.lang || "en";
  var SESSION_KEY = "ls.account.v1";
  var PENDING_KEY = "ls.pending.v1";
  var HOUR = 3600000;
  var EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@.]{2,63}$/;

  var texts = {};
  document.querySelectorAll("#texts [data-k]").forEach(function (el) { texts[el.dataset.k] = el.textContent; });
  function t(name, values) {
    var text = texts[name] || "";
    Object.keys(values || {}).forEach(function (k) { text = text.split("{" + k + "}").join(String(values[k])); });
    return text;
  }
  function $(id) { return document.getElementById(id); }

  // ---------- storage ----------
  function read(name) { try { return JSON.parse(localStorage.getItem(name) || "null"); } catch (e) { return null; } }
  function write(name, value) {
    try { if (value === null) localStorage.removeItem(name); else localStorage.setItem(name, JSON.stringify(value)); } catch (e) {}
  }

  // ---------- server ----------
  function failure(status, message) {
    var text = String(message || "");
    if (status === 0) return t("err_net");
    if (status === 429 || /rate limit|too many/i.test(text)) return t("err_many");
    if (/signups? not allowed|otp_disabled|user not found/i.test(text)) return t("err_noaccount");
    if (/expired|invalid/i.test(text)) return t("err_wrong");
    if (status === 401 || /jwt/i.test(text)) return t("err_signedout");
    if (status >= 500) return t("err_server");
    return text.length > 300 ? text.slice(0, 300) + "…" : text;
  }
  function call(path, options) {
    options = options || {};
    var headers = { apikey: key, "Content-Type": "application/json" };
    if (options.token) headers.Authorization = "Bearer " + options.token;
    return fetch(base + path, {
      method: options.method || "GET", headers: headers, credentials: "omit", cache: "no-store",
      body: options.body === undefined ? undefined : JSON.stringify(options.body)
    }).then(function (response) {
      return response.text().then(function (body) {
        var data = null;
        try { data = body ? JSON.parse(body) : null; } catch (e) { data = null; }
        if (!response.ok) {
          var error = new Error(failure(response.status, data && (data.msg || data.message || data.error_description || data.error_code || data.error)));
          error.status = response.status;
          throw error;
        }
        return data;
      });
    }, function () {
      var error = new Error(failure(0));
      error.status = 0;
      throw error;
    });
  }
  function keep(data, email) {
    if (!data || !data.access_token || !data.refresh_token) throw new Error(t("err_signedout"));
    var session = {
      access: data.access_token, refresh: data.refresh_token, email: email,
      expiresAt: Date.now() + Math.max(60, Number(data.expires_in) || 3600) * 1000
    };
    write(SESSION_KEY, session);
    return session;
  }
  // A valid access token, renewed shortly before it runs out.
  function token() {
    var session = read(SESSION_KEY);
    if (!session || !session.access) return Promise.reject(new Error(""));
    if (session.expiresAt - 60000 > Date.now()) return Promise.resolve(session.access);
    return call("auth/v1/token?grant_type=refresh_token", { method: "POST", body: { refresh_token: session.refresh } })
      .then(function (data) { return keep(data, session.email).access; }, function (error) {
        if (error.status >= 400 && error.status < 500) { write(SESSION_KEY, null); error.message = t("err_signedout"); }
        throw error;
      });
  }

  // ---------- screens ----------
  var steps = ["step-loading", "step-email", "step-code", "step-noteam", "step-team"];
  function show(step) {
    steps.forEach(function (id) { $(id).hidden = id !== step; });
    var session = read(SESSION_KEY);
    var signedIn = step === "step-noteam" || step === "step-team";
    $("who").hidden = !signedIn;
    if (signedIn && session) $("who-email").textContent = t("signed_as", { email: session.email || "" });
  }
  function problem(message) {
    $("error").textContent = message || "";
    $("error").hidden = !message;
  }
  function busy(form, on) {
    form.querySelectorAll("button, input").forEach(function (el) { el.disabled = on; });
  }
  function date(value) {
    var d = new Date(value);
    if (isNaN(d.getTime())) return "";
    try { return d.toLocaleDateString(lang, { day: "numeric", month: "long", year: "numeric" }); }
    catch (e) { return d.toDateString(); }
  }
  function planName(id, fallback) { return texts["plan_" + id] || fallback || id || ""; }

  // ---------- 1. email → code ----------
  function sendCode(email) {
    // The email's button brings the person back to this page in this language, if the Supabase
    // project allows this address (Authentication → URL Configuration → Redirect URLs); otherwise
    // the button goes to the extension's page, and the code in the same email still works here.
    var back = location.origin + location.pathname;
    return call("auth/v1/otp?redirect_to=" + encodeURIComponent(back), { method: "POST", body: { email: email, create_user: false } })
      .then(function () {
        write(PENDING_KEY, { email: email, at: Date.now() });
        $("sent-to").textContent = t("sent", { email: email });
        $("code").value = "";
        show("step-code");
        $("code").focus();
      });
  }
  $("form-email").addEventListener("submit", function (event) {
    event.preventDefault();
    var form = event.currentTarget;
    var email = $("email").value.trim().toLowerCase();
    if (email.length > 254 || !EMAIL.test(email)) { problem(t("err_email")); $("email").focus(); return; }
    problem("");
    busy(form, true);
    sendCode(email).catch(function (error) { problem(error.message); }).then(function () { busy(form, false); });
  });

  // ---------- 2. code → signed in ----------
  $("form-code").addEventListener("submit", function (event) {
    event.preventDefault();
    var form = event.currentTarget;
    var pending = read(PENDING_KEY);
    var code = $("code").value.replace(/\s+/g, "");
    if (!pending || !pending.email) { show("step-email"); return; }
    if (!/^\d{6,10}$/.test(code)) { problem(t("err_code")); $("code").focus(); return; }
    problem("");
    busy(form, true);
    call("auth/v1/verify", { method: "POST", body: { type: "email", email: pending.email, token: code } })
      .then(function (data) {
        keep(data, pending.email);
        write(PENDING_KEY, null);
        return load();
      })
      .catch(function (error) { problem(error.message); })
      .then(function () { busy(form, false); });
  });
  $("resend").addEventListener("click", function () {
    var pending = read(PENDING_KEY);
    if (!pending || !pending.email) { show("step-email"); return; }
    problem("");
    sendCode(pending.email).catch(function (error) { problem(error.message); });
  });
  $("other-email").addEventListener("click", function () {
    write(PENDING_KEY, null);
    problem("");
    show("step-email");
    $("email").focus();
  });

  // The button in the email ends here with the sign-in in the #fragment. It is taken only while
  // this browser waits for a code for that very address (asked for in the last hour), so a link
  // from someone else cannot sign this browser into another account.
  function fromLink() {
    var hash = location.hash.slice(1);
    if (!/(?:^|&)(?:access_token|error)=/.test(hash)) return Promise.resolve(false);
    history.replaceState(null, "", location.pathname + location.search);
    var params = new URLSearchParams(hash);
    var pending = read(PENDING_KEY);
    if (params.get("error") || !pending || !(Date.now() - (pending.at || 0) < HOUR)) {
      problem(t("err_link"));
      return Promise.resolve(false);
    }
    var access = params.get("access_token");
    return call("auth/v1/user", { token: access }).then(function (user) {
      if (!user || String(user.email || "").toLowerCase() !== pending.email) { problem(t("err_link")); return false; }
      keep({ access_token: access, refresh_token: params.get("refresh_token"), expires_in: params.get("expires_in") }, pending.email);
      write(PENDING_KEY, null);
      return true;
    }, function () { problem(t("err_link")); return false; });
  }

  // ---------- 3. the cabinet ----------
  function load() {
    return token().then(function (access) {
      var get = function (path) { return call(path, { token: access }); };
      return Promise.all([
        get("rest/v1/members?select=user_id,role,email,joined_at&order=joined_at"),
        get("rest/v1/teams?select=id,name,invite_code,plan,paid_until"),
        call("rest/v1/rpc/team_access", { method: "POST", body: {}, token: access }),
        get("rest/v1/plans?select=id,name,seats,monthly_eur&monthly_eur=not.is.null&order=sort").catch(function () { return []; }),
        call("auth/v1/user", { token: access })
      ]);
    }).then(function (answers) {
      var members = answers[0] || [], team = (answers[1] || [])[0], access = answers[2], plans = answers[3] || [], user = answers[4] || {};
      var me = members.filter(function (m) { return m.user_id === user.id; })[0];
      if (!team || !me) { show("step-noteam"); return; }
      drawTeam(team, me, members, access || {}, plans);
      show("step-team");
    }, function (error) {
      problem(error.message || t("err_server"));
      if (!read(SESSION_KEY)) { show("step-email"); return; }
      // Still signed in, but the server did not answer: keep the message and the Sign out button.
      show("step-noteam");
      $("step-noteam").hidden = true;
    });
  }
  function drawTeam(team, me, members, access, plans) {
    $("team-name").textContent = team.name || "";
    $("team-role").textContent = t(me.role === "owner" ? "owner" : "member");
    $("team-plan").textContent = planName(team.plan, access.name);

    var status;
    if (team.plan === "partner") status = t("no_end");
    else if (access.active && access.until) status = t(team.plan === "trial" ? "trial_until" : "active_until", { date: date(access.until) });
    else status = t("ended", { date: date(access.until || team.paid_until) });
    $("team-status").textContent = status;
    $("team-status").className = access.active ? "ok-text" : "bad-text";

    var seats = Number.isInteger(access.seats) ? access.seats : null;
    $("team-count").textContent = seats ? t("seats", { n: members.length, max: seats }) : t("seats_open", { n: members.length });
    $("team-over").hidden = !(seats && members.length > seats);

    var owner = me.role === "owner" && team.invite_code;
    $("invite").hidden = !owner;
    $("invite-code").textContent = owner ? team.invite_code : "";

    var list = $("people");
    list.textContent = "";
    members.forEach(function (m) {
      var li = document.createElement("li");
      var name = document.createElement("span");
      name.textContent = m.email || "—";
      var role = document.createElement("small");
      role.textContent = t(m.role === "owner" ? "owner" : "member") + (m.user_id === me.user_id ? " · " + t("you") : "");
      li.appendChild(name);
      li.appendChild(role);
      list.appendChild(li);
    });

    var box = $("plans");
    box.textContent = "";
    plans.forEach(function (p) {
      if (typeof p.name !== "string" || !isFinite(Number(p.monthly_eur))) return;
      var li = document.createElement("li");
      if (p.id === team.plan) li.className = "current";
      var name = document.createElement("span");
      name.textContent = planName(p.id, p.name);
      var price = document.createElement("b");
      price.textContent = "€ " + Number(p.monthly_eur).toLocaleString(lang) + " " + t("per_month");
      li.appendChild(name);
      li.appendChild(price);
      if (p.id === team.plan) {
        var tag = document.createElement("small");
        tag.textContent = t("current");
        li.appendChild(tag);
      }
      box.appendChild(li);
    });
    $("plans-box").hidden = !box.children.length;
  }

  $("signout").addEventListener("click", function () {
    var session = read(SESSION_KEY);
    write(SESSION_KEY, null);
    problem("");
    show("step-email");
    // Only this sign-in ends: the extension keeps its own.
    if (session && session.access) call("auth/v1/logout?scope=local", { method: "POST", token: session.access }).catch(function () {});
  });

  // ---------- start ----------
  fromLink().then(function () {
    if (read(SESSION_KEY)) return load();
    var pending = read(PENDING_KEY);
    if (pending && pending.email && Date.now() - (pending.at || 0) < HOUR) {
      $("sent-to").textContent = t("sent", { email: pending.email });
      show("step-code");
    } else {
      show("step-email");
    }
  });
})();
