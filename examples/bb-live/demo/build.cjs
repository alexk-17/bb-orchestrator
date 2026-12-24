// Build a self-contained, offline copy of the real UI with a scripted message bridge.
const { readFileSync: read, writeFileSync: write } = require("fs"),
  path = require("path"),
  crypto = require("crypto");
const src = path.resolve(__dirname, "../web");
const file = (f) => read(path.join(src, f), "utf8");
const css = Array.from(file("index.html").matchAll(/href="([\w.]+\.css)"/g), (m) => file(m[1])).join("\n");
const source = Array.from(file("index.html").matchAll(/<script src="([\w.]+\.js)"/g), (m) => file(m[1])).join(
  "\n",
);
const js = (read(path.join(__dirname, "simulation.js"), "utf8") + "\n" + source + "\ndemo.boot();")
  .replace("const bridge = window.webkit?.messageHandlers?.live;", "const bridge = demo;")
  .replaceAll("localStorage.", "demoStorage.")
  .replace("Enter to send", "Simulation · Enter to send locally")
  .replace("Accepted by BB.", "Simulated locally.")
  .replace("Queued in BB.", "Queued locally.")
  .replace(
    "Working · New messages will queue behind the current turn.",
    "Running · You can ask the lead about the next step.",
  );
if (
  js.includes("window.webkit") ||
  js.includes("localStorage") ||
  js.includes("</script>") ||
  !js.includes("const bridge = demo;")
)
  throw Error("Unexpected bridge");
const hash = crypto.createHash("sha256").update(js, "utf8").digest("base64");
const header =
  '<section id="simulation"><b><i></i>Simulation</b><span>Local only · No messages leave this window</span><div class="grow"></div><button id="pauseDemo">Pause</button><button id="advance">Next event</button><button id="resetDemo">Reset</button></section>';
const style = css + "\n" + read(path.join(__dirname, "sim.css"), "utf8");
const html = file("index.html")
  .replaceAll(/<link rel="stylesheet"[^>]+>|<script src="[^"]+"><\/script>/g, "")
  .replace("BB Live</title>", "BB Live · Simulation</title>")
  .replace("script-src 'self'", "script-src 'sha256-" + hash + "'")
  .replace("</head>", () => "<style>" + style + "</style></head>")
  .replace("<body>", "<body>" + header)
  .replace("</body>", () => "<script>" + js + "</script></body>");
const destination = process.argv[2] || path.join(__dirname, "../build/simulation.html");
require("node:fs").mkdirSync(path.dirname(destination), { recursive: true });
write(destination, html);
