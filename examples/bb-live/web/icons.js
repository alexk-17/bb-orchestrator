const drawings = {
  back: "M20 12H4 M10 6L4 12L10 18",
  eye: "M2 12Q12 -3 22 12Q12 27 2 12Z M15 12a3 3 0 1 1-6 0a3 3 0 1 1 6 0",
  alert: "M12 3L22 20H2Z M12 9v4 M12 16v.3",
  clock: "M21 12a9 9 0 1 1-18 0a9 9 0 1 1 18 0M12 7v5l3 2",
  command: "M8 8H5a3 3 0 1 1 3-3v14a3 3 0 1 1-3-3h14a3 3 0 1 1-3 3V5a3 3 0 1 1 3 3H8",
  panel: "M3 4H21V20H3Z M9 4V20",
  panelRight: "M3 4H21V20H3Z M15 4V20",
  up: "M12 19V5 M5 12L12 5L19 12",
  down: "M6 9l6 6l6-6",
  next: "M9 6l6 6-6 6",
  close: "M6 6L18 18M6 18L18 6",
  check: "M4 12l5 5L20 6",
  search: "M16 16l5 5 M17 10A7 7 0 1 1 3 10A7 7 0 1 1 17 10",
  bolt: "M10 3H18L14 10H20L8 22L11 14H5Z",
  gauge: "M3 18a10 10 0 1 1 18 0 M12 14l5-6 M12 14v.1",
  refresh: "M20 11a8 8 0 1 0-2 7 M20 4v7h-6",
  pin: "M9 4h10l-1 3-3 2v4l2 3H5l3-4V8L6 6V4zM11 16v5",
  pulse: "M2 12H7L10 4L14 20L17 12H22",
  branch: "M5 4V19 M19 5v8c0 5-3 6-9 6 M3 3h4v4H3z M17 3h4v4h-4z",
  pause: "M12 3a9 9 0 1 0 .01 0 M10 9v6M14 9v6",
  file: "M6 3h8l4 5v13H6z M9 12h6M9 16h6",
  copy: "M8 8h12v13H8zM15 5V3H4v12h1",
  layers: "M3 8l9-5 9 5-9 5z M3 12l9 5 9-5M3 16l9 5 9-5",
  chat: "M3 4h18v13H9l-6 4z",
};
function icon(key, size = 16) {
  return (
    '<svg aria-hidden="true" width="' +
    size +
    '" height="' +
    size +
    '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="' +
    drawings[key] +
    '"/></svg>'
  );
}
function emblem(id) {
  let paths = {
    "claude-code": Array.from(
      { length: 16 },
      (_, i) =>
        '<path stroke="currentColor" stroke-width="' +
        (i % 3 === 0 ? 2.3 : 1.6) +
        '" d="M12 12V' +
        (i % 2 ? 2 : 1) +
        '" transform="rotate(' +
        i * 22.5 +
        ' 12 12)"/>',
    ).join(""),
    codex: Array.from(
      { length: 6 },
      (_, i) =>
        '<path transform="rotate(' +
        i * 60 +
        ' 12 12)" d="M8.4 14V7.2a4.7 4.7 0 0 1 8.9-1.8L18 7" stroke="currentColor" fill="none" stroke-width="1.45"/>',
    ).join(""),
    pi: '<path d="M4 3H16V11H21V21H16V12H9V21H4ZM9 7V11H13V7Z" fill-rule="evenodd"/>',
    "acp-opencode":
      '<path d="M4 2H20V22H4ZM8 6V18H16V6Z" fill-rule="evenodd"/><path d="M8 10H16V18H8Z" opacity=".4"/>',
    "acp-omp": '<path d="M3 5H21V9H16V21H12V9H9V16H5V9H3Z"/>',
    "acp-grok": '<path d="M2 6L12 1L22 6L12 11ZM2 7L11 12V23L2 17ZM22 7V17L13 23Z"/>',
  };
  return (
    '<svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="currentColor">' +
    (paths[id] || '<circle cx="12" cy="12" r="7"/>') +
    "</svg>"
  );
}
for (const el of document.querySelectorAll("[data-icon]"))
  el.insertAdjacentHTML("afterbegin", icon(el.dataset.icon));
