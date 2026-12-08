import { Chess } from "https://cdn.jsdelivr.net/npm/chess.js@1.4.0/dist/esm/chess.js";

const API = "https://api.chess.com/pub";
const ENGINE = "https://cdn.jsdelivr.net/npm/stockfish@16.0.0/bin/";
const ENGINE_JS = "stockfish-16.0-lite-single.js";
const ENGINE_WASM = "stockfish-16.0-lite-single.wasm";
const $ = selector => document.querySelector(selector);
const els = {
  username: $("#username"), load: $("#loadButton"), refresh: $("#refreshButton"), months: $("#monthCount"),
  status: $("#status"), games: $("#gameList"), gameCount: $("#gameCount"), header: $("#gameHeader"),
  board: $("#board"), counter: $("#moveCounter"), evaluation: $("#evaluation"), detail: $("#evalDetail"),
  meter: $("#evalMeterFill"), moves: $("#moveList"), white: $("#whiteName"), black: $("#blackName"), coach: $("#coachText")
};
const PIECES = { wp:"♙", wn:"♘", wb:"♗", wr:"♖", wq:"♕", wk:"♔", bp:"♟", bn:"♞", bb:"♝", br:"♜", bq:"♛", bk:"♚" };
const GRADE = {
  brilliant: { icon:"‼", name:"Brillant", css:"brilliant" },
  great: { icon:"❕", name:"Großartig", css:"great" },
  best: { icon:"★", name:"Bester Zug", css:"best" },
  excellent: { icon:"👍", name:"Exzellent", css:"excellent" },
  good: { icon:"✓", name:"Gut", css:"good" },
  book: { icon:"📖", name:"Buchzug", css:"book" },
  inaccuracy: { icon:"?!", name:"Ungenauigkeit", css:"inaccuracy" },
  mistake: { icon:"?", name:"Fehler", css:"mistake" },
  miss: { icon:"✕", name:"Verpasste Gewinnchance", css:"miss" },
  blunder: { icon:"??", name:"Patzer", css:"blunder" }
};
let games = [], moves = [], scores = [], grades = [], ply = 0, selected = 0;
let engine = null, engineReady = null, analysisRun = 0, pending = null, latest = null, autoTimer = null;

function setStatus(text, type = "") { els.status.textContent = text; els.status.dataset.type = type; }
async function fetchJson(url) {
  const response = await fetch(url, { headers: { Accept: "application/json" } });
  if (response.status === 404) throw new Error("Chess.com-Benutzername nicht gefunden.");
  if (response.status === 429) throw new Error("Chess.com begrenzt gerade Anfragen. Bitte kurz warten.");
  if (!response.ok) throw new Error(`Chess.com antwortet mit HTTP ${response.status}.`);
  return response.json();
}

async function loadGames(showLoading = true) {
  const username = els.username.value.trim().replace(/^@/, "");
  if (!username) { setStatus("Bitte einen Chess.com-Benutzernamen eingeben.", "error"); return; }
  if (!/^[A-Za-z0-9_-]{2,25}$/.test(username)) { setStatus("Ungültiger Benutzername.", "error"); return; }
  els.load.disabled = true;
  if (showLoading) { els.games.innerHTML = '<p class="empty">Lade aktuelle Partien …</p>'; setStatus(`Aktualisiere Partien für ${username} …`, "loading"); }
  try {
    const data = await fetchJson(`${API}/player/${encodeURIComponent(username)}/games/archives`);
    const urls = (data.archives || []).slice(-Number(els.months.value)).reverse();
    const archives = await Promise.all(urls.map(url => fetchJson(url).catch(() => ({ games: [] }))));
    const previousUrl = games[selected]?.url;
    games = archives.flatMap(archive => archive.games || []).filter(game => game.pgn).sort((a,b) => (b.end_time || 0) - (a.end_time || 0));
    els.gameCount.textContent = `${games.length} gefunden`;
    if (!games.length) { els.games.innerHTML = '<p class="empty">Keine öffentlichen Partien gefunden.</p>'; setStatus("Keine Partien im ausgewählten Zeitraum gefunden.", "error"); return; }
    selected = Math.max(0, games.findIndex(game => game.url === previousUrl));
    renderGames();
    if (showLoading || !moves.length) selectGame(selected);
    setStatus(`${games.length} Partien geladen.`, "success");
  } catch (error) {
    setStatus(error instanceof TypeError ? "Chess.com konnte nicht erreicht werden. Prüfe deine Internetverbindung." : error.message, "error");
  } finally { els.load.disabled = false; }
}

