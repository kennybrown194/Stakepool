import { Chess } from "https://esm.sh/chess.js@1.4.0";

const game = new Chess();

const board = document.getElementById("board");
const status = document.getElementById("status");
const undoButton = document.getElementById("undo");
const restartButton = document.getElementById("restart");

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
      const element = document.createElement("div");

      element.className =
        "square " + ((rank + file) % 2 === 0 ? "light" : "dark");

      if (piece) {
        element.textContent = pieces[piece.color][piece.type];
        element.classList.add(
          piece.color === "w" ? "white-piece" : "black-piece"
        );
      }

      if (square === selectedSquare) {
        element.classList.add("selected");
      }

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
      promotion = prompt(
        "Promote to: Queen (q), Rook (r), Bishop (b), Knight (n)",
        "q"
      );
      promotion = (promotion || "q").toLowerCase();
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
  if (game.isCheckmate()) {
    status.textContent =
      "Checkmate! " + (game.turn() === "w" ? "Black" : "White") + " wins!";
  } else if (game.isStalemate()) {
    status.textContent = "Draw! Stalemate.";
  } else if (game.isDraw()) {
    status.textContent = "Game drawn!";
  } else {
    status.textContent =
      (game.turn() === "w" ? "White" : "Black") +
      " to move" + (game.isCheck() ? " — CHECK!" : "");
  }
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
