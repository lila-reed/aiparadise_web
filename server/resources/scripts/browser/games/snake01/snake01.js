import {
  GridPosition,
  RandomBeanGenerator,
  SnakeDirection,
  SnakeGame,
  SnakeGameConfiguration,
  SnakeGameInput,
  SnakeGameOutput,
  SnakePlayerDefinition,
  SnakeReplayEventType,
} from "../../../common/games/snake01/index.js";

const DEFAULT_BOARD_WIDTH = 9;
const DEFAULT_BOARD_HEIGHT = 9;
const MIN_BOARD_DIMENSION = 4;
const MAX_BOARD_DIMENSION = 40;
const MIN_BEAN_COUNT = 0;
const MAX_BEAN_COUNT = 100;
const MIN_BEAN_INTERVAL_TURNS = 0;
const MAX_BEAN_INTERVAL_TURNS = 1000;
const MIN_BEAN_LIMIT_TURNS = 10;
const MAX_BEAN_LIMIT_TURNS = 1000;
const SYMMETRIC_EDGE_THRESHOLD = 7;
const DEFAULT_INNER_OFFSET = 2;
const COMPACT_INNER_OFFSET = 1;
const IMAGE_ROOT = "/image/snake01";
const PLAYER_IMAGES = [1, 2];
const BEAN_IMAGES = [1, 2, 3];
const PLAYER_ONE_ID = "player-1";
const PLAYER_TWO_ID = "player-2";
const PLAYER_COUNT = 2;
const INITIAL_PLAYER_ONE_DIRECTION = SnakeDirection.right;
const INITIAL_PLAYER_TWO_DIRECTION = SnakeDirection.left;
const INITIAL_TURN_COUNT_TEXT = "0";
const INITIAL_BEANS_EATEN_TEXT = "0";
const INITIAL_PLAYER_STATUS_TEXT = "存活";
const INITIAL_PLAYER_LENGTH_TEXT = "1";
const INITIAL_PLAYER_COUNTER_TEXT = "0";

const WASD_KEY_MAP = Object.freeze({
  w: SnakeDirection.up,
  d: SnakeDirection.right,
  s: SnakeDirection.down,
  a: SnakeDirection.left,
});

const ARROW_KEY_MAP = Object.freeze({
  ArrowUp: SnakeDirection.up,
  ArrowRight: SnakeDirection.right,
  ArrowDown: SnakeDirection.down,
  ArrowLeft: SnakeDirection.left,
});

/**
 * 键盘输入控制器基类，负责维护单个玩家的当前方向并响应绑定按键。
 */
class KeyboardSnakeGameInput extends SnakeGameInput {
  keyDirections;
  direction;

  constructor(keyDirections, initialDirection) {
    super();
    this.keyDirections = keyDirections;
    this.direction = initialDirection;
  }

  /**
   * 重置控制器保存的当前方向。
   * @param {number} direction 目标移动方向。
   * @returns {void}
   */
  setDirection(direction) {
    this.direction = direction;
  }

  /**
   * 处理键盘按键事件，若命中本控制器映射则更新方向并返回 true。
   * @param {string} key 按键名称。
   * @returns {boolean} 是否命中并处理了该按键。
   */
  handleKey(key) {
    const nextDirection = this.keyDirections[key];
    if (nextDirection === undefined) {
      return false;
    }
    this.direction = nextDirection;
    return true;
  }

  /**
   * 返回当前回合为所属玩家选择的移动方向。
   * @param {string} _playerId 玩家标识。
   * @param {number} currentDirection 玩家当前移动方向。
   * @returns {number} 移动方向。
   */
  getDirection(_playerId, currentDirection) {
    return this.direction ?? currentDirection;
  }
}

/**
 * 使用 WASD 按键操控的玩家输入控制器。
 */
class WasdSnakeGameInput extends KeyboardSnakeGameInput {
  constructor(initialDirection) {
    super(WASD_KEY_MAP, initialDirection);
  }

