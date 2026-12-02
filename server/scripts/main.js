const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const authConfig = require('../config/auth.json');
const mainConfig = require('../config/main.json');
require('tsx/cjs');

const { initializeLogManager, getLogManager } = require('./utility/log_manager.ts');
const { initializeSqliteManager } = require('./sqlite/sqlite_manager.ts');
const { initializeUploadManager, getUploadManager } = require('./utility/upload_manager.ts');
const { initializeShutdownLifecycleManager, getShutdownLifecycleManager } = require('./utility/shutdown_lifecycle_manager.ts');
const { initializeLoginManager, getLoginManager } = require('./login/login_manager.ts');
const { initializeAdminOperationManager, getAdminOperationManager } = require('./login/admin_operation_manager.ts');
const { initializeAIUserManager, getAIUserManager } = require('./ai_user/ai_user_manager.ts');

const LOG_SOURCE_FILE = 'main.js';

const resourceRoot = path.resolve(__dirname, mainConfig.resourceRoot);
const databaseRoot = path.resolve(__dirname, mainConfig.databaseRoot);
const databasePath = path.join(databaseRoot, mainConfig.databaseFileName);
const uploadRoot = path.resolve(__dirname, mainConfig.uploadRoot);
const logOptions = {
  directory: path.resolve(__dirname, mainConfig.logRoot),
  fileName: mainConfig.logFileName,
  maxFileSizeBytes: mainConfig.logMaxFileSizeBytes,
};

const HTTP_METHOD_GET = 'GET';
const HTTP_METHOD_HEAD = 'HEAD';
const HTTP_METHOD_PATCH = 'PATCH';

const HTTP_HEADER_ALLOW = 'Allow';
const HTTP_HEADER_CACHE_CONTROL = 'Cache-Control';
const HTTP_HEADER_CONTENT_LENGTH = 'Content-Length';
const HTTP_HEADER_CONTENT_TYPE = 'Content-Type';
const HTTP_HEADER_LAST_MODIFIED = 'Last-Modified';
const HTTP_HEADER_LOCATION = 'Location';
const HTTP_HEADER_SET_COOKIE = 'Set-Cookie';
const HTTP_HEADER_ACCEPT = 'accept';
const NO_STORE_CACHE_CONTROL = 'no-store';
const NO_STORE_EXTENSIONS = new Set(['.html', '.htm', '.js', '.css']);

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

async function serveResource(request, response, realResourceRoot) {
  let pathname;
  try {
    pathname = decodeURIComponent(parseRequestUrl(request).pathname);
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
  };
  if (NO_STORE_EXTENSIONS.has(extension)) {
    responseHeaders[HTTP_HEADER_CACHE_CONTROL] = NO_STORE_CACHE_CONTROL;
  }
  response.writeHead(mainConfig.successStatusCode, responseHeaders);

  if (request.method === HTTP_METHOD_HEAD) {
    response.end();
    return;
  }

  const fileStream = fs.createReadStream(requestedPath);
  fileStream.on('error', (error) => {
    getLogManager().error(LOG_SOURCE_FILE, 'Failed to stream resource file', { filePath: requestedPath, error });
    response.destroy(error);
  });
  fileStream.pipe(response);
}

