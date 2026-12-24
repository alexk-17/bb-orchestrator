// Inspecting a project never changes the recipient, draft or model in chat.
let inspecting = "";
let previousScroll = 0;
let snapshotPending = false;
const dismissed = new Map();
const recaps = new Map();
let updatesOff = localStorage.getItem("updates.off") === "true";

function owner(t) {
  return (t.role === "thread" && board.find((p) => p.id === t.parent && p.role === "lead")) || t;
}
function shortText(raw, limit = 160) {
  const text = (raw || "")
    .replace(/[#]{1,4}\s+(?=\D)|\*\*|\x60/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return text.length <= limit ? text : text.slice(0, limit - 1).trimEnd() + "…";
}
function compact(t, key) {
  const b = briefs.get(t.id);
  return (b && b.source === t.summary && b.data[key]) || t.facts?.[key] || "";
}
function referenced(rows) {
  const text = rows.map((t) => [t.title, t.summary].join(" ")).join("\n");
  const numbers = new Set(Array.from(text.matchAll(/(?:#|\/pull\/|\bPR\s+)(\d+)\b/gi), (m) => m[1]));
  const tickets = new Set(text.match(/\b[A-Z][A-Z0-9]+-\d+\b/g) || []);
  return [
    ...(extras.github?.data || []).filter((x) => numbers.has(String(x.number))),
    ...(extras.linear?.data || []).filter((x) => tickets.has(x.id)),
  ];
}
function runningText(t) {
  const parts = [
    [t.commands, "command"],
    [t.agents, "agent"],
    [t.workflows, "workflow"],
  ]
    .filter(([n]) => n > 0)
    .map(([n, v]) => n + " " + v + (n === 1 ? "" : "s"));
  return parts.length ? parts.join(" · ") + " running" : "Working · No count reported";
}
function pendingText(t) {
  const n = t.questions?.length || 0;
  if (!n) return "Review the pending request in BB.";
  if (t.questions.every((q) => q.startsWith("Private input")))
    return n === 1 ? t.questions[0] : n + " private requests · Complete in BB";
  return t.questions[0] + (n > 1 ? " · +" + (n - 1) + " more" : "");
}
function pendingDetails(t) {
  const questions = t.questions?.length ? t.questions : [pendingText(t)];
  return [...new Set(questions)].map((q) => note("alert", "Needs your input", q, "warn")).join("");
}
function collectUpdates() {
  const t = current();
  if (!t) return [];
  const global = t.role === "cos";
  const source = global ? board : [t, ...children(t)];
  const items = [];
  function add(row, kind, rank, label, detail, version, extra = {}) {
    const id = row.id + "/" + kind;
    // Keep text in memory. The only saved preference is the all-updates switch.
    items.push({ id, version, kind, rank, label, detail, row, ...extra });
  }
  for (const r of source) {
    if (r.decisions > 0)
      add(
        r,
        "decision",
        0,
        "Needs your input",
        r.decisions + " open " + (r.decisions === 1 ? "decision" : "decisions") + " in BB · Needs you",
        r.decisions,
      );
    if (r.pending)
      add(
        r,
        "input",
        0,
        "Needs your input",
        pendingText(r),
        r.questions?.length ? r.questions.join("|") : "pending",
      );
    if (r.role === "cos" || r.stale) continue;
    const p = reported(r);
    const recent = Date.now() - Math.max(r.updated || 0, p?.updated || 0, r.plan?.updated || 0) < 86400000;
    const wait = waitingFor(r);
    if (!r.pending && wait && (!global || recent || r.active)) {
      add(r, "wait", 3, "Waiting", wait, wait);
    }
    if (p && (!global || recent || r.active)) {
      const done = p.percent === 100;
      add(
        r,
        "run",
        r.active || (p === r.checkpoint && !done) ? 1 : 3,
        done
          ? "Run complete"
          : p === r.checkpoint
            ? "Run checkpoint"
            : r.active
              ? "Run progress"
              : "Last reported",
        p.count,
        done ? "complete" : "progress",
        { progress: p },
      );
    } else if (r.active && !runCheckpoint(owner(r))) {
      const plan = !syncFailed && r.plan && !r.plan.held && !oldPlan(r.plan) ? r.plan : null;
      const current = plan?.steps.find((step) => step.state === "current");
      add(r, "work", 2, "In progress", current?.title || runningText(r), "active", { plan });
    }
    if (!extras.github?.error) {
      for (const pr of referenced([r]).filter((x) => x.number)) {
        const issue = pr.ci === "FAILURE" || pr.ci === "ERROR" || pr.decision === "CHANGES_REQUESTED";
        if (!global || issue)
          add(
            r,
            "pr" + pr.number,
            issue ? 2 : 5,
            "PR #" + pr.number,
            [
              pr.decision?.replaceAll("_", " ").toLowerCase() || "Review pending",
              pr.ci ? "CI " + pr.ci.toLowerCase() : "CI unknown",
            ].join(" · "),
            [pr.decision, pr.ci].join("/"),
            { pr: true },
          );
      }
    }
  }
  items.sort((a, b) => a.rank - b.rank || b.row.updated - a.row.updated);
  return items;
}
function updateCard(x) {
  const t = owner(x.row);
  const hot = ["decision", "input"].includes(x.kind);
  const color = hot ? "warn" : x.kind === "wait" ? "quiet" : x.pr ? "blue" : "ok";
  const glyph = hot ? "alert" : x.kind === "wait" ? "clock" : x.pr ? "branch" : "pulse";
  const plan = x.plan && planMeter(x.plan);
  const count = plan ? '<b class="digits ok">' + h(plan.value) + " steps</b>" : "";
  const dial = x.progress
    ? '<span class="runDial" style="--progress:' +
      x.progress.percent +
      '%"><b>' +
      x.progress.percent +
      "%</b></span>"
    : "";
  const detail = x.row !== t ? name(x.row) + " · " + x.detail : x.detail;
  return (
    '<article class="update ' +
    color +
    (x.progress ? " measuredRun" : "") +
    '">' +
    button(
      "project",
      line(icon(glyph, 14) + "<span>" + h(x.label) + "</span>" + spacer + count, "signal") +
        dial +
        '<strong class="one">' +
        h(name(t)) +
        "</strong>" +
        (plan?.bar || "") +
        '<span class="caption">' +
        h(shortText(detail, 120)) +
        "</span>" +
        (x.progress ? meter(x.progress.percent) : ""),
      "openUpdate",
      x.row.id,
      'title="' + h(detail) + '"',
    ) +
    button(
      "dismiss",
      icon("close", 13),
      "removeUpdate",
      x.id,
      'aria-label="Hide ' + h(x.label) + " for " + h(name(t)) + '" title="Hide this update"',
    ) +
    "</article>"
  );
}
function drawUpdates() {
  const box = $("updates"),
    stream = $("stream");
  const keepBottom = stream.scrollHeight - stream.scrollTop - stream.clientHeight < 76;
  const all = collectUpdates();
  const visible = all.filter(
    (x) => !dismissed.has(x.id) || (dismissed.get(x.id) !== x.version && !snapshotPending),
  );
  const hidden = all.length - visible.length;
  // Keep one place for action and one for progress, regardless of the lead count.
  const first = all[0];
  const second =
    all.find((x) => x !== first && x.kind === "run") ||
    all.find((x) => x !== first && owner(x.row).id !== owner(first.row).id) ||
    all[1];
  const top = [first, second].filter((x) => visible.includes(x));
  const restore = hidden ? button("restore", "Restore " + hidden, "textLink") : "";
  const heading =
    visible.length > top.length
      ? button("allUpdates", "All updates · " + visible.length + icon("next", 12), "allUpdates")
      : "<span>Live updates</span>";
  const html = updatesOff
    ? button(
        "toggleUpdates",
        icon("eye", 14) + "Show updates" + (all.length ? " · " + all.length : ""),
        "reveal",
      )
    : line(heading + spacer + restore + button("toggleUpdates", "Hide all", "textLink"), "updateHeader") +
      '<div class="cardPair">' +
      top.map(updateCard).join("") +
      "</div>";
  box.hidden = !all.length && !updatesOff;
  if (box.lastHTML !== html) {
    box.innerHTML = html;
    box.lastHTML = html;
  }
  if (keepBottom && !inspecting) stream.scrollTop = stream.scrollHeight;
  if (drawer === "updates" && $("sheet").open)
    $("sheetBody").innerHTML = visible.map(updateCard).join("") || small("All caught up.");
}
function openProject(id) {
  const target = board.find((r) => r.id === id);
  if (!target) return;
  $("sheet").close();
  closePicker();
  if (target.role === "cos") {
    sheet(
      "Chief of Staff",
      "decisions",
      "<p>" +
        h(
          target.decisions
            ? target.decisions + " open in BB · Needs you. Review the original cards in BB."
            : "Check the pending interaction in BB.",
        ) +
        "</p>" +
        (target.pending ? '<div class="notes">' + pendingDetails(target) + "</div>" : "") +
        (target.questions?.some((q) => q.startsWith("Private input"))
          ? "<p>Use the original secure form in BB. Keep credentials out of chat.</p>"
          : ""),
    );
    return;
  }
  const t = owner(target);
  if (!inspecting) previousScroll = $("stream").scrollTop;
  inspecting = t.id;
  $("app").classList.remove("show");
  if (innerWidth <= 1060) monitor(false, false);
  $("app").classList.add("inspecting");
  $("project").hidden = false;
  $("overview").replaceChildren();
  navigation();
  renderProject();
  $("projectScroll").scrollTop = 0;
  $("project").querySelector('[data-action="back"]').focus({ preventScroll: true });
}
function backToChat() {
  if (!inspecting) return;
  inspecting = "";
  $("project").hidden = true;
  $("app").classList.remove("inspecting", "show");
  $("stream").scrollTop = previousScroll;
  shade();
  navigation();
  drawUpdates();
  status();
}
function projectSignals(t, rows) {
  const blocks = [];
  for (const r of rows) {
    const prefix = r === t ? "" : name(r) + " · ";
    if (r.pending) blocks.push(note("alert", "Needs your input", prefix + pendingText(r), "warn"));
    const wait = waitingFor(r);
    if (!r.stale && wait) blocks.push(note("clock", "Waiting", prefix + wait, "warn"));
  }
  if (!blocks.length && rows.some((r) => r.stale))
    blocks.push(note("clock", "Status unavailable", "Some updates could not be refreshed.", "quiet"));
  if (t.facts?.next && !(runCheckpoint(t)?.updated >= t.updated))
    blocks.push(note("next", "Next step", compact(t, "next"), "blue"));
  const requests = rows.flatMap((r) => sessions.get(r.id)?.awaiting || []);
  for (const q of requests) blocks.push(note("pin", "Awaiting reply", shortText(q.text), "blue"));
  return blocks.length ? '<div class="notes">' + blocks.join("") + "</div>" : "";
}
function note(symbol, title, text, color) {
  return (
    '<div class="briefNote"><b class="' +
    color +
    '">' +
    icon(symbol, 15) +
    h(title) +
    "</b><span>" +
    h(shortText(text, 310)) +
    "</span></div>"
  );
}
function projectPlan(plan) {
  const info = planMeter(plan);
  const state = { done: "Done", current: "Current", next: "Next", skipped: "Skipped" };
  const glyph = { done: "check", current: "pulse", next: "next", skipped: "close" };
  const steps = plan.steps.map(
    (s) =>
      '<li class="' +
      h(s.state) +
      '">' +
      icon(glyph[s.state], 15) +
      "<span>" +
      h(s.title) +
      "</span>" +
      small(state[s.state]) +
      "</li>",
  );
  return (
    '<section class="projectPlan" aria-label="Project plan">' +
    line(
      icon("layers", 16) +
        "<b>Project plan</b>" +
        spacer +
        '<b class="digits">' +
        info.value +
        " steps done</b>",
    ) +
    info.bar +
    '<ol class="planSteps">' +
    steps.join("") +
    "</ol>" +
    small(
      (plan.held ? "On hold · " : "") +
        (oldPlan(plan) ? "Last reported plan · " : "Updated ") +
        lastSeen(plan.updated) +
        " · " +
        stamp(plan.updated),
    ) +
    "</section>"
  );
}
function runRow(t) {
  const p = reported(t);
  const info = !p || syncFailed ? leadProgress(t) : null;
  const pct = p ? '<strong class="percent">' + p.percent + "<span>%</span></strong>" : "";
  const count = p ? p.count : runningText(t);
  const status = p
    ? p.percent === 100
      ? "Completed"
      : p === t.checkpoint
        ? "Run checkpoint"
        : t.active
          ? "Run progress"
          : "Last reported progress"
    : "Active thread";
  return (
    '<div class="runRow">' +
    line(
      "<div>" +
        line(icon("pulse", 16) + h(status), "ok") +
        "<b>" +
        h(t.role === "thread" ? name(t) : count) +
        "</b>" +
        (t.role === "thread" ? small(count) : "") +
        "</div>" +
        spacer +
        pct,
    ) +
    (info ? info.bar : meter(p.percent)) +
    (info?.value ? small(info.note) : "") +
    (p?.source ? '<div class="sourceLine">' + h(shortText(p.source)) + "</div>" : "") +
    "</div>"
  );
}
function projectContent(t) {
  const subs = children(t).sort((a, b) => Number(b.active) - Number(a.active) || b.updated - a.updated);
  const rows = [t, ...subs];
  const checkpoint = runCheckpoint(t);
  const runs = rows.filter((r) => reported(r) || (!checkpoint && r.active && !r.plan));
  const open = rows.filter((r) => r.active);
  const links = referenced(rows);
  const reports = extras.reports?.data?.filter((x) => x.address === t.address) || [];
  const memo = recaps.get(t.id);
  const priority = rows.some((r) => r.pending)
    ? "Needs your input"
    : rows.some(waitingFor)
      ? "Waiting"
      : open.length || rows.some((r) => runCheckpoint(r)?.percent < 100)
        ? "In progress"
        : t.stale
          ? "Unavailable"
          : "Idle";
  const color =
    priority === "In progress" ? "ok" : priority === "Idle" || priority === "Unavailable" ? "muted" : "warn";
  const latest = shortText(t.summary, 300);
  const previous = (memo?.items || []).filter((x) => shortText(x, 300) !== latest);
  const lead = compact(t, "result") || latest;
  const alreadyShown = !!lead && [t.facts?.block, t.facts?.next].some((s) => s && shortText(s, 300) === lead);
  const hasAI = briefs.get(t.id)?.source === t.summary && Object.keys(briefs.get(t.id)?.data || {}).length;
  const parts = [];
  parts.push(
    line(
      avatar(t) +
        '<div class="projectTitle"><h1>' +
        h(name(t)) +
        "</h1>" +
        small("Project summary · " + stamp(t.updated)) +
        "</div>" +
        spacer +
        button("chat", icon("chat", 16) + (t.role === "lead" ? "Chat with lead" : "Open chat"), "talk", t.id),
      "projectTop",
    ),
  );
  if (syncFailed || t.stale)
    parts.push('<p class="warn">Showing the last available snapshot. Refresh before relying on it.</p>');
  parts.push(
    line(
      '<span class="stateTag ' +
        color +
        '">' +
        h(priority) +
        "</span>" +
        (subs.length
          ? small(
              subs.filter((r) => r.active).length +
                " of " +
                subs.length +
                " project " +
                (subs.length === 1 ? "thread" : "threads") +
                " active",
            )
          : ""),
      "projectState",
    ),
  );
  const runCards = runs.length ? '<section class="runs">' + runs.map(runRow).join("") + "</section>" : "";
  if (checkpoint) parts.push(runCards);
  if (!alreadyShown && !(checkpoint?.updated >= t.updated))
    parts.push(
      '<p class="leadLine">' +
        h(
          lead
            ? shortText(lead, 300)
            : snapshotPending
              ? "Reading the latest report…"
              : "No recent lead update available.",
        ) +
        "</p>",
    );
  parts.push(projectSignals(t, rows));
  if (t.plan) {
    parts.push(projectPlan(t.plan));
    const ci = !syncFailed && checksMeter(t);
    if (ci) parts.push('<div class="leadProgress">' + small(ci.note) + ci.bar + "</div>");
  } else if (!runs.length && t.role === "lead") {
    const info = leadProgress(t);
    parts.push('<div class="leadProgress">' + small(info.note) + info.bar + "</div>");
  }
  if (!checkpoint && runs.length) parts.push(runCards);
  if (links.length)
    parts.push(
      "<h2>Linked work</h2>" +
        (extras.github?.error || extras.linear?.error ? small("Some links may be out of date.") : "") +
        links.map(integrationItem).join(""),
    );
  if (reports.length)
    parts.push(
      "<h2>Run history</h2>" +
        (extras.reports.error ? small("Showing cached reports.") : "") +
        reports.map(reportItem).join(""),
    );
  if (subs.length)
    parts.push(
      "<h2>Project threads</h2>" +
        subs
          .map((r) =>
            button(
              "detail",
              '<span class="dot ' +
                (r.pending ? "wait" : r.active ? "" : "off") +
                '"></span><span class="clip">' +
                h(name(r)) +
                "</span>" +
                spacer +
                small(r.pending ? "Needs input" : r.active ? "Active" : stamp(r.updated)) +
                icon("next", 13),
              "subRow",
              r.id,
            ),
          )
          .join(""),
    );
  const earlier = previous.filter((x) => x !== lead);
  if (earlier.length)
    parts.push(
      '<details class="sources" data-section="recent"><summary>Earlier updates · ' +
        earlier.length +
        "</summary>" +
        earlier.map((x) => "<p>" + h(shortText(x, 420)) + "</p>").join("") +
        "</details>",
    );
  if (t.summary)
    parts.push(
      '<details class="sources" data-section="source"><summary>Latest message · excerpt</summary><div>' +
        markup(t.summary) +
        "</div></details>",
    );
  parts.push(
    "<p>" +
      small(
        (hasAI ? "Includes an on-device summary" : "From BB activity and lead messages") +
          " · " +
          (memo?.error ? "Earlier messages unavailable." : "Check the source for details."),
      ) +
      "</p>",
  );
  return parts.join("");
}
function renderProject() {
  if (!inspecting) return;
  const t = board.find((r) => r.id === inspecting);
  const container = $("overview");
  if (!t) {
    container.innerHTML = "<p>This project is no longer on the board.</p>";
    return;
  }
  const memo = recaps.get(t.id);
  if (!snapshotPending && (!memo || memo.updated !== t.updated)) {
    const key = ++serial;
    recaps.set(t.id, { updated: t.updated, key });
    bridge?.postMessage({ kind: "recap", id: t.id, key });
  }
  const html = projectContent(t);
  if (container.lastHTML === html && container.childNodes.length) return;
  const open = [...container.querySelectorAll("details[open]")].map((el) => el.dataset.section);
  const top = $("projectScroll").scrollTop;
  container.innerHTML = html;
  container.lastHTML = html;
  for (const d of container.querySelectorAll("details")) d.open = open.includes(d.dataset.section);
  $("projectScroll").scrollTop = top;
}
function projectAction(a, v) {
  if (a === "project") openProject(v);
  else if (a === "back") backToChat();
  else if (a === "dismiss") {
    const item = collectUpdates().find((x) => x.id === v);
    if (item) dismissed.set(item.id, item.version);
    drawUpdates();
  } else if (a === "restore") {
    for (const item of collectUpdates()) dismissed.delete(item.id);
    drawUpdates();
  } else if (a === "toggleUpdates") {
    updatesOff = !updatesOff;
    localStorage.setItem("updates.off", String(updatesOff));
    drawUpdates();
  } else if (a === "allUpdates") {
    sheet("Chat updates", "updates", "");
    drawUpdates();
  } else return false;
  return true;
}
