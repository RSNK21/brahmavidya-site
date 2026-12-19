/* =====================================================================
   RaSa chat: the floating lotus button and the chat panel on every page,
   and the same panel built into the /ask-rasa/ page (#rasa-chat-page).
   Layout: the sketch by Tejas H. Badala (markup in templates/base.html,
   <template id="rasa-chat-tpl">). One answer is shown at a time in the
   "RaSa Answer" box; earlier answers of the same conversation sit behind
   the ‹ › arrows and are sent back to the API so follow-ups make sense.
   Answers come from the RaSa API (rasa-chat repo, api.py) whose address
   is in site.json -> rasa_chat.endpoint. No libraries.
   ===================================================================== */
(function () {
  "use strict";
  var root = document.getElementById("rasa-chat");
  var tpl = document.getElementById("rasa-chat-tpl");
  if (!root || !tpl) return;
  var API = (root.getAttribute("data-endpoint") || "").replace(/\/+$/, "");
  if (!API) return;

  var STORE = "bv-rasa-chat-2";
  var STARTERS = [
    { text: "How does Dr. Sathyanarayana explain the 22 śrutis?", lang: "en" },
    { text: "How should gamakas be sung in voice training?", lang: "en" },
    { text: "ಶ್ರೀವಿದ್ಯೆಯಲ್ಲಿ ಬಹಿರ್ಯಾಗ, ಅಂತರ್ಯಾಗ, ಮಹಾಯಾಗಗಳ ವ್ಯತ್ಯಾಸವೇನು?", lang: "kn" },
    { text: "Who was Dr. R. Sathyanarayana?", lang: "en" }
  ];

  /* On the /ask-rasa/ page the panel sits in the page itself, always open,
     with no lotus button and no close button. */
  var slot = document.getElementById("rasa-chat-page");
  var pageMode = !!slot;
  if (pageMode) {
    slot.textContent = "";
    slot.appendChild(root);
    root.classList.add("rc-inline");
  }

  root.appendChild(tpl.content.cloneNode(true));
  root.hidden = false;

  var $ = function (sel) { return root.querySelector(sel); };
  var fab = $(".rc-fab"), panel = $(".rc-panel"), box = $(".rc-input"), form = $(".rc-ask"),
      send = $(".rc-send"), stopBtn = $(".rc-stop"), guide = $(".rc-guide"), guideBtn = $(".rc-guide-btn"),
      body = $(".rc-ans-body"), copyBtn = $(".rc-copy"), nav = $(".rc-nav"), pos = $(".rc-pos"),
      prev = $(".rc-prev"), next = $(".rc-next"), newBtn = $(".rc-new"),
      fbOpen = $(".rc-fb-open"), fbForm = $(".rc-fb-form"), fbText = $(".rc-fb-text"),
      fbMsg = $(".rc-fb-msg"), fbSend = $(".rc-fb-send"), rates = root.querySelectorAll(".rc-rate");

  var turns = [];      // [{q, a, sources, error, streaming, fbSent}]
  var view = -1;       // which turn the answer box shows
  var busy = null;     // AbortController while an answer streams
  var rate = "";

  /* ---------- helpers ---------- */
  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }
  function langOf(s) { return /[ಀ-೿]/.test(s) ? "kn" : /[ऀ-ॿ]/.test(s) ? "sa" : "en"; }
  function esc(s) { return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;"); }
  function save() {
    try {
      sessionStorage.setItem(STORE, JSON.stringify(turns.slice(-20).map(function (t) {
        return { q: t.q, a: t.a, sources: t.sources, ai: t.ai, fallback: t.fallback, error: t.error, fbSent: t.fbSent };
      })));
    } catch (e) {}
  }
  function load() {
    try { var t = JSON.parse(sessionStorage.getItem(STORE) || "[]"); return Array.isArray(t) ? t : []; } catch (e) { return []; }
  }

  /* Small, safe Markdown: paragraphs, lists, **bold**, *italic*, headings, [n] citations. */
  function inline(s) {
    s = esc(s);
    s = s.replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>");
    s = s.replace(/(^|[\s(])\*(?!\s)(.+?)\*(?=[\s).,;:!?]|$)/g, "$1<em>$2</em>");
    return s.replace(/\[(\d{1,2}(?:\s*,\s*\d{1,2})*)\]/g, function (m, list) {
      return list.split(/\s*,\s*/).map(function (n) {
        return '<a class="rc-cite" href="#" data-n="' + n + '" aria-label="Source ' + n + '">' + n + "</a>";
      }).join("");
    });
  }
  function md(text) {
    var out = [], list = null;
    function close() { if (list) { out.push("</" + list + ">"); list = null; } }
    text.replace(/\r/g, "").split("\n").forEach(function (line) {
      var t = line.trim(), m;
      if (!t) { close(); return; }
      if ((m = t.match(/^[-*•]\s+(.*)$/))) { if (list !== "ul") { close(); out.push("<ul>"); list = "ul"; } out.push("<li>" + inline(m[1]) + "</li>"); return; }
      if ((m = t.match(/^\d+[.)]\s+(.*)$/))) { if (list !== "ol") { close(); out.push("<ol>"); list = "ol"; } out.push("<li>" + inline(m[1]) + "</li>"); return; }
      close();
      if ((m = t.match(/^#{1,4}\s+(.*)$/))) { out.push('<p class="rc-h">' + inline(m[1]) + "</p>"); return; }
      out.push("<p>" + inline(t) + "</p>");
    });
    close();
    return out.join("");
  }
  function plain(text) {
    return text.replace(/\*\*(.+?)\*\*/g, "$1").replace(/(^|\s)\*(.+?)\*/g, "$1$2").replace(/^#{1,4}\s+/gm, "");
  }

  /* ---------- the answer box ---------- */
  function welcome() {
    body.innerHTML = "";
    var w = el("div", "rc-welcome");
    w.appendChild(el("p", null, "Namaskāra. Type a question in the box above, on music, dance, Śrīvidyā or the saṁskāras, and RaSa will answer here from the books and articles of Padmaśrī Dr. R. Sathyanarayana, with the sources it used."));
    w.appendChild(el("p", null, "Or begin with one of these:"));
    var row = el("div", "rc-starters");
    STARTERS.forEach(function (s) {
      var b = el("button", "rc-chip", s.text);
      b.type = "button"; b.lang = s.lang;
      b.addEventListener("click", function () { ask(s.text); });
      row.appendChild(b);
    });
    w.appendChild(row);
    body.appendChild(w);
  }

  function show(i, keepScroll) {
    view = i;
    var t = turns[i];
    nav.hidden = turns.length < 2;
    newBtn.hidden = !turns.length;
    pos.textContent = (i + 1) + " / " + turns.length;
    prev.disabled = i <= 0 || !!busy;
    next.disabled = i >= turns.length - 1 || !!busy;
    if (!t) { welcome(); copyBtn.hidden = true; resetFeedback(null); return; }

    var html = '<p class="rc-asked"></p>';
    var hasPass = !!(t.sources && t.sources.length);
    if (t.a) {
      html += '<div class="rc-md">' + md(t.a) + (t.streaming ? '<span class="rc-caret" aria-hidden="true"></span>' : "") + "</div>";
    } else if (hasPass) {
      if (t.streaming && t.ai) html += '<p class="rc-wait" role="status" data-msg="' + (langOf(t.q) === "kn" ? "ಈ ಭಾಗಗಳಿಂದ ಸಾರಾಂಶ ಬರೆಯುತ್ತಿದೆ…" : "Writing a summary from these passages…") + '"></p>';
      else if (t.fallback) html += '<p class="rc-note">' + esc(t.fallback) + "</p>";
      else html += '<p class="rc-note">' + (langOf(t.q) === "kn" ? "ಅವರ ಬರಹಗಳಲ್ಲಿ ನಿಮ್ಮ ಪ್ರಶ್ನೆಗೆ ಸಂಬಂಧಿಸಿದ ಭಾಗಗಳು:" : "From his writings, the passages that speak to your question:") + "</p>";
    } else if (t.streaming) {
      html += '<p class="rc-wait" role="status" data-msg="' + (langOf(t.q) === "kn" ? "ಪುಸ್ತಕಗಳಲ್ಲಿ ಹುಡುಕುತ್ತಿದೆ…" : "RaSa is reading the books…") + '"></p>';
    } else if (t.fallback) {
      html += '<p class="rc-note">' + esc(t.fallback) + "</p>";
    }
    if (t.error) html += '<p class="rc-err">' + esc(t.error) + (t.a || hasPass ? "" : ' <a href="#" class="rc-retry">Ask again</a>') + "</p>";
    var top = body.scrollTop;
    body.innerHTML = html;
    body.querySelector(".rc-asked").textContent = t.q;
    body.querySelector(".rc-asked").lang = langOf(t.q);
    var mdEl = body.querySelector(".rc-md");
    if (mdEl) mdEl.lang = langOf(t.a);
    if (hasPass) body.appendChild(t.a ? sourcesList(t.sources) : passageView(t.sources));
    if (keepScroll) body.scrollTop = top;
    copyBtn.hidden = !(t.a || hasPass) || !!t.streaming;
    resetFeedback(t);
  }

  /* Passages shown as the answer itself: the best sentences, matched words marked. */
  function marked(q, marks) {
    var out = "", last = 0;
    (marks || []).forEach(function (m) {
      if (m[0] < last) return;
      out += esc(q.slice(last, m[0])) + "<mark>" + esc(q.slice(m[0], m[1])) + "</mark>";
      last = m[1];
    });
    return out + esc(q.slice(last));
  }
  function metaLine(s) {
    var cat = (s.category || "").replace(/^\d+\s*/, "");
    var bits = [cat];
    if (s.language && cat.toLowerCase().indexOf(s.language.toLowerCase()) < 0) bits.push(s.language);
    if (s.voice && s.voice !== "Dr R Sathyanarayana") bits.push(s.voice);
    return bits.filter(Boolean).join(" · ");
  }
  function passageCard(s, numbered) {
    var c = el("section", "rc-pass");
    c.setAttribute("data-sn", s.n);
    var kn = langOf(s.text) === "kn";
    var q = el("p", "rc-pass-q");
    q.innerHTML = marked(s.quote || s.text.slice(0, 300), s.marks);
    q.lang = langOf(s.quote || s.text);
    c.appendChild(q);
    var src = el("p", "rc-pass-src");
    if (numbered) src.appendChild(el("span", "rc-pass-n", "[" + s.n + "]"));
    src.appendChild(el("strong", null, s.title));
    var meta = metaLine(s);
    if (meta) src.appendChild(el("span", "rc-meta", meta));
    c.appendChild(src);
    if (s.text && s.text.length > (s.quote || "").length + 40) {
      var more = el("details", "rc-more");
      more.appendChild(el("summary", null, kn ? "ಪೂರ್ಣ ಭಾಗ ಓದಿ" : "Read the passage"));
      var full = el("p", "rc-ex", s.text.length >= 900 ? s.text + "…" : s.text);
      full.lang = langOf(s.text);
      more.appendChild(full);
      c.appendChild(more);
    }
    return c;
  }
  var CONTENTS = /contents|index|ಪರಿವಿಡಿ|ಅನುಕ್ರಮಣಿಕೆ|विषयसूची/i;
  function uniquePassages(list) {
    var seen = {}, out = [], tail = [];
    list.forEach(function (s) {
      // letters only: copies of a text differ in digits, spacing and hyphens
      var key = (s.quote || s.text).replace(/[^\p{L}\p{M}]/gu, "").slice(0, 60);
      if (seen[key]) return;
      seen[key] = 1;
      (CONTENTS.test(s.title) ? tail : out).push(s);
    });
    // passages whose chosen sentences hold the question's own words come first (order kept otherwise)
    var hit = out.filter(function (s) { return s.marks && s.marks.length; });
    var miss = out.filter(function (s) { return !(s.marks && s.marks.length); });
    return hit.concat(miss, tail);
  }
  function passageView(list) {
    var wrap = el("div", "rc-passages");
    var u = uniquePassages(list);
    u.slice(0, 4).forEach(function (s) { wrap.appendChild(passageCard(s)); });
    if (u.length > 4) {
      var more = el("details", "rc-src");
      more.appendChild(el("summary", null, (langOf(list[0].text) === "kn" ? "ಇನ್ನಷ್ಟು ಭಾಗಗಳು" : "More passages") + " (" + (u.length - 4) + ")"));
      u.slice(4).forEach(function (s) { more.appendChild(passageCard(s)); });
      wrap.appendChild(more);
    }
    return wrap;
  }

  function sourcesList(list) {
    var d = el("details", "rc-src");
    d.appendChild(el("summary", null, "Sources consulted (" + list.length + ")"));
    list.forEach(function (s) { d.appendChild(passageCard(s, true)); });
    return d;
  }

  body.addEventListener("click", function (e) {
    var a = e.target.closest(".rc-cite");
    if (a) {
      e.preventDefault();
      var item = body.querySelector('[data-sn="' + a.getAttribute("data-n") + '"]');
      if (!item) return;
      item.closest("details").open = true;
      item.scrollIntoView({ block: "nearest", behavior: "smooth" });
      item.classList.remove("is-hit"); void item.offsetWidth; item.classList.add("is-hit");
      return;
    }
    if (e.target.closest(".rc-retry")) {
      e.preventDefault();
      var t = turns[view];
      turns.splice(view, 1); save();
      ask(t.q);
    }
  });

  copyBtn.addEventListener("click", function () {
    var t = turns[view];
    if (!t || !(t.a || (t.sources && t.sources.length))) return;
    var txt = t.a ? plain(t.a) : passagesText(t);
    if (t.a && t.sources && t.sources.length) txt += "\n\nSources:\n" + t.sources.map(function (s) { return "[" + s.n + "] " + s.title; }).join("\n");
    txt += "\n\n(RaSa, brahmavidya.co.in)";
    function ok() { copyBtn.textContent = "copied"; setTimeout(function () { copyBtn.textContent = "copy text"; }, 1800); }
    function fallback() {
      var ta = el("textarea"); ta.value = txt; ta.style.position = "fixed"; ta.style.opacity = "0";
      document.body.appendChild(ta); ta.select();
      try { document.execCommand("copy"); ok(); } catch (e) {}
      ta.remove();
    }
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(txt).then(ok, fallback); else fallback();
  });

  function passagesText(t) {
    return "Q: " + t.q + "\n\n" + uniquePassages(t.sources).slice(0, 4).map(function (s) {
      return "\u201C" + (s.quote || s.text.slice(0, 300)) + "\u201D\n  (" + s.title + ")";
    }).join("\n\n");
  }

  prev.addEventListener("click", function () { if (view > 0) show(view - 1); });
  next.addEventListener("click", function () { if (view < turns.length - 1) show(view + 1); });
  newBtn.addEventListener("click", function () {
    if (busy) busy.abort();
    turns = []; save(); show(-1); box.focus();
  });

  /* ---------- "You want to say something about the answer ?" ---------- */
  function resetFeedback(t) {
    rate = "";
    rates.forEach(function (b) { b.setAttribute("aria-pressed", "false"); });
    fbText.value = ""; fbMsg.textContent = ""; fbSend.disabled = false;
    fbForm.hidden = true;
    fbOpen.setAttribute("aria-expanded", "false");
    var ready = t && (t.a || (t.sources && t.sources.length)) && !t.streaming;
    fbOpen.disabled = !ready || !!t.fbSent;
    fbOpen.textContent = t && t.fbSent ? "Thank you. Your note has reached Brahmavidya." : "You want to say something about the answer ?";
  }
  fbOpen.addEventListener("click", function () {
    var open = fbForm.hidden;
    fbForm.hidden = !open;
    fbOpen.setAttribute("aria-expanded", String(open));
    if (open) fbText.focus();
  });
  rates.forEach(function (b) {
    b.addEventListener("click", function () {
      rate = rate === b.getAttribute("data-v") ? "" : b.getAttribute("data-v");
      rates.forEach(function (x) { x.setAttribute("aria-pressed", String(x.getAttribute("data-v") === rate)); });
    });
  });
  fbForm.addEventListener("submit", function (e) {
    e.preventDefault();
    var t = turns[view];
    if (!t) return;
    if (!rate && !fbText.value.trim()) { fbMsg.textContent = "Choose Helpful or Not right, or write a note."; return; }
    fbSend.disabled = true; fbMsg.textContent = "Sending…";
    fetch(API + "/feedback", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ question: t.q, answer: t.a || ("[passages] " + passagesText(t)), rating: rate, comment: fbText.value.trim(), page: location.pathname })
    }).then(function (r) {
      if (!r.ok) throw new Error(r.status);
      t.fbSent = true; save();
      if (turns[view] === t) resetFeedback(t);
    }).catch(function () {
      fbSend.disabled = false; fbMsg.textContent = "Could not send just now. Please try again.";
    });
  });

  /* ---------- asking ---------- */
  function setBusy(on) { send.hidden = on; stopBtn.hidden = !on; }

  function ask(question) {
    question = (question || "").trim();
    if (!question || busy) return;
    var history = [];
    turns.slice(-3).forEach(function (t) {
      history.push({ role: "user", content: t.q });
      if (t.a && !t.error) history.push({ role: "assistant", content: t.a });
    });
    var t = { q: question, a: "", sources: null, streaming: true };
    turns.push(t);
    box.value = ""; autosize();
    busy = new AbortController();
    setBusy(true);
    show(turns.length - 1);
    body.scrollTop = 0;
    var frame = 0;
    function schedule() {
      if (frame) return;
      frame = requestAnimationFrame(function () { frame = 0; if (turns[view] === t) show(view, true); });
    }
    fetch(API + "/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ question: question, history: history }),
      signal: busy.signal
    }).then(function (res) {
      if (!res.ok) {
        return res.json().catch(function () { return {}; }).then(function (j) {
          throw new Error(j.error || (typeof j.detail === "string" ? j.detail : "") || "RaSa could not answer (error " + res.status + ").");
        });
      }
      var reader = res.body.getReader(), dec = new TextDecoder(), buf = "";
      function pump() {
        return reader.read().then(function (r) {
          if (r.done) return;
          buf += dec.decode(r.value, { stream: true });
          var lines = buf.split("\n");
          buf = lines.pop();
          lines.forEach(function (line) {
            if (!line.trim()) return;
            var m; try { m = JSON.parse(line); } catch (e) { return; }
            if (m.type === "sources") { t.sources = m.sources; t.ai = !!m.ai; }
            else if (m.type === "fallback") { t.fallback = m.message || ""; t.ai = false; }
            else if (m.type === "delta") t.a += m.text;
            else if (m.type === "error") t.error = m.message;
          });
          schedule();
          return pump();
        });
      }
      return pump();
    }).catch(function (err) {
      if (err && err.name === "AbortError") { if (!t.a && !(t.sources && t.sources.length)) t.error = "Stopped."; else t.ai = false; }
      else t.error = (err && err.message && !/fetch|network|load failed/i.test(err.message))
        ? err.message : "Could not reach RaSa. Please check your connection and try again.";
    }).then(function () {
      if (frame) cancelAnimationFrame(frame);
      t.streaming = false; t.a = t.a.trim();
      busy = null; setBusy(false);
      if (turns[view] === t) show(view, true); else show(view);
      save();
      box.focus({ preventScroll: true });
    });
  }

  form.addEventListener("submit", function (e) { e.preventDefault(); ask(box.value); });
  box.addEventListener("keydown", function (e) {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); ask(box.value); }
  });
  function autosize() {
    box.style.height = "auto";
    box.style.height = Math.min(box.scrollHeight, 150) + "px";
    box.lang = langOf(box.value);
  }
  box.addEventListener("input", autosize);
  stopBtn.addEventListener("click", function () { if (busy) busy.abort(); });

  guideBtn.addEventListener("click", function () {
    guide.hidden = !guide.hidden;
    guideBtn.setAttribute("aria-expanded", String(!guide.hidden));
  });

  /* ---------- open / close ---------- */
  function openPanel() {
    panel.hidden = false;
    fab.setAttribute("aria-expanded", "true");
    document.documentElement.classList.add("rc-open");
    requestAnimationFrame(function () { panel.classList.add("is-in"); box.focus({ preventScroll: true }); });
  }
  function closePanel() {
    panel.classList.remove("is-in");
    fab.setAttribute("aria-expanded", "false");
    document.documentElement.classList.remove("rc-open");
    setTimeout(function () { if (!panel.classList.contains("is-in")) panel.hidden = true; }, 220);
    fab.focus({ preventScroll: true });
  }
  turns = load();
  show(turns.length - 1);

  if (pageMode) {  // the page version: open for good, and the keyboard stays down until the reader taps the box
    panel.hidden = false;
    panel.classList.add("is-in");
    return;
  }
  fab.addEventListener("click", function () { panel.hidden ? openPanel() : closePanel(); });
  $(".rc-close").addEventListener("click", closePanel);
  panel.addEventListener("keydown", function (e) { if (e.key === "Escape") { e.preventDefault(); closePanel(); } });
  if (/[?&]ask-rasa\b/.test(location.search) || location.hash === "#ask-rasa") openPanel();
})();
