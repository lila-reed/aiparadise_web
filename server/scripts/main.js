const { randomUUID } = require('node:crypto');
const fs = require('node:fs');
const { once } = require('node:events');
const http = require('node:http');
const path = require('node:path');
require('tsx/cjs');

const { initializeLogManager, getLogManager, runWithLogRequestId, bindLogRequestId } = require('./utility/log_manager.ts');

const LOG_SOURCE_FILE = 'main.js';
const MAIN_CONFIG_PATH = '../config/main.json';
const AUTH_CONFIG_PATH = '../config/auth.json';
const HTTP_LISTEN_HOST = '0.0.0.0';
const HTTP_LISTEN_STAGE = '监听 HTTP 端口';
const AGENT_LAB_STARTUP_STAGE = '初始化游戏 Agent 工作台';
const AGENT_LAB_REQUEST_FAILURE = 'Agent 工作台请求失败';
const LLM_CHAT_REQUEST_FAILURE = 'LLM 聊天请求失败';
const HTTP_ADDRESS_IN_USE = 'EADDRINUSE';
const MAX_PORT = 65535;

const HTTP_METHOD_GET = 'GET';
const HTTP_METHOD_HEAD = 'HEAD';
const HTTP_METHOD_PATCH = 'PATCH';

const HTTP_HEADER_ALLOW = 'Allow';
const HTTP_HEADER_CACHE_CONTROL = 'Cache-Control';
const HTTP_HEADER_CONTENT_LENGTH = 'Content-Length';
const HTTP_HEADER_CONTENT_TYPE = 'Content-Type';
const HTTP_HEADER_LAST_MODIFIED = 'Last-Modified';
const HTTP_HEADER_SET_COOKIE = 'Set-Cookie';
const HTTP_HEADER_ACCEPT = 'accept';
const NO_STORE_CACHE_CONTROL = 'no-store';
const LONG_LIVED_CACHE_CONTROL = 'public, max-age=31536000, immutable';
const CACHE_VERSION_QUERY_PARAMETER = 'v';
const LONG_LIVED_RESOURCE_PREFIXES = ['/image/mahjong/', '/audio/mahjong/', '/image/poker/'];
const LONG_LIVED_RESOURCE_EXTENSIONS = new Set(['.png', '.wav']);
const MAHJONG_BOT_PORTRAIT_PATH = /^\/image\/ai\/[^/]+\/game\/mahjong\.png$/;
const NO_STORE_EXTENSIONS = new Set(['.js', '.css', '.html', '.htm', '.json']);

const FILE_SYSTEM_ERROR_NOT_FOUND = 'ENOENT';
const FILE_SYSTEM_ERROR_NOT_DIRECTORY = 'ENOTDIR';

const URL_SCHEME_HTTP = 'http://';
const LOCALHOST_FALLBACK = 'localhost';

const NULL_CHARACTER = String.fromCharCode(0);
const SERVER_READY_PREFIX = 'SERVER_READY: http://localhost:';

function isWithinRoot(filePath, rootPath) {
  const relativePath = path.relative(rootPath, filePath);
  return relativePath === '' ||
    (!relativePath.startsWith(`..${path.sep}`) &&
      relativePath !== '..' &&
      !path.isAbsolute(relativePath));
}

function sendLoginResponse(response, loginResponse) {
  response.writeHead(loginResponse.statusCode, loginResponse.headers).end(loginResponse.body);
}

function parseRequestUrl(request) {
  const requestHost = request.headers.host || LOCALHOST_FALLBACK;
  return new URL(request.url, `${URL_SCHEME_HTTP}${requestHost}`);
}

