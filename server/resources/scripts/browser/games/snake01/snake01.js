import {
  GridPosition,
  RandomBeanGenerator,
  SnakeDirection,
  SnakeGame,
  SnakeGameConfiguration,
  SnakeGameInput,
  SnakePlayerDefinition,
  SnakeReplayEventType,
} from "../../../common/games/snake01/index.js";

const BOARD_SIZE = 9;
const IMAGE_ROOT = "/image/snake01";
const PLAYER_IMAGES = [1, 2];
const BEAN_IMAGES = [1, 2, 3];

class KeyboardGameInput extends SnakeGameInput {
  constructor(directions) {
    super();
    this.directions = directions;
  }

  getDirection(playerId, currentDirection) {
    return this.directions.get(playerId) ?? currentDirection;
  }
}

class Snake01Page {
  constructor() {
    this.board = document.querySelector("#game-board");
    this.status = document.querySelector("#game-status");
    this.startButton = document.querySelector("#start-game");
    this.pauseButton = document.querySelector("#pause-game");
    this.restartButton = document.querySelector("#restart-game");
    this.speedSelect = document.querySelector("#turn-speed");
    this.cells = new Map();
    this.beanImageByPosition = new Map();
    this.directions = new Map();
    this.timer = null;
    this.turnIntervalMs = Number(this.speedSelect.value);
    this.hasStarted = false;
    this.isRunning = false;

    this.createBoard();
    this.startButton.addEventListener("click", () => this.startGame());
    this.pauseButton.addEventListener("click", () => this.togglePause());
    this.restartButton.addEventListener("click", () => this.createGame());
    this.speedSelect.addEventListener("change", () => this.applySpeed());
    document.addEventListener("keydown", (event) => this.handleKeyDown(event));
    this.createGame();
  }

  createBoard() {
    this.board.style.gridTemplateColumns = `repeat(${BOARD_SIZE}, minmax(0, 1fr))`;
    for (let screenRow = 0; screenRow < BOARD_SIZE; screenRow += 1) {
      const y = BOARD_SIZE - screenRow - 1;
      for (let x = 0; x < BOARD_SIZE; x += 1) {
        const cell = document.createElement("div");
        const isWall = x === 0 || y === 0 || x === BOARD_SIZE - 1 || y === BOARD_SIZE - 1;
        cell.className = isWall ? "game-cell wall-cell" : "game-cell floor-cell";
        cell.setAttribute("role", "gridcell");
        cell.setAttribute("aria-label", isWall ? "墙" : `空地 ${x}, ${y}`);
        cell.style.backgroundImage = `url("${IMAGE_ROOT}/${isWall
          ? "wall1.png"
          : `floor${(x + y) % 2 + 1}.png`}")`;
        this.cells.set(`${x},${y}`, cell);
        this.board.append(cell);
      }
    }
  }

  createGame() {
    this.stopTimer();
    this.beanImageByPosition.clear();
    this.directions = new Map([
      ["player-1", SnakeDirection.right],
      ["player-2", SnakeDirection.left],
    ]);

    const configuration = new SnakeGameConfiguration();
    configuration.width = BOARD_SIZE;
    configuration.height = BOARD_SIZE;
    configuration.minimumBeansPerGeneration = 1;
    configuration.maximumBeansPerGeneration = 2;
    configuration.beanGenerationIntervalTurns = 8;
    configuration.players = [
      new SnakePlayerDefinition(
        "player-1",
        new GridPosition(2, 2),
        SnakeDirection.right,
      ),
      new SnakePlayerDefinition(
        "player-2",
        new GridPosition(6, 6),
        SnakeDirection.left,
      ),
    ];

    this.game = new SnakeGame(configuration, null, new RandomBeanGenerator());
    this.game.subscribe(SnakeReplayEventType.gameEnded, () => this.updateStatus());
    this.game.start();
    this.hasStarted = false;
    this.startButton.hidden = false;
    this.startButton.disabled = false;
    this.pauseButton.disabled = true;
    this.pauseButton.textContent = "暂停游戏";
    this.speedSelect.disabled = false;
    this.render();
    this.updateStatus();
  }

  startGame() {
    if (this.hasStarted || this.game.isGameOver) {
      return;
    }
    this.hasStarted = true;
    this.startButton.hidden = true;
    this.pauseButton.disabled = false;
    this.startTimer();
    this.updateStatus();
  }

  togglePause() {
    if (!this.hasStarted || this.game.isGameOver) {
      return;
    }
    if (this.isRunning) {
      this.stopTimer();
      this.pauseButton.textContent = "继续游戏";
    } else {
      this.startTimer();
      this.pauseButton.textContent = "暂停游戏";
    }
    this.updateStatus();
  }

  startTimer() {
    if (this.timer !== null || this.game.isGameOver) {
      return;
    }
    this.isRunning = true;
    this.timer = window.setInterval(() => this.advanceTurn(), this.turnIntervalMs);
  }

  applySpeed() {
    this.turnIntervalMs = Number(this.speedSelect.value);
    if (this.isRunning) {
      this.stopTimer();
      this.startTimer();
    }
  }

  stopTimer() {
    if (this.timer !== null) {
      window.clearInterval(this.timer);
      this.timer = null;
    }
    this.isRunning = false;
  }