  handleKey(key) {
    const normalizedKey = key.length === 1 ? key.toLowerCase() : key;
    return super.handleKey(normalizedKey);
  }
}

/**
 * 使用方向键操控的玩家输入控制器。
 */
class ArrowKeySnakeGameInput extends KeyboardSnakeGameInput {
  constructor(initialDirection) {
    super(ARROW_KEY_MAP, initialDirection);
  }
}

/**
 * Snake01 浏览器对局页面控制器：管理左侧配置面板、输入控制器、输出渲染与回合调度。
 */
class Snake01Page {
  board;
  status;
  startButton;
  pauseButton;
  restartButton;
  speedSelect;
  widthInput;
  heightInput;
  minBeansInput;
  maxBeansInput;
  beanIntervalInput;
  beanLimitInput;
  turnCountElement;
  beansEatenElement;
  playerStatusElements;
  playerLengthElements;
  playerBeansElements;
  playerTurnsElements;
  playerEliminationsElements;
  settingsInputs;
  cells;
  beanImageByPosition;
  player1Input;
  player2Input;
  inputControllers;
  game;
  output;
  timer;
  turnIntervalMs;
  boardWidth;
  boardHeight;
  hasStarted;
  isRunning;

  constructor() {
    this.board = document.querySelector("#game-board");
    this.status = document.querySelector("#game-status");
    this.startButton = document.querySelector("#start-game");
    this.pauseButton = document.querySelector("#pause-game");
    this.restartButton = document.querySelector("#restart-game");
    this.speedSelect = document.querySelector("#turn-speed");
    this.widthInput = document.querySelector("#config-width");
    this.heightInput = document.querySelector("#config-height");
    this.minBeansInput = document.querySelector("#config-min-beans");
    this.maxBeansInput = document.querySelector("#config-max-beans");
    this.beanIntervalInput = document.querySelector("#config-bean-interval");
    this.beanLimitInput = document.querySelector("#config-bean-limit");
    this.turnCountElement = document.querySelector("#turn-count");
    this.beansEatenElement = document.querySelector("#beans-eaten");
    this.playerStatusElements = [];
    this.playerLengthElements = [];
    this.playerBeansElements = [];
    this.playerTurnsElements = [];
    this.playerEliminationsElements = [];
    for (let number = 1; number <= PLAYER_COUNT; number += 1) {
      this.playerStatusElements.push(document.querySelector(`#player-${number}-status`));
      this.playerLengthElements.push(document.querySelector(`#player-${number}-length`));
      this.playerBeansElements.push(document.querySelector(`#player-${number}-beans`));
      this.playerTurnsElements.push(document.querySelector(`#player-${number}-turns`));
      this.playerEliminationsElements.push(document.querySelector(`#player-${number}-eliminations`));
    }
    this.settingsInputs = [
      this.widthInput,
      this.heightInput,
      this.minBeansInput,
      this.maxBeansInput,
      this.beanIntervalInput,
      this.beanLimitInput,
    ];
    this.cells = new Map();
    this.beanImageByPosition = new Map();
    this.player1Input = new WasdSnakeGameInput(INITIAL_PLAYER_ONE_DIRECTION);
    this.player2Input = new ArrowKeySnakeGameInput(INITIAL_PLAYER_TWO_DIRECTION);
    this.inputControllers = [this.player1Input, this.player2Input];
    this.game = null;
    this.output = null;
    this.timer = null;
    this.turnIntervalMs = Number(this.speedSelect.value);
    this.boardWidth = DEFAULT_BOARD_WIDTH;
    this.boardHeight = DEFAULT_BOARD_HEIGHT;
    this.hasStarted = false;
    this.isRunning = false;

    this.startButton.addEventListener("click", () => this.startGame());
    this.pauseButton.addEventListener("click", () => this.togglePause());
    this.restartButton.addEventListener("click", () => this.resetToSetup());
    this.speedSelect.addEventListener("change", () => this.applySpeed());
    this.widthInput.addEventListener("input", () => this.previewBoardDimensions());
    this.heightInput.addEventListener("input", () => this.previewBoardDimensions());
    document.addEventListener("keydown", (event) => this.handleKeyDown(event));

    this.resetToSetup();
  }

