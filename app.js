// Simple browser-only Chess.com game analyzer
const { Chess } = window.Chess ? window.Chess : {};

const STOCKFISH_URL = "https://cdn.jsdelivr.net/npm/stockfish@16.0.0/src/stockfish.js";

const els = {
  username: document.querySelector("#username"),
  loadButton: document.querySelector("#loadButton"),
  monthCount: document.querySelector("#monthCount"),
  status: document.querySelector("#status"),
  gameList: document.querySelector("#gameList"),
  gameHeader: document.querySelector("#gameHeader"),
  board: document.querySelector("#board"),
  moveCounter: document.querySelector("#moveCounter"),
  evaluation: document.querySelector("#evaluation"),
  evalDetail: document.querySelector("#evalDetail"),
  moveList: document.querySelector("#moveList")
};

let games = [];
let currentGame = null;
let currentPly = 0;
let replay = null;
let replayMoves = [];
let analysis = [];
let stockfish = null;
let engineReady = false;
let analysisRun = 0;

const unicodePieces = {
  wp: "♙", wn: "♘", wb: "♗", wr: "♖", wq: "♕", wk: "♔",
  bp: "♟", bn: "♞", bb: "♝", br: "♜", bq: "♛", bk: "♚"
};

function setStatus(text) { els.status.textContent = text; }

async function fetchArchives(username, monthCount) {
  const encoded = encodeURIComponent(username);
  const response = await fetch(`https://api.chess.com/pub/player/${encoded}/games/archives`);
  if (!response.ok) throw new Error(response.status === 404 ? "Spieler nicht gefunden" : `Chess.com antwortete mit HTTP ${response.status}`);
  const data = await response.json();
  return (data.archives || []).slice(-monthCount);
}

async function loadGames() {
  const username = els.username.value.trim();
  if (!username) return setStatus("Bitte einen Benutzernamen eingeben.");

  els.loadButton.disabled = true;
  setStatus("Lade Partien von Chess.com …");
  els.gameList.innerHTML = '<p class="empty">Laden …</p>';

  try {
    const archives = await fetchArchives(username, Number(els.monthCount.value));
    let loaded = [];
    for (const url of archives.reverse()) {
      const response = await fetch(url);
      if (!response.ok) continue;
      const data = await response.json();
      loaded.push(...(data.games || []));
    }
    loaded.sort((a, b) => (b.end_time || 0) - (a.end_time || 0));

    games = loaded.filter(game => game.pgn);
    renderGameList();
    if (!games.length) {
      els.gameList.innerHTML = '<p class="empty">Keine Partien gefunden</p>';
      setStatus("Keine analysierbaren Partien gefunden.");
    } else {
      setStatus(`${games.length} Partien geladen. Wähle eine Partie aus.`);
      selectGame(0);
    }
  } catch (error) {
    setStatus(`Fehler: ${error.message}`);
    els.gameList.innerHTML = '<p class="empty">Laden fehlgeschlagen</p>';
  } finally {
    els.loadButton.disabled = false;
  }
}

function renderGameList() {
  els.gameList.innerHTML = "";
  games.forEach((game, index) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "game-item";
    const date = game.end_time ? new Date(game.end_time * 1000).toLocaleDateString("de-DE") : "";
    button.innerHTML = `<strong>${escapeHtml(game.white?.username || "Weiß")} – ${escapeHtml(game.black?.username || "Schwarz")}</strong>
      <span class="game-meta">${escapeHtml(game.time_class || "")} · ${escapeHtml(game.rules || "chess")} · ${date}</span>`;
    button.addEventListener("click", () => selectGame(index));
    els.gameList.appendChild(button);
  });
}

function selectGame(index) {
  currentGame = games[index];
  document.querySelectorAll(".game-item").forEach((item, i) => item.classList.toggle("active", i === index));

  replay = new Chess();
  try {
    replay.loadPgn(currentGame.pgn);
  } catch (error) {
    setStatus(`PGN konnte nicht geladen werden: ${error.message}`);
    return;
  }
  replayMoves = replay.history({ verbose: true });
  replay = new Chess();
  currentPly = 0;
  analysis = new Array(replayMoves.length).fill(null);

  const white = currentGame.white?.username || "Weiß";
  const black = currentGame.black?.username || "Schwarz";
  els.gameHeader.innerHTML = `<span>${escapeHtml(white)} – ${escapeHtml(black)}</span><span>${escapeHtml(currentGame.time_class || "")}</span>`;
  renderMoveList();
  goToPly(0);
  setStatus("Bereite Engine vor …");
  startAnalysis();
}

