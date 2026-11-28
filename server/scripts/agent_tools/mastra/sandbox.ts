import type { SandboxConfig } from './sandbox.config.js';

/** 使用配置的沙箱运行时代码；未设置 runtime 时会抛出错误。 */
async function executeInSandbox(config: Pick<SandboxConfig, 'runtime' | 'options' | 'timeoutMs'>, code: string): Promise<unknown> {
  if (!config.runtime) throw new Error('Configure a Mastra sandbox runtime adapter before executing code');
  return config.runtime.execute(code, { ...config.options, timeout: config.timeoutMs });
}

/** 创建带 LocalSandbox 的 Mastra Workspace；该后端在应用宿主机上执行命令。 */
async function createMastraWorkspace(config: SandboxConfig) {
  const { LocalSandbox, Workspace } = await import('@mastra/core/workspace');
  return new Workspace({ sandbox: new LocalSandbox({ workingDirectory: config.workingDirectory }) });
}

export { createMastraWorkspace, executeInSandbox };
