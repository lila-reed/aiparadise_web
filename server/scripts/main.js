const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');

const resourceRoot = path.resolve(__dirname, '..', 'resources');
const contentTypes = {
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.ico': 'image/x-icon',
  '.jpeg': 'image/jpeg',
  '.jpg': 'image/jpeg',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain; charset=utf-8',
  '.webp': 'image/webp',
};

function isWithinRoot(filePath, rootPath) {
  const relativePath = path.relative(rootPath, filePath);
  return relativePath === '' ||
    (!relativePath.startsWith(`..${path.sep}`) &&
      relativePath !== '..' &&
      !path.isAbsolute(relativePath));
}

async function serveResource(request, response, realResourceRoot) {
  let pathname;
  try {
    pathname = decodeURIComponent(new URL(request.url, 'http://localhost').pathname);
  } catch {
    response.writeHead(400).end('Bad Request');
    return;
  }

  if (pathname.includes('\0')) {
    response.writeHead(400).end('Bad Request');
    return;
  }

  let requestedPath = path.resolve(realResourceRoot, `.${pathname}`);
  if (!isWithinRoot(requestedPath, realResourceRoot)) {
    response.writeHead(403).end('Forbidden');
    return;
  }

  try {
    requestedPath = await fs.promises.realpath(requestedPath);
  } catch (error) {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') {
      response.writeHead(404).end('Not Found');
      return;
    }
    throw error;
  }

  if (!isWithinRoot(requestedPath, realResourceRoot)) {
    response.writeHead(403).end('Forbidden');
    return;
  }

  let stats = await fs.promises.stat(requestedPath);
  if (stats.isDirectory()) {
    requestedPath = path.join(requestedPath, 'index.html');
    try {
      requestedPath = await fs.promises.realpath(requestedPath);
    } catch (error) {
      if (error.code === 'ENOENT' || error.code === 'ENOTDIR') {
        response.writeHead(404).end('Not Found');
        return;
      }
      throw error;
    }

    if (!isWithinRoot(requestedPath, realResourceRoot)) {
      response.writeHead(403).end('Forbidden');
      return;
    }
    stats = await fs.promises.stat(requestedPath);
  }

  if (!stats.isFile()) {
    response.writeHead(404).end('Not Found');
    return;
  }

  response.writeHead(200, {
    'Content-Length': stats.size,
    'Content-Type': contentTypes[path.extname(requestedPath).toLowerCase()] ||
      'application/octet-stream',
    'Last-Modified': stats.mtime.toUTCString(),
  });

  if (request.method === 'HEAD') {
    response.end();
    return;
  }

  const fileStream = fs.createReadStream(requestedPath);
  fileStream.on('error', (error) => {
    console.error(`Failed to stream ${requestedPath}:`, error);
    response.destroy(error);
  });
  fileStream.pipe(response);
}

async function startServer() {
  const port = process.env.PORT === undefined ? 3000 : Number(process.env.PORT);
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error('PORT must be an integer between 0 and 65535');
  }

  const realResourceRoot = await fs.promises.realpath(resourceRoot);
  const server = http.createServer((request, response) => {
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      response.writeHead(405, { Allow: 'GET, HEAD' }).end('Method Not Allowed');
      return;
    }

    serveResource(request, response, realResourceRoot).catch((error) => {
      console.error('Failed to handle request:', error);
      if (!response.headersSent) {
        response.writeHead(500).end('Internal Server Error');
      } else {
        response.destroy(error);
      }
    });
  });

  server.on('error', (error) => {
    console.error('HTTP server failed:', error);
    process.exitCode = 1;
  });
  server.listen(port, '0.0.0.0', () => {
    const address = server.address();
    console.log(`HTTP server listening on http://localhost:${address.port}`);
  });
}

startServer().catch((error) => {
  console.error('Failed to start HTTP server:', error);
  process.exitCode = 1;
});