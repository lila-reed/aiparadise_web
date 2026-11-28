type ShutdownHandler = () => void | Promise<void>;

const EMPTY_SHUTDOWN_HANDLERS: ShutdownHandler[] = [];

/** 管理服务器退出时供各模块注册和接收通知的生命周期处理器。 */
class ShutdownLifecycleManager {
  private readonly handlers: ShutdownHandler[];
  private shutdownStarted: boolean;

  /** 创建尚未开始停机的生命周期管理器。 */
  public constructor() {
    this.handlers = [...EMPTY_SHUTDOWN_HANDLERS];
    this.shutdownStarted = false;
  }

  /** 注册服务器停机时要通知的模块处理器。 */
  public registerShutdownHandler(handler: ShutdownHandler): void {
    if (this.shutdownStarted) {
      throw new Error('Shutdown lifecycle has already started');
    }
    this.handlers.push(handler);
  }

  /** 顺序通知已注册模块服务器正在停机。 */
  public async notifyShutdown(): Promise<void> {
    if (this.shutdownStarted) return;
    this.shutdownStarted = true;
    for (const handler of this.handlers) {
      await handler();
    }
  }
}

export { ShutdownLifecycleManager };
export type { ShutdownHandler };