  handleKeyDown(event) {
    if (event.target instanceof HTMLElement
      && event.target.closest("select, input, textarea, [contenteditable='true']")) {
      return;
    }

    const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
    const keyDirections = {
      w: ["player-1", SnakeDirection.up],
      d: ["player-1", SnakeDirection.right],
      s: ["player-1", SnakeDirection.down],
      a: ["player-1", SnakeDirection.left],
      ArrowUp: ["player-2", SnakeDirection.up],
      ArrowRight: ["player-2", SnakeDirection.right],
      ArrowDown: ["player-2", SnakeDirection.down],
      ArrowLeft: ["player-2", SnakeDirection.left],
    };
    const selection = keyDirections[key];
    if (!selection) {
      return;
    }

    event.preventDefault();
    this.directions.set(selection[0], selection[1]);
  }

  advanceTurn() {
    try {
      this.game.advanceTurn(new KeyboardGameInput(this.directions));
      this.render();
      if (this.game.isGameOver) {
        this.stopTimer();
        this.pauseButton.disabled = true;
        this.pauseButton.textContent = "游戏结束";
        this.speedSelect.disabled = true;
        const winner = this.game.players.find((player) => player.isWinner);
        window.alert(winner
          ? `玩家 ${winner.playerId.slice(-1)} 获胜！`
          : "本局平局：所有玩家均已淘汰。");
      }
      this.updateStatus();
    } catch (error) {
      this.stopTimer();
      this.pauseButton.disabled = true;
      this.speedSelect.disabled = true;
      this.status.textContent = `游戏发生错误：${error.message}`;
      console.error("Snake01 turn failed:", error);
    }
  }

  render() {
    const contents = new Map();
    const beanPositions = new Set();
    for (const bean of this.game.beans) {
      const key = bean.toKey();
      beanPositions.add(key);
      if (!this.beanImageByPosition.has(key)) {
        const imageNumber = BEAN_IMAGES[Math.floor(Math.random() * BEAN_IMAGES.length)];
        this.beanImageByPosition.set(key, imageNumber);
      }
      contents.set(key, {
        image: `bean${this.beanImageByPosition.get(key)}.png`,
        label: "豆子",
        className: "bean-sprite",
      });
    }
    for (const key of this.beanImageByPosition.keys()) {
      if (!beanPositions.has(key)) {
        this.beanImageByPosition.delete(key);
      }
    }

    for (const [playerIndex, player] of this.game.players.entries()) {
      if (!player.isAlive) {
        continue;
      }
      const imageNumber = PLAYER_IMAGES[playerIndex] ?? playerIndex + 1;
      for (const segment of player.segments) {
        const isHead = segment.equals(player.position);
        contents.set(segment.toKey(), {
          image: `snake_${isHead ? "head" : "body"}${imageNumber}.png`,
          label: `玩家 ${playerIndex + 1}${isHead ? "蛇头" : "蛇身"}`,
          className: isHead ? "snake-sprite snake-head" : "snake-sprite snake-body",
        });
      }
    }

    for (const [key, cell] of this.cells) {
      cell.replaceChildren();
      const item = contents.get(key);
      if (item) {
        const image = document.createElement("img");
        image.src = `${IMAGE_ROOT}/${item.image}`;
        image.alt = item.label;
        image.className = item.className;
        image.draggable = false;
        cell.append(image);
        cell.setAttribute("aria-label", item.label);
      } else if (cell.classList.contains("wall-cell")) {
        cell.setAttribute("aria-label", "墙");
      } else {
        const [x, y] = key.split(",");
        cell.setAttribute("aria-label", `空地 ${x}, ${y}`);
      }
    }

    document.querySelector("#turn-count").textContent = this.game.turnCount;
    document.querySelector("#beans-eaten").textContent = this.game.beansEaten;
    this.updatePlayerStats();
  }

  updatePlayerStats() {
    for (const [index, player] of this.game.players.entries()) {
      const number = index + 1;
      const state = player.isWinner ? "胜利" : player.isAlive ? "存活" : "已淘汰";
      document.querySelector(`#player-${number}-status`).textContent = state;
      document.querySelector(`#player-${number}-length`).textContent = player.length;
      document.querySelector(`#player-${number}-beans`).textContent = player.beansEaten;
      document.querySelector(`#player-${number}-turns`).textContent = player.survivalTurns;
      document.querySelector(`#player-${number}-eliminations`).textContent =
        player.eliminatedPlayers;
    }
  }

  updateStatus() {
    if (this.game.isGameOver) {
      const winner = this.game.players.find((player) => player.isWinner);
      this.status.textContent = winner
        ? `玩家 ${winner.playerId.slice(-1)} 获胜！点击“重新开始”再来一局。`
        : "本局平局：所有玩家均已淘汰。点击“重新开始”再来一局。";
    } else if (this.isRunning) {
      this.status.textContent = "游戏进行中：玩家 1 使用 WASD，玩家 2 使用方向键。";
    } else if (!this.hasStarted) {
      this.status.textContent = "准备就绪：玩家 1 使用 WASD，玩家 2 使用方向键。";
    } else {
      this.status.textContent = "游戏已暂停：点击“继续游戏”恢复。";
    }
  }
}

new Snake01Page();
