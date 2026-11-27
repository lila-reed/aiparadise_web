/** 隔离执行环境适配器；实际实现由 LocalSandbox、云沙箱等后端提供。 */
interface SandboxRuntime {
  /** 在沙箱中执行代码，并返回后端定义的执行结果。 */
  execute(code: string, options?: Record<string, unknown>): Promise<unknown>;
}

/** 沙箱配置，包含执行超时、工作目录和后端特定选项。 */
class SandboxConfig {
  /** 创建配置实例；例如设置 `workingDirectory: './agent-workspace'`。 */
  constructor(options: Partial<SandboxConfig> = {}) {
    Object.assign(this, options);
  }

  /** 沙箱执行超时，单位毫秒。 */
  timeoutMs = 10_000;

  /** 创建 LocalSandbox 时使用的工作目录。 */
  workingDirectory = './workspace';

  /** 可注入的实际执行后端。 */
  runtime?: SandboxRuntime;

  /** 传递给执行后端的其他参数。 */
  options: Record<string, unknown> = {};
}

export { SandboxConfig };
export type { SandboxRuntime };
