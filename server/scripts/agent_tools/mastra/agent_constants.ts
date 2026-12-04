/** JSON 配置和工作区共用的标识符格式。 */
const AGENT_ID_PATTERN = /^[a-z][a-z0-9_-]*$/;

/** 游戏配置中表示不设上限的值。 */
const UNLIMITED_AGENT_LIMIT = 0;

/** 与工具清单和宿主处理器绑定的 ID。 */
const AGENT_TOOL = {
  getGameSpec: 'get_game_spec',
  readGameSpecHandler: 'read_game_spec',
  readBot: 'read_bot',
  saveBot: 'save_bot',
  testBot: 'test_bot',
  submitBot: 'submit_bot',
  finalizeBot: 'finalize_bot',
} as const;

/** 工作区文件操作使用的 Node.js 错误码。 */
const FILE_NOT_FOUND = 'ENOENT';
/** 文本配置、源码和 JSON 工件统一使用的编码。 */
const UTF8_ENCODING = 'utf8';

export { AGENT_ID_PATTERN, AGENT_TOOL, FILE_NOT_FOUND, UNLIMITED_AGENT_LIMIT, UTF8_ENCODING };
