const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const authConfig = require('../config/auth.json');
const mainConfig = require('../config/main.json');
require('tsx/cjs');

const { LoginManager } = require('./login/login_manager.ts');
const { AdminOperationManager } = require('./login/admin_operation_manager.ts');
const { SqliteManager } = require('./sqlite/sqlite_manager.ts');
const { UploadManager } = require('./utility/upload_manager.ts');
const { ShutdownLifecycleManager } = require('./utility/shutdown_lifecycle_manager.ts');
const { LogManager } = require('./utility/log_manager.ts');

const LOG_SOURCE_FILE = 'main.js';

const resourceRoot = path.resolve(__dirname, mainConfig.resourceRoot);
const databaseRoot = path.resolve(__dirname, mainConfig.databaseRoot);
const databasePath = path.join(databaseRoot, mainConfig.databaseFileName);
const uploadRoot = path.resolve(__dirname, mainConfig.uploadRoot);
const logManager = new LogManager({
  directory: path.resolve(__dirname, mainConfig.logRoot),
  fileName: mainConfig.logFileName,
  maxFileSizeBytes: mainConfig.logMaxFileSizeBytes,
});

const HTTP_METHOD_GET = 'GET';
const HTTP_METHOD_HEAD = 'HEAD';
const HTTP_METHOD_PATCH = 'PATCH';

const HTTP_HEADER_ALLOW = 'Allow';
const HTTP_HEADER_CONTENT_LENGTH = 'Content-Length';
const HTTP_HEADER_CONTENT_TYPE = 'Content-Type';
const HTTP_HEADER_LAST_MODIFIED = 'Last-Modified';
const HTTP_HEADER_LOCATION = 'Location';
const HTTP_HEADER_SET_COOKIE = 'Set-Cookie';
const HTTP_HEADER_ACCEPT = 'accept';

const FILE_SYSTEM_ERROR_NOT_FOUND = 'ENOENT';
const FILE_SYSTEM_ERROR_NOT_DIRECTORY = 'ENOTDIR';

const URL_SCHEME_HTTP = 'http://';
const LOCALHOST_FALLBACK = 'localhost';

const NULL_CHARACTER = String.fromCharCode(0);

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

async function serveResource(request, response, realResourceRoot, logManager) {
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

  response.writeHead(mainConfig.successStatusCode, {
    [HTTP_HEADER_CONTENT_LENGTH]: stats.size,
    [HTTP_HEADER_CONTENT_TYPE]: mainConfig.contentTypes[path.extname(requestedPath).toLowerCase()] || mainConfig.defaultContentType,
    [HTTP_HEADER_LAST_MODIFIED]: stats.mtime.toUTCString(),
  });

  if (request.method === HTTP_METHOD_HEAD) {
    response.end();
    return;
  }

  const fileStream = fs.createReadStream(requestedPath);
  fileStream.on('error', (error) => {
    logManager.error(LOG_SOURCE_FILE, 'Failed to stream resource file', { filePath: requestedPath, error });
    response.destroy(error);
  });
  fileStream.pipe(response);
}

