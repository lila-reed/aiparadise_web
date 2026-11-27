/** 外部服务连接配置，可设置 HTTP 请求参数或 Mastra MCP server 定义。 */
class ConnectionsConfig {
  /** 创建连接配置；MCP 场景通过 `mcpServers` 描述可用服务器。 */
  constructor(options: Partial<ConnectionsConfig> = {}) {
    Object.assign(this, options);
  }

  /** 外部 HTTP 服务的根地址。 */
  baseUrl = '';

  /** MCP 客户端在 Mastra 中使用的唯一 ID。 */
  id = 'mastra-connection';

  /** 外部服务密钥对应的环境变量名。 */
  apiKeyEnv = 'SERVICE_API_KEY';

  /** 发往 HTTP 服务的附加请求头。 */
  headers: Record<string, string> = {};

  /** 传给 Mastra MCPClient 的 server 定义。 */
  mcpServers: Record<string, unknown> = {};
}

export { ConnectionsConfig };