  createBoard(width, height) {
    this.boardWidth = width;
    this.boardHeight = height;
    this.cells.clear();
    this.board.replaceChildren();
    this.board.style.gridTemplateColumns = `repeat(${width}, minmax(0, 1fr))`;
    this.board.style.gridTemplateRows = `repeat(${height}, minmax(0, 1fr))`;
    this.board.style.aspectRatio = `${width} / ${height}`;
    this.board.setAttribute("aria-label", `${width} 乘 ${height} 贪吃蛇棋盘`);

    for (let screenRow = 0; screenRow < height; screenRow += 1) {
      const y = height - screenRow - 1;
      for (let x = 0; x < width; x += 1) {
        const cell = document.createElement("div");
        const isWall = x === 0 || y === 0 || x === width - 1 || y === height - 1;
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

  previewBoardDimensions() {
    if (this.hasStarted) {
      return;
    }
    const width = this.parseIntegerInput(this.widthInput);
    const height = this.parseIntegerInput(this.heightInput);
    if (width === null
      || height === null
      || width < MIN_BOARD_DIMENSION
      || width > MAX_BOARD_DIMENSION
      || height < MIN_BOARD_DIMENSION
      || height > MAX_BOARD_DIMENSION) {
      return;
    }
    this.createBoard(width, height);
  }

  parseIntegerInput(inputElement) {
    const rawValue = inputElement.value.trim();
    if (!/^-?\d+$/.test(rawValue)) {
      return null;
    }
    const parsed = Number.parseInt(rawValue, 10);
    return Number.isSafeInteger(parsed) ? parsed : null;
  }

  buildConfigurationFromSettings() {
    const width = this.parseIntegerInput(this.widthInput);
    if (width === null || width < MIN_BOARD_DIMENSION || width > MAX_BOARD_DIMENSION) {
      throw new RangeError(`地图宽度必须是 ${MIN_BOARD_DIMENSION} 到 ${MAX_BOARD_DIMENSION} 之间的整数。`);
    }

    const height = this.parseIntegerInput(this.heightInput);
    if (height === null || height < MIN_BOARD_DIMENSION || height > MAX_BOARD_DIMENSION) {
      throw new RangeError(`地图高度必须是 ${MIN_BOARD_DIMENSION} 到 ${MAX_BOARD_DIMENSION} 之间的整数。`);
    }

    const minimumBeans = this.parseIntegerInput(this.minBeansInput);
    if (minimumBeans === null || minimumBeans < MIN_BEAN_COUNT || minimumBeans > MAX_BEAN_COUNT) {
      throw new RangeError(`最少生成豆子数必须是 ${MIN_BEAN_COUNT} 到 ${MAX_BEAN_COUNT} 之间的整数。`);
    }

    const maximumBeans = this.parseIntegerInput(this.maxBeansInput);
    if (maximumBeans === null || maximumBeans < minimumBeans || maximumBeans > MAX_BEAN_COUNT) {
      throw new RangeError(`最多生成豆子数必须是 ${minimumBeans} 到 ${MAX_BEAN_COUNT} 之间的整数。`);
    }

    const beanInterval = this.parseIntegerInput(this.beanIntervalInput);
    if (beanInterval === null || beanInterval < MIN_BEAN_INTERVAL_TURNS || beanInterval > MAX_BEAN_INTERVAL_TURNS) {
      throw new RangeError(
        `豆子生成间隔必须是 ${MIN_BEAN_INTERVAL_TURNS} 到 ${MAX_BEAN_INTERVAL_TURNS} 之间的整数。`,
      );
    }
    
    const beanLimit = this.parseIntegerInput(this.beanLimitInput);
    if (beanLimit === null || beanLimit < MIN_BEAN_LIMIT_TURNS || beanLimit > MAX_BEAN_LIMIT_TURNS) {
      throw new RangeError(
        `最大豆子数量必须是 ${MIN_BEAN_LIMIT_TURNS} 到 ${MAX_BEAN_LIMIT_TURNS} 之间的整数。`,
      );
    }

    const playerOneOffsetX = width >= SYMMETRIC_EDGE_THRESHOLD
      ? DEFAULT_INNER_OFFSET
      : COMPACT_INNER_OFFSET;
    const playerOneOffsetY = height >= SYMMETRIC_EDGE_THRESHOLD
      ? DEFAULT_INNER_OFFSET
      : COMPACT_INNER_OFFSET;

    const configuration = new SnakeGameConfiguration();
    configuration.width = width;
    configuration.height = height;
    configuration.minimumBeansPerGeneration = minimumBeans;
    configuration.maximumBeansPerGeneration = maximumBeans;
    configuration.beanGenerationIntervalTurns = beanInterval;
    configuration.beanGenerationMaxLimit = beanLimit;
    configuration.players = [
      new SnakePlayerDefinition(
        PLAYER_ONE_ID,
        new GridPosition(playerOneOffsetX, playerOneOffsetY),
        INITIAL_PLAYER_ONE_DIRECTION,
      ),
      new SnakePlayerDefinition(
        PLAYER_TWO_ID,
        new GridPosition(width - 1 - playerOneOffsetX, height - 1 - playerOneOffsetY),
        INITIAL_PLAYER_TWO_DIRECTION,
      ),
    ];
    return configuration;
  }

  setSettingsDisabled(disabled) {
    for (const input of this.settingsInputs) {
      input.disabled = disabled;
    }
  }

  resetStatsDisplay() {
    this.turnCountElement.textContent = INITIAL_TURN_COUNT_TEXT;
    this.beansEatenElement.textContent = INITIAL_BEANS_EATEN_TEXT;
    for (let index = 0; index < PLAYER_COUNT; index += 1) {
      this.playerStatusElements[index].textContent = INITIAL_PLAYER_STATUS_TEXT;
      this.playerLengthElements[index].textContent = INITIAL_PLAYER_LENGTH_TEXT;
      this.playerBeansElements[index].textContent = INITIAL_PLAYER_COUNTER_TEXT;
      this.playerTurnsElements[index].textContent = INITIAL_PLAYER_COUNTER_TEXT;
      this.playerEliminationsElements[index].textContent = INITIAL_PLAYER_COUNTER_TEXT;
    }
  }

  resetToSetup() {
    this.stopTimer();
    if (this.game !== null && this.output !== null) {
      this.game.unregisterOutput(this.output);
    }
    this.game = null;
    this.output = null;
    this.hasStarted = false;
    this.beanImageByPosition.clear();
    this.player1Input.setDirection(INITIAL_PLAYER_ONE_DIRECTION);
    this.player2Input.setDirection(INITIAL_PLAYER_TWO_DIRECTION);

    const previewWidth = this.parseIntegerInput(this.widthInput);
    const previewHeight = this.parseIntegerInput(this.heightInput);
    const boardWidth = previewWidth !== null
      && previewWidth >= MIN_BOARD_DIMENSION
      && previewWidth <= MAX_BOARD_DIMENSION
      ? previewWidth
      : DEFAULT_BOARD_WIDTH;
    const boardHeight = previewHeight !== null
      && previewHeight >= MIN_BOARD_DIMENSION
      && previewHeight <= MAX_BOARD_DIMENSION
      ? previewHeight
      : DEFAULT_BOARD_HEIGHT;
    this.createBoard(boardWidth, boardHeight);

    this.setSettingsDisabled(false);
    this.startButton.hidden = false;
    this.startButton.disabled = false;
    this.pauseButton.disabled = true;
    this.pauseButton.textContent = "暂停游戏";
    this.speedSelect.disabled = false;
    this.resetStatsDisplay();
    this.updateStatus();
  }

  createGame(configuration) {
    this.stopTimer();
    if (this.game !== null && this.output !== null) {
      this.game.unregisterOutput(this.output);
    }
    this.beanImageByPosition.clear();
    this.player1Input.setDirection(INITIAL_PLAYER_ONE_DIRECTION);
    this.player2Input.setDirection(INITIAL_PLAYER_TWO_DIRECTION);

    this.createBoard(configuration.width, configuration.height);
    this.game = new SnakeGame(configuration, null, new RandomBeanGenerator());
    this.output = new SnakeGameOutput();
    this.game.registerInput(PLAYER_ONE_ID, this.player1Input);
    this.game.registerInput(PLAYER_TWO_ID, this.player2Input);
    this.game.registerOutput(this.output);
    this.output.subscribe(SnakeReplayEventType.gameEnded, () => this.updateStatus());
    this.game.start();
    this.render();
  }

  startGame() {
    if (this.hasStarted) {
      return;
    }

    let configuration;
    try {
      configuration = this.buildConfigurationFromSettings();
      this.createGame(configuration);
    } catch (error) {
      this.status.textContent = `配置无效：${error.message}`;
      return;
    }

    this.hasStarted = true;
    this.setSettingsDisabled(true);
    this.startButton.hidden = true;
    this.pauseButton.disabled = false;
    this.pauseButton.textContent = "暂停游戏";
    this.speedSelect.disabled = false;
    this.startTimer();
    this.updateStatus();
  }

  togglePause() {
    if (!this.hasStarted || this.output === null || this.output.isGameOver) {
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
    if (this.timer !== null || this.output === null || this.output.isGameOver) {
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

    for (const controller of this.inputControllers) {
      if (controller.handleKey(event.key)) {
        event.preventDefault();
        break;
      }
    }
  }

  advanceTurn() {
    if (this.game === null || this.output === null) {
      return;
    }
    try {
      this.game.advanceTurn();
      this.render();
      if (this.output.isGameOver) {
        this.stopTimer();
        this.pauseButton.disabled = true;
        this.pauseButton.textContent = "游戏结束";
        this.speedSelect.disabled = true;
        const winner = this.output.players.find((player) => player.isWinner);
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
    if (this.output === null) {
      return;
    }

    const contents = new Map();
    const beanPositions = new Set();
    for (const bean of this.output.beans) {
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

    for (const [playerIndex, player] of this.output.players.entries()) {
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

    this.turnCountElement.textContent = String(this.output.turnCount);
    this.beansEatenElement.textContent = String(this.output.beansEaten);
    this.updatePlayerStats();
  }

  updatePlayerStats() {
    if (this.output === null) {
      return;
    }
    for (const [index, player] of this.output.players.entries()) {
      const state = player.isWinner ? "胜利" : player.isAlive ? "存活" : "已淘汰";
      this.playerStatusElements[index].textContent = state;
      this.playerLengthElements[index].textContent = String(player.length);
      this.playerBeansElements[index].textContent = String(player.beansEaten);
      this.playerTurnsElements[index].textContent = String(player.survivalTurns);
      this.playerEliminationsElements[index].textContent = String(player.eliminatedPlayers);
    }
  }

  updateStatus() {
    if (this.output !== null && this.output.isGameOver) {
      const winner = this.output.players.find((player) => player.isWinner);
      this.status.textContent = winner
        ? `玩家 ${winner.playerId.slice(-1)} 获胜！点击“重新开始”调整设置或再来一局。`
        : "本局平局：所有玩家均已淘汰。点击“重新开始”调整设置或再来一局。";
    } else if (this.isRunning) {
      this.status.textContent = "游戏进行中：玩家 1 使用 WASD，玩家 2 使用方向键。";
    } else if (!this.hasStarted) {
      this.status.textContent = "准备就绪：可在左侧设置地图与豆子参数，点击“开始游戏”创建对局。";
    } else {
      this.status.textContent = "游戏已暂停：点击“继续游戏”恢复。";
    }
  }
}

new Snake01Page();