function escapeHtml(value) {
  return String(value).replace(/[&<>'"]/g, char => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", "'":"&#39;", '"':"&quot;" }[char]));
}

function boardPosition() {
  const chess = new Chess();
  if (replayMoves.length) {
    const temp = new Chess();
    for (let i = 0; i < currentPly; i++) temp.move(replayMoves[i].san);
    return temp.board();
  }
  return chess.board();
}

function renderBoard() {
  const temp = new Chess();
  for (let i = 0; i < currentPly; i++) temp.move(replayMoves[i].san);

  const move = currentPly ? replayMoves[currentPly - 1] : null;
  els.board.innerHTML = "";
  temp.board().forEach((row, rowIndex) => {
    row.forEach((piece, colIndex) => {
      const squareName = `${"abcdefgh"[colIndex]}${8 - rowIndex}`;
      const square = document.createElement("div");
      square.className = `square ${(rowIndex + colIndex) % 2 ? "dark" : "light"}`;
      if (move && (squareName === move.from || squareName === move.to)) square.className += squareName === move.from ? " last-from" : " last-to";
      if (piece) {
        square.className += piece.color === "w" ? " white-piece" : " black-piece";
        square.textContent = unicodePieces[piece.color + piece.type];
      }
      els.board.appendChild(square);
    });
  });
  els.moveCounter.textContent = `${currentPly} / ${replayMoves.length}`;

  const info = analysis[currentPly];
  if (info) {
    els.evaluation.textContent = formatScore(info.score);
    els.evalDetail.textContent = info.best ? `Bester Zug: ${info.best}` : "";
  }
}

function goToPly(ply) {
  currentPly = Math.max(0, Math.min(ply, replayMoves.length));
  replay = new Chess();
  for (let i = 0; i < currentPly; i++) replay.move(replayMoves[i].san);
  renderBoard();
  document.querySelectorAll(".move-san").forEach((button, i) => button.classList.toggle("active", i + 1 === currentPly));
}

function renderMoveList() {
  els.moveList.innerHTML = "";
  for (let i = 0; i < replayMoves.length; i += 2) {
    const row = document.createElement("div");
    row.className = "move-row";
    row.innerHTML = `<div class="move-number">${i / 2 + 1}.</div>`;

    [replayMoves[i], replayMoves[i + 1]].forEach((move, side) => {
      if (!move) return;
      const ply = i + side;
      const button = document.createElement("button");
      button.type = "button";
      button.className = "move-san";
      button.textContent = move.san;
      button.addEventListener("click", () => goToPly(ply + 1));
      row.appendChild(button);

      const score = document.createElement("div");
      score.className = "move-score";
      score.dataset.ply = String(ply + 1);
      row.appendChild(score);
    });
    els.moveList.appendChild(row);
  }
}

async function ensureStockfish() {
  if (stockfish) return;
  setStatus("Lade Stockfish Engine …");
  const response = await fetch(STOCKFISH_URL);
  if (!response.ok) throw new Error("Stockfish konnte nicht geladen werden");
  const source = await response.text();
  const blobUrl = URL.createObjectURL(new Blob([source], { type: "application/javascript" }));
  stockfish = new Worker(blobUrl);
  stockfish.onmessage = event => handleEngineMessage(String(event.data));
  stockfish.postMessage("uci");
  stockfish.postMessage("isready");
}

let pendingResolve = null;
let lastInfo = null;
function handleEngineMessage(line) {
  if (line.startsWith("info")) {
    const depthMatch = line.match(/\bdepth (\d+)/);
    const pvMatch = line.match(/\b(?:pv) (.+)$/);
    const cpMatch = line.match(/\bscore cp (-?\d+)/);
    const mateMatch = line.match(/\bscore mate (-?\d+)/);
    let score = null;
    if (mateMatch) score = { mate: Number(mateMatch[1]) };
    else if (cpMatch) score = { cp: Number(cpMatch[1]) };
    if (depthMatch && score) lastInfo = { depth: Number(depthMatch[1]), score, pv: pvMatch ? pvMatch[1].split(" ")[0] : null };
  }
  if (line === "readyok") engineReady = true;
  if (line.startsWith("bestmove") && pendingResolve) {
    const best = line.split(" ")[1] || null;
    pendingResolve({ best: best || lastInfo?.pv, score: lastInfo?.score || { cp: 0 } });
    pendingResolve = null;
  }
}

function analyzeFen(fen, depth = 12) {
  return new Promise(resolve => {
    lastInfo = null;
    pendingResolve = resolve;
    stockfish.postMessage("stop");
    stockfish.postMessage("position fen " + fen);
    stockfish.postMessage(`go depth ${depth}`);
  });
}

async function startAnalysis() {
  if (!replayMoves.length) return;
  const run = ++analysisRun;
  try {
    await ensureStockfish();
    await waitForReady();
    setStatus("Analysiere mit Stockfish …");

    const positions = [];
    const temp = new Chess();
    positions.push({ fen: temp.fen(), turn: temp.turn() });
    for (const move of replayMoves) {
      temp.move(move.san);
      positions.push({ fen: temp.fen(), turn: temp.turn() });
    }

    for (let ply = 0; ply <= replayMoves.length; ply++) {
      if (run !== analysisRun) return;
      const result = await analyzeFen(positions[ply].fen, replayMoves.length > 60 ? 10 : 12);
      analysis[ply] = { ...result, turn: positions[ply].turn };
      renderBoard();
      updateMoveLabels();
      setStatus(`Analysiert: ${ply} von ${replayMoves.length} Zügen`);
    }
    setStatus("Analyse abgeschlossen.");
  } catch (error) {
    setStatus(`Engine-Fehler: ${error.message}`);
  }
}

function waitForReady() {
  return new Promise(resolve => {
    const timer = setInterval(() => {
      if (engineReady) { clearInterval(timer); resolve(); }
    }, 25);
  });
}

function scoreToWhite(info) {
  if (!info) return null;
  if (info.score.mate !== undefined) return info.score.mate > 0 ? (info.turn === "w" ? 10000 : 10000) : -10000;
  const cp = info.score.cp;
  return info.turn === "w" ? cp : -cp;
}

function formatScore(info) {
  if (!info) return "—";
  if (info.score.mate !== undefined) return info.score.mate === 0 ? "0" : `M${Math.abs(info.score.mate)}`;
  const whiteCp = info.turn === "w" ? info.score.cp : -info.score.cp;
  const pawns = whiteCp / 100;
  return (pawns >= 0 ? "+" : "") + pawns.toFixed(2);
}

function updateMoveLabels() {
  document.querySelectorAll(".move-score").forEach(node => {
    const ply = Number(node.dataset.ply);
    if (!analysis[ply]) return;
    const whiteBefore = scoreToWhite(analysis[ply - 1]);
    const whiteAfter = scoreToWhite(analysis[ply]);
    if (whiteBefore === null || whiteAfter === null) {
      node.textContent = formatScore(analysis[ply]);
      return;
    }
    const mover = replayMoves[ply - 1].color;
    const loss = mover === "w" ? whiteBefore - whiteAfter : whiteAfter - whiteBefore;
    let label = ""; let css = "good";
    if (loss >= 300) { label = "!!"; css = "blunder"; }
    else if (loss >= 150) { label = "?!"; css = "mistake"; }
    else if (loss >= 75) { label = "!?"; css = "inaccuracy"; }
    node.innerHTML = `<span class="${css}">${formatScore(analysis[ply])}</span><span class="move-label ${css}">${label}</span>`;
  });
}

els.loadButton.addEventListener("click", loadGames);
els.username.addEventListener("keydown", event => { if (event.key === "Enter") loadGames(); });
document.querySelector("#firstMove").addEventListener("click", () => goToPly(0));
document.querySelector("#prevMove").addEventListener("click", () => goToPly(currentPly - 1));
document.querySelector("#nextMove").addEventListener("click", () => goToPly(currentPly + 1));
document.querySelector("#lastMove").addEvent("click", () => goToPly(replayMoves.length));
