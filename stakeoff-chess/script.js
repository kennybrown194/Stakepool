import { Chess } from "https://esm.sh/chess.js@1.4.0";

const game = new Chess();
const board = document.getElementById("board");
const status = document.getElementById("status");
const undoButton = document.getElementById("undo");
const restartButton = document.getElementById("restart");
const historyList = document.getElementById("move-history");
const turnHeading = document.getElementById("turn-heading");
const turnDescription = document.getElementById("turn-description");
const files = "abcdefgh";

const pieces = {
  w: { k: "♔", q: "♕", r: "♖", b: "♗", n: "♘", p: "♙" },
  b: { k: "♚", q: "♛", r: "♜", b: "♝", n: "♞", p: "♟" }
};

let selectedSquare = null;
let possibleMoves = [];

function renderBoard() {
  board.innerHTML = "";

  for (let rank = 8; rank >= 1; rank--) {
    for (let file = 0; file < 8; file++) {
      const square = files[file] + rank;
      const piece = game.get(square);
      const element = document.createElement("button");
      element.type = "button";
      element.className = "square " + ((rank + file) % 2 === 0 ? "light" : "dark");
      element.setAttribute("role", "gridcell");
      element.setAttribute("aria-label", `${square}${piece ? ", " + (piece.color === "w" ? "white " : "black ") + piece.type : ", empty"}`);

      if (piece) {
        element.textContent = pieces[piece.color][piece.type];
        element.classList.add(piece.color === "w" ? "white-piece" : "black-piece");
      }

      if (square === selectedSquare) element.classList.add("selected");

      const move = possibleMoves.find(m => m.to === square);
      if (move) {
        element.classList.add("possible");
        if (piece) element.classList.add("capture");
      }

      element.addEventListener("click", () => handleSquareClick(square));
      board.appendChild(element);
    }
  }

  updateStatus();
  updateHistory();
}

function handleSquareClick(square) {
  if (game.isGameOver()) return;
  const piece = game.get(square);

  if (selectedSquare) {
    const move = possibleMoves.find(m => m.to === square);
    if (move) {
      makeMove(selectedSquare, square);
      return;
    }
    if (piece && piece.color === game.turn()) {
      selectPiece(square);
      return;
    }
    selectedSquare = null;
    possibleMoves = [];
    renderBoard();
    return;
  }

  if (piece && piece.color === game.turn()) selectPiece(square);
}

function selectPiece(square) {
  selectedSquare = square;
  possibleMoves = game.moves({ square, verbose: true });
  renderBoard();
}

function makeMove(from, to) {
  try {
    const movingPiece = game.get(from);
    let promotion;

    if (movingPiece.type === "p" && (to.endsWith("8") || to.endsWith("1"))) {
      const choice = prompt("Promote to: Queen (q), Rook (r), Bishop (b), Knight (n)", "q");
      promotion = (choice || "q").toLowerCase();
      if (!["q", "r", "b", "n"].includes(promotion)) promotion = "q";
    }

    game.move({ from, to, promotion });
    selectedSquare = null;
    possibleMoves = [];
    renderBoard();
  } catch (error) {
    console.error("Invalid move:", error);
  }
}

function updateStatus() {
  const turnName = game.turn() === "w" ? "White" : "Black";

  if (game.isCheckmate()) {
    const winner = game.turn() === "w" ? "Black" : "White";
    status.textContent = `Checkmate — ${winner} wins!`;
    turnHeading.textContent = `${winner} wins`;
    turnDescription.textContent = "The opposing king has no legal escape. Start a new game to play again.";
  } else if (game.isStalemate()) {
    status.textContent = "Draw — stalemate.";
    turnHeading.textContent = "Game drawn";
    turnDescription.textContent = "The player to move has no legal moves, but their king is not in check.";
  } else if (game.isDraw()) {
    status.textContent = "Game drawn.";
    turnHeading.textContent = "Game drawn";
    turnDescription.textContent = "The game has ended in a draw.";
  } else {
    status.textContent = `${turnName} to move${game.isCheck() ? " — CHECK!" : ""}`;
    turnHeading.textContent = `${turnName}'s turn`;
    turnDescription.textContent = game.isCheck()
      ? "Your king is in check. You must escape the attack, block it or capture the attacking piece."
      : "Choose a piece and make a legal move. Look for ways to develop your pieces and protect your king.";
  }
}

function updateHistory() {
  const history = game.history();
  historyList.innerHTML = "";

  if (!history.length) {
    const item = document.createElement("li");
    item.className = "empty-history";
    item.textContent = "Your moves will appear here.";
    historyList.appendChild(item);
    return;
  }

  for (let i = 0; i < history.length; i += 2) {
    const item = document.createElement("li");
    const moveNumber = Math.floor(i / 2) + 1;
    item.textContent = `${moveNumber}. ${history[i]}${history[i + 1] ? "   " + history[i + 1] : ""}`;
    historyList.appendChild(item);
  }

  historyList.scrollTop = historyList.scrollHeight;
}

undoButton.addEventListener("click", () => {
  game.undo();
  selectedSquare = null;
  possibleMoves = [];
  renderBoard();
});

restartButton.addEventListener("click", () => {
  game.reset();
  selectedSquare = null;
  possibleMoves = [];
  renderBoard();
});

renderBoard();