function renderGames() {
  els.games.replaceChildren();
  games.forEach((game, index) => {
    const button = document.createElement("button"); button.type = "button";
    button.className = `game-item${index === selected ? " active" : ""}`;
    const title = document.createElement("strong"); title.textContent = `${game.white?.username || "Weiß"} – ${game.black?.username || "Schwarz"}`;
    const meta = document.createElement("span"); meta.className = "game-meta";
    meta.textContent = `${game.time_class || "Partie"} · ${game.end_time ? new Date(game.end_time * 1000).toLocaleDateString("de-DE") : ""} · ${game.time_control || ""}`;
    button.append(title, meta); button.addEventListener("click", () => selectGame(index)); els.games.append(button);
  });
}

function selectGame(index) {
  selected = index; const game = games[index]; if (!game) return;
  const parser = new Chess();
  try { parser.loadPgn(game.pgn); } catch (error) { setStatus(`Partie konnte nicht gelesen werden: ${error.message}`, "error"); return; }
  moves = parser.history({ verbose: true }); scores = new Array(moves.length + 1).fill(null); grades = new Array(moves.length).fill(null); ply = 0;
  els.white.textContent = game.white?.username || "Weiß"; els.black.textContent = game.black?.username || "Schwarz";
  els.header.textContent = `${game.time_class || "Partie"} · ${game.rules || "Schach"} · ${game.end_time ? new Date(game.end_time * 1000).toLocaleString("de-DE") : ""}`;
  renderGames(); renderMoves(); showPosition(0);
  if (moves.length) analyzeGame(index); else setStatus("Diese Partie hat keine Züge.", "error");
}

function positionAt(count) { const chess = new Chess(); for (let i = 0; i < count; i++) chess.move(moves[i]); return chess; }
function showPosition(count) {
  ply = Math.max(0, Math.min(moves.length, count));
  const chess = positionAt(ply), last = ply ? moves[ply - 1] : null;
  els.board.replaceChildren();
  chess.board().forEach((rank, row) => rank.forEach((piece, col) => {
    const square = document.createElement("div"), name = `${"abcdefgh"[col]}${8-row}`;
    square.className = `square ${(row+col)%2 ? "dark" : "light"}`;
    if (last?.from === name || last?.to === name) square.classList.add("last-from", ...(last?.to === name ? ["last-to"] : []));
    if (col === 0) { const rankLabel = document.createElement("span"); rankLabel.className = `coordinate rank-label ${((row+col)%2) ? "on-dark" : "on-light"}`; rankLabel.textContent = String(8-row); square.append(rankLabel); }
    if (row === 7) { const fileLabel = document.createElement("span"); fileLabel.className = `coordinate file-label ${((row+col)%2) ? "on-dark" : "on-light"}`; fileLabel.textContent = "abcdefgh"[col]; square.append(fileLabel); }
    if (piece) { const glyph = document.createElement("span"); glyph.className = `piece ${piece.color === "w" ? "white-piece" : "black-piece"}`; glyph.textContent = PIECES[piece.color+piece.type]; square.append(glyph); }
    els.board.append(square);
  }));
  els.counter.textContent = `${ply} / ${moves.length}`;
  const info = scores[ply]; els.evaluation.textContent = info ? scoreText(info.score) : "—";
  els.detail.textContent = info?.best ? `Bester Zug: ${info.best}` : (moves.length ? "Analyse läuft …" : "Warte auf eine Partie");
  if (info) updateMeter(info.score);
  document.querySelectorAll(".move-san").forEach(button => button.classList.toggle("active", Number(button.dataset.ply) === ply));
}
function updateMeter(score) { const cp = score.mate !== undefined ? Math.sign(score.mate)*1000 : score.cp; els.meter.style.width = `${Math.max(4, Math.min(96, 50 + cp/24))}%`; }

