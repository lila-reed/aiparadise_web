import {
  GridPosition,
  NativeJsonSerializer,
  RandomBeanGenerator,
  SnakeDirection,
  SnakeGame,
  SnakeGameBotContainer,
  SnakeGameBotExample,
  SnakeGameConfiguration,
  SnakeGameInput,
  SnakeGameOutput,
  SnakeEliminationReason,
  SnakePlayerDefinition,
  SnakeReplayDataset,
  SnakeReplayEventType,
} from "../../../common/games/snake01/index.js";
import { lookupReplayNicknames } from "../../auth/session.js";
import { MAX_REPLAY_PLAYERS, SNAKE01_MATCH } from "../../../common/agent_lab_protocol.js";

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
const MAX_HEALTH_VALUE = 2147483647;
const DEFAULT_MAXIMUM_HEALTH = 100;
const MIN_PLAYER_COUNT = 1;
const MAX_PLAYER_COUNT = MAX_REPLAY_PLAYERS;
const IMAGE_ROOT = "/image/snake01";
const PLAYER_IMAGES = [1, 2, 3, 4, 5, 6, 7, 8, 9];
const BEAN_IMAGES = [1, 2, 3];
const PLAYER_TYPE_BOT = "bot";
const PLAYER_TYPE_LOCAL_ONE = "local-player-1";
const PLAYER_TYPE_LOCAL_TWO = "local-player-2";
const PLAYER_ID_PREFIX = "player-";
const PLAYER_LABEL_SELECTOR = ".player-label";
const REPLAY_BUTTON_TEXT = Object.freeze({ pause: "暂停回放", resume: "继续回放", end: "回放结束" });
const REPLAY_FINISHED_STATUS = "对局回放已完成。点击“重新开始”退出回放。";
const REPLAY_NOT_STARTED = "录像中的对局尚未开始。";
const PLAYER_TYPE_OPTIONS = [
  [PLAYER_TYPE_BOT, "机器人"],
  [PLAYER_TYPE_LOCAL_ONE, "本机玩家 1"],
  [PLAYER_TYPE_LOCAL_TWO, "本机玩家 2"],
];
const ELIMINATION_REASON_LABELS = Object.freeze({
  [SnakeEliminationReason.wallCollision]: "撞墙",
  [SnakeEliminationReason.bodyCollision]: "撞到蛇身",
  [SnakeEliminationReason.headCollision]: "头部碰撞",
  [SnakeEliminationReason.healthDepleted]: "生命值耗尽",
  [SnakeEliminationReason.unknown]: "原因不明",
});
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
  exportButton;
  replayButton;
  replayFileInput;
  exportDialog;
  exportTextArea;
  speedSelect;
  widthInput;
  heightInput;
  minBeansInput;
  maxBeansInput;
  beanIntervalInput;
  beanLimitInput;
  maximumHealthInput;
  beanHealthRestoreInput;
  healthCostPerTurnInput;
  playerCountSelect;
  playerTypeFields;
  playerCardList;
  playerCardTemplate;
  importantEventLog;
  turnCountElement;
  beansEatenElement;
  playerStatusElements;
  playerLengthElements;
  playerHealthElements;
  playerBeansElements;
  playerTurnsElements;
  playerEliminationsElements;
  settingsInputs;
  cells;
  beanImageByPosition;
  player1Input;
  player2Input;
  inputControllers;
  playerTypeSelects;
  botRegistrations;
  game;
  output;
  timer;
  turnIntervalMs;
  boardWidth;
  boardHeight;
  hasStarted;
  isRunning;
  isReplayMode;
  localUser;
  playerDisplayNames;

  constructor(localUser) {
    this.localUser = localUser;
    this.playerDisplayNames = new Map();
    this.board = document.querySelector("#game-board");
    this.status = document.querySelector("#game-status");
    this.startButton = document.querySelector("#start-game");
    this.pauseButton = document.querySelector("#pause-game");
    this.restartButton = document.querySelector("#restart-game");
    this.exportButton = document.querySelector("#export-game");
    this.replayButton = document.querySelector("#replay-game");
    this.replayFileInput = document.querySelector("#replay-file");
    this.exportDialog = document.querySelector("#replay-export-dialog");
    this.exportTextArea = document.querySelector("#replay-export-json");
    this.speedSelect = document.querySelector("#turn-speed");
    this.widthInput = document.querySelector("#config-width");
    this.heightInput = document.querySelector("#config-height");
    this.minBeansInput = document.querySelector("#config-min-beans");
    this.maxBeansInput = document.querySelector("#config-max-beans");
    this.beanIntervalInput = document.querySelector("#config-bean-interval");
    this.beanLimitInput = document.querySelector("#config-bean-limit");
    this.maximumHealthInput = document.querySelector("#config-maximum-health");
    this.beanHealthRestoreInput = document.querySelector("#config-bean-health-restore");
    this.healthCostPerTurnInput = document.querySelector("#config-health-cost-per-turn");
    this.playerCountSelect = document.querySelector("#config-player-count");
    this.playerTypeFields = document.querySelector("#player-type-fields");
    this.playerCardList = document.querySelector("#player-cards");
    this.playerCardTemplate = document.querySelector("#player-card-template");
    this.importantEventLog = document.querySelector("#important-event-log");
    this.turnCountElement = document.querySelector("#turn-count");
    this.beansEatenElement = document.querySelector("#beans-eaten");
    this.playerStatusElements = [];
    this.playerLengthElements = [];
    this.playerHealthElements = [];
    this.playerBeansElements = [];
    this.playerTurnsElements = [];
    this.playerEliminationsElements = [];
    this.settingsInputs = [
      this.widthInput,
      this.heightInput,
      this.minBeansInput,
      this.maxBeansInput,
      this.beanIntervalInput,
      this.beanLimitInput,
      this.maximumHealthInput,
      this.beanHealthRestoreInput,
      this.healthCostPerTurnInput,
      this.playerCountSelect,
    ];
    this.cells = new Map();
    this.beanImageByPosition = new Map();
    this.player1Input = new WasdSnakeGameInput(INITIAL_PLAYER_ONE_DIRECTION);
    this.player2Input = new ArrowKeySnakeGameInput(INITIAL_PLAYER_TWO_DIRECTION);
    this.inputControllers = [this.player1Input, this.player2Input];
    this.playerTypeSelects = [];
    this.botRegistrations = [];
    this.game = null;
    this.output = null;
    this.timer = null;
    this.turnIntervalMs = Number(this.speedSelect.value);
    this.boardWidth = DEFAULT_BOARD_WIDTH;
    this.boardHeight = DEFAULT_BOARD_HEIGHT;
    this.hasStarted = false;
    this.isRunning = false;
    this.isReplayMode = false;

    this.startButton.addEventListener("click", () => this.startGame());
    this.pauseButton.addEventListener("click", () => this.togglePause());
    this.restartButton.addEventListener("click", () => this.resetToSetup());
    this.exportButton.addEventListener("click", () => this.showReplayExport());
    this.replayButton.addEventListener("click", () => this.replayFileInput.click());
    this.replayFileInput.addEventListener("change", () => this.loadReplayFile());
    this.speedSelect.addEventListener("change", () => this.applySpeed());
    this.widthInput.addEventListener("input", () => this.previewBoardDimensions());
    this.heightInput.addEventListener("input", () => this.previewBoardDimensions());
    this.playerCountSelect.addEventListener("change", () => this.updatePlayerSetup());
    document.addEventListener("keydown", (event) => this.handleKeyDown(event));

    this.updatePlayerSetup();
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

  /**
   * 根据人数选择更新玩家类型选项与玩家信息卡片。
   * @returns {void}
   */
  updatePlayerSetup() {
    const previousTypes = this.playerTypeSelects.map((select) => select.value);
    const playerCount = this.parseIntegerInput(this.playerCountSelect);
    if (playerCount === null
      || playerCount < MIN_PLAYER_COUNT
      || playerCount > MAX_PLAYER_COUNT) {
      throw new RangeError(`玩家人数必须是 ${MIN_PLAYER_COUNT} 到 ${MAX_PLAYER_COUNT} 之间的整数。`);
    }

    this.playerTypeFields.replaceChildren();
    this.playerTypeSelects = [];
    for (let index = 0; index < playerCount; index += 1) {
      const playerNumber = index + 1;
      const field = document.createElement("div");
      field.className = "player-type-field";
      const label = document.createElement("label");
      label.htmlFor = `player-${playerNumber}-type`;
      label.textContent = `玩家 ${playerNumber} 类型`;
      const select = document.createElement("select");
      select.id = label.htmlFor;
      select.setAttribute("aria-label", label.textContent);
      for (const [value, text] of PLAYER_TYPE_OPTIONS) {
        const option = document.createElement("option");
        option.value = value;
        option.textContent = text;
        select.append(option);
      }
      select.value = previousTypes[index] ?? PLAYER_TYPE_BOT;
      select.addEventListener("change", () => this.handlePlayerTypeChange(select));
      field.append(label, select);
      this.playerTypeFields.append(field);
      this.playerTypeSelects.push(select);
    }
    this.renderPlayerCards(playerCount);
  }

  /**
   * 验证本机玩家类型唯一，并同步更新玩家控制方式标签。
   * @param {HTMLSelectElement} select 刚刚更改的玩家类型选择框。
   * @returns {void}
   */
  handlePlayerTypeChange(select) {
    if (select.value !== PLAYER_TYPE_BOT
      && this.playerTypeSelects.some(
        (otherSelect) => otherSelect !== select && otherSelect.value === select.value
      )) {
      const selectedType = PLAYER_TYPE_OPTIONS.find(([value]) => value === select.value);
      window.alert(`${selectedType[1]}已分配给其他玩家。`);
      select.value = PLAYER_TYPE_BOT;
    }
    this.updatePlayerControlLabels();
  }

  /**
   * 按玩家人数创建状态卡片和对应的统计元素引用。
   * @param {number} playerCount 当前玩家人数。
   * @returns {void}
   */
  renderPlayerCards(playerCount) {
    this.playerCardList.replaceChildren();
    this.playerStatusElements = [];
    this.playerLengthElements = [];
    this.playerHealthElements = [];
    this.playerBeansElements = [];
    this.playerTurnsElements = [];
    this.playerEliminationsElements = [];

    for (let index = 0; index < playerCount; index += 1) {
      const fragment = this.playerCardTemplate.content.cloneNode(true);
      const card = fragment.querySelector(".player-card");
      const playerNumber = index + 1;
      card.style.setProperty(
        "--player-color",
        `var(--snake-color-${(index % MAX_PLAYER_COUNT) + 1})`
      );
      card.querySelector(PLAYER_LABEL_SELECTOR).textContent = `玩家 ${playerNumber}`;
      card.querySelector(".player-status").id = `player-${playerNumber}-status`;
      card.querySelector('[data-stat="length"]').id = `player-${playerNumber}-length`;
      card.querySelector('[data-stat="health"]').id = `player-${playerNumber}-health`;
      card.querySelector('[data-stat="beans"]').id = `player-${playerNumber}-beans`;
      card.querySelector('[data-stat="turns"]').id = `player-${playerNumber}-turns`;
      card.querySelector('[data-stat="eliminations"]').id =
        `player-${playerNumber}-eliminations`;
      this.playerStatusElements.push(card.querySelector(".player-status"));
      this.playerLengthElements.push(card.querySelector('[data-stat="length"]'));
      this.playerHealthElements.push(card.querySelector('[data-stat="health"]'));
      this.playerBeansElements.push(card.querySelector('[data-stat="beans"]'));
      this.playerTurnsElements.push(card.querySelector('[data-stat="turns"]'));
      this.playerEliminationsElements.push(card.querySelector('[data-stat="eliminations"]'));
      this.playerCardList.append(fragment);
    }
    this.updatePlayerControlLabels();
    this.resetStatsDisplay();
  }

  /**
   * 将每个玩家选中的控制类型显示在状态卡片上。
   * @returns {void}
   */
  updatePlayerControlLabels() {
    const cards = this.playerCardList.querySelectorAll(".player-card");
    for (let index = 0; index < cards.length; index += 1) {
      const type = this.playerTypeSelects[index]?.value ?? PLAYER_TYPE_BOT;
      const controlText = this.isReplayMode
        ? "录像"
        : type === PLAYER_TYPE_LOCAL_ONE
          ? "W A S D"
          : type === PLAYER_TYPE_LOCAL_TWO
            ? "方向键"
            : "机器人";
      cards[index].querySelector(".player-controls").textContent = controlText;
    }
  }

  /**
   * 在棋盘内为所有玩家生成互不重叠的初始位置和朝向。
   * @param {number} width 棋盘宽度。
   * @param {number} height 棋盘高度。
   * @param {number} playerCount 玩家人数。
   * @returns {Array<SnakePlayerDefinition>} 玩家配置列表。
   */
  createPlayerDefinitions(width, height, playerCount) {
    const innerWidth = width - 2;
    const innerHeight = height - 2;
    if (innerWidth * innerHeight < playerCount) {
      throw new RangeError("棋盘内部空间不足，无法放置所有玩家。");
    }

    let columns = Math.min(innerWidth, Math.ceil(Math.sqrt(playerCount)));
    let rows = Math.ceil(playerCount / columns);
    if (rows > innerHeight) {
      rows = innerHeight;
      columns = Math.ceil(playerCount / rows);
    }

    // 每个本机对局只有一个已登录的账号，其他本机席位使用匿名身份。
    const localSeat = this.playerTypeSelects.findIndex((select) => select.value !== PLAYER_TYPE_BOT);
    return Array.from({ length: playerCount }, (_, index) => {
      const column = index % columns;
      const row = Math.floor(index / columns);
      const x = columns === 1
        ? Math.floor(width / 2)
        : 1 + Math.round((column * (innerWidth - 1)) / (columns - 1));
      const y = rows === 1
        ? Math.floor(height / 2)
        : 1 + Math.round((row * (innerHeight - 1)) / (rows - 1));
      const distanceX = width / 2 - x;
      const distanceY = height / 2 - y;
      const direction = Math.abs(distanceX) > Math.abs(distanceY)
        ? distanceX >= 0 ? SnakeDirection.right : SnakeDirection.left
        : distanceY >= 0 ? SnakeDirection.up : SnakeDirection.down;
      const isBot = this.playerTypeSelects[index].value === PLAYER_TYPE_BOT;
      return new SnakePlayerDefinition(
        `${PLAYER_ID_PREFIX}${index + 1}`,
        new GridPosition(x, y),
        direction,
        isBot ? SNAKE01_MATCH.systemBotUsername : index === localSeat ? this.localUser.username : undefined,
        index === localSeat ? this.localUser.nickname : undefined
      );
    });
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

    const maximumHealth = this.parseIntegerInput(this.maximumHealthInput);
    if (maximumHealth === null || maximumHealth < 1 || maximumHealth > MAX_HEALTH_VALUE) {
      throw new RangeError(`最大生命值必须是 1 到 ${MAX_HEALTH_VALUE} 之间的整数。`);
    }

    const beanHealthRestore = this.parseIntegerInput(this.beanHealthRestoreInput);
    if (beanHealthRestore === null
      || beanHealthRestore < 0
      || beanHealthRestore > MAX_HEALTH_VALUE) {
      throw new RangeError(`吃豆回复生命值必须是 0 到 ${MAX_HEALTH_VALUE} 之间的整数。`);
    }

    const healthCostPerTurn = this.parseIntegerInput(this.healthCostPerTurnInput);
    if (healthCostPerTurn === null
      || healthCostPerTurn < 1
      || healthCostPerTurn > MAX_HEALTH_VALUE) {
      throw new RangeError(`每回合消耗生命值必须是 1 到 ${MAX_HEALTH_VALUE} 之间的整数。`);
    }

    const playerCount = this.parseIntegerInput(this.playerCountSelect);
    if (playerCount === null
      || playerCount < MIN_PLAYER_COUNT
      || playerCount > MAX_PLAYER_COUNT) {
      throw new RangeError(`玩家人数必须是 ${MIN_PLAYER_COUNT} 到 ${MAX_PLAYER_COUNT} 之间的整数。`);
    }

    const configuration = new SnakeGameConfiguration();
    configuration.width = width;
    configuration.height = height;
    configuration.minimumBeansPerGeneration = minimumBeans;
    configuration.maximumBeansPerGeneration = maximumBeans;
    configuration.beanGenerationIntervalTurns = beanInterval;
    configuration.beanGenerationMaxLimit = beanLimit;
    configuration.maximumHealth = maximumHealth;
    configuration.beanHealthRestore = beanHealthRestore;
    configuration.healthCostPerTurn = healthCostPerTurn;
    configuration.players = this.createPlayerDefinitions(width, height, playerCount);
    return configuration;
  }

  setSettingsDisabled(disabled) {
    for (const input of this.settingsInputs) {
      input.disabled = disabled;
    }
    for (const select of this.playerTypeSelects) {
      select.disabled = disabled;
    }
  }

  /**
   * 将录像内的游戏配置反映到设置面板和玩家卡片上。
   * @param {SnakeReplayDataset} dataset 已通过验证的录像数据集。
   * @returns {void}
   */
  applyReplayConfiguration(dataset) {
    this.widthInput.value = String(dataset.width);
    this.heightInput.value = String(dataset.height);
    this.minBeansInput.value = String(dataset.minimumBeansPerGeneration);
    this.maxBeansInput.value = String(dataset.maximumBeansPerGeneration);
    this.beanIntervalInput.value = String(dataset.beanGenerationIntervalTurns);
    this.beanLimitInput.value = String(dataset.beanGenerationMaxLimit);
    this.maximumHealthInput.value = String(dataset.maximumHealth);
    this.beanHealthRestoreInput.value = String(dataset.beanHealthRestore);
    this.healthCostPerTurnInput.value = String(dataset.healthCostPerTurn);
    this.playerCountSelect.value = String(dataset.players.length);
    this.updatePlayerSetup();
  }

  /** 根据录像或开局配置刷新玩家卡片及事件共用的显示名。 */
  updatePlayerDisplayNames(players = [], nicknames = new Map()) {
    this.playerDisplayNames.clear();
    const labels = this.playerCardList.querySelectorAll(PLAYER_LABEL_SELECTOR);
    for (const [index, label] of labels.entries()) {
      const player = players[index];
      let name = `玩家 ${index + 1}`;
      if (player !== undefined) {
        const isSystemBot = player.username === SNAKE01_MATCH.systemBotUsername
          || (player.username === undefined && player.playerId === SNAKE01_MATCH.baselinePlayerId);
        name = isSystemBot ? SNAKE01_MATCH.systemBotNickname : nicknames.get(player.username) || player.nickname || name;
        this.playerDisplayNames.set(player.playerId, name);
      }
      label.textContent = name;
    }
  }

  resetStatsDisplay() {
    this.turnCountElement.textContent = INITIAL_TURN_COUNT_TEXT;
    this.beansEatenElement.textContent = INITIAL_BEANS_EATEN_TEXT;
    for (let index = 0; index < this.playerStatusElements.length; index += 1) {
      this.playerStatusElements[index].textContent = INITIAL_PLAYER_STATUS_TEXT;
      this.playerLengthElements[index].textContent = INITIAL_PLAYER_LENGTH_TEXT;
      this.playerHealthElements[index].textContent = String(
        this.parseIntegerInput(this.maximumHealthInput) ?? DEFAULT_MAXIMUM_HEALTH
      );
      this.playerBeansElements[index].textContent = INITIAL_PLAYER_COUNTER_TEXT;
      this.playerTurnsElements[index].textContent = INITIAL_PLAYER_COUNTER_TEXT;
      this.playerEliminationsElements[index].textContent = INITIAL_PLAYER_COUNTER_TEXT;
    }
  }

  resetToSetup() {
    this.stopTimer();
    for (const registration of this.botRegistrations) {
      registration.cancel();
    }
    this.botRegistrations = [];
    if (this.game !== null && this.output !== null) {
      this.game.unregisterOutput(this.output);
    }
    this.game = null;
    this.output = null;
    this.hasStarted = false;
    this.isReplayMode = false;
    this.beanImageByPosition.clear();
    this.resetImportantEventLog();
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
    this.updatePlayerDisplayNames();
    this.updatePlayerControlLabels();
    this.startButton.hidden = false;
    this.startButton.disabled = false;
    this.pauseButton.disabled = true;
    this.pauseButton.textContent = "暂停游戏";
    this.exportButton.disabled = true;
    this.replayButton.disabled = false;
    this.replayFileInput.disabled = false;
    this.speedSelect.disabled = false;
    this.resetStatsDisplay();
    this.updateStatus();
  }

  createGame(configuration, replayGame = null) {
    this.stopTimer();
    for (const registration of this.botRegistrations) {
      registration.cancel();
    }
    this.botRegistrations = [];
    if (this.game !== null && this.output !== null) {
      this.game.unregisterOutput(this.output);
    }
    this.beanImageByPosition.clear();
    this.player1Input.setDirection(INITIAL_PLAYER_ONE_DIRECTION);
    this.player2Input.setDirection(INITIAL_PLAYER_TWO_DIRECTION);

    const width = replayGame === null ? configuration.width : replayGame.width;
    const height = replayGame === null ? configuration.height : replayGame.height;
    this.createBoard(width, height);
    this.game = replayGame ?? new SnakeGame(
      configuration,
      null,
      new RandomBeanGenerator()
    );
    this.output = new SnakeGameOutput();
    this.resetImportantEventLog();
    if (replayGame === null) {
      this.updatePlayerDisplayNames(configuration.players);
      for (let index = 0; index < configuration.players.length; index += 1) {
        const playerDefinition = configuration.players[index];
        const selectedType = this.playerTypeSelects[index].value;
        if (selectedType === PLAYER_TYPE_LOCAL_ONE) {
          this.player1Input.setDirection(playerDefinition.initialDirection);
          this.game.registerInput(playerDefinition.playerId, this.player1Input);
        } else if (selectedType === PLAYER_TYPE_LOCAL_TWO) {
          this.player2Input.setDirection(playerDefinition.initialDirection);
          this.game.registerInput(playerDefinition.playerId, this.player2Input);
        } else {
          const bot = new SnakeGameBotContainer(new SnakeGameBotExample());
          this.botRegistrations.push(bot.registerToGame(this.game, playerDefinition.playerId));
        }
      }
    }
    this.game.registerOutput(this.output);
    this.output.subscribe(SnakeReplayEventType.gameEnded, () => this.updateStatus());
    this.subscribeImportantEvents();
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
    this.isReplayMode = false;
    this.setSettingsDisabled(true);
    this.startButton.hidden = true;
    this.pauseButton.disabled = false;
    this.pauseButton.textContent = "暂停游戏";
    this.exportButton.disabled = true;
    this.replayButton.disabled = true;
    this.replayFileInput.disabled = true;
    this.speedSelect.disabled = false;
    this.startTimer();
    this.updateStatus();
  }

  togglePause() {
    if (!this.hasStarted || this.output === null || this.output.isGameOver || this.game.isReplayFinished) {
      return;
    }
    if (this.isRunning) {
      this.stopTimer();
      this.pauseButton.textContent = this.isReplayMode ? REPLAY_BUTTON_TEXT.resume : "继续游戏";
    } else {
      this.startTimer();
      this.pauseButton.textContent = this.isReplayMode ? REPLAY_BUTTON_TEXT.pause : "暂停游戏";
    }
    this.updateStatus();
  }

  startTimer() {
    if (this.timer !== null || this.output === null || this.output.isGameOver || this.game.isReplayFinished) {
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
    if (this.isReplayMode) {
      return;
    }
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
      if (this.output.isGameOver || this.game.isReplayFinished) {
        this.stopTimer();
        this.pauseButton.disabled = true;
        this.pauseButton.textContent = this.isReplayMode ? REPLAY_BUTTON_TEXT.end : "游戏结束";
        this.speedSelect.disabled = true;
        this.exportButton.disabled = !this.output.isGameOver;
        const winner = this.output.players.find((player) => player.isWinner);
        if (!this.isReplayMode) {
          window.alert(winner
            ? `${this.getPlayerDisplayName(winner.playerId)} 获胜！`
            : "本局平局：所有玩家均已淘汰。");
        }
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
      const imageNumber = PLAYER_IMAGES[playerIndex % PLAYER_IMAGES.length];
      const playerName = this.getPlayerDisplayName(player.playerId);
      for (const segment of player.segments) {
        const isHead = segment.equals(player.position);
        contents.set(segment.toKey(), {
          image: `snake_${isHead ? "head" : "body"}${imageNumber}.png`,
          label: `${playerName}${isHead ? "蛇头" : "蛇身"}`,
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
      this.playerHealthElements[index].textContent = String(player.health);
      this.playerBeansElements[index].textContent = String(player.beansEaten);
      this.playerTurnsElements[index].textContent = String(player.survivalTurns);
      this.playerEliminationsElements[index].textContent = String(player.eliminatedPlayers);
    }
  }

  /**
   * 订阅对局中需要展示的重要事件。
   * @returns {void}
   */
  subscribeImportantEvents() {
    this.output.subscribe(SnakeReplayEventType.playerAteBean, (event) => {
      this.appendImportantEvent(
        `第 ${event.turnNumber} 回合：${this.getPlayerDisplayName(event.playerId)} `
          + `在 (${event.position.x}, ${event.position.y}) 吃到豆子，回复 `
          + `${event.healthRestored} 点生命值。`
      );
    });
    this.output.subscribe(SnakeReplayEventType.playerEliminated, (event) => {
      const reason = ELIMINATION_REASON_LABELS[event.eliminationReason]
        ?? ELIMINATION_REASON_LABELS[SnakeEliminationReason.unknown];
      const killers = event.killerPlayerIds.length > 0
        ? `（淘汰者：${event.killerPlayerIds
          .map((playerId) => this.getPlayerDisplayName(playerId))
          .join("、")}）`
        : "";
      this.appendImportantEvent(
        `第 ${event.turnNumber} 回合：${this.getPlayerDisplayName(event.playerId)} `
          + `因${reason}被淘汰${killers}。`
      );
    });
    this.output.subscribe(SnakeReplayEventType.gameEnded, (event) => {
      const winners = event.winnerPlayerIds.length > 0
        ? event.winnerPlayerIds
          .map((playerId) => this.getPlayerDisplayName(playerId))
          .join("、")
        : "无人获胜";
      this.appendImportantEvent(`第 ${event.turnNumber} 回合：游戏结束，最终胜者：${winners}。`);
    });
  }

  /**
   * 根据玩家标识返回对局页面使用的玩家名称。
   * @param {string} playerId 玩家标识。
   * @returns {string} 玩家显示名称。
   */
  getPlayerDisplayName(playerId) {
    if (this.playerDisplayNames.has(playerId)) return this.playerDisplayNames.get(playerId);
    const playerIndex = this.output.players.findIndex((player) => player.playerId === playerId);
    return playerIndex < 0 ? playerId : `玩家 ${playerIndex + 1}`;
  }

  /**
   * 清空重要事件记录并恢复空状态提示。
   * @returns {void}
   */
  resetImportantEventLog() {
    this.importantEventLog.replaceChildren();
    const emptyMessage = document.createElement("p");
    emptyMessage.className = "important-event-empty";
    emptyMessage.textContent = "暂无重要事件。";
    this.importantEventLog.append(emptyMessage);
  }

  /**
   * 将重要事件文本追加到滚动记录框底部。
   * @param {string} message 已格式化的事件文本。
   * @returns {void}
   */
  appendImportantEvent(message) {
    this.importantEventLog.querySelector(".important-event-empty")?.remove();
    const entry = document.createElement("p");
    entry.className = "important-event-entry";
    entry.textContent = message;
    this.importantEventLog.append(entry);
    this.importantEventLog.scrollTop = this.importantEventLog.scrollHeight;
  }

  updateStatus() {
    if (this.isReplayMode && this.output !== null) {
      if (this.output.isGameOver) {
        this.status.textContent = REPLAY_FINISHED_STATUS;
      } else if (this.game.isReplayFinished) {
        this.status.textContent = `已播放全部 ${this.output.turnCount} 个录制回合，对局未结束。`;
      } else if (this.isRunning) {
        this.status.textContent = `对局回放中：第 ${this.output.turnCount} 回合。`;
      } else {
        this.status.textContent = `对局回放已暂停：第 ${this.output.turnCount} 回合。`;
      }
      return;
    }
    if (this.output !== null && this.output.isGameOver) {
      const winner = this.output.players.find((player) => player.isWinner);
      this.status.textContent = winner
        ? `${this.getPlayerDisplayName(winner.playerId)} 获胜！点击“重新开始”调整设置或再来一局。`
        : "本局平局：所有玩家均已淘汰。点击“重新开始”调整设置或再来一局。";
    } else if (this.isRunning) {
      const localControls = this.playerTypeSelects
        .map((select, index) => {
          if (select.value === PLAYER_TYPE_LOCAL_ONE) {
            return `玩家 ${index + 1} 使用 WASD`;
          }
          if (select.value === PLAYER_TYPE_LOCAL_TWO) {
            return `玩家 ${index + 1} 使用方向键`;
          }
          return null;
        })
        .filter((description) => description !== null);
      this.status.textContent = localControls.length === 0
        ? "游戏进行中：所有玩家均由机器人控制。"
        : `游戏进行中：${localControls.join("，")}。`;
    } else if (!this.hasStarted) {
      this.status.textContent = "准备就绪：可在左侧设置地图与豆子参数，点击“开始游戏”创建对局。";
    } else {
      this.status.textContent = "游戏已暂停：点击“继续游戏”恢复。";
    }
  }

  /**
   * 将已结束对局的完整录像数据显示在可复制的文本面板中。
   * @returns {void}
   */
  showReplayExport() {
    if (this.game === null || this.output === null || !this.output.isGameOver) {
      return;
    }
    const dataset = this.game.exportReplayDataset();
    this.exportTextArea.value = dataset.toJson(new NativeJsonSerializer());
    this.exportDialog.showModal();
    this.exportTextArea.focus();
    this.exportTextArea.select();
  }

  /**
   * 验证并载入用户提供的录像文件，然后启动逐回合回放。
   * @returns {Promise<void>}
   */
  async loadReplayFile() {
    const file = this.replayFileInput.files?.[0];
    if (file === undefined || this.hasStarted) {
      return;
    }

    try {
      const dataset = SnakeReplayDataset.fromJson(
        await file.text(),
        new NativeJsonSerializer()
      );
      if (!dataset.isGameStarted) {
        throw new RangeError(REPLAY_NOT_STARTED);
      }
      const replayGame = SnakeGame.createReplay(dataset);
      const usernames = [...new Set(dataset.players.map((player) => player.username).filter(Boolean))];
      const nicknames = await lookupReplayNicknames(usernames).catch(() => new Map());
      if (this.hasStarted || this.replayFileInput.files?.[0] !== file) return;
      this.isReplayMode = true;
      this.applyReplayConfiguration(dataset);
      this.updatePlayerDisplayNames(dataset.players, nicknames);
      this.createGame(null, replayGame);
      this.hasStarted = true;
      this.setSettingsDisabled(true);
      this.startButton.hidden = true;
      this.pauseButton.disabled = replayGame.isReplayFinished;
      this.pauseButton.textContent = replayGame.isReplayFinished ? REPLAY_BUTTON_TEXT.end : REPLAY_BUTTON_TEXT.pause;
      this.exportButton.disabled = true;
      this.replayButton.disabled = true;
      this.replayFileInput.disabled = true;
      this.speedSelect.disabled = replayGame.isReplayFinished;
      this.startTimer();
      this.updateStatus();
    } catch (error) {
      if (this.replayFileInput.files?.[0] === file && !this.hasStarted) {
        this.resetToSetup();
        this.status.textContent = `回放载入失败：${error.message}`;
      }
    } finally {
      if (this.replayFileInput.files?.[0] === file) this.replayFileInput.value = "";
    }
  }
}

/** 使用当前登录账号初始化本机对局及回放页面。 */
export function initializeSnake01Page(localUser) {
  new Snake01Page(localUser);
}
