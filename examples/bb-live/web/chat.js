// Only open conversations with unanswered requests need background history reads.
const sessions = new Map(),
  briefs = new Map();
const extras = {},
  labels = {};
let board = [],
  active = "",
  browse = "",
  syncFailed = false,
  drawer = "",
  serial = 0;
const current = () => board.find((t) => t.id === active);
const state = () => sessions.get(active);
let lastTagSources = "";
function session(id) {
  if (!sessions.has(id))
    sessions.set(id, {
      id,
      limit: 12,
      draft: "",
      awaiting: [],
      messages: [],
      catalog: {},
      pending: {},
      notice: "",
    });
  return sessions.get(id);
}
const bridge = window.webkit?.messageHandlers?.live;
function request(kind, args = {}, s = state()) {
  if (!s || s.pending[kind]) return;
  const key = ++serial;
  s.pending[kind] = key;
  bridge?.postMessage({ kind, id: s.id, key, ...args });
}
function requestHistory(s = state()) {
  if (s.pending.history) {
    s.refreshAfterRead = true;
    return;
  }
  request("history", { limit: s.limit }, s);
}
function checkReplies() {
  for (const s of sessions.values()) {
    if (
      s.id !== active &&
      (s.awaiting.length || s.messages.at(-1)?.role === "user") &&
      board.some((t) => t.id === s.id)
    )
      requestHistory(s);
  }
}
function load(id) {
  const t = board.find((r) => r.id === id);
  if (!t) return;
  backToChat();
  closePicker();
  $("sheet").close();
  active = t.id;
  const s = session(id);
  $("draft").value = s.draft;
  $("draft").disabled = false;
  $("draft").placeholder = "Ask " + name(t) + "…";
  $("who").innerHTML =
    avatar(t) +
    "<div><strong>" +
    h(name(t)) +
    "</strong>" +
    small(t.role === "cos" ? "Orchestrator" : t.role === "lead" ? "Project lead" : "Project thread") +
    "</div>";
  $("app").classList.remove("show");
  if (innerWidth <= 1060) monitor(false, false);
  navigation();
  drawUpdates();
  drawHistory(true);
  requestHistory();
  request("settings");
  request("context");
  status();
}
function composer() {
  const s = state(),
    t = current();
  if (!s || !t) return;
  const m = s.settings?.models.find((x) => x.id === s.choice?.model);
  const ready = m && (!m.effort.length || m.effort.includes(s.choice.effort));
  const frozen = Boolean(s.pending.send);
  $("model").disabled = !s.settings || frozen || Boolean(s.pending.settings);
  $("model").innerHTML = s.settings
    ? emblem(t.provider) +
      '<span class="one">' +
      h(m?.name || "Select model") +
      "</span>" +
      small(effortName(s.choice.effort) || "") +
      (s.choice.tier === "fast" ? icon("bolt") : "") +
      icon("down")
    : s.modelError
      ? "Catalog unavailable"
      : "Loading model…";
  $("send").innerHTML = frozen ? "Sending…" : icon("up") + "Send";
  $("send").disabled = Boolean(
    !ready ||
      !s.draft.trim() ||
      !bridge ||
      frozen ||
      syncFailed ||
      s.pending.settings ||
      s.settings?.provider !== t.provider ||
      s.historyError ||
      !s.loaded ||
      s.uncertain,
  );
  $("draft").readOnly = frozen;
  $("note").textContent =
    s.notice || (s.modelError ? "Could not read model settings. Refresh to retry." : "");
  if (s.uncertain) $("note").appendChild(reviewButton());
  const pct = s.context?.limit ? Math.round((100 * s.context.used) / s.context.limit) : null;
  $("context").innerHTML = Number.isFinite(pct)
    ? '<span class="ring" style="--pct:' + Math.min(100, pct) + '%"></span>' + pct + "%"
    : "";
  $("destination").textContent =
    "To " +
    name(t) +
    " · " +
    (s.settings?.providers.find((p) => p.id === t.provider)?.name || t.provider || "BB") +
    " · " +
    (s.choice?.tier === "fast" ? "Fast mode · " : "") +
    "Enter to send · Shift+Enter for a new line";
}
function reviewButton() {
  const b = document.createElement("button");
  b.dataset.action = "review";
  b.textContent = "I checked the thread · unlock draft";
  return b;
}
function drawHistory(reset = false) {
  const s = state(),
    t = current();
  if (!s || !t) return;
  const stream = $("stream");
  const near = stream.scrollHeight - stream.scrollTop - stream.clientHeight < 72;
  const top = stream.scrollTop,
    oldHeight = stream.scrollHeight;
  const index = t.role === "cos" ? projectIndex() : null;
  const rows = s.messages.map((m, i) => {
    const me = m.role === "user";
    if (me) return '<div class="msg me">' + markup(m.text) + "</div>";
    return (
      '<div class="msg">' +
      line(
        avatar(t) +
          "<b>" +
          h(name(t)) +
          "</b>" +
          projectTags(index, m.text) +
          spacer +
          button("copy", icon("copy", 14), "copy", i, 'aria-label="Copy message"'),
      ) +
      '<div class="body">' +
      markup(m.text) +
      "</div>" +
      "</div>"
    );
  });
  const intro = s.loaded ? "No recent messages." : "Reading chat…";
  $("history").innerHTML =
    (s.older ? button("older", "Load earlier messages", "load") : "") +
    (rows.join("") || small(s.historyError ? "History unavailable" : intro));
  if (reset || (near && !s.paging)) stream.scrollTop = stream.scrollHeight;
  else stream.scrollTop = top + (s.paging ? stream.scrollHeight - oldHeight : 0);
  drawPins();
}
function drawPins() {
  const pending = [];
  for (const s of sessions.values()) {
    const last = s.messages.at(-1);
    const t = board.find((r) => r.id === s.id);
    if (!t) continue;
    const requests = s.awaiting.length ? s.awaiting : last?.role === "user" ? [last] : [];
    for (const r of requests)
      pending.push(
        button(
          "chat",
          icon("pin") +
            "<b>" +
            h(name(t)) +
            '</b><span class="one">' +
            h(r.text) +
            "</span>" +
            small(r.state === "queued" ? "Queued" : "Awaiting reply"),
          "pill",
          s.id,
        ),
      );
  }
  $("pinned").innerHTML =
    pending.length <= 2
      ? pending.join("")
      : pending[0] + button("requests", icon("pin") + "All open requests · " + pending.length, "pill");
  if (drawer === "requests" && $("sheet").open)
    $("sheetBody").innerHTML = pending.join("") || small("No open requests.");
}
function status() {
  const t = current();
  $("warnings").innerHTML = syncFailed
    ? '<div class="warn">Board offline. Showing the last snapshot. Refresh before sending.</div>'
    : !t && active
      ? '<div class="warn">Thread no longer available. Select a conversation.</div>'
      : state()?.historyError
        ? '<div class="warn">Chat could not refresh. Showing cached messages.</div>'
        : "";
  $("send").disabled = true;
  if (t) {
    $("warnings").innerHTML += t.active
      ? "<div>Working · New messages will queue behind the current turn.</div>"
      : "";
    composer();
  }
}
function monitor(on, save = true) {
  $("rail").hidden = !on;
  $("monitor").setAttribute("aria-expanded", String(on));
  $("projectMonitor").setAttribute("aria-expanded", String(on));
  if (save && innerWidth > 1060) localStorage.setItem("activity", String(on));
  if (on) {
    $("app").classList.remove("show");
    rail();
  }
  shade();
}
function shade() {
  $("shade").hidden = !(
    ($("app").classList.contains("show") && innerWidth <= 760) ||
    (!$("rail").hidden && innerWidth <= 1060)
  );
}
function sheet(title, kind, html) {
  closePicker();
  drawer = kind;
  $("sheetName").textContent = title;
  $("sheetBody").innerHTML = html;
  if (!$("sheet").open) $("sheet").showModal();
}
function closePicker() {
  $("picker").hidden = true;
  $("model").setAttribute("aria-expanded", "false");
}
function pick() {
  const s = state();
  if (!s.settings || !$("picker").hidden) return closePicker();
  browse = s.settings.provider;
  $("query").value = "";
  providers(s);
  models(s);
  $("picker").hidden = false;
  $("model").setAttribute("aria-expanded", "true");
  $("query").focus();
  $("options").querySelector("[aria-pressed=true]")?.scrollIntoView({ block: "nearest" });
}
function choose(s, m, effort, tier) {
  const e = m?.effort || [];
  s.choice = {
    model: m?.id,
    effort: e.includes(effort) ? effort : e.includes(m?.default) ? m.default : e[0] || null,
    tier: m?.tiers.includes(tier) ? tier : "default",
  };
}
function selection(s, data) {
  const id = data.current.model;
  const m = id ? data.models.find((m) => m.id === id) : data.models.find((m) => m.isDefault);
  s.settings = data;
  s.catalog[data.provider] = data.models;
  if (!s.custom || !data.models.some((m) => m.id === s.choice.model))
    choose(s, m, data.current.effort, data.current.tier);
}
// Compare the overlapping tail of successive CLI snapshots. Do not let an
// older occurrence of a repeated question clear a newly queued request.
function appended(before, after) {
  const same = (a, b) => a.role === b.role && a.text === b.text;
  for (let end = after.length; end > 0; end--) {
    const size = Math.min(before.length, end);
    if (size && before.slice(-size).every((v, k) => same(v, after[end - size + k]))) return after.slice(end);
  }
  return after;
}
function reconcile(s, messages, before = s.messages) {
  if (!s.awaiting.length) return;
  for (const m of appended(before, messages)) {
    if (m.role === "user") {
      const waiting = s.awaiting.find((r) => !r.visible && r.text.trim() === m.text.trim());
      if (waiting) {
        waiting.visible = true;
        waiting.state = "sent";
      }
    } else if (m.role === "assistant" && !/^(ok|got it|on it|i.m on it)[.!]?$/i.test(m.text.trim())) {
      s.awaiting = s.awaiting.filter((r) => !r.visible);
    }
  }
  if (!s.awaiting.length && !s.uncertain && !s.pending.send) s.notice = "";
}
function receivedMessages(s, data) {
  const changed = JSON.stringify(s.messages) !== JSON.stringify(data.messages);
  s.loaded = true;
  s.older = data.older;
  s.historyError = false;
  if (changed) reconcile(s, data.messages);
  s.messages = data.messages;
  drawPins();
  if (changed) renderProject();
  if (active === s.id) {
    if (changed || s.paging || !s.messages.length || !$("history").querySelector(".msg")) drawHistory();
    status();
  }
  s.paging = false;
}
function sent(s, reply) {
  const result = reply.error ? "rejected" : reply.data.state;
  if (result === "sent" || result === "queued") {
    s.awaiting.push({ text: reply.data.display || s.draft, state: result });
    // A history read may have completed while BB was accepting this send.
    s.draft = "";
    s.notice = result === "queued" ? "Queued in BB." : "Accepted by BB.";
    if (s.beforeSend) reconcile(s, s.messages, s.beforeSend);
  } else if (result === "unknown") {
    s.uncertain = true;
    s.notice = "Delivery unconfirmed. Check BB before sending again. No retry was made.";
  } else s.notice = "Not sent. Refresh and check the active thread and model.";
  delete s.beforeSend;
  drawPins();
  renderProject();
  if (active === s.id) {
    $("draft").value = s.draft;
    composer();
  }
  if (result === "sent" || result === "queued") requestHistory(s);
}
function receive(x) {
  if (x.kind === "labels") {
    Object.assign(labels, x.data);
    if (current()) {
      navigation();
      drawHistory();
      drawUpdates();
      renderProject();
    }
    return;
  }
  if (x.kind === "recap") {
    const memo = recaps.get(x.id);
    if (memo?.key === x.key) {
      memo.items = x.data || [];
      memo.error = x.error;
      renderProject();
    }
    return;
  }
  if (x.kind === "board") {
    snapshotPending = Boolean(x.partial);
    syncFailed = Boolean(x.error);
    if (!x.error) {
      if (x.partial) {
        // The RPC result arrives with the full board. Never carry it across
        // a reassignment or a full refresh that no longer contains the plan.
        for (const row of x.data) {
          const old = board.find((t) => t.id === row.id);
          if (old?.plan && row.address === old.address && row.role === "lead") row.plan = old.plan;
          if (old?.checkpoint && row.address === old.address && row.role === "lead")
            row.checkpoint = old.checkpoint;
          if (row.pending && old?.pending && row.updated === old.updated) row.questions = old.questions;
        }
      }
      board = x.data;
      // Compare complete snapshots. The intermediate board can omit excerpts
      // and must not clear links or mask a subsequent reassignment.
      if (!x.partial && current()?.role === "cos") {
        const signature = JSON.stringify(
          board.map((r) => [r.id, r.address, r.parent, r.role, r.title, r.stale, workRefs(r.summary || "")]),
        );
        if (signature !== lastTagSources) drawHistory();
        lastTagSources = signature;
      }
      $("sync").textContent = x.partial ? "Syncing…" : new Date().toLocaleTimeString("en-GB");
      const t = board.find((r) => r.role === "cos");
      if (!active && t) load(t.id);
      navigation();
      rail();
      if (!x.partial) checkReplies();
      if (!x.partial && current()) {
        if (!state().settings) request("settings");
        if (!state().context) request("context");
        if (!state().pending.history) requestHistory();
        drawPins();
      }
    } else {
      $("sync").textContent = "Offline";
      navigation();
    }
    if (!syncFailed && !snapshotPending) {
      // Only retire dismissals after a complete, successful snapshot.
      for (const key of dismissed.keys()) {
        const [id, kind] = key.split("/");
        const r = board.find((t) => t.id === id);
        if (
          !r ||
          (!r.stale &&
            ((kind === "run" && !reported(r)) ||
              (kind === "input" && !r.pending) ||
              (kind === "work" && !r.active) ||
              (kind === "decision" && !r.decisions) ||
              (kind === "wait" && !waitingFor(r))))
        )
          dismissed.delete(key);
      }
    }
    drawUpdates();
    renderProject();
    status();
    return;
  }
  if (["github", "linear", "reports"].includes(x.kind)) {
    extras[x.kind] = x.error ? { ...extras[x.kind], error: true } : x;
    if (x.kind === "github") navigation();
    rail();
    drawUpdates();
    renderProject();
    return;
  }
  const s = sessions.get(x.id);
  if (!s || s.pending[x.kind] !== x.key) return;
  delete s.pending[x.kind];
  if (x.kind === "send") {
    sent(s, x);
    return;
  }
  if (x.kind === "history") {
    if (x.error) {
      s.historyError = true;
      s.paging = false;
      if (active === s.id) {
        status();
        drawHistory();
      }
    } else receivedMessages(s, x.data);
    if (s.refreshAfterRead) {
      s.refreshAfterRead = false;
      requestHistory(s);
    }
    return;
  }
  if (x.kind === "settings") {
    s.modelError = Boolean(x.error);
    if (!x.error) selection(s, x.data);
    else {
      s.settings = null;
      if (active === s.id) closePicker();
    }
  }
  if (x.kind === "context" || x.kind === "usage") s[x.kind] = x.error ? null : x.data;
  if (x.kind === "catalog" && !x.error) s.catalog[x.data.provider] = x.data.models;
  if (active !== s.id) return;
  if (!$("picker").hidden && x.kind === "catalog") {
    if (x.error) $("options").textContent = "Catalog unavailable. Try another provider.";
    else models(s);
  }
  composer();
  if ($("sheet").open && drawer === "usage") $("sheetBody").innerHTML = usageView(s);
}
window.liveReceive = receive;
window.liveBrief = (id, source, data) => {
  if (board.some((x) => x.id === id && x.summary === source)) {
    briefs.set(id, { data, source });
    renderProject();
    drawUpdates();
  }
};
window.liveOffline = () => {
  syncFailed = true;
  navigation();
  for (const s of sessions.values()) {
    if (s.pending.send) sent(s, { data: { state: "unknown" } });
    s.pending = {};
    s.refreshAfterRead = false;
  }
  status();
  renderProject();
  drawUpdates();
};
$("draft").oninput = () => {
  if (!current()) return;
  state().draft = $("draft").value;
  $("draft").style.height = "auto";
  $("draft").style.height = $("draft").scrollHeight + "px";
  composer();
};
// Both gestures must pass the same recipient, model and delivery checks.
function sendDraft(e) {
  const s = state();
  if (
    inspecting ||
    !e.isTrusted ||
    !current() ||
    !s ||
    s.pending.send ||
    s.pending.settings ||
    s.historyError ||
    s.uncertain ||
    syncFailed ||
    $("send").disabled ||
    !s.draft.trim() ||
    s.settings?.provider !== current().provider
  )
    return;
  s.beforeSend = s.messages;
  closePicker();
  const nonce = Array.from(crypto.getRandomValues(new Uint8Array(16)), (n) =>
    n.toString(16).padStart(2, "0"),
  ).join("");
  s.notice = "";
  request("send", { text: s.draft, nonce, provider: s.settings.provider, ...s.choice });
  composer();
}
$("send").onclick = sendDraft;
$("draft").onkeydown = (e) => {
  if (e.key !== "Enter" || e.defaultPrevented || e.shiftKey || e.ctrlKey || e.altKey || e.metaKey)
    return;
  // WebKit can report 229 when Enter confirms a composition candidate.
  if (e.isComposing || e.keyCode === 229) return;
  e.preventDefault();
  if (e.repeat || !$("picker").hidden || !$("shade").hidden || $("sheet").open) return;
  sendDraft(e);
};
$("query").oninput = () => models(state());
$("shade").onclick = () => {
  $("app").classList.remove("show");
  monitor(false, false);
};
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    if (!$("picker").hidden) {
      closePicker();
      $("draft").focus();
    } else if (!$("sheet").open) {
      if (!$("shade").hidden) $("shade").click();
      else if (inspecting) backToChat();
      else $("shade").click();
    }
  }
});
document.addEventListener("click", (e) => {
  const b = e.target.closest("[data-action]");
  if (!e.target.closest("#picker,#model")) closePicker();
  if (!b) return;
  const a = b.dataset.action,
    v = b.dataset.value,
    s = state();
  if (projectAction(a, v)) return;
  if (a === "chat") {
    if (inspecting && v === active) {
      backToChat();
      $("sheet").close();
      return;
    }
    load(v);
    return;
  }
  if (a === "monitor") {
    monitor($("rail").hidden);
    return;
  }
  if (a === "refresh") {
    if (inspecting) recaps.delete(inspecting);
    bridge?.postMessage({ kind: "refresh" });
    if (current()) {
      request("settings");
      requestHistory();
      request("context");
      composer();
    }
    return;
  }
  if (a === "nav") {
    if (innerWidth <= 760) {
      monitor(false, false);
      $("app").classList.toggle("show");
      shade();
    } else $("app").classList.toggle("navHidden");
    return;
  }
  if (a === "close") {
    $("sheet").close();
    return;
  }
  if (a === "detail") {
    const r = board.find((t) => t.id === v);
    if (r) sheet(name(r), "detail", detailsOf(r));
  }
  if (!current()) return;
  if (a === "scopeDraft" && !inspecting && !s.pending.send && /^\d{1,6}$/.test(v)) {
    const draft = $("draft");
    const text = "Use " + v + " cases per experiment. Update the plan and show the new budget.";
    if (!draft.value.trim()) {
      draft.value = text;
      draft.dispatchEvent(new Event("input"));
    }
    draft.focus();
    if (draft.value === text) draft.setSelectionRange(4, 4 + v.length);
    return;
  }
  if (a === "requests") {
    sheet("Open requests", "requests", "");
    drawPins();
  }
  if (a === "copy") {
    bridge.postMessage({ kind: "copy", text: s.messages[+v].text });
    b.innerHTML = icon("check", 14);
  }
  if (a === "older" && !s.pending.history) {
    s.limit = s.limit === 12 ? 40 : 100;
    s.paging = true;
    requestHistory();
    b.textContent = "Reading…";
  }
  if (a === "review") {
    s.uncertain = false;
    s.notice = "";
    composer();
  }
  if (a === "usage" || a === "context") {
    sheet("Usage · " + name(current()), "usage", usageView(s));
    request("context");
    request("usage");
  }
  if (a === "picker") pick();
  if (a === "provider") {
    if (s.pending.catalog) return;
    browse = v;
    $("query").value = "";
    providers(s);
    models(s);
    if (!s.catalog[v]) request("catalog", { provider: v });
  }
  if (["model", "effort", "fast"].includes(a) && browse === current().provider) {
    const m = s.settings.models.find((m) => m.id === (a === "model" ? v : s.choice.model));
    if (!m) return;
    choose(
      s,
      m,
      a === "effort" ? v : s.choice.effort,
      a === "fast" ? (s.choice.tier === "fast" ? "default" : "fast") : s.choice.tier,
    );
    s.custom = true;
    models(s);
    composer();
  }
});
window.addEventListener("resize", shade);
monitor(innerWidth > 1060 && localStorage.getItem("activity") === "true", false);
setInterval(() => {
  if (current() && !document.hidden) requestHistory();
}, 10000);