/** 记录请求到达、响应结果和提前断开，使用请求编号关联处理过程。 */
function logHttpRequest(request, response, requestId, requestPath, mainConfig) {
  const logManager = getLogManager();
  const startedAt = performance.now();
  const details = {
    requestId,
    method: request.method,
    path: requestPath,
    remoteAddress: request.socket.remoteAddress,
    remotePort: request.socket.remotePort,
  };
  logManager.info(LOG_SOURCE_FILE, '收到 HTTP 请求', details);
  response.once('finish', () => {
    const statusCode = response.statusCode;
    const result = { ...details, statusCode, durationMs: Math.round(performance.now() - startedAt) };
    if (statusCode >= mainConfig.serverErrorStatusCode) logManager.error(LOG_SOURCE_FILE, 'HTTP 响应已发送', result);
    else if (statusCode >= mainConfig.badRequestStatusCode) logManager.warn(LOG_SOURCE_FILE, 'HTTP 响应已发送', result);
    else logManager.info(LOG_SOURCE_FILE, 'HTTP 响应已发送', result);
  });
  response.once('close', () => {
    if (response.writableFinished) return;
    logManager.warn(LOG_SOURCE_FILE, 'HTTP 响应完成前连接已关闭', {
      ...details,
      statusCode: response.headersSent ? response.statusCode : undefined,
      durationMs: Math.round(performance.now() - startedAt),
    });
  });
}

/** 发送静态资源或上传文件，并记录读取失败。 */
function streamResourceFile(filePath, response) {
  const fileStream = fs.createReadStream(filePath);
  response.once('close', () => fileStream.destroy());
  fileStream.once('error', (error) => {
    getLogManager().error(LOG_SOURCE_FILE, '读取资源文件失败', { filePath, error });
    response.destroy(error);
  });
  fileStream.pipe(response);
}

async function serveResource(request, response, realResourceRoot, mainConfig, extraResponseHeaders = {}) {
  let pathname;
  let requestUrl;
  try {
    requestUrl = parseRequestUrl(request);
    pathname = decodeURIComponent(requestUrl.pathname);
  } catch {
    response.writeHead(mainConfig.badRequestStatusCode).end(mainConfig.badRequestError);
    return;
  }

  if (pathname.includes(NULL_CHARACTER)) {
    response.writeHead(mainConfig.badRequestStatusCode).end(mainConfig.badRequestError);
    return;
  }

  let requestedPath = path.resolve(realResourceRoot, `.${pathname}`);
  if (!isWithinRoot(requestedPath, realResourceRoot)) {
    response.writeHead(mainConfig.forbiddenStatusCode).end(mainConfig.forbiddenError);
    return;
  }

  try {
    requestedPath = await fs.promises.realpath(requestedPath);
  } catch (error) {
    if (error.code === FILE_SYSTEM_ERROR_NOT_FOUND || error.code === FILE_SYSTEM_ERROR_NOT_DIRECTORY) {
      response.writeHead(mainConfig.notFoundStatusCode).end(mainConfig.notFoundError);
      return;
    }
    throw error;
  }

  if (!isWithinRoot(requestedPath, realResourceRoot)) {
    response.writeHead(mainConfig.forbiddenStatusCode).end(mainConfig.forbiddenError);
    return;
  }

  let stats = await fs.promises.stat(requestedPath);
  if (stats.isDirectory()) {
    requestedPath = path.join(requestedPath, mainConfig.directoryIndexFileName);
    try {
      requestedPath = await fs.promises.realpath(requestedPath);
    } catch (error) {
      if (error.code === FILE_SYSTEM_ERROR_NOT_FOUND || error.code === FILE_SYSTEM_ERROR_NOT_DIRECTORY) {
      response.writeHead(mainConfig.notFoundStatusCode).end(mainConfig.notFoundError);
        return;
      }
      throw error;
    }

    if (!isWithinRoot(requestedPath, realResourceRoot)) {
      response.writeHead(mainConfig.forbiddenStatusCode).end(mainConfig.forbiddenError);
      return;
    }
    stats = await fs.promises.stat(requestedPath);
  }

  if (!stats.isFile()) {
    response.writeHead(mainConfig.notFoundStatusCode).end(mainConfig.notFoundError);
    return;
  }

  const extension = path.extname(requestedPath).toLowerCase();
  const responseHeaders = {
    [HTTP_HEADER_CONTENT_LENGTH]: stats.size,
    [HTTP_HEADER_CONTENT_TYPE]: mainConfig.contentTypes[extension] || mainConfig.defaultContentType,
    [HTTP_HEADER_LAST_MODIFIED]: stats.mtime.toUTCString(),
    ...extraResponseHeaders,
  };
  if (NO_STORE_EXTENSIONS.has(extension)) {
    responseHeaders[HTTP_HEADER_CACHE_CONTROL] = NO_STORE_CACHE_CONTROL;
  } else if (LONG_LIVED_RESOURCE_EXTENSIONS.has(extension) && requestUrl.searchParams.get(CACHE_VERSION_QUERY_PARAMETER) &&
    (LONG_LIVED_RESOURCE_PREFIXES.some((prefix) => pathname.startsWith(prefix)) || MAHJONG_BOT_PORTRAIT_PATH.test(pathname))) {
    responseHeaders[HTTP_HEADER_CACHE_CONTROL] = LONG_LIVED_CACHE_CONTROL;
  }
  response.writeHead(mainConfig.successStatusCode, responseHeaders);

  if (request.method === HTTP_METHOD_HEAD) {
    response.end();
    return;
  }

  streamResourceFile(requestedPath, response);
}

