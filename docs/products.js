/* Product cards (stage B): a team keeps its products here when it has no shop site of its own.
 *   ./            the team's products
 *   ./?new=1      a new product          ./?edit=<id>  change one
 *   ./?id=<id>    one product: a page with schema.org Product data, so the Listing Studio
 *                 extension reads it like any shop page (title, price, brand, condition,
 *                 sizes, description, photos)
 *
 * It uses the sign-in of the account page (the same localStorage entry) and the same Supabase
 * project with the public key only: row-level security limits every answer to the person's own
 * team. Photos are made at most 1200 px and JPEG (under 1 MB) in the browser, then kept in the
 * private Storage bucket "product-photos" and shown through signed links that work for 6 hours.
 * Limits (cards per team, photos per card) come from the team's plan; the server enforces them.
 * Page and server data never go through innerHTML.
 */
(function () {
  "use strict";
  var main = document.getElementById("products");
  if (!main) return;

  var base = main.dataset.url.replace(/\/$/, "") + "/";
  var key = main.dataset.key;
  var lang = document.body.dataset.lang || "en";
  var SESSION_KEY = "ls.account.v1";
  var BUCKET = "product-photos";
  // The team's room, from the server (product_room): its plan's limits and how many cards it has.
  // Until it is known, the Free plan limits; the server refuses more in any case.
  var room = { team: null, products: 30, photos: 6, cards: 0 };
  var MAX_SIDE = 1200;
  var MAX_BYTES = 1024 * 1024;
  var LINK_SECONDS = 21600;
  var ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
  var CURRENCIES = ["EUR", "CZK", "CHF", "PLN", "UAH", "GBP", "USD", "SEK", "DKK", "NOK", "HUF"];
  var FIELDS = "id,team_id,title,description,price,currency,brand,condition,sizes,photos,updated_at";

  var texts = {};
  document.querySelectorAll("#texts [data-k]").forEach(function (el) { texts[el.dataset.k] = el.textContent; });
  function t(name, values) {
    var text = texts[name] || "";
    Object.keys(values || {}).forEach(function (k) { text = text.split("{" + k + "}").join(String(values[k])); });
    return text;
  }
  function $(id) { return document.getElementById(id); }
  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  // ---------- storage ----------
  function read(name) { try { return JSON.parse(localStorage.getItem(name) || "null"); } catch (e) { return null; } }
  function write(name, value) {
    try { if (value === null) localStorage.removeItem(name); else localStorage.setItem(name, JSON.stringify(value)); } catch (e) {}
    if (name === SESSION_KEY) document.dispatchEvent(new Event("ls-account"));
  }

  // ---------- server ----------
  function failure(status, message) {
    var text = String(message || "");
    if (status === 0) return t("err_net");
    if (status === 429 || /rate limit|too many/i.test(text)) return t("err_busy");
    if (status === 401 || /jwt/i.test(text)) return t("err_signedout");
    if (status >= 500) return t("err_server");
    return text.length > 300 ? text.slice(0, 300) + "…" : text;
  }
  function call(path, options) {
    options = options || {};
    var headers = { apikey: key };
    var body;
    if (options.token) headers.Authorization = "Bearer " + options.token;
    if (options.prefer) headers.Prefer = options.prefer;
    if (options.blob) { headers["Content-Type"] = options.blob.type; body = options.blob; }
    else if (options.body !== undefined) { headers["Content-Type"] = "application/json"; body = JSON.stringify(options.body); }
    return fetch(base + path, {
      method: options.method || "GET", headers: headers, credentials: "omit", cache: "no-store", body: body
    }).then(function (response) {
      return response.text().then(function (text) {
        var data = null;
        try { data = text ? JSON.parse(text) : null; } catch (e) { data = null; }
        if (!response.ok) {
          var error = new Error(failure(response.status, data && (data.msg || data.message || data.error_description || data.error)));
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
  function signedOut() {
    var error = new Error(t("err_signedout"));
    error.status = 401;
    error.signedOut = true;
    return error;
  }
  // A valid access token, renewed shortly before it runs out (as on the account page).
  function token() {
    var session = read(SESSION_KEY);
    if (!session || !session.access) return Promise.reject(signedOut());
    if (session.expiresAt - 60000 > Date.now()) return Promise.resolve(session.access);
    return call("auth/v1/token?grant_type=refresh_token", { method: "POST", body: { refresh_token: session.refresh } })
      .then(function (data) {
        if (!data || !data.access_token || !data.refresh_token) throw signedOut();
        write(SESSION_KEY, {
          access: data.access_token, refresh: data.refresh_token, email: session.email,
          expiresAt: Date.now() + Math.max(60, Number(data.expires_in) || 3600) * 1000
        });
        return data.access_token;
      }, function (error) {
        if (error.status >= 400 && error.status < 500) { write(SESSION_KEY, null); throw signedOut(); }
        throw error;
      });
  }
  function api(path, options) {
    return token().then(function (access) {
      options = options || {};
      options.token = access;
      return call(path, options).catch(function (error) {
        if (error.status === 401) { write(SESSION_KEY, null); throw signedOut(); }
        throw error;
      });
    });
  }
  // Signed links for photo paths: {path: url}. A missing photo is simply left out.
  function links(paths) {
    var map = {};
    var chunks = [];
    for (var i = 0; i < paths.length; i += 100) chunks.push(paths.slice(i, i + 100));
    return chunks.reduce(function (done, chunk) {
      return done.then(function () {
        return api("storage/v1/object/sign/" + BUCKET, { method: "POST", body: { expiresIn: LINK_SECONDS, paths: chunk } })
          .then(function (list) {
            (Array.isArray(list) ? list : []).forEach(function (item) {
              if (item && !item.error && typeof item.signedURL === "string" && item.signedURL.charAt(0) === "/") map[item.path] = base + "storage/v1" + item.signedURL;
            });
          });
      });
    }, Promise.resolve()).then(function () { return map; });
  }

  // ---------- screens ----------
  var screens = ["pr-loading", "pr-signin", "pr-list", "pr-edit", "pr-view"];
  function show(id) {
    screens.forEach(function (name) { $(name).hidden = name !== id; });
    var session = read(SESSION_KEY);
    $("who").hidden = !(session && id !== "pr-signin" && id !== "pr-loading");
    if (session) $("who-email").textContent = t("signed_as", { email: session.email || "" });
    if (id !== "pr-view") forget();
  }
  function problem(message) {
    $("error").textContent = message || "";
    $("error").hidden = !message;
  }
  function note(message) {
    $("note").textContent = message || "";
    $("note").hidden = !message;
  }
  function fail(error) {
    if (error && error.signedOut) { show("pr-signin"); return; }
    problem((error && error.message) || t("err_server"));
  }
  function money(price, currency) {
    if (price === null || price === undefined || price === "") return t("no_price");
    var number = Number(price);
    try { return new Intl.NumberFormat(lang, { style: "currency", currency: currency || "EUR" }).format(number); }
    catch (e) { return number + " " + (currency || ""); }
  }

  // Addresses: the query says which screen. Links inside the page change it without a reload.
  function go(query) {
    history.pushState(null, "", location.pathname + (query ? "?" + query : ""));
    problem("");
    route();
    window.scrollTo(0, 0);
  }
  main.addEventListener("click", function (event) {
    var link = event.target.closest && event.target.closest("a[data-go]");
    if (!link || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    go(link.dataset.go);
  });
  window.addEventListener("popstate", function () { problem(""); route(); });

  var seq = 0;
  function route() {
    var mine = ++seq;
    var query = new URLSearchParams(location.search);
    note(query.has("saved") ? t("saved") : query.has("deleted") ? t("deleted") : "");
    // The note shows once; the address keeps only what names the product (the extension keys products by it).
    if (query.has("saved") || query.has("deleted")) {
      query.delete("saved");
      query.delete("deleted");
      history.replaceState(null, "", location.pathname + (query.toString() ? "?" + query : ""));
    }
    if (!read(SESSION_KEY)) { show("pr-signin"); return; }
    var id = query.get("id"), edit = query.get("edit");
    var work;
    if (query.has("new")) work = loadRoom().then(function () {
      if (room.team && room.cards < room.products) return function () { openEditor(null); };
      history.replaceState(null, "", location.pathname);
      return loadList().then(function (list) { return function () { drawList(list.products, list.map); }; });
    });
    else if (edit && ID.test(edit)) work = Promise.all([loadOne(edit), loadRoom()]).then(function (answers) { return function () { openEditor(answers[0]); }; });
    else if (id && ID.test(id)) work = loadOne(id).then(function (product) {
      return links(product.photos || []).then(function (map) { return function () { openView(product, map); }; });
    });
    else work = loadList().then(function (list) { return function () { drawList(list.products, list.map); }; });
    if (!screens.some(function (name) { return !$(name).hidden && name !== "pr-loading"; })) show("pr-loading");
    work.then(function (draw) { if (mine === seq) draw(); }, function (error) {
      if (mine !== seq) return;
      if (error && error.notFound) { problem(t("err_notfound")); history.replaceState(null, "", location.pathname); route(); return; }
      fail(error);
      if (!(error && error.signedOut) && $("pr-loading").hidden === false) show("pr-list");
    });
  }

  function loadOne(id) {
    return api("rest/v1/products?id=eq." + id + "&select=" + FIELDS).then(function (rows) {
      if (!Array.isArray(rows) || !rows[0]) { var error = new Error(t("err_notfound")); error.notFound = true; throw error; }
      return rows[0];
    });
  }

  function count(value, fallback) {
    var n = Number(value);
    return isFinite(n) && n >= 0 ? Math.floor(n) : fallback;
  }
  function loadRoom() {
    return api("rest/v1/rpc/product_room", { method: "POST", body: {} }).then(function (data) {
      room = {
        team: data && typeof data.team === "string" ? data.team : null,
        products: count(data && data.products, 30), photos: Math.max(1, count(data && data.photos, 6)),
        cards: count(data && data.cards, 0)
      };
      return room;
    });
  }

  // ---------- the list ----------
  // Published ads per card (stage C), for the list; none when the server has no ads table yet.
  var published = {};
  function loadList() {
    return Promise.all([
      api("rest/v1/products?select=" + FIELDS + "&order=updated_at.desc&limit=2000"),
      loadRoom(),
      api("rest/v1/product_ads?select=product_id&status=eq.published&limit=5000").catch(function (error) {
        if (error && error.signedOut) throw error;
        return [];
      })
    ]).then(function (answers) {
      var products = (Array.isArray(answers[0]) ? answers[0] : []).filter(function (p) { return p && typeof p.id === "string"; });
      published = {};
      (Array.isArray(answers[2]) ? answers[2] : []).forEach(function (row) {
        if (row && typeof row.product_id === "string") published[row.product_id] = (published[row.product_id] || 0) + 1;
      });
      room.cards = products.length;
      var firsts = products.map(function (p) { return (p.photos || [])[0]; }).filter(Boolean);
      return links(firsts).then(function (map) { return { products: products, map: map }; });
    });
  }
  function drawList(products, map) {
    var team = room.team;
    var full = !!team && products.length >= room.products;
    $("noteam").hidden = !!team;
    $("new").hidden = !team;
    $("new").disabled = full;
    $("count").textContent = t("count", { cards: products.length, max: room.products });
    $("count").hidden = !team || !products.length;
    $("full").textContent = t("full", { max: room.products });
    $("full").hidden = !full;
    $("empty").hidden = !team || products.length > 0;
    var list = $("cards");
    list.textContent = "";
    products.forEach(function (p) {
      var li = el("li");
      var a = el("a", "pr-tile");
      a.href = "?id=" + p.id;
      a.dataset.go = "id=" + p.id;
      a.appendChild(picture(map[(p.photos || [])[0]], "pr-tile-pic"));
      a.appendChild(el("strong", "", p.title));
      a.appendChild(el("small", "", money(p.price, p.currency)));
      var online = published[p.id] || 0;
      if (online) a.appendChild(el("small", "pr-tile-ads", t("tile_ads", { n: online })));
      li.appendChild(a);
      list.appendChild(li);
    });
    show("pr-list");
  }
  function picture(url, className) {
    var box = el("div", className);
    if (url) {
      var img = el("img");
      img.src = url;
      img.alt = "";
      img.loading = "lazy";
      box.appendChild(img);
    } else {
      box.classList.add("none");
      box.appendChild(el("span", "", t("no_photo")));
    }
    return box;
  }
  $("new").addEventListener("click", function () { go("new=1"); });

  // ---------- one product: the page the extension reads ----------
  var pageTitle = document.title;
  function forget() {
    fillSeq++;
    var old = $("pr-ld");
    if (old) old.remove();
    document.title = pageTitle;
  }
  function openView(product, map) {
    var urls = (product.photos || []).map(function (path) { return map[path]; }).filter(Boolean);
    $("v-title").textContent = product.title;
    $("v-price").textContent = money(product.price, product.currency);
    $("v-desc").textContent = product.description || "";
    $("v-desc").hidden = !product.description;
    var facts = $("v-facts");
    facts.textContent = "";
    var add = function (label, value) {
      if (!value) return;
      facts.appendChild(el("dt", "", label));
      facts.appendChild(el("dd", "", value));
    };
    add(t("brand"), product.brand);
    add(t("condition"), product.condition === "new" ? t("cond_new") : product.condition === "used" ? t("cond_used") : "");
    add(t("sizes"), (product.sizes || []).join(", "));
    facts.hidden = !facts.firstChild;

    var mainPic = $("v-main"), thumbs = $("v-thumbs");
    mainPic.textContent = "";
    thumbs.textContent = "";
    mainPic.appendChild(picture(urls[0], "pr-big"));
    if (urls.length > 1) urls.forEach(function (url, i) {
      var button = el("button", "pr-thumb" + (i === 0 ? " on" : ""));
      button.type = "button";
      var img = el("img");
      img.src = url;
      img.alt = "";
      button.appendChild(img);
      button.addEventListener("click", function () {
        mainPic.querySelector("img").src = url;
        thumbs.querySelectorAll(".pr-thumb").forEach(function (b) { b.classList.toggle("on", b === button); });
      });
      thumbs.appendChild(button);
    });
    $("v-edit").href = "?edit=" + product.id;
    $("v-edit").dataset.go = "edit=" + product.id;
    document.title = product.title + " · Listing Studio";
    show("pr-view");
    publish(product, urls);
    drawFill();
    drawAds(product);
  }

  // ---------- the ads made from this card (stage C) ----------
  // Listing Studio (0.34 or newer) keeps here the ads it filled from this card: the site, the ad's
  // title, prepared / published / removed, the price in the ad and the ad's link. The person updates
  // or removes an ad on the marketplace itself. Without the server table (older server) the block stays hidden.
  var ADS = "id,marketplace,template,title,status,ad_url,price,filled_at,published_at,removed_at,updated_at";
  var STATES = { published: 0, filled: 1, removed: 2 };
  var adsSeq = 0;
  function priceNumber(value) {
    var s = String(value === null || value === undefined ? "" : value).replace(/[^\d.,-]/g, "");
    if (!/\d/.test(s)) return NaN;
    var comma = s.lastIndexOf(","), dot = s.lastIndexOf(".");
    if (comma >= 0 && dot >= 0) s = comma > dot ? s.replace(/\./g, "").replace(",", ".") : s.replace(/,/g, "");
    else if (comma >= 0) s = /,\d{3}$/.test(s) && s.indexOf(",") === comma ? s.replace(",", "") : s.replace(/,/g, ".");
    else if (dot >= 0 && /\.\d{3}$/.test(s) && s.indexOf(".") === dot && s.length > 4) s = s.replace(".", "");
    return Number(s);
  }
  function day(value) {
    var date = value ? new Date(value) : null;
    if (!date || isNaN(date.getTime())) return "";
    try { return new Intl.DateTimeFormat(lang, { dateStyle: "medium" }).format(date); } catch (e) { return date.toISOString().slice(0, 10); }
  }
  function drawAds(product) {
    var mine = ++adsSeq;
    var box = $("v-ads"), list = $("v-ads-list"), says = $("v-ads-note");
    box.hidden = true;
    list.textContent = "";
    api("rest/v1/product_ads?product_id=eq." + product.id + "&select=" + ADS + "&order=updated_at.desc&limit=200").then(function (rows) {
      if (mine !== adsSeq) return;
      rows = (Array.isArray(rows) ? rows : []).filter(function (row) {
        return row && typeof row.id === "string" && Object.prototype.hasOwnProperty.call(STATES, row.status);
      });
      rows.sort(function (a, b) { return STATES[a.status] - STATES[b.status]; });
      var cardPrice = product.price === null || product.price === undefined ? NaN : Number(product.price);
      rows.forEach(function (row) {
        var li = el("li", "pr-ad pr-ad-" + row.status);
        var head = el("div", "pr-ad-head");
        head.appendChild(el("strong", "", row.marketplace || row.template || "—"));
        var when = day(row.status === "published" ? row.published_at : row.status === "removed" ? row.removed_at : row.filled_at);
        head.appendChild(el("span", "pr-ad-state", t("ads_" + row.status) + (when ? " · " + when : "")));
        li.appendChild(head);
        if (row.title) li.appendChild(el("p", "pr-ad-title", row.title));
        var line = el("p", "small muted");
        if (row.price) line.appendChild(document.createTextNode(t("ads_in_ad", { price: row.price })));
        if (/^https?:\/\//.test(row.ad_url || "")) {
          if (line.firstChild) line.appendChild(document.createTextNode(" · "));
          var a = el("a", "", t("ads_open"));
          a.href = row.ad_url;
          a.target = "_blank";
          a.rel = "noopener noreferrer";
          line.appendChild(a);
        }
        if (line.firstChild) li.appendChild(line);
        var inAd = priceNumber(row.price);
        if (row.status !== "removed" && isFinite(cardPrice) && isFinite(inAd) && Math.abs(cardPrice - inAd) >= 0.005)
          li.appendChild(el("p", "pr-ad-warn small", t("ads_price", { card: money(product.price, product.currency), ad: row.price })));
        list.appendChild(li);
      });
      says.textContent = rows.length ? t("ads_how") : t("ads_none");
      box.hidden = false;
    }, function () { /* no ads table on this server yet, or offline: nothing to show */ });
  }

  // ---------- buttons that hand this card to the extension ----------
  // Listing Studio lets only this website talk to it (its manifest's externally_connectable):
  // "hello" lists the templates that can fill an ad from a card, "card" starts one (the panel opens
  // here, reads this card, opens the marketplace form and fills it; the person publishes there).
  // The store copy's id; a developer copy's id can be put in this browser's localStorage
  // "ls.extension" (as a JSON string).
  var STORE_EXTENSION = "fepbplahmbmpnibjffdmapmmfhcnbipk";
  var fillSeq = 0;
  function extensionId() {
    var own = read("ls.extension");
    return typeof own === "string" && /^[a-p]{32}$/.test(own) ? own : STORE_EXTENSION;
  }
  // → the extension's answer, or null without it (not installed, older than 0.33, other browser).
  function ask(message) {
    return new Promise(function (resolve) {
      var runtime = window.chrome && window.chrome.runtime;
      if (!runtime || typeof runtime.sendMessage !== "function") { resolve(null); return; }
      try {
        runtime.sendMessage(extensionId(), message, function (reply) {
          if (runtime.lastError) { resolve(null); return; }
          resolve(reply && typeof reply === "object" ? reply : null);
        });
      } catch (e) { resolve(null); }
    });
  }
  function drawFill() {
    var mine = ++fillSeq;
    var box = $("v-fill"), buttons = $("v-fill-buttons"), says = $("v-fill-note");
    box.hidden = true;
    buttons.textContent = "";
    says.textContent = "";
    $("v-fill-store").hidden = true;
    ask({ studio: "hello" }).then(function (reply) {
      if (mine !== fillSeq) return;
      box.hidden = false;
      if (!reply || !reply.ok) { says.textContent = t("fill_noext"); $("v-fill-store").hidden = false; return; }
      var list = (Array.isArray(reply.templates) ? reply.templates : []).filter(function (item) {
        return item && typeof item.id === "string" && typeof item.name === "string" && item.name;
      });
      if (!list.length) { says.textContent = t("fill_none"); return; }
      says.textContent = t("fill_intro");
      list.slice(0, 40).forEach(function (item) {
        var button = el("button", "btn", item.name.slice(0, 80));
        button.type = "button";
        button.addEventListener("click", function () { startFill(item, button, mine); });
        buttons.appendChild(button);
      });
    });
  }
  function startFill(item, button, mine) {
    var says = $("v-fill-note");
    button.disabled = true;
    says.textContent = t("fill_opening");
    ask({ studio: "card", templateId: item.id }).then(function (reply) {
      if (mine !== fillSeq) return;
      button.disabled = false;
      if (reply && reply.ok) return;
      if (reply && reply.error === "template") { drawFill(); return; }
      says.textContent = !reply ? t("fill_noext")
        : reply.error === "access" ? t("fill_access")
        : t("fill_err", { error: String(reply.error || "").slice(0, 200) });
    });
  }
  // schema.org data for Listing Studio (and nothing else: the page is not public). With sizes, a
  // ProductGroup with one variant per size, as shops publish them; without, a plain Product.
  function publish(product, urls) {
    var offer = function () {
      var o = { "@type": "Offer", priceCurrency: product.currency || "EUR", availability: "https://schema.org/InStock", url: location.href };
      if (product.price !== null && product.price !== undefined) o.price = String(product.price);
      if (product.condition === "new") o.itemCondition = "https://schema.org/NewCondition";
      if (product.condition === "used") o.itemCondition = "https://schema.org/UsedCondition";
      return o;
    };
    var sizes = product.sizes || [];
    var data = {
      "@context": "https://schema.org", "@type": sizes.length ? "ProductGroup" : "Product",
      name: product.title, description: product.description || undefined, image: urls,
      brand: product.brand ? { "@type": "Brand", name: product.brand } : undefined,
      sku: product.id, url: location.href
    };
    if (sizes.length) {
      data.productGroupID = product.id;
      data.variesBy = ["https://schema.org/size"];
      data.hasVariant = sizes.map(function (size) {
        return { "@type": "Product", name: product.title + " " + size, size: size, offers: offer() };
      });
    } else {
      data.offers = offer();
    }
    var script = el("script");
    script.type = "application/ld+json";
    script.id = "pr-ld";
    script.textContent = JSON.stringify(data).replace(/</g, "\\u003c");
    var old = $("pr-ld");
    if (old) old.remove();
    document.head.appendChild(script);
    // The site's link-preview picture is not the product's: without this, a card with no photos
    // gave it to Listing Studio as the product photo. Link previews never run this script.
    document.querySelectorAll('meta[property^="og:image"]').forEach(function (meta) { meta.remove(); });
  }

  // ---------- new product / edit ----------
  var editing = null;   // the product being changed (null: a new one)
  var photos = [];      // [{path}] saved photos, [{file, url}] chosen and not yet uploaded
  var form = $("form");
  var currency = $("f-currency");
  CURRENCIES.forEach(function (code) { var o = el("option", "", code); o.value = code; currency.appendChild(o); });

  function openEditor(product) {
    editing = product;
    clearChosen();
    photos = (product && product.photos || []).map(function (path) { return { path: path }; });
    $("edit-title").textContent = product ? t("edit_title") : t("new_title");
    $("f-title").value = product ? product.title : "";
    $("f-price").value = product && product.price !== null && product.price !== undefined ? String(product.price) : "";
    currency.value = product && CURRENCIES.indexOf(product.currency) >= 0 ? product.currency : guessCurrency();
    $("f-brand").value = product ? product.brand || "" : "";
    var condition = product ? product.condition || "" : "";
    form.querySelectorAll('input[name="condition"]').forEach(function (r) { r.checked = r.value === condition; });
    $("f-sizes").value = product ? (product.sizes || []).join(", ") : "";
    $("f-desc").value = product ? product.description || "" : "";
    $("photos-hint").textContent = t("photos_hint", { max: room.photos });
    $("delete").hidden = !product;
    $("cancel").dataset.go = product ? "id=" + product.id : "";
    show("pr-edit");
    drawPhotos(product ? links(photos.map(function (p) { return p.path; })) : Promise.resolve({}));
    $("f-title").focus();
  }
  function guessCurrency() {
    var last = read("ls.products.currency");
    if (CURRENCIES.indexOf(last) >= 0) return last;
    return { cs: "CZK", pl: "PLN", uk: "UAH" }[lang] || "EUR";
  }
  function clearChosen() {
    photos.forEach(function (p) { if (p.url) URL.revokeObjectURL(p.url); });
  }

  var photoLinks = {};
  function drawPhotos(linking) {
    var list = $("photos");
    var paint = function () {
      list.textContent = "";
      photos.forEach(function (p, i) {
        var li = el("li", "pr-photo");
        var img = el("img");
        img.alt = "";
        var src = p.url || photoLinks[p.path];
        if (src) img.src = src;
        li.appendChild(img);
        var tools = el("div", "pr-photo-tools");
        [["←", "left", -1], ["→", "right", 1], ["×", "remove", 0]].forEach(function (b) {
          var button = el("button", "", b[0]);
          button.type = "button";
          button.title = t(b[1]);
          button.setAttribute("aria-label", t(b[1]));
          var to = i + b[2];
          button.disabled = b[2] !== 0 && (to < 0 || to >= photos.length);
          button.addEventListener("click", function () {
            if (b[2] === 0) {
              var gone = photos.splice(i, 1)[0];
              if (gone.url) URL.revokeObjectURL(gone.url);
            } else {
              var moved = photos.splice(i, 1)[0];
              photos.splice(to, 0, moved);
            }
            paint();
          });
          tools.appendChild(button);
        });
        li.appendChild(tools);
        list.appendChild(li);
      });
      list.hidden = !photos.length;
    };
    paint();
    if (linking) linking.then(function (map) { photoLinks = map; paint(); }, fail);
  }
  $("f-files").addEventListener("change", function (event) {
    var files = Array.prototype.slice.call(event.target.files || []);
    event.target.value = "";
    problem("");
    for (var i = 0; i < files.length; i++) {
      var file = files[i];
      if (photos.length >= room.photos) { problem(t("err_many", { max: room.photos })); break; }
      if (!/^image\/(jpeg|png|webp)$/.test(file.type) || file.size > 40 * 1024 * 1024) { problem(t("err_photo", { name: file.name })); continue; }
      photos.push({ file: file, url: URL.createObjectURL(file) });
    }
    drawPhotos(null);
  });

  // A photo as a JPEG of at most 1200 px on the longer side and under 1 MB (white behind transparent
  // parts; a busy picture is saved again at a lower quality).
  function shrink(file) {
    return new Promise(function (resolve, reject) {
      var url = URL.createObjectURL(file);
      var img = new Image();
      var bad = function () { URL.revokeObjectURL(url); reject(new Error(t("err_photo", { name: file.name }))); };
      img.onload = function () {
        var w = img.naturalWidth, h = img.naturalHeight;
        if (!w || !h) { bad(); return; }
        var scale = Math.min(1, MAX_SIDE / Math.max(w, h));
        var canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(w * scale));
        canvas.height = Math.max(1, Math.round(h * scale));
        var ctx = canvas.getContext("2d");
        ctx.fillStyle = "#fff";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        URL.revokeObjectURL(url);
        var qualities = [0.82, 0.7, 0.55, 0.4];
        var attempt = function (i) {
          canvas.toBlob(function (blob) {
            if (!blob) reject(new Error(t("err_photo", { name: file.name })));
            else if (blob.size <= MAX_BYTES) resolve(blob);
            else if (i + 1 < qualities.length) attempt(i + 1);
            else reject(new Error(t("err_photo", { name: file.name })));
          }, "image/jpeg", qualities[i]);
        };
        attempt(0);
      };
      img.onerror = bad;
      img.src = url;
    });
  }
  // The files in a product's folder (paths); an empty list when the listing fails.
  // The files in a product's folder; with olderThan (ms) only those stored at least that long ago.
  function folderFiles(product, olderThan) {
    var folder = product.team_id + "/" + product.id + "/";
    return api("storage/v1/object/list/" + BUCKET, { method: "POST", body: { prefix: folder, limit: 100 } })
      .then(function (list) {
        return (Array.isArray(list) ? list : [])
          .filter(function (f) { return f && typeof f.name === "string" && /^[A-Za-z0-9_.-]{1,80}$/.test(f.name) && f.id; })
          .filter(function (f) { return !olderThan || Date.parse(f.created_at) < Date.now() - olderThan; })
          .map(function (f) { return folder + f.name; });
      }, function () { return []; });
  }

  // ---------- two people on one card ----------
  // A save changes the card only if nobody saved it since it was opened (its updated_at). Else the
  // fields only this person changed are saved on top of the colleague's version; a field both changed
  // stops the save. Then the form shows the colleague's version with this person's own changes on top
  // (a second Save keeps theirs and brings back nothing old: audit 2026-12-05, item 4), and the
  // message names what the colleague changed. Price and currency are one field.
  var HOUR = 3600 * 1000;
  var CARD_FIELDS = ["title", "price", "brand", "condition", "sizes", "description"];
  function same(a, b) { return JSON.stringify(a) === JSON.stringify(b); }
  function norm(field, value) {
    if (field === "price") return value === null || value === undefined || value === "" ? null : Number(value);
    if (field === "sizes" || field === "photos") return Array.isArray(value) ? value : [];
    return value === null || value === undefined ? "" : String(value);
  }
  function valueOf(field, card) {
    return field === "price" ? [norm("price", card.price), card.price === null || card.price === undefined || card.price === "" ? "" : String(card.currency || "")]
      : norm(field, card[field]);
  }
  function differs(field, a, b) { return !same(valueOf(field, a), valueOf(field, b)); }
  function patchIf(id, stamp, body) {
    return api("rest/v1/products?id=eq." + id + "&updated_at=eq." + encodeURIComponent(stamp) + "&select=" + FIELDS,
      { method: "PATCH", body: body, prefer: "return=representation" })
      .then(function (rows) { return Array.isArray(rows) && rows[0] ? rows[0] : null; });
  }
  function current(id) {
    return api("rest/v1/products?id=eq." + id + "&select=" + FIELDS).then(function (rows) {
      if (Array.isArray(rows) && rows[0]) return rows[0];
      var error = new Error(t("err_notfound")); error.notFound = true; throw error;
    });
  }
  // The form after a conflict: the colleague's card, with the fields in `mine` as this person entered them.
  function refill(theirs, mine) {
    var keep = function (field) { return mine.indexOf(field) >= 0; };
    if (!keep("title")) $("f-title").value = theirs.title || "";
    if (!keep("price")) {
      $("f-price").value = theirs.price !== null && theirs.price !== undefined ? String(theirs.price) : "";
      if (CURRENCIES.indexOf(theirs.currency) >= 0) currency.value = theirs.currency;
    }
    if (!keep("brand")) $("f-brand").value = theirs.brand || "";
    if (!keep("condition")) form.querySelectorAll('input[name="condition"]').forEach(function (r) { r.checked = r.value === (theirs.condition || ""); });
    if (!keep("sizes")) $("f-sizes").value = (theirs.sizes || []).join(", ");
    if (!keep("description")) $("f-desc").value = theirs.description || "";
    if (!keep("photos")) {
      clearChosen();
      photos = (theirs.photos || []).map(function (path) { return { path: path }; });
      drawPhotos(links(photos.map(function (p) { return p.path; })));
    }
  }
  function conflict(theirs, fields, mine) {
    editing = theirs;   // The next Save, after the person has seen the message, keeps their entries.
    refill(theirs, mine);
    var shown = fields.map(function (field) {
      var value = field === "price" ? money(theirs.price, theirs.currency)
        : field === "condition" ? (theirs.condition ? t("cond_" + theirs.condition) : "")
        : field === "sizes" ? (theirs.sizes || []).join(", ")
        : field === "photos" || field === "description" ? "" : String(theirs[field] || "");
      return t("f_" + field) + (value ? " (" + value.slice(0, 80) + ")" : "");
    });
    return new Error(t("err_conflict", { fields: shown.join(", ") }));
  }
  function saveChanges(base, row, photosMine, tries) {
    return patchIf(base.id, base.updated_at, row).then(function (saved) {
      if (saved) return saved;
      return current(base.id).then(function (theirs) {
        var mine = CARD_FIELDS.filter(function (f) { return differs(f, row, base); });
        var both = mine.filter(function (f) { return differs(f, theirs, base) && differs(f, theirs, row); });
        if (photosMine && differs("photos", theirs, base)) both.push("photos");
        if (both.length || (tries || 0) >= 3) throw conflict(theirs, both.length ? both : mine, mine.concat(photosMine ? ["photos"] : []));
        var body = {};
        mine.forEach(function (f) { body[f] = row[f]; if (f === "price") body.currency = row.currency; });
        if (!mine.length) return theirs;
        return patchIf(theirs.id, theirs.updated_at, body).then(function (saved) {
          return saved || saveChanges(theirs, Object.assign({}, theirs, body), photosMine, (tries || 0) + 1);
        });
      });
    });
  }
  // The photo list after the uploads; the card may have been saved meanwhile (then only if its photos
  // are still the ones this person started from).
  function savePhotos(saved, paths, before) {
    return patchIf(saved.id, saved.updated_at, { photos: paths }).then(function (product) {
      if (product) return product;
      return current(saved.id).then(function (theirs) {
        if (differs("photos", theirs, { photos: before }) && !same(theirs.photos, paths)) throw conflict(theirs, ["photos"], ["photos"]);
        return patchIf(theirs.id, theirs.updated_at, { photos: paths }).then(function (product) {
          if (!product) throw conflict(theirs, ["photos"], ["photos"]);
          return product;
        });
      });
    });
  }
  function removeFiles(paths) {
    return paths.length ? api("storage/v1/object/" + BUCKET, { method: "DELETE", body: { prefixes: paths } }).catch(function () {}) : Promise.resolve();
  }
  function randomName() {
    var bytes = new Uint8Array(12);
    crypto.getRandomValues(bytes);
    return Array.prototype.map.call(bytes, function (b) { return ("0" + b.toString(16)).slice(-2); }).join("") + ".jpg";
  }
  function parsePrice(text) {
    var s = String(text || "").replace(/[\s ']/g, "").replace(/[^\d.,-]/g, "");
    if (!s) return null;
    var comma = s.lastIndexOf(","), dot = s.lastIndexOf(".");
    if (comma >= 0 && dot >= 0) s = comma > dot ? s.replace(/\./g, "").replace(",", ".") : s.replace(/,/g, "");
    else if (comma >= 0) s = s.replace(",", ".");
    if (!/^\d{1,10}(\.\d{1,2})?$/.test(s)) return NaN;
    return Number(s);
  }
  function parseSizes(text) {
    var seen = {};
    return String(text || "").split(/[,;\n]/).map(function (s) { return s.trim().slice(0, 40); })
      .filter(function (s) { if (!s || seen[s.toLowerCase()]) return false; seen[s.toLowerCase()] = true; return true; })
      .slice(0, 50);
  }

  form.addEventListener("submit", function (event) {
    event.preventDefault();
    problem("");
    var title = $("f-title").value.trim();
    if (!title) { problem(t("err_title")); $("f-title").focus(); return; }
    var price = parsePrice($("f-price").value);
    if (price !== null && isNaN(price)) { problem(t("err_price")); $("f-price").focus(); return; }
    var checked = form.querySelector('input[name="condition"]:checked');
    var row = {
      title: title.slice(0, 200), price: price, currency: currency.value, brand: $("f-brand").value.trim().slice(0, 100),
      condition: checked ? checked.value : "", sizes: parseSizes($("f-sizes").value), description: $("f-desc").value.trim().slice(0, 10000)
    };
    write("ls.products.currency", currency.value);
    // The card as this person opened it: what a colleague changed since then is not overwritten.
    var base = editing;
    var before = base ? (base.photos || []).slice() : [];
    var photosMine = !!base && (photos.some(function (p) { return !p.path; }) ||
      !same(photos.map(function (p) { return p.path; }), before));
    var saveButton = $("save");
    var label = saveButton.textContent;
    var busy = function (on) {
      form.querySelectorAll("button, input, select, textarea").forEach(function (c) { c.disabled = on; });
      saveButton.textContent = on ? t("saving") : label;
    };
    busy(true);
    var saved;
    var request = base
      ? saveChanges(base, row, photosMine)
      : api("rest/v1/products?select=" + FIELDS, { method: "POST", body: row, prefer: "return=representation" })
        .then(function (rows) { return Array.isArray(rows) ? rows[0] : null; });
    request.then(function (row) {
      saved = row;
      if (!saved) { var error = new Error(t("err_notfound")); error.notFound = true; throw error; }
      editing = saved;   // From here on a retry changes this product instead of adding another.
      $("delete").hidden = false;
      // Upload the new photos one by one, in their place in the list.
      return photos.reduce(function (done, p) {
        return done.then(function () {
          if (p.path) return;
          return shrink(p.file).then(function (blob) {
            var path = saved.team_id + "/" + saved.id + "/" + randomName();
            return api("storage/v1/object/" + BUCKET + "/" + path, { method: "POST", blob: blob }).then(function () {
              URL.revokeObjectURL(p.url);
              p.path = path; delete p.file; delete p.url;
            }, function (error) {
              if (error.signedOut) throw error;
              // The server says no when the product's folder or the whole photo store is full.
              if (/row-level security|row level security/i.test(error.message || "")) throw new Error(t("err_room"));
              throw new Error(t("err_upload", { name: p.file.name }) + (error.message ? " (" + error.message + ")" : ""));
            });
          });
        });
      }, Promise.resolve());
    }).then(function () {
      var paths = photos.map(function (p) { return p.path; });
      // Photos nobody here changed stay as the card has them (a colleague may have changed them).
      if ((base && !photosMine) || same(paths, saved.photos || [])) return saved;
      return savePhotos(saved, paths, before);
    }).then(function (product) {
      editing = product;
      // Files the product no longer lists go (after the save): photos taken out here, and files left by
      // an upload whose save did not finish, once they are an hour old (a colleague's upload that is
      // still on its way is younger). The card is read again just before, so a photo it lists stays.
      var removedHere = before.filter(function (path) { return photos.every(function (p) { return p.path !== path; }); });
      var cleanup = folderFiles(product, HOUR).then(function (old) {
        var gone = removedHere.concat(old.filter(function (path) { return removedHere.indexOf(path) < 0; }));
        if (!gone.length) return;
        return api("rest/v1/products?id=eq." + product.id + "&select=photos").then(function (rows) {
          var listed = (rows && rows[0] && rows[0].photos) || [];
          return removeFiles(gone.filter(function (path) { return listed.indexOf(path) < 0; }));
        });
      }).catch(function () {});
      return cleanup.then(function () {
        busy(false);
        go("id=" + product.id + "&saved=1");
      });
    }).catch(function (error) {
      busy(false);
      drawPhotos(null);
      fail(error);
    });
  });

  $("delete").addEventListener("click", function () {
    if (!editing) return;
    if (!window.confirm(t("delete_confirm", { title: editing.title }))) return;
    problem("");
    var product = editing;
    // Every file in the product's folder goes, also one left by an upload whose save did not finish.
    var files;
    folderFiles(product).then(function (list) {
      files = list;
      return api("rest/v1/products?id=eq." + product.id, { method: "DELETE" });
    }).then(function () {
      (product.photos || []).forEach(function (path) { if (files.indexOf(path) < 0) files.push(path); });
      return removeFiles(files);
    }).then(function () {
      editing = null;
      go("deleted=1");
    }, fail);
  });

  // ---------- start ----------
  document.addEventListener("ls-account", function () { if (!read(SESSION_KEY)) show("pr-signin"); });
  route();
})();
