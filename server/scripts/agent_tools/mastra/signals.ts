import type { SignalsConfig } from './signals.config.js';

/** 本地事件结构，记录信号标识、类型、目标、数据和创建时间。 */
interface MastraSignal<T = unknown> {
  /** 信号的唯一标识。 */
  id: string;

  /** 信号类型。 */
  type: string;

  /** 可选的目标 ID。 */
  target?: string;

  /** 信号携带的业务数据。 */
  payload: T;

  /** 信号创建时间的 ISO 字符串。 */
  createdAt: string;
}

/** 原生 Mastra Agent 发送信号时使用的线程标识。 */
interface MastraThread {
  /** 资源或用户 ID。 */
  resourceId: string;

  /** 会话线程 ID。 */
  threadId: string;
}

/** 可接收消息信号的最小 Agent 接口。 */
interface SignalAgent {
  /** 将消息发送到指定线程。 */
  sendMessage(message: string, thread: MastraThread): Promise<unknown>;
}

/** 按配置构造一个带唯一 ID 和时间戳的信号对象。 */
function createSignal<T>(config: SignalsConfig, payload: T): MastraSignal<T> {
  return {
    id: globalThis.crypto.randomUUID(),
    type: config.signalType,
    target: config.target || undefined,
    payload,
    createdAt: new Date().toISOString(),
  };
}
/**
 * 向原生 Mastra Agent 线程发送消息信号。
 * `thread` 需同时包含 resourceId 与 threadId，以确定信号所属对话。
 */
async function sendMastraSignal(agent: SignalAgent, message: string, thread: MastraThread) {
  return agent.sendMessage(message, thread);
}

export { createSignal, sendMastraSignal };
export type { MastraSignal, MastraThread, SignalAgent };
