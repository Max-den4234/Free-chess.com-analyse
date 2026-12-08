import { Chess } from "https://cdn.jsdelivr.net/npm/chess.js@1.4.0/dist/esm/chess.js";

const ENGINE_BASE = "https://cdn.jsdelivr.net/npm/stockfish@16.0.0/bin/";
const ENGINE_JS = "stockfish-16.0-lite-single.js";
const ENGINE_WASM = "stockfish-16.0-lite-single.wasm";
const $ = selector => document.querySelector(selector);
const els = {
  username: $("#username"), load: $("#loadButton"), months: $("#monthCount"), status: $("#status"),
  games: $("#gameList"), header: $("#gameHeader"), board: $("#board"), counter: $("#moveCounter"),
  evaluation: $("#evaluation"), detail: $("#evalDetail"), moves: $("#moveList")
};
const PIECES = { wp:"♙", wn:"♘", wb:"♗", wr:"♖", wq:"♕", wk:"♔", bp:"♟", bn:"♞", bb:"♝", br:"♜", bq:"♛", bk:"♚" };
let games = [], moves = [], scores = [], currentPly = 0, selected = 0, engine = null, engineReady = null, running = 0;
let resolveBestMove = null, latestInfo = null;

function status(text) { els.status.textContent = text; }
function safe(value) { return String(value ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c])); }

async function getJson(url) {
  const response = await fetch(url, { headers: { Accept: "application/json" } });
  if (!response.ok) throw new Error(response.status === 404 ? "Spieler oder Partien nicht gefunden." : `HTTP ${response.status} von Chess.com`);
  return response.json();
}

async function loadGames() {
  const username = els.username.value.trim();
  if (!username) { status("Bitte gib zuerst deinen Chess.com-Benutzernamen ein."); els.username.focus(); return; }
  els.load.disabled = true;
  els.games.innerHTML = '<p class="empty">Partien werden geladen …</p>';
  status("Lade öffentliche Partien von Chess.com …");
  try {
    const archiveData = await getJson(`https://api.chess.com/pub/player/${encodeURIComponent(username)}/games/archives`);
    const urls = (archiveData.archives || []).slice(-Number(els.months.value)).reverse();
    const archives = await Promise.all(urls.map(url => getJson(url).catch(() => ({ games: [] }))));
    games = archives.flatMap(archive => archive.games || []).filter(game => game.pgn).sort((a,b) => (b.end_time || 0) - (a.end_time || 0));
    renderGames();
    if (!games.length) { els.games.innerHTML = '<p class="empty">Keine Partien in diesem Zeitraum gefunden.</p>'; status("Keine Partien gefunden. Prüfe den Benutzernamen und den Zeitraum."); return; }
    status(`${games.length} Partien geladen. Wähle eine Partie aus.`);
    selectGame(0);
  } catch (error) {
    els.games.innerHTML = '<p class="empty">Partien konnten nicht geladen werden.</p>';
    status(`Laden fehlgeschlagen: ${error.message} Falls die Anfrage blockiert wird, probiere es später erneut.`);
  } finally { els.load.disabled = false; }
}

function renderGames() {
  els.games.replaceChildren();
  games.forEach((game, index) => {
    const button = document.createElement("button");
    button.type = "button"; button.className = `game-item${index === selected ? " active" : ""}`;
    const title = document.createElement("strong");
    title.textContent = `${game.white?.username || "Weiß"} – ${game.black?.username || "Schwarz"}`;
    const meta = document.createElement("span"); meta.className = "game-meta";
    const date = game.end_time ? new Date(game.end_time * 1000).toLocaleDateString("de-DE") : "";
    meta.textContent = `${game.time_class || "Partie"} · ${game.rules || "Schach"} · ${date} · ${game.white?.結果 || game.white?.result || game.black?.result || ""}`;
    button.append(title, meta); button.addEventListener("click", () => selectGame(index)); els.games.append(button);
  });
}

