// A tag is a read-only pointer into the current board. Never accept thread IDs
// from a message. A reference shared by two different leads is ambiguous.
function workRefs(text) {
  return Array.from(
    text.matchAll(/(?:#|\/pull\/|\bPR\s+)(\d+)\b|\b((?!GPT-|HTTP-)[A-Z][A-Z0-9]{1,11}-\d+)\b/g),
    (m) => (m[1] ? "#" + m[1] : m[2]),
  );
}
function projectWords(text) {
  return (
    " " +
    text
      .normalize("NFKC")
      .replace(/[^\p{L}\p{N}]+/gu, " ")
      .trim() +
    " "
  );
}
function projectIndex() {
  const aliases = new Map(),
    refs = new Map();
  function include(map, key, t) {
    if (!key) return;
    if (!map.has(key)) map.set(key, t);
    else if (map.get(key)?.id !== t.id) map.set(key, null);
  }
  for (const row of board) {
    const t = owner(row);
    if (t.role !== "lead") continue;
    for (const ref of workRefs([row.title, row.stale ? "" : row.summary].join(" "))) include(refs, ref, t);
    if (t !== row) continue;
    const raw = t.title.replace(/^Lead\s*[·:–-]\s*/i, "");
    const names = [name(t), raw, t.address.replace(/^lead:/, ""), raw.split(/[:(—]/)[0]];
    for (const a of names) {
      const key = projectWords(a).trim();
      if (
        key.length < 3 ||
        key.length > 92 ||
        /^(lead|thread|project|general|review|run|chat|team|model|progress|test)$/i.test(key)
      )
        continue;
      include(aliases, key.toLowerCase(), t);
    }
  }
  return { aliases, refs };
}
function projectTags(index, message) {
  if (!index) return "";
  const plain = message.replace(/\x60{3}[\s\S]*?(?:\x60{3}|$)/g, " ");
  const words = projectWords(plain);
  const lower = words.toLowerCase();
  const found = new Set();
  const matches = [];
  for (const [key, t] of index.aliases) {
    if (!t) continue;
    const short = key.length <= 3;
    const source = short ? words : lower;
    const needle = " " + (short ? key.toUpperCase() : key) + " ";
    let at = source.indexOf(needle);
    while (at !== -1) {
      matches.push({ at, end: at + key.length + 1, t });
      at = source.indexOf(needle, at + 1);
    }
  }
  matches.sort((a, b) => a.at - b.at || b.end - a.end);
  let end = 0;
  for (const m of matches) {
    if (m.at < end) continue;
    found.add(m.t);
    end = m.end;
  }
  const refs = new Set(workRefs(plain));
  for (const ref of refs) if (index.refs.get(ref)) found.add(index.refs.get(ref));
  const tags = [...found].map((t) =>
    button(
      "project",
      icon("layers", 12) + '<span class="one">' + h(name(t)) + "</span>" + icon("next", 11),
      "topic",
      t.id,
      'title="View project · ' + h(name(t)) + '"',
    ),
  );
  if (!tags.length) {
    const label = refs.size ? [...refs].slice(0, 3).join(" · ") : "General";
    tags.push('<span class="topic general">' + h(label) + "</span>");
  }
  return '<span class="topics">' + tags.join("") + "</span>";
}

// Keep the exact value and the original table semantics. Only proportions
// explicitly labeled as scores or rates get a scale.
function visualCell(heading, safe) {
  if (!/^(?:accuracy|recall|precision|pass rate|success rate|score|quality|coverage)$/i.test(heading))
    return safe;
  const m = /^(\d{1,3}(?:\.\d+)?)%$/.exec(safe);
  if (!m || Number(m[1]) > 100) return safe;
  return (
    '<span class="score">' +
    safe +
    '<span aria-hidden="true"><i style="width:' +
    Number(m[1]) +
    '%"></i></span></span>'
  );
}
function scopeControl(heads, totals) {
  if (!/^(experiment|variant)$/i.test(heads[0]) || totals.length < 2) return "";
  const column = heads.findIndex((v) => /^(cases|samples)$/i.test(v));
  const n = totals[0][column];
  if (!/^\d{1,6}$/.test(n) || +n < 2 || !totals.every((row) => row[column] === n)) return "";
  const half = Math.floor(+n / 2);
  return line(
    icon("layers", 14) +
      "<b>Experiment scope</b>" +
      spacer +
      button(
        "scopeDraft",
        "Try " + half + " cases each " + icon("next", 12),
        "draftScope",
        half,
        'title="Draft a change in chat"',
      ),
    "scopeControl",
  );
}
