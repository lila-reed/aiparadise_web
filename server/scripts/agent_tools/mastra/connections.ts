import type { ConnectionsConfig } from './connections.config.js';

/** 向已配置的外部服务发起 HTTP 请求，并从环境变量读取可选 Bearer token。 */
async function requestConnection(config: Pick<ConnectionsConfig, 'baseUrl' | 'apiKeyEnv' | 'headers'>, path: string, init: RequestInit = {}): Promise<Response> {
  if (!config.baseUrl) throw new Error('Connection baseUrl is required');
  const key = process.env[config.apiKeyEnv];
  const headers = new Headers({ ...config.headers, ...(init.headers as Record<string, string> | undefined) });
  if (key) headers.set('Authorization', `Bearer ${key}`);
  return fetch(new URL(path, config.baseUrl), { ...init, headers });
}

/** 创建 Mastra MCP 客户端，用于连接远端工具和资源。 */
async function createMastraMcpConnection(config: ConnectionsConfig) {
  const { MCPClient } = await import('@mastra/mcp');
  return new MCPClient({ id: config.id, servers: config.mcpServers as never });
}

export { createMastraMcpConnection, requestConnection };
