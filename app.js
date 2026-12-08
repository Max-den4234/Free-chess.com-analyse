import { Chess } from "https://cdn.jsdelivr.net/npm/chess.js@1.4.0/dist/esm/chess.js";

const ENGINE_BASE = "https://cdn.jsdelivr.net/npm/stockfish@16.0.0/bin/";
const ENGINE_JS = "stockfish-16.0-lite-single.js";
const ENGINE_WASM = "stockfish-16.0-lite-single.wasm";
const API_BASE = "https://api.chess.com/pub";
const $ = selector => document.querySelector(selector);
const els = {
  username: $("#username"), load: $("#loadButton"), months: $("#monthCount"), status: $("#status"),
  games: $("#gameList"), header: $("#gameHeader"), board: $("#board"), counter: $("#moveCounter"),
  evaluation: $("#evaluation"), detail: $("#evalDetail"), moves: $("#moveList"), whiteName: $("#whiteName"), blackName: $("#blackName")
};
const PIECES = { wp:"♙", wn:"♘", wb:"♗", wr:"♖", wq:"♕", wk:"♔", bp:"♟", bn:"♞", bb:"♝", br:"♜", bq:"♛", bk:"♚" };
let games = [], moves = [], scores = [], currentPly = 0, selected = 0, engine = null, engineReady = null, running = 0;
let resolveBestMove = null, latestInfo = null;

function status(text, type = "") { els.status.textContent = text; els.status.dataset.type = type; }
function getErrorMessage(error) {
  if (error instanceof TypeError) return "Chess.com konnte nicht erreicht werden. Prüfe deine Internetverbindung oder öffne die Website über GitHub Pages (nicht als lokale Datei). Wenn das Problem bleibt, ist die öffentliche API gerade nicht browserseitig erreichbar.";
  return error?.message || "Unbekannter Fehler.";
}

async function getJson(url) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15000);
  try {
    const response = await fetch(url, { headers: { Accept: "application/json" }, signal: controller.signal, mode: "cors" });
    if (response.status === 404) throw new Error("Chess.com-Benutzername nicht gefunden. Bitte prüfe die genaue Schreibweise.");
    if (response.status === 429) throw new Error("Chess.com begrenzt gerade die Anfragen. Bitte warte kurz und versuche es erneut.");
    if (!response.ok) throw new Error(`Chess.com antwortet mit HTTP ${response.status}.`);
    return await response.json();
  } catch (error) {
    if (error.name === "AbortError") throw new Error("Zeitüberschreitung beim Laden von Chess.com. Bitte versuche es erneut.");
    throw error;
  } finally { clearTimeout(timeout); }
}

async function loadGames() {
  const username = els.username.value.trim().replace(/^@/, "");
  if (!username) { status("Bitte gib zuerst deinen Chess.com-Benutzernamen ein.", "error"); els.username.focus(); return; }
  if (!/^[a-zA-Z0-9_-]{2,25}$/.test(username)) {
    status("Der Benutzername darf nur Buchstaben, Zahlen, _ und - enthalten (2–25 Zeichen).", "error");
    els.username.focus(); return;
  }
  els.load.disabled = true;
  els.games.innerHTML = '<p class="empty">Partien werden geladen …</p>';
  status(`Suche öffentliche Partien für ${username} …`, "loading");
  try {
    const archiveData = await getJson(`${API_BASE}/player/${encodeURIComponent(username)}/games/archives`);
    const urls = (archiveData.archives || []).slice(-Number(els.months.value)).reverse();
    if (!urls.length) { games = []; renderGames(); status("Für diesen Account wurden keine öffentlichen Partien gefunden.", "error"); return; }
    const archives = await Promise.all(urls.map(url => getJson(url).catch(error => ({ games: [], error }))));
    games = archives.flatMap(archive => archive.games || []).filter(game => game.pgn).sort((a,b) => (b.end_time || 0) - (a.end_time || 0));
    if (!games.length) {
      els.games.innerHTML = '<p class="empty">Keine Partien in diesem Zeitraum gefunden.</p>';
      status("Keine öffentlichen Partien in diesem Zeitraum. Wähle mehr Monate oder kontrolliere, ob dein Profil/Spiel öffentlich ist.", "error"); return;
    }
    selected = 0; renderGames(); status(`${games.length} Partien für ${username} geladen.`, "success"); selectGame(0);
  } catch (error) {
    games = []; els.games.innerHTML = '<p class="empty">Partien konnten nicht geladen werden.</p>';
    status(getErrorMessage(error), "error");
  } finally { els.load.disabled = false; }
}