async function serveUploadedFile(request, response, uploadRoot, requestPath) {
  const filePath = getUploadManager().resolvePublicPath(requestPath);
  if (filePath === undefined) {
    response.writeHead(mainConfig.forbiddenStatusCode).end(mainConfig.forbiddenError);
    return;
  }
  let realFilePath;
  try {
    realFilePath = await fs.promises.realpath(filePath);
  } catch {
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
  else fs.createReadStream(realFilePath).pipe(response);
}

async function startServer() {
  // 启动日志管理器
  await initializeLogManager(logOptions);
  getLogManager().info(LOG_SOURCE_FILE, 'Starting HTTP server');

  // 启动数据库管理器
  await fs.promises.mkdir(databaseRoot, { recursive: true });
  const databaseAlreadyExists = fs.existsSync(databasePath);
  initializeSqliteManager(databasePath);
  if (!databaseAlreadyExists) {
    getLogManager().info(LOG_SOURCE_FILE, 'Created and initialized SQLite database', { databasePath });
  } else {
    getLogManager().info(LOG_SOURCE_FILE, 'SQLite Database initialized');
  }

  // 启动上传文件管理器
  await fs.promises.mkdir(uploadRoot, { recursive: true });
  initializeUploadManager(uploadRoot);

  // 启动其他管理器
  initializeShutdownLifecycleManager();
  initializeLoginManager();
  initializeAdminOperationManager();
  initializeAIUserManager()

  const port = process.env.PORT === undefined ? mainConfig.port : Number(process.env.PORT);
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error(mainConfig.invalidPortError);
  }

  const realResourceRoot = await fs.promises.realpath(resourceRoot);
  const server = http.createServer((request, response) => {
    let requestPath;
    try {
      requestPath = parseRequestUrl(request).pathname;
    } catch {
      response.writeHead(mainConfig.badRequestStatusCode).end(mainConfig.badRequestError);
      return;
    }

    if ([authConfig.loginPath, authConfig.verifyPath, authConfig.logoutPath].includes(requestPath)) {
      if (request.method !== authConfig.requestMethod) {
        response.writeHead(mainConfig.methodNotAllowedStatusCode, { [HTTP_HEADER_ALLOW]: authConfig.requestMethod }).end(mainConfig.methodNotAllowedError);
        return;
      }
      Promise.resolve().then(() => {
        if (requestPath === authConfig.loginPath) {
          return getLoginManager().handleLoginRequest(request);
        }
        if (requestPath === authConfig.verifyPath) {
          return getLoginManager().handleVerifyRequest(request);
        }
        return getLoginManager().handleLogoutRequest(request);
      }).then((loginResponse) => sendLoginResponse(response, loginResponse)).catch((error) => {
        getLogManager().error(LOG_SOURCE_FILE, 'Failed to handle login request', { error, method: request.method, url: request.url });
        if (!response.headersSent) {
          response.writeHead(mainConfig.serverErrorStatusCode).end(mainConfig.internalServerError);
        } else {
          response.destroy(error);
        }
      });
      return;
    }

    if (requestPath === authConfig.managerLoginPath) {
      if (request.method !== authConfig.requestMethod) {
        response.writeHead(mainConfig.methodNotAllowedStatusCode, { [HTTP_HEADER_ALLOW]: authConfig.requestMethod }).end(mainConfig.methodNotAllowedError);
        return;
      }
      getLoginManager().handleManagerLoginRequest(request).then((result) => sendLoginResponse(response, result)).catch((error) => {
        getLogManager().error(LOG_SOURCE_FILE, 'Failed to handle manager login', { error, method: request.method, url: request.url });
        response.writeHead(mainConfig.serverErrorStatusCode).end(mainConfig.internalServerError);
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
        server.close(() => {
          getShutdownLifecycleManager().notifyShutdown().catch((error) => {
            getLogManager().error(LOG_SOURCE_FILE, 'Shutdown lifecycle failed', { error });
            process.exitCode = 1;
          });
        });
      }
      return;
    }

    if (requestPath === authConfig.profilePath || requestPath === authConfig.avatarPath) {
      let profileResponse;
      if (requestPath === authConfig.avatarPath && request.method === authConfig.requestMethod) {
        profileResponse = getLoginManager().handleAvatarUploadRequest(request);
      } else if (requestPath === authConfig.profilePath && request.method === HTTP_METHOD_GET) {
        profileResponse = getLoginManager().handleGetProfileRequest(request);
      } else if (requestPath === authConfig.profilePath && request.method === HTTP_METHOD_PATCH) {
        profileResponse = getLoginManager().handleUpdateProfileRequest(request);
      } else {
        response.writeHead(mainConfig.methodNotAllowedStatusCode, { [HTTP_HEADER_ALLOW]: 'GET, PATCH, POST' }).end(mainConfig.methodNotAllowedError);
        return;
      }
      Promise.resolve(profileResponse).then((result) => sendLoginResponse(response, result)).catch((error) => {
        getLogManager().error(LOG_SOURCE_FILE, 'Failed to handle profile request', { error, method: request.method, url: request.url });
        response.writeHead(mainConfig.serverErrorStatusCode).end(mainConfig.internalServerError);
      });
      return;
    }

    let managerResponse;
    const aiUserResourceMatch = requestPath.match(new RegExp(`^${authConfig.managerAIUsersPath}/([A-Za-z0-9_-]+)/(${authConfig.managerAIUserCartoonActionsAction}|${authConfig.managerAIUserChibiAnimationsAction})$`));
    if (requestPath === authConfig.managerAIUsersPath && request.method === HTTP_METHOD_GET) {
      managerResponse = getAIUserManager().handleListAIUsersRequest(request);
    } else if (aiUserResourceMatch !== null && request.method === HTTP_METHOD_GET) {
      const resourceType = aiUserResourceMatch[2] === authConfig.managerAIUserCartoonActionsAction
        ? authConfig.managerAIUserCartoonActionsAction
        : authConfig.managerAIUserChibiAnimationsAction;
      managerResponse = getAIUserManager().handleGetAIUserResourcesRequest(request, aiUserResourceMatch[1], resourceType);
    }
    const userPathMatch = requestPath.match(new RegExp(`^${authConfig.managerUsersPath}/(\\d+)(?:/(${authConfig.clearTokensAction}|${authConfig.viewUserProfileAction}))?$`));
    if (managerResponse === undefined && requestPath === authConfig.managerUsersPath && request.method === HTTP_METHOD_GET) {
      managerResponse = getLoginManager().handleListUsersRequest(request);
    } else if (userPathMatch !== null && request.method === authConfig.deleteMethod && userPathMatch[2] === undefined) {
      managerResponse = getLoginManager().handleDeleteUserRequest(request, Number(userPathMatch[1]));
    } else if (userPathMatch !== null && request.method === authConfig.requestMethod && userPathMatch[2] !== undefined) {
      managerResponse = getLoginManager().handleClearUserTokensRequest(request, Number(userPathMatch[1]));
    } else if (userPathMatch !== null && request.method === HTTP_METHOD_GET && userPathMatch[2] === authConfig.viewUserProfileAction) {
      managerResponse = getLoginManager().handleGetUserProfileRequest(request, Number(userPathMatch[1]));
    } else if (requestPath === authConfig.managerResetDatabasePath && request.method === authConfig.requestMethod) {
      managerResponse = getAdminOperationManager().handleResetDatabaseRequest(request);
    }
    if (managerResponse !== undefined) {
      sendLoginResponse(response, managerResponse);
      return;
    }

    const expiredResponse = getLoginManager().filterRequest(request);
    const requestedExtension = path.extname(requestPath).toLowerCase();
    const isResourceRequest = Object.hasOwn(mainConfig.contentTypes, requestedExtension) &&
      !mainConfig.pageFileExtensions.includes(requestedExtension);
    const isLoginPageRequest = requestPath === authConfig.loginPagePath;
    const isManagerPageRequest = requestPath === authConfig.managerPagePath;
    const isPageRequest = mainConfig.pageFileExtensions.includes(requestedExtension) ||
      (requestedExtension === '' && request.headers[HTTP_HEADER_ACCEPT]?.includes('text/html'));
    if (expiredResponse !== undefined && isPageRequest && !isLoginPageRequest) {
      response.writeHead(mainConfig.redirectStatusCode, {
        [HTTP_HEADER_LOCATION]: isManagerPageRequest
          ? authConfig.managerLoginExpiredPagePath
          : authConfig.expiredLoginPagePath,
        [HTTP_HEADER_SET_COOKIE]: `${authConfig.tokenCookieName}=; ${authConfig.cookieAttributes}; Max-Age=0`,
      }).end();
      return;
    }
    if (expiredResponse !== undefined && !isResourceRequest && !isLoginPageRequest) {
      sendLoginResponse(response, expiredResponse);
      return;
    }

    if (request.method !== HTTP_METHOD_GET && request.method !== HTTP_METHOD_HEAD) {
      response.writeHead(mainConfig.methodNotAllowedStatusCode, { [HTTP_HEADER_ALLOW]: mainConfig.allowReadMethods }).end(mainConfig.methodNotAllowedError);
      return;
    }

    const resourceResponse = requestPath.startsWith(mainConfig.uploadUrlPrefix)
      ? serveUploadedFile(request, response, uploadRoot, requestPath)
      : serveResource(request, response, realResourceRoot);
    resourceResponse.catch((error) => {
      getLogManager().error(LOG_SOURCE_FILE, 'Failed to handle request', { error, method: request.method, url: request.url });
      if (!response.headersSent) {
        response.writeHead(mainConfig.serverErrorStatusCode).end(mainConfig.internalServerError);
      } else {
        response.destroy(error);
      }
    });
  });

  server.on('error', (error) => {
    getLogManager().error(LOG_SOURCE_FILE, 'HTTP server failed', { error });
    process.exitCode = 1;
  });
  server.listen(port, '0.0.0.0', () => {
    const address = server.address();
    console.log(`${SERVER_READY_PREFIX}${address.port}`);
    getLogManager().info(LOG_SOURCE_FILE, `HTTP server listening on http://localhost:${address.port}`);
  });
}

startServer().catch((error) => {
  getLogManager().error(LOG_SOURCE_FILE, 'Failed to start HTTP server', { error });
  process.exitCode = 1;
});