async function serveUploadedFile(request, response, uploadRoot, requestPath, mainConfig, uploadManager) {
  const filePath = uploadManager.resolvePublicPath(requestPath);
  if (filePath === undefined) {
    response.writeHead(mainConfig.forbiddenStatusCode).end(mainConfig.forbiddenError);
    return;
  }
  let realFilePath;
  try {
    realFilePath = await fs.promises.realpath(filePath);
  } catch (error) {
    if (error.code !== FILE_SYSTEM_ERROR_NOT_FOUND && error.code !== FILE_SYSTEM_ERROR_NOT_DIRECTORY) {
      getLogManager().warn(LOG_SOURCE_FILE, '解析上传文件路径失败', { error });
    }
    response.writeHead(mainConfig.notFoundStatusCode).end(mainConfig.notFoundError);
    return;
  }
  if (!isWithinRoot(realFilePath, uploadRoot)) {
    response.writeHead(mainConfig.forbiddenStatusCode).end(mainConfig.forbiddenError);
    return;
  }
  const stats = await fs.promises.stat(realFilePath);
  response.writeHead(mainConfig.successStatusCode, {
    [HTTP_HEADER_CONTENT_LENGTH]: stats.size,
    [HTTP_HEADER_CONTENT_TYPE]: mainConfig.contentTypes[path.extname(realFilePath).toLowerCase()] || mainConfig.defaultContentType,
  });
  if (request.method === HTTP_METHOD_HEAD) response.end();
  else streamResourceFile(realFilePath, response);
}