function renderGames() {
  els.games.replaceChildren();
  games.forEach((game, index) => {
    const button = document.createElement("button"); button.type = "button";
    button.className = `game-item${index === selected ? " active" : ""}`;
    const title = document.createElement("strong"); title.textContent = `${game.white?.username || "Weiß"} – ${game.black?.username || "Schwarz"}`;
    const meta = document.createElement("span"); meta.className = "game-meta";
    const date = game.end_time ? new Date(game.end_time * 1000).toLocaleDateString("de-DE") : "";
    meta.textContent = `${game.time_class || "Partie"} · ${date} · ${game.white?.result || game.black?.result || ""}`;
    button.append(title, meta); button.addEventListener("click", () => selectGame(index)); els.games.append(button);
  });
}

function selectGame(index) {
  selected = index; const game = games[index]; if (!game) return;
  const parser = new Chess();
  try { parser.loadPgn(game.pgn); }
  catch (error) { status(`Partie konnte nicht gelesen werden: ${error.message}`, "error"); return; }
  moves = parser.history({ verbose: true }); scores = new Array(moves.length + 1).fill(null); currentPly = 0;
  els.whiteName.textContent = game.white?.username || "Weiß";
  els.blackName.textContent = game.black?.username || "Schwarz";
  els.header.textContent = `${game.time_class || "Schachpartie"} · ${game.rules || "chess"} · ${game.end_time ? new Date(game.end_time * 1000).toLocaleString("de-DE") : ""}`;
  renderGames(); renderMoveList(); showPosition(0);
  if (!moves.length) { status("Diese Partie enthält keine Züge.", "error"); return; }
  analyzeGame(index);
}

function gameAt(ply) { const position = new Chess(); for (let i=0; i<ply; i++) position.move(moves[i]); return position; }
function showPosition(ply) {
  currentPly = Math.max(0, Math.min(moves.length, ply));
  const position = gameAt(currentPly), last = currentPly ? moves[currentPly-1] : null;
  els.board.replaceChildren();
  position.board().forEach((rank,r) => rank.forEach((piece,c) => {
    const square = document.createElement("div"), name = `${"abcdefgh"[c]}${8-r}`;
    square.className = `square ${(r+c)%2 ? "dark" : "light"}`;
    const coord = document.createElement("span"); coord.className = `coordinate ${((r+c)%2) ? "on-dark" : "on-light"}`;
    if (c === 0) { coord.classList.add("rank-label"); coord.textContent = String(8-r); square.append(coord); }
    if (r === 7) { const file = document.createElement("span"); file.className = `coordinate file-label ${((r+c)%2) ? "on-dark" : "on-light"}`; file.textContent = "abcdefgh"[c]; square.append(file); }
    if (last?.from === name) square.classList.add("last-from"); if (last?.to === name) square.classList.add("last-to");
    if (piece) { const glyph = document.createElement("span"); glyph.className = `piece ${piece.color === "w" ? "white-piece" : "black-piece"}`; glyph.textContent = PIECES[piece.color+piece.type]; square.append(glyph); }
    els.board.append(square);
  }));
  els.counter.textContent = `${currentPly} / ${moves.length}`;
  const info = scores[currentPly]; els.evaluation.textContent = info ? scoreText(info.score) : "—";
  els.detail.textContent = info ? (info.best ? `Bester Zug: ${info.best}` : `Stellung nach ${currentPly} Halbzügen`) : "Analyse wird berechnet …";
  document.querySelectorAll(".move-san").forEach(button => button.classList.toggle("active", Number(button.dataset.ply) === currentPly));
}

function renderMoveList() {
  els.moves.replaceChildren();
  for (let i=0; i<moves.length; i+=2) {
    const row = document.createElement("div"); row.className = "move-row";
    const number = document.createElement("span"); number.className = "move-number"; number.textContent = `${Math.floor(i/2)+1}.`; row.append(number);
    for (let j=i; j<Math.min(i+2,moves.length); j++) { const button=document.createElement("button"); button.type="button"; button.className="move-san"; button.textContent=moves[j].san; button.dataset.ply=String(j+1); button.addEventListener("click",()=>showPosition(j+1)); row.append(button); }
    const score=document.createElement("span"); score.className="move-score"; score.dataset.ply=String(Math.min(i+2,moves.length)); row.append(score); els.moves.append(row);
  }
}