function selectGame(index) {
  selected = index;
  const game = games[index];
  const parser = new Chess();
  try { parser.loadPgn(game.pgn); }
  catch (error) { status(`Diese Partie konnte nicht gelesen werden: ${error.message}`); return; }
  moves = parser.history({ verbose: true }); scores = new Array(moves.length + 1).fill(null); currentPly = 0;
  const white = game.white?.username || "Weiß", black = game.black?.username || "Schwarz";
  els.header.replaceChildren();
  const names = document.createElement("span"); names.textContent = `${white} – ${black}`;
  const kind = document.createElement("span"); kind.textContent = game.time_class || "";
  els.header.append(names, kind);
  renderGames(); renderMoveList(); showPosition(0);
  if (!moves.length) { status("Diese Partie enthält keine Züge."); return; }
  analyzeGame(index);
}

function gameAt(ply) {
  const position = new Chess();
  for (let i = 0; i < ply; i++) position.move(moves[i]);
  return position;
}

function showPosition(ply) {
  currentPly = Math.max(0, Math.min(moves.length, ply));
  const position = gameAt(currentPly), board = position.board(), last = currentPly ? moves[currentPly - 1] : null;
  els.board.replaceChildren();
  board.forEach((rank, r) => rank.forEach((piece, c) => {
    const square = document.createElement("div");
    const name = `${"abcdefgh"[c]}${8-r}`;
    square.className = `square ${(r+c)%2 ? "dark" : "light"}`;
    if (last?.from === name) square.classList.add("last-from");
    if (last?.to === name) square.classList.add("last-to");
    if (piece) { square.classList.add(piece.color === "w" ? "white-piece" : "black-piece"); square.textContent = PIECES[piece.color + piece.type]; }
    els.board.append(square);
  }));
  els.counter.textContent = `${currentPly} / ${moves.length}`;
  const info = scores[currentPly];
  els.evaluation.textContent = info ? scoreText(info) : "—";
  els.detail.textContent = info ? (info.best ? `Bester Zug: ${info.best}` : `Stellung nach ${currentPly} Halbzügen`) : "Analyse läuft …";
  document.querySelectorAll(".move-san").forEach(button => button.classList.toggle("active", Number(button.dataset.ply) === currentPly));
}

function renderMoveList() {
  els.moves.replaceChildren();
  for (let i = 0; i < moves.length; i += 2) {
    const row = document.createElement("div"); row.className = "move-row";
    const number = document.createElement("span"); number.className = "move-number"; number.textContent = `${Math.floor(i/2)+1}.`; row.append(number);
    for (let j = i; j < Math.min(i+2, moves.length); j++) {
      const button = document.createElement("button"); button.type = "button"; button.className = "move-san";
      button.textContent = moves[j].san; button.dataset.ply = String(j+1); button.addEventListener("click", () => showPosition(j+1)); row.append(button);
    }
    const score = document.createElement("span"); score.className = "move-score"; score.dataset.ply = String(Math.min(i+2, moves.length)); row.append(score);
    els.moves.append(row);
  }
}

async function createEngine() {
  if (engine) return engineReady;
  status("Lade Stockfish-Schachengine …");
  const [jsResponse, wasmResponse] = await Promise.all([fetch(ENGINE_BASE + ENGINE_JS), fetch(ENGINE_BASE + ENGINE_WASM)]);
  if (!jsResponse.ok || !wasmResponse.ok) throw new Error("Stockfish-Dateien konnten vom CDN nicht geladen werden.");
  const [source, wasm] = await Promise.all([jsResponse.text(), wasmResponse.arrayBuffer()]);
  const wasmUrl = URL.createObjectURL(new Blob([wasm], { type: "application/wasm" }));
  const patchedSource = source.replaceAll(ENGINE_WASM, wasmUrl);
  const workerUrl = URL.createObjectURL(new Blob([patchedSource], { type: "text/javascript" }));
  engine = new Worker(workerUrl);
  engineReady = new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error("Stockfish reagiert nicht.")), 20000);
    engine.addEventListener("message", function onMessage(event) {
      const line = String(event.data);
      if (line === "uciok") { engine.postMessage("isready"); }
      if (line === "readyok") { clearTimeout(timeout); engine.removeEventListener("message", onMessage); resolve(); }
    });
  });
  engine.addEventListener("message", event => onEngineMessage(String(event.data)));
  engine.addEventListener("error", () => status("Stockfish konnte nicht gestartet werden. Prüfe die Internetverbindung oder verwende einen aktuellen Browser."));
  engine.postMessage("uci");
  await engineReady;
  return true;
}