async function serveUploadedFile(request, response, uploadManager, uploadRoot, requestPath) {
  const filePath = uploadManager.resolvePublicPath(requestPath);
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
  await logManager.initialize();
  logManager.info(LOG_SOURCE_FILE, 'Starting HTTP server');
  await fs.promises.mkdir(databaseRoot, { recursive: true });
  const databaseAlreadyExists = fs.existsSync(databasePath);
  const sqliteManager = new SqliteManager(databasePath, logManager);
  sqliteManager.initialize();
  if (!databaseAlreadyExists) {
    logManager.info(LOG_SOURCE_FILE, 'Created and initialized SQLite database', { databasePath });
  }
  await fs.promises.mkdir(uploadRoot, { recursive: true });
  const uploadManager = new UploadManager(uploadRoot);
  const loginManager = new LoginManager(sqliteManager, authConfig, uploadManager, logManager);
  loginManager.initialize();
  const adminOperationManager = new AdminOperationManager(sqliteManager, logManager);
  const shutdownLifecycleManager = new ShutdownLifecycleManager();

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
          return loginManager.handleLoginRequest(request);
        }
        if (requestPath === authConfig.verifyPath) {
          return loginManager.handleVerifyRequest(request);
        }
        return loginManager.handleLogoutRequest(request);
      }).then((loginResponse) => sendLoginResponse(response, loginResponse)).catch((error) => {
        logManager.error(LOG_SOURCE_FILE, 'Failed to handle login request', { error, method: request.method, url: request.url });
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
      loginManager.handleManagerLoginRequest(request).then((result) => sendLoginResponse(response, result)).catch((error) => {
        logManager.error(LOG_SOURCE_FILE, 'Failed to handle manager login', { error, method: request.method, url: request.url });
        response.writeHead(mainConfig.serverErrorStatusCode).end(mainConfig.internalServerError);
      });
      return;
    }

    if (requestPath === authConfig.managerShutdownPath) {
      if (request.method !== authConfig.requestMethod) {
        response.writeHead(mainConfig.methodNotAllowedStatusCode, { [HTTP_HEADER_ALLOW]: authConfig.requestMethod }).end(mainConfig.methodNotAllowedError);
        return;
      }
      const shutdownResponse = adminOperationManager.handleServerShutdownRequest(request, loginManager);
      sendLoginResponse(response, shutdownResponse);
      if (shutdownResponse.statusCode === authConfig.successStatusCode) {
        server.close(() => {
          shutdownLifecycleManager.notifyShutdown().catch((error) => {
            logManager.error(LOG_SOURCE_FILE, 'Shutdown lifecycle failed', { error });
            process.exitCode = 1;
          });
        });
      }
      return;
    }

    if (requestPath === authConfig.profilePath || requestPath === authConfig.avatarPath) {
      let profileResponse;
      if (requestPath === authConfig.avatarPath && request.method === authConfig.requestMethod) {
        profileResponse = loginManager.handleAvatarUploadRequest(request);
      } else if (requestPath === authConfig.profilePath && request.method === HTTP_METHOD_GET) {
        profileResponse = loginManager.handleGetProfileRequest(request);
      } else if (requestPath === authConfig.profilePath && request.method === HTTP_METHOD_PATCH) {
        profileResponse = loginManager.handleUpdateProfileRequest(request);
      } else {
        response.writeHead(mainConfig.methodNotAllowedStatusCode, { [HTTP_HEADER_ALLOW]: 'GET, PATCH, POST' }).end(mainConfig.methodNotAllowedError);
        return;
      }
      Promise.resolve(profileResponse).then((result) => sendLoginResponse(response, result)).catch((error) => {
        logManager.error(LOG_SOURCE_FILE, 'Failed to handle profile request', { error, method: request.method, url: request.url });
        response.writeHead(mainConfig.serverErrorStatusCode).end(mainConfig.internalServerError);
      });
      return;
    }

    let managerResponse;
    const userPathMatch = requestPath.match(new RegExp(`^${authConfig.managerUsersPath}/(\\d+)(?:/(${authConfig.clearTokensAction}|${authConfig.viewUserProfileAction}))?$`));
    if (requestPath === authConfig.managerUsersPath && request.method === HTTP_METHOD_GET) {
      managerResponse = loginManager.handleListUsersRequest(request);
    } else if (userPathMatch !== null && request.method === authConfig.deleteMethod && userPathMatch[2] === undefined) {
      managerResponse = loginManager.handleDeleteUserRequest(request, Number(userPathMatch[1]));
    } else if (userPathMatch !== null && request.method === authConfig.requestMethod && userPathMatch[2] !== undefined) {
      managerResponse = loginManager.handleClearUserTokensRequest(request, Number(userPathMatch[1]));
    } else if (userPathMatch !== null && request.method === HTTP_METHOD_GET && userPathMatch[2] === authConfig.viewUserProfileAction) {
      managerResponse = loginManager.handleGetUserProfileRequest(request, Number(userPathMatch[1]));
    } else if (requestPath === authConfig.managerResetDatabasePath && request.method === authConfig.requestMethod) {
      managerResponse = adminOperationManager.handleResetDatabaseRequest(request, loginManager);
    }
    if (managerResponse !== undefined) {
      sendLoginResponse(response, managerResponse);
      return;
    }

    const expiredResponse = loginManager.filterRequest(request);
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
      ? serveUploadedFile(request, response, uploadManager, uploadRoot, requestPath)
      : serveResource(request, response, realResourceRoot, logManager);
    resourceResponse.catch((error) => {
      logManager.error(LOG_SOURCE_FILE, 'Failed to handle request', { error, method: request.method, url: request.url });
      if (!response.headersSent) {
        response.writeHead(mainConfig.serverErrorStatusCode).end(mainConfig.internalServerError);
      } else {
        response.destroy(error);
      }
    });
  });

  server.on('error', (error) => {
    logManager.error(LOG_SOURCE_FILE, 'HTTP server failed', { error });
    process.exitCode = 1;
  });
  server.listen(port, '0.0.0.0', () => {
    const address = server.address();
    logManager.info(LOG_SOURCE_FILE, 'HTTP server listening', { address: `http://localhost:${address.port}` });
  });
}

startServer().catch((error) => {
  logManager.error(LOG_SOURCE_FILE, 'Failed to start HTTP server', { error });
  process.exitCode = 1;
});