async function createEngine() {
  if (engine) return engineReady;
  status("Lade Stockfish-Schachengine …", "loading");
  const [jsResponse, wasmResponse] = await Promise.all([fetch(ENGINE_BASE+ENGINE_JS),fetch(ENGINE_BASE+ENGINE_WASM)]);
  if (!jsResponse.ok || !wasmResponse.ok) throw new Error("Stockfish konnte nicht geladen werden. Bitte aktualisiere die Seite und versuche es erneut.");
  const [source,wasm]=await Promise.all([jsResponse.text(),wasmResponse.arrayBuffer()]);
  const wasmUrl=URL.createObjectURL(new Blob([wasm],{type:"application/wasm"}));
  const workerUrl=URL.createObjectURL(new Blob([source.replaceAll(ENGINE_WASM,wasmUrl)],{type:"text/javascript"}));
  engine=new Worker(workerUrl);
  engineReady=new Promise((resolve,reject)=>{
    const timeout=setTimeout(()=>reject(new Error("Stockfish reagiert nicht.")),20000);
    engine.addEventListener("message",function ready(event){const line=String(event.data);if(line==="uciok")engine.postMessage("isready");if(line==="readyok"){clearTimeout(timeout);engine.removeEventListener("message",ready);resolve();}});
  });
  engine.addEventListener("message",event=>onEngineMessage(String(event.data)));
  engine.postMessage("uci"); await engineReady; return true;
}
function onEngineMessage(line) {
  if (line.startsWith("info ")) { const score=line.match(/\bscore (cp|mate) (-?\d+)/),pv=line.match(/\bpv (\S+)/);if(score)latestInfo={kind:score[1],value:Number(score[2]),bestUci:pv?.[1]||null}; }
  if (line.startsWith("bestmove ")&&resolveBestMove) { const best=line.split(/\s+/)[1];resolveBestMove({...latestInfo||{kind:"cp",value:0},bestUci:best==="(none)"?null:best});resolveBestMove=null; }
}
function evaluate(fen) { return new Promise((resolve,reject)=>{const timer=setTimeout(()=>{resolveBestMove=null;reject(new Error("Zeitüberschreitung bei der Engine."));},45000);latestInfo=null;resolveBestMove=result=>{clearTimeout(timer);resolve(result);};engine.postMessage(`position fen ${fen}`);engine.postMessage(`go depth ${moves.length>100?10:13}`);}); }
function decodeUci(position,uci) { if(!uci)return "";try{const move=position.move({from:uci.slice(0,2),to:uci.slice(2,4),...(uci[4]?{promotion:uci[4]}:{})});return move?.san||uci;}catch{return uci;} }
function normalizeScore(info,turn) { const sign=turn==="w"?1:-1;return info.kind==="mate"?{mate:info.value*sign}:{cp:info.value*sign}; }
function scoreText(score) { if(score.mate!==undefined)return score.mate===0?"Matt":`M${Math.abs(score.mate)}${score.mate>0?" für Weiß":" für Schwarz"}`;const pawns=score.cp/100;return `${pawns>0?"+":""}${pawns.toFixed(2)}`; }
function cpEquivalent(score) { return score.mate!==undefined?Math.sign(score.mate)*10000:score.cp; }
async function analyzeGame(gameIndex) {
  const run=++running;
  try { await createEngine();if(run!==running||gameIndex!==selected)return;const position=new Chess();status("Analyse läuft lokal in deinem Browser …","loading");
    for(let ply=0;ply<=moves.length;ply++){if(run!==running||gameIndex!==selected)return;const result=await evaluate(position.fen()),turn=position.turn();scores[ply]={score:normalizeScore(result,turn),best:decodeUci(position,result.bestUci)};if(ply<moves.length)position.move(moves[ply]);if(currentPly===ply)showPosition(ply);updateMoveScores();status(`Analyse: Stellung ${ply+1} von ${moves.length+1}`,"loading");}
    status("Analyse abgeschlossen. Die Bewertungen sind Engine-Schätzungen.","success");
  }catch(error){if(run===running)status(`Analyse fehlgeschlagen: ${getErrorMessage(error)}`,"error");}
}
function updateMoveScores() {
  document.querySelectorAll(".move-score").forEach(node=>{const ply=Number(node.dataset.ply),before=scores[ply-1]?.score,after=scores[ply]?.score;if(!before||!after)return;const loss=moves[ply-1]?.color==="w"?cpEquivalent(before)-cpEquivalent(after):cpEquivalent(after)-cpEquivalent(before);const label=loss>=300?"??":loss>=150?"?":loss>=75?"?!":"";node.textContent=`${scoreText(after)} ${label}`;node.className=`move-score ${loss>=300?"blunder":loss>=150?"mistake":loss>=75?"inaccuracy":"good"}`;});
}
els.load.addEventListener("click",loadGames);
els.username.addEventListener("keydown",event=>{if(event.key==="Enter")loadGames();});
$("#firstMove").addEventListener("click",()=>showPosition(0));$("#prevMove").addEventListener("click",()=>showPosition(currentPly-1));$("#nextMove").addEventListener("click",()=>showPosition(currentPly+1));$("#lastMove").addEventListener("click",()=>showPosition(moves.length));
showPosition(0);
