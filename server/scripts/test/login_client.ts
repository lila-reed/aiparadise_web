import assert from 'node:assert/strict';
import { request } from 'node:http';

interface LoginPayload {
  userId: number;
  username: string;
  temporaryId: string;
}

interface LoginResponse {
  statusCode: number;
  body: string;
}

const DEFAULT_HOST = '127.0.0.1';
const DEFAULT_PORT = 3000;
const LOGIN_PATH = '/api/login';
const TEST_USERNAME = 'login-test-user';
const JSON_CONTENT_TYPE = 'application/json';

async function sendLoginRequest(username: string): Promise<LoginResponse> {
  const requestBody = JSON.stringify({ username });
  return new Promise((resolve, reject) => {
    const clientRequest = request({
      hostname: process.env.TEST_HOST ?? DEFAULT_HOST,
      port: Number(process.env.PORT ?? DEFAULT_PORT),
      path: LOGIN_PATH,
      method: 'POST',
      headers: {
        'Content-Type': JSON_CONTENT_TYPE,
        'Content-Length': Buffer.byteLength(requestBody),
      },
    }, (response) => {
      const chunks: Buffer[] = [];
      response.on('data', (chunk: Buffer) => chunks.push(chunk));
      response.on('end', () => resolve({
        statusCode: response.statusCode ?? 0,
        body: Buffer.concat(chunks).toString('utf8'),
      }));
    });
    clientRequest.on('error', reject);
    clientRequest.end(requestBody);
  });
}

async function runLoginClient(): Promise<void> {
  const firstResponse = await sendLoginRequest(TEST_USERNAME);
  assert.equal(firstResponse.statusCode, 200);
  const firstPayload = JSON.parse(firstResponse.body) as LoginPayload;
  assert.equal(firstPayload.username, TEST_USERNAME);
  assert.ok(firstPayload.userId > 0);
  assert.ok(firstPayload.temporaryId.length > 0);

  const secondResponse = await sendLoginRequest(TEST_USERNAME);
  assert.equal(secondResponse.statusCode, 200);
  const secondPayload = JSON.parse(secondResponse.body) as LoginPayload;
  assert.equal(secondPayload.userId, firstPayload.userId);
  assert.notEqual(secondPayload.temporaryId, firstPayload.temporaryId);

  const invalidResponse = await sendLoginRequest('');
  assert.equal(invalidResponse.statusCode, 400);
  console.log('Login client checks passed: user reuse, fresh temporary IDs, and invalid username.');
}

runLoginClient().catch((error: unknown) => {
  console.error('Login client checks failed:', error);
  process.exitCode = 1;
});

export { runLoginClient, sendLoginRequest };