function renderMoves() {
  els.moves.replaceChildren();
  for (let i = 0; i < moves.length; i += 2) {
    const row = document.createElement("div"); row.className = "move-row";
    const number = document.createElement("span"); number.className = "move-number"; number.textContent = `${Math.floor(i/2)+1}.`; row.append(number);
    for (let j = i; j < Math.min(i+2, moves.length); j++) {
      const cell = document.createElement("div"); cell.className = "move-cell";
      const button = document.createElement("button"); button.type = "button"; button.className = "move-san"; button.dataset.ply = String(j+1); button.textContent = moves[j].san; button.addEventListener("click", () => showPosition(j+1)); cell.append(button);
      if (grades[j]) cell.append(makeGradeBadge(grades[j]));
      row.append(cell);
    }
    els.moves.append(row);
  }
}
function makeGradeBadge(grade) { const badge = document.createElement("span"); badge.className = `grade-icon ${grade.css}`; badge.textContent = grade.icon; badge.title = `${grade.name} · Stockfish-Schätzung`; badge.setAttribute("aria-label", badge.title); return badge; }

async function createEngine() {
  if (engine) return engineReady;
  setStatus("Lade Stockfish …", "loading");
  const [jsResponse, wasmResponse] = await Promise.all([fetch(ENGINE+ENGINE_JS), fetch(ENGINE+ENGINE_WASM)]);
  if (!jsResponse.ok || !wasmResponse.ok) throw new Error("Stockfish konnte nicht geladen werden.");
  const [source, wasm] = await Promise.all([jsResponse.text(), wasmResponse.arrayBuffer()]);
  const wasmUrl = URL.createObjectURL(new Blob([wasm], {type:"application/wasm"}));
  const workerUrl = URL.createObjectURL(new Blob([source.replaceAll(ENGINE_WASM, wasmUrl)], {type:"text/javascript"}));
  engine = new Worker(workerUrl);
  engineReady = new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error("Stockfish antwortet nicht.")), 20000);
    engine.addEventListener("message", function ready(event) { const line = String(event.data); if (line === "uciok") engine.postMessage("isready"); if (line === "readyok") { clearTimeout(timeout); engine.removeEventListener("message", ready); resolve(); } });
  });
  engine.addEventListener("message", event => onEngineMessage(String(event.data)));
  engine.postMessage("uci"); await engineReady;
}
function onEngineMessage(line) {
  if (line.startsWith("info ")) { const score=line.match(/\bscore (cp|mate) (-?\d+)/), pv=line.match(/\bpv (\S+)/); if (score) latest={kind:score[1], value:Number(score[2]), uci:pv?.[1]||null}; }
  if (line.startsWith("bestmove ") && pending) { const uci=line.split(/\s+/)[1]; pending({...latest||{kind:"cp",value:0},uci:uci==="(none)"?null:uci}); pending=null; }
}
function evaluate(fen) { return new Promise((resolve,reject) => { const timer=setTimeout(()=>{pending=null;reject(new Error("Stockfish-Zeitüberschreitung."));},30000); latest=null; pending=result=>{clearTimeout(timer);resolve(result);}; engine.postMessage(`position fen ${fen}`); engine.postMessage(`go depth ${moves.length>100?9:11}`); }); }
function sanFromUci(chess, uci) { if (!uci) return ""; try { return chess.move({from:uci.slice(0,2),to:uci.slice(2,4),...(uci[4]?{promotion:uci[4]}:{})})?.san || uci; } catch { return uci; } }
function normalizeScore(result, turn) { const sign=turn==="w"?1:-1; return result.kind==="mate"?{mate:result.value*sign}:{cp:result.value*sign}; }
function scoreText(score) { if(score.mate!==undefined)return score.mate===0?"Matt":`M${Math.abs(score.mate)}`;const pawns=score.cp/100;return `${pawns>0?"+":""}${pawns.toFixed(2)}`; }
function cpEquivalent(score) { return score.mate!==undefined?Math.sign(score.mate)*10000:score.cp; }
function moverScore(whiteScore,color) { return color==="w"?cpEquivalent(whiteScore):-cpEquivalent(whiteScore); }
function material(position,color) { const values={p:1,n:3,b:3,r:5,q:9,k:0};return position.board().flat().reduce((sum,piece)=>sum+(piece?.color===color?values[piece.type]:0),0); }
function classifyMove(index) {
  const before=scores[index]?.score, after=scores[index+1]?.score, move=moves[index];
  if(!before||!after||!move)return null;
  const beforeMover=moverScore(before,move.color), afterMover=moverScore(after,move.color), loss=beforeMover-afterMover;
  const beforePosition=positionAt(index), afterPosition=positionAt(index+1);
  const materialSwing=(material(beforePosition,move.color)-material(afterPosition,move.color))-(material(beforePosition,move.color==="w"?"b":"w")-material(afterPosition,move.color==="w"?"b":"w"));
  // These are transparent heuristics from engine score changes, not Chess.com proprietary labels.
  if(loss>=350) {
    if(beforeMover>=300 && afterMover<100) return GRADE.miss;
    return GRADE.blunder;
  }
  if(loss>=180)return GRADE.mistake;
  if(loss>=80)return GRADE.inaccuracy;
  if(materialSwing>=2 && afterMover>=20 && loss<=35)return GRADE.brilliant;
  if(beforeMover<=-250 && afterMover>=100 && loss<=-300)return GRADE.great;
  if(loss<=18)return GRADE.best;
  if(loss<=40)return GRADE.excellent;
  return GRADE.good;
}
async function analyzeGame(gameIndex) {
  const run=++analysisRun;
  try {
    await createEngine(); if(run!==analysisRun||gameIndex!==selected)return;
    const position=new Chess(); setStatus("Stockfish analysiert die Züge …","loading");
    for(let n=0;n<=moves.length;n++) {
      if(run!==analysisRun||gameIndex!==selected)return;
      const result=await evaluate(position.fen()), turn=position.turn();
      scores[n]={score:normalizeScore(result,turn),best:sanFromUci(position,result.uci)};
      if(n<moves.length)position.move(moves[n]);
      for(let j=0;j<n;j++)if(!grades[j])grades[j]=classifyMove(j);
      if(ply===n)showPosition(ply);
      renderMoveGrades();
      setStatus(`Stockfish-Analyse: ${n+1}/${moves.length+1} Stellungen`,"loading");
    }
    setStatus("Stockfish-Analyse abgeschlossen. Zug-Symbole sind Engine-Schätzungen.","success");
  } catch(error) { if(run===analysisRun)setStatus(`Analyse fehlgeschlagen: ${error.message}`,"error"); }
}
function renderMoveGrades() {
  document.querySelectorAll(".move-cell").forEach(cell=>{cell.querySelector(".grade-icon")?.remove();const button=cell.querySelector(".move-san");const index=Number(button?.dataset.ply)-1;const grade=grades[index];if(grade)cell.append(makeGradeBadge(grade));});
}
function goTo(count){showPosition(count)}
els.load.addEventListener("click",()=>loadGames());els.refresh.addEventListener("click",()=>loadGames());
els.username.addEventListener("keydown",event=>{if(event.key==="Enter")loadGames()});
$("#firstMove").addEventListener("click",()=>goTo(0));$("#prevMove").addEventListener("click",()=>goTo(ply-1));$("#nextMove").addEventListener("click",()=>goTo(ply+1));$("#lastMove").addEventListener("click",()=>goTo(moves.length));
document.addEventListener("keydown",event=>{if(event.target instanceof HTMLInputElement||event.target instanceof HTMLSelectElement||event.altKey||event.ctrlKey||event.metaKey)return;if(event.key==="ArrowLeft"){event.preventDefault();goTo(ply-1)}else if(event.key==="ArrowRight"){event.preventDefault();goTo(ply+1)}});
if(els.username){autoTimer=setInterval(()=>{if(els.username.value.trim()&&!els.load.disabled)loadGames(false)},60000)}
showPosition(0);