function onEngineMessage(line) {
  if (line.startsWith("info ")) {
    const score = line.match(/\bscore (cp|mate) (-?\d+)/), pv = line.match(/\bpv (\S+)/);
    if (score) latestInfo = { kind: score[1], value: Number(score[2]), bestUci: pv?.[1] || null };
  }
  if (line.startsWith("bestmove ") && resolveBestMove) {
    const best = line.split(/\s+/)[1]; resolveBestMove({ ...(latestInfo || {kind:"cp",value:0}), bestUci: best === "(none)" ? null : best });
    resolveBestMove = null;
  }
}

function evaluate(fen) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { resolveBestMove = null; reject(new Error("Zeitüberschreitung bei der Engine.")); }, 45000);
    latestInfo = null;
    resolveBestMove = result => { clearTimeout(timer); resolve(result); };
    engine.postMessage(`position fen ${fen}`);
    engine.postMessage(`go depth ${moves.length > 100 ? 10 : 13}`);
  });
}

function decodeUci(position, uci) {
  if (!uci) return "";
  try {
    const from = uci.slice(0,2), to = uci.slice(2,4), promotion = uci[4];
    const move = position.move({ from, to, ...(promotion ? {promotion} : {}) });
    return move?.san || uci;
  } catch { return uci; }
}

function toWhiteScore(info, turn) {
  const sign = turn === "w" ? 1 : -1;
  return info.kind === "mate" ? { mate: info.value * sign } : { cp: info.value * sign };
}
function scoreText(score) {
  if (score.mate !== undefined) return score.mate === 0 ? "Matt" : `M${Math.abs(score.mate)}${score.mate > 0 ? " für Weiß" : " für Schwarz"}`;
  const pawns = score.cp / 100;
  return `${pawns > 0 ? "+" : ""}${pawns.toFixed(2)}`;
}
function cpEquivalent(score) { return score.mate !== undefined ? Math.sign(score.mate) * 10000 : score.cp; }

async function analyzeGame(gameIndex) {
  const run = ++running;
  try {
    await createEngine();
    if (run !== running || gameIndex !== selected) return;
    const position = new Chess();
    status("Analyse läuft lokal in deinem Browser …");
    for (let ply = 0; ply <= moves.length; ply++) {
      if (run !== running || gameIndex !== selected) return;
      const fen = position.fen(), turn = position.turn();
      const result = await evaluate(fen);
      const normalized = toWhiteScore(result, turn);
      scores[ply] = { score: normalized, best: decodeUci(position, result.bestUci) };
      if (ply < moves.length) position.move(moves[ply]);
      if (currentPly === ply) showPosition(currentPly);
      updateMoveScores();
      status(`Analyse läuft: Stellung ${ply+1} von ${moves.length+1} · Stockfish-Tiefe ${moves.length > 100 ? 10 : 13}`);
    }
    status("Analyse abgeschlossen. Die Bewertung ist eine Engine-Schätzung.");
  } catch (error) {
    if (run === running) status(`Analyse fehlgeschlagen: ${error.message}`);
  }
}

function updateMoveScores() {
  document.querySelectorAll(".move-score").forEach(node => {
    const ply = Number(node.dataset.ply), before = scores[ply-1]?.score, after = scores[ply]?.score;
    if (!before || !after) return;
    const mover = moves[ply-1]?.color;
    const loss = mover === "w" ? cpEquivalent(before)-cpEquivalent(after) : cpEquivalent(after)-cpEquivalent(before);
    const label = loss >= 300 ? "??" : loss >= 150 ? "?" : loss >= 75 ? "?!" : "";
    node.textContent = `${scoreText(after)} ${label}`;
    node.className = `move-score ${loss >= 300 ? "blunder" : loss >= 150 ? "mistake" : loss >= 75 ? "inaccuracy" : "good"}`;
  });
}

els.load.addEventListener("click", loadGames);
els.username.addEventListener("keydown", event => { if (event.key === "Enter") loadGames(); });
$("#firstMove").addEventListener("click", () => showPosition(0));
$("#prevMove").addEventListener("click", () => showPosition(currentPly-1));
$("#nextMove").addEventListener("click", () => showPosition(currentPly+1));
$("#lastMove").addEventListener("click", () => showPosition(moves.length));
showPosition(0);
