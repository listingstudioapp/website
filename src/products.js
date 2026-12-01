/* Product cards (stage B): a team keeps its products here when it has no shop site of its own.
 *   ./            the team's products
 *   ./?new=1      a new product          ./?edit=<id>  change one
 *   ./?id=<id>    one product: a page with schema.org Product data, so the Listing Studio
 *                 extension reads it like any shop page (title, price, brand, condition,
 *                 sizes, description, photos)
 *
 * It uses the sign-in of the account page (the same localStorage entry) and the same Supabase
 * project with the public key only: row-level security limits every answer to the person's own
 * team. Photos are made at most 1600 px and JPEG in the browser, then kept in the private Storage
 * bucket "product-photos" and shown through signed links that work for 6 hours.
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
  var MAX_PHOTOS = 24;
  var MAX_SIDE = 1600;
  var LINK_SECONDS = 21600;
  var ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
  var CURRENCIES = ["EUR", "CZK", "CHF", "PLN", "GBP", "USD", "SEK", "DKK", "NOK", "HUF"];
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
    if (query.has("new")) work = Promise.resolve(function () { openEditor(null); });
    else if (edit && ID.test(edit)) work = loadOne(edit).then(function (product) { return function () { openEditor(product); }; });
    else if (id && ID.test(id)) work = loadOne(id).then(function (product) {
      return links(product.photos || []).then(function (map) { return function () { openView(product, map); }; });
    });
    else work = loadList().then(function (list) { return function () { drawList(list.products, list.map, list.team); }; });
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

  // ---------- the list ----------
  function loadList() {
    return Promise.all([
      api("rest/v1/products?select=" + FIELDS + "&order=updated_at.desc&limit=2000"),
      api("rest/v1/members?select=team_id&limit=1")
    ]).then(function (answers) {
      var products = (Array.isArray(answers[0]) ? answers[0] : []).filter(function (p) { return p && typeof p.id === "string"; });
      var team = Array.isArray(answers[1]) && answers[1][0] ? answers[1][0].team_id : null;
      var firsts = products.map(function (p) { return (p.photos || [])[0]; }).filter(Boolean);
      return links(firsts).then(function (map) { return { products: products, map: map, team: team }; });
    });
  }
  function drawList(products, map, team) {
    $("noteam").hidden = !!team;
    $("new").hidden = !team;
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
    $("delete").hidden = !product;
    $("cancel").dataset.go = product ? "id=" + product.id : "";
    show("pr-edit");
    drawPhotos(product ? links(photos.map(function (p) { return p.path; })) : Promise.resolve({}));
    $("f-title").focus();
  }
  function guessCurrency() {
    var last = read("ls.products.currency");
    if (CURRENCIES.indexOf(last) >= 0) return last;
    return { cs: "CZK", pl: "PLN" }[lang] || "EUR";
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
      if (photos.length >= MAX_PHOTOS) { problem(t("err_many")); break; }
      if (!/^image\/(jpeg|png|webp)$/.test(file.type) || file.size > 40 * 1024 * 1024) { problem(t("err_photo", { name: file.name })); continue; }
      photos.push({ file: file, url: URL.createObjectURL(file) });
    }
    drawPhotos(null);
  });

  // A photo as a JPEG of at most 1600 px on the longer side (white behind transparent parts).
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
        canvas.toBlob(function (blob) { if (blob) resolve(blob); else reject(new Error(t("err_photo", { name: file.name }))); }, "image/jpeg", 0.86);
      };
      img.onerror = bad;
      img.src = url;
    });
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
    var before = editing ? (editing.photos || []).slice() : [];
    var saveButton = $("save");
    var label = saveButton.textContent;
    var busy = function (on) {
      form.querySelectorAll("button, input, select, textarea").forEach(function (c) { c.disabled = on; });
      saveButton.textContent = on ? t("saving") : label;
    };
    busy(true);
    var saved;
    var request = editing
      ? api("rest/v1/products?id=eq." + editing.id + "&select=" + FIELDS, { method: "PATCH", body: row, prefer: "return=representation" })
      : api("rest/v1/products?select=" + FIELDS, { method: "POST", body: row, prefer: "return=representation" });
    request.then(function (rows) {
      saved = Array.isArray(rows) ? rows[0] : null;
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
              throw new Error(t("err_upload", { name: p.file.name }) + (error.message ? " (" + error.message + ")" : ""));
            });
          });
        });
      }, Promise.resolve());
    }).then(function () {
      var paths = photos.map(function (p) { return p.path; });
      var same = paths.length === (saved.photos || []).length && paths.every(function (path, i) { return path === saved.photos[i]; });
      return same ? saved : api("rest/v1/products?id=eq." + saved.id + "&select=" + FIELDS, { method: "PATCH", body: { photos: paths }, prefer: "return=representation" })
        .then(function (rows) { return (rows && rows[0]) || saved; });
    }).then(function (product) {
      editing = product;
      // Photos taken out of the product: their files go too (after the product no longer lists them).
      var gone = before.filter(function (path) { return (product.photos || []).indexOf(path) < 0; });
      var cleanup = gone.length ? api("storage/v1/object/" + BUCKET, { method: "DELETE", body: { prefixes: gone } }).catch(function () {}) : Promise.resolve();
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
    api("rest/v1/products?id=eq." + product.id, { method: "DELETE" }).then(function () {
      var files = product.photos || [];
      return files.length ? api("storage/v1/object/" + BUCKET, { method: "DELETE", body: { prefixes: files } }).catch(function () {}) : null;
    }).then(function () {
      editing = null;
      go("deleted=1");
    }, fail);
  });

  // ---------- start ----------
  document.addEventListener("ls-account", function () { if (!read(SESSION_KEY)) show("pr-signin"); });
  route();
})();