/** 按顺序初始化服务器组件，并记录当前启动阶段及相关配置。 */
async function startServer(startup) {
  const logManager = getLogManager();
  const mainConfig = require(MAIN_CONFIG_PATH);

  startup.stage = '初始化文件日志';
  startup.details = { logRoot: mainConfig.logRoot, logFileName: mainConfig.logFileName };
  const logOptions = {
    directory: path.resolve(__dirname, mainConfig.logRoot),
    fileName: mainConfig.logFileName,
    maxFileSizeBytes: mainConfig.logMaxFileSizeBytes,
  };
  startup.details = logOptions;
  await initializeLogManager(logOptions);

  startup.stage = '检查 HTTP 监听配置';
  startup.details = {
    portSource: process.env.PORT === undefined ? MAIN_CONFIG_PATH : 'PORT',
    port: process.env.PORT ?? mainConfig.port,
  };
  const port = process.env.PORT === undefined ? mainConfig.port : Number(process.env.PORT);
  if (!Number.isInteger(port) || port < 0 || port > MAX_PORT) {
    throw new Error(mainConfig.invalidPortError);
  }
  logManager.info(LOG_SOURCE_FILE, '开始启动 HTTP 服务器', { host: HTTP_LISTEN_HOST, port });

  startup.stage = '读取登录配置';
  startup.details = { configPath: path.resolve(__dirname, AUTH_CONFIG_PATH) };
  const authConfig = require(AUTH_CONFIG_PATH);

  startup.stage = '检查静态资源目录';
  startup.details = { resourceRoot: mainConfig.resourceRoot };
  const resourceRoot = path.resolve(__dirname, mainConfig.resourceRoot);
  startup.details = { resourceRoot };
  const realResourceRoot = await fs.promises.realpath(resourceRoot);
  if (!(await fs.promises.stat(realResourceRoot)).isDirectory()) {
    throw new Error('静态资源路径必须指向目录');
  }

  startup.stage = '初始化 SQLite 数据库';
  startup.details = { databaseRoot: mainConfig.databaseRoot, databaseFileName: mainConfig.databaseFileName };
  const databaseRoot = path.resolve(__dirname, mainConfig.databaseRoot);
  const databasePath = path.join(databaseRoot, mainConfig.databaseFileName);
  startup.details = { databasePath };
  const { getSqliteManager, initializeSqliteManager } = require('./sqlite/sqlite_manager.ts');
  await fs.promises.mkdir(databaseRoot, { recursive: true });
  const databaseAlreadyExists = fs.existsSync(databasePath);
  initializeSqliteManager(databasePath);
  logManager.info(LOG_SOURCE_FILE, 'SQLite 数据库已初始化', { databasePath, created: !databaseAlreadyExists });

  startup.stage = '初始化上传目录';
  startup.details = { uploadRoot: mainConfig.uploadRoot };
  const uploadRoot = path.resolve(__dirname, mainConfig.uploadRoot);
  startup.details = { uploadRoot };
  const { initializeUploadManager, getUploadManager } = require('./utility/upload_manager.ts');
  await fs.promises.mkdir(uploadRoot, { recursive: true });
  initializeUploadManager(uploadRoot);
  const uploadManager = getUploadManager();

  startup.stage = '初始化停机生命周期管理器';
  startup.details = {};
  const { initializeShutdownLifecycleManager, getShutdownLifecycleManager } = require('./utility/shutdown_lifecycle_manager.ts');
  initializeShutdownLifecycleManager();

  startup.stage = '初始化登录管理器';
  startup.details = { databasePath };
  const { initializeLoginManager, getLoginManager } = require('./login/login_manager.ts');
  initializeLoginManager();

  startup.stage = '初始化管理员操作管理器';
  startup.details = {};
  const { initializeAdminOperationManager, getAdminOperationManager } = require('./login/admin_operation_manager.ts');
  initializeAdminOperationManager();

  startup.stage = '初始化 AI 用户管理器';
  startup.details = { configPath: path.resolve(__dirname, '../config/ai_user.json') };
  const { initializeAIUserManager, getAIUserManager } = require('./ai_user/ai_user_manager.ts');
  initializeAIUserManager();

  startup.stage = AGENT_LAB_STARTUP_STAGE;
  startup.details = { databaseRoot };
  const { getAgentManager, initializeAgentManager } = require('./agent_tools/mastra/agent_manager.ts');
  const { AgentLab, API_ROOT: agentLabPath } = require('./agent_tools/mastra/agent_lab.ts');
  const { LLMConfig } = require('./llm_apis/config.ts');
  const { LLMChatService } = require('./llm_apis/llm_chat.ts');
  const { LLM_CHAT_API } = require('../resources/scripts/common/llm_chat_protocol.js');
  const llmConfig = await LLMConfig.load();
  const llmChat = new LLMChatService(llmConfig, getSqliteManager().llmChat);
  await initializeAgentManager({ storageDirectory: databaseRoot, llmConfig });
  const agentLab = new AgentLab();
  getShutdownLifecycleManager().registerShutdownHandler(async () => {
    try {
      await agentLab.stop();
    } finally {
      await getAgentManager().stop();
    }
  });

  startup.stage = HTTP_LISTEN_STAGE;
  startup.details = { host: HTTP_LISTEN_HOST, port };
  const loginManager = getLoginManager();
  const authPagePaths = new Set([authConfig.loginPagePath, authConfig.registerPagePath, authConfig.managerLoginPagePath]);
  const authPostHandlers = {
    [authConfig.loginPath]: (request) => loginManager.handleLoginRequest(request),
    [authConfig.registerPath]: (request) => loginManager.handleRegisterRequest(request),
    [authConfig.verifyPath]: (request) => loginManager.handleVerifyRequest(request),
    [authConfig.logoutPath]: (request) => loginManager.handleLogoutRequest(request),
    [authConfig.replayNicknamesPath]: (request) => loginManager.handleReplayNicknamesRequest(request),
    [authConfig.managerLoginPath]: (request) => loginManager.handleManagerLoginRequest(request),
  };
  const profileHandlers = {
    [authConfig.profilePath]: {
      [HTTP_METHOD_GET]: (request) => loginManager.handleGetProfileRequest(request),
      [HTTP_METHOD_PATCH]: (request) => loginManager.handleUpdateProfileRequest(request),
      [authConfig.deleteMethod]: (request) => loginManager.handleDeleteAccountRequest(request),
    },
    [authConfig.avatarPath]: { [authConfig.requestMethod]: (request) => loginManager.handleAvatarUploadRequest(request) },
    [authConfig.profilePasswordPath]: { [HTTP_METHOD_PATCH]: (request) => loginManager.handleChangePasswordRequest(request) },
  };
  const managerUserActions = [authConfig.clearTokensAction, authConfig.viewUserProfileAction,
    authConfig.userAvatarAction, authConfig.userRoleAction, authConfig.resetPasswordAction];
  const managerUserPattern = new RegExp(`^${authConfig.managerUsersPath}/(\\d+)(?:/(${managerUserActions.join('|')}))?$`);

  /** 按已解析的路径分发 HTTP 请求。 */
  function handleRequest(request, response, requestUrl) {
    const requestPath = requestUrl.pathname;
    const requestDetails = { method: request.method, path: requestPath };

    if (requestPath === LLM_CHAT_API.root || requestPath.startsWith(`${LLM_CHAT_API.root}/`)) {
      llmChat.handle(request, requestUrl).then((result) => sendLoginResponse(response, result)).catch((error) => {
        logManager.error(LOG_SOURCE_FILE, LLM_CHAT_REQUEST_FAILURE, { ...requestDetails, error });
        if (!response.headersSent) response.writeHead(mainConfig.serverErrorStatusCode).end(mainConfig.internalServerError);
        else response.destroy();
      });
      return;
    }

    if (requestPath === agentLabPath || requestPath.startsWith(`${agentLabPath}/`)) {
      agentLab.handle(request, requestUrl).then((result) => sendLoginResponse(response, result)).catch((error) => {
        logManager.error(LOG_SOURCE_FILE, AGENT_LAB_REQUEST_FAILURE, { ...requestDetails, error });
        if (!response.headersSent) response.writeHead(mainConfig.serverErrorStatusCode).end(mainConfig.internalServerError);
        else response.destroy();
      });
      return;
    }

    if (Object.hasOwn(authPostHandlers, requestPath)) {
      if (request.method !== authConfig.requestMethod) {
        response.writeHead(mainConfig.methodNotAllowedStatusCode, { [HTTP_HEADER_ALLOW]: authConfig.requestMethod }).end(mainConfig.methodNotAllowedError);
        return;
      }
      Promise.resolve().then(() => authPostHandlers[requestPath](request)).then((loginResponse) => sendLoginResponse(response, loginResponse)).catch((error) => {
        logManager.error(LOG_SOURCE_FILE, '处理登录请求失败', { ...requestDetails, error });
        if (!response.headersSent) {
          response.writeHead(mainConfig.serverErrorStatusCode).end(mainConfig.internalServerError);
        } else {
          response.destroy(error);
        }
      });
      return;
    }

    if (requestPath === authConfig.managerShutdownPath) {
      if (request.method !== authConfig.requestMethod) {
        response.writeHead(mainConfig.methodNotAllowedStatusCode, { [HTTP_HEADER_ALLOW]: authConfig.requestMethod }).end(mainConfig.methodNotAllowedError);
        return;
      }
      const shutdownResponse = getAdminOperationManager().handleServerShutdownRequest(request);
      sendLoginResponse(response, shutdownResponse);
      if (shutdownResponse.statusCode === authConfig.successStatusCode) {
        logManager.info(LOG_SOURCE_FILE, 'HTTP 服务器开始停机');
        pokerRooms.close();
        deductionRooms.close();
        mahjongRooms.close();
        interactionRooms.close();
        server.close(bindLogRequestId((closeError) => {
          if (closeError) logManager.error(LOG_SOURCE_FILE, '关闭 HTTP 服务器失败', { error: closeError });
          getShutdownLifecycleManager().notifyShutdown().then(() => {
            if (!closeError) logManager.info(LOG_SOURCE_FILE, '服务器停机处理已完成');
          }).catch((error) => {
            logManager.error(LOG_SOURCE_FILE, '服务器停机处理失败', { error });
            process.exitCode = 1;
          });
        }));
      }
      return;
    }

    if (Object.hasOwn(profileHandlers, requestPath)) {
      const methods = profileHandlers[requestPath];
      if (!Object.hasOwn(methods, request.method)) {
        response.writeHead(mainConfig.methodNotAllowedStatusCode, { [HTTP_HEADER_ALLOW]: Object.keys(methods).join(', ') }).end(mainConfig.methodNotAllowedError);
        return;
      }
      Promise.resolve().then(() => methods[request.method](request)).then((result) => sendLoginResponse(response, result)).catch((error) => {
        logManager.error(LOG_SOURCE_FILE, '处理用户资料请求失败', { ...requestDetails, error });
        response.writeHead(mainConfig.serverErrorStatusCode).end(mainConfig.internalServerError);
      });
      return;
    }

    let managerResponse;
    const aiUserActionMatch = requestPath.match(new RegExp(`^${authConfig.managerAIUsersPath}/([A-Za-z0-9_-]+)/(${authConfig.managerAIUserCartoonActionsAction}|${authConfig.managerAIUserChibiAnimationsAction}|${authConfig.managerAIUserCreateRoleAction})$`));
    if (requestPath === authConfig.managerAIUsersPath && request.method === HTTP_METHOD_GET) {
      managerResponse = getAIUserManager().handleListAIUsersRequest(request);
    } else if (aiUserActionMatch !== null) {
      const [, aiUserId, action] = aiUserActionMatch;
      if (action === authConfig.managerAIUserCreateRoleAction) {
        if (request.method !== authConfig.requestMethod) {
          sendLoginResponse(response, {
            statusCode: mainConfig.methodNotAllowedStatusCode,
            headers: { [HTTP_HEADER_ALLOW]: authConfig.requestMethod, [HTTP_HEADER_CONTENT_TYPE]: authConfig.jsonContentType },
            body: JSON.stringify({ error: mainConfig.methodNotAllowedError }),
          });
          return;
        }
        managerResponse = getAIUserManager().handleCreateAIUserRoleRequest(request, aiUserId);
      } else if ((action === authConfig.managerAIUserCartoonActionsAction || action === authConfig.managerAIUserChibiAnimationsAction) &&
        request.method === HTTP_METHOD_GET) {
        managerResponse = getAIUserManager().handleGetAIUserResourcesRequest(request, aiUserId, action);
      }
    }
    const userPathMatch = requestPath.match(managerUserPattern);
    if (managerResponse === undefined && requestPath === authConfig.managerUsersPath && request.method === HTTP_METHOD_GET) {
      managerResponse = getLoginManager().handleListUsersRequest(request);
    } else if (userPathMatch !== null && request.method === authConfig.deleteMethod && userPathMatch[2] === undefined) {
      managerResponse = getLoginManager().handleDeleteUserRequest(request, Number(userPathMatch[1]));
    } else if (userPathMatch !== null && request.method === authConfig.requestMethod && userPathMatch[2] === authConfig.clearTokensAction) {
      managerResponse = getLoginManager().handleClearUserTokensRequest(request, Number(userPathMatch[1]));
    } else if (userPathMatch !== null && request.method === HTTP_METHOD_GET && userPathMatch[2] === authConfig.viewUserProfileAction) {
      managerResponse = getLoginManager().handleGetUserProfileRequest(request, Number(userPathMatch[1]));
    } else if (userPathMatch !== null && request.method === HTTP_METHOD_PATCH && userPathMatch[2] === authConfig.viewUserProfileAction) {
      managerResponse = getLoginManager().handleUpdateUserProfileRequest(request, Number(userPathMatch[1]));
    } else if (userPathMatch !== null && request.method === authConfig.requestMethod && userPathMatch[2] === authConfig.userAvatarAction) {
      managerResponse = getLoginManager().handleUploadUserAvatarRequest(request, Number(userPathMatch[1]));
    } else if (userPathMatch !== null && request.method === HTTP_METHOD_PATCH && userPathMatch[2] === authConfig.userRoleAction) {
      managerResponse = getLoginManager().handleUpdateUserRoleRequest(request, Number(userPathMatch[1]));
    } else if (userPathMatch !== null && request.method === authConfig.requestMethod && userPathMatch[2] === authConfig.resetPasswordAction) {
      managerResponse = getLoginManager().handleResetUserPasswordRequest(request, Number(userPathMatch[1]));
    } else if (requestPath === authConfig.managerResetDatabasePath && request.method === authConfig.requestMethod) {
      managerResponse = getAdminOperationManager().handleResetDatabaseRequest(request);
    }
    if (managerResponse !== undefined) {
      Promise.resolve(managerResponse).then((result) => sendLoginResponse(response, result)).catch((error) => {
        logManager.error(LOG_SOURCE_FILE, '处理管理员操作请求失败', { ...requestDetails, error });
        if (!response.headersSent) {
          sendLoginResponse(response, getLoginManager().createAdminOperationErrorResponse());
        } else {
          response.destroy(error);
        }
      });
      return;
    }

    const expiredResponse = getLoginManager().filterRequest(request);
    const requestedExtension = path.extname(requestPath).toLowerCase();
    const isResourceRequest = Object.hasOwn(mainConfig.contentTypes, requestedExtension) &&
      !mainConfig.pageFileExtensions.includes(requestedExtension);
    const isAuthPageRequest = authPagePaths.has(requestPath);
    const isPageRequest = mainConfig.pageFileExtensions.includes(requestedExtension) ||
      (requestedExtension === '' && request.headers[HTTP_HEADER_ACCEPT]?.includes('text/html'));
    if (expiredResponse !== undefined && !isResourceRequest && !isPageRequest && !isAuthPageRequest) {
      sendLoginResponse(response, expiredResponse);
      return;
    }

    if (request.method !== HTTP_METHOD_GET && request.method !== HTTP_METHOD_HEAD) {
      response.writeHead(mainConfig.methodNotAllowedStatusCode, { [HTTP_HEADER_ALLOW]: mainConfig.allowReadMethods }).end(mainConfig.methodNotAllowedError);
      return;
    }

    const expiredPageHeaders = expiredResponse !== undefined && isPageRequest
      ? { [HTTP_HEADER_SET_COOKIE]: `${authConfig.tokenCookieName}=; ${authConfig.cookieAttributes}; Max-Age=0` }
      : {};
    const resourceResponse = requestPath.startsWith(mainConfig.uploadUrlPrefix)
      ? serveUploadedFile(request, response, uploadRoot, requestPath, mainConfig, uploadManager)
      : serveResource(request, response, realResourceRoot, mainConfig, expiredPageHeaders);
    resourceResponse.catch((error) => {
      logManager.error(LOG_SOURCE_FILE, '处理资源请求失败', { ...requestDetails, error });
      if (!response.headersSent) {
        response.writeHead(mainConfig.serverErrorStatusCode).end(mainConfig.internalServerError);
      } else {
        response.destroy(error);
      }
    });
  }

  const server = http.createServer((request, response) => {
    const requestId = randomUUID();
    runWithLogRequestId(requestId, () => {
      let requestUrl;
      try {
        requestUrl = parseRequestUrl(request);
      } catch {
        logHttpRequest(request, response, requestId, undefined, mainConfig);
        response.writeHead(mainConfig.badRequestStatusCode).end(mainConfig.badRequestError);
        return;
      }
      logHttpRequest(request, response, requestId, requestUrl.pathname, mainConfig);
      try {
        handleRequest(request, response, requestUrl);
      } catch (error) {
        logManager.error(LOG_SOURCE_FILE, '分发 HTTP 请求失败', { method: request.method, path: requestUrl.pathname, error });
        if (!response.headersSent) response.writeHead(mainConfig.serverErrorStatusCode).end(mainConfig.internalServerError);
        else response.destroy(error);
      }
    });
  });

  const { PokerRooms } = require('./game/poker/poker_rooms.ts');
  const { DeductionRooms } = require('./game/deduction/deduction_rooms.ts');
  const { MahjongRooms } = require('./game/mahjong/mahjong_rooms.ts');
  const { InteractionRooms } = require('./game/interaction/interaction_rooms.ts');
  const pokerRooms = new PokerRooms(server, { attachUpgrade: false });
  const deductionRooms = new DeductionRooms(server, { attachUpgrade: false });
  const mahjongRooms = new MahjongRooms(server, { attachUpgrade: false });
  const interactionRooms = new InteractionRooms(server, { attachUpgrade: false });
  server.on('upgrade', (request, socket, head) => {
    if (pokerRooms.handleUpgrade(request, socket, head) || deductionRooms.handleUpgrade(request, socket, head)
      || mahjongRooms.handleUpgrade(request, socket, head)
      || interactionRooms.handleUpgrade(request, socket, head)) {
      return;
    }
    socket.end('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n');
  });

  await once(server.listen(port, HTTP_LISTEN_HOST), 'listening');
  const address = server.address();
  server.on('error', (error) => {
    logManager.error(LOG_SOURCE_FILE, 'HTTP 服务器运行错误', { host: address.address, port: address.port, error });
    process.exitCode = 1;
  });
  // 保留供 VS Code 启动配置识别的就绪信号。
  console.log(`${SERVER_READY_PREFIX}${address.port}`);
  logManager.info(LOG_SOURCE_FILE, 'HTTP 服务器已开始监听', { host: address.address, port: address.port });
}

const startup = { stage: '读取主配置', details: { configPath: path.resolve(__dirname, MAIN_CONFIG_PATH) } };
startServer(startup).catch((error) => {
  const portIsInUse = startup.stage === HTTP_LISTEN_STAGE && error?.code === HTTP_ADDRESS_IN_USE;
  const message = portIsInUse
    ? `HTTP 服务器启动失败，端口 ${startup.details.port} 已被占用`
    : `HTTP 服务器启动失败，${startup.stage}时出错`;
  getLogManager().error(LOG_SOURCE_FILE, message, { stage: startup.stage, ...startup.details, error });
  process.exitCode = 1;
});
