import { createWriteStream } from 'node:fs';
import { mkdir, rename, stat } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { Writable } from 'node:stream';
import winston from 'winston';

const LOG_SOURCE_FILE = 'log_manager.ts';
type LogLevel = 'error' | 'warn' | 'info' | 'debug';
type LogMetadata = Record<string, unknown>;

interface LogManagerOptions {
  directory: string;
  fileName: string;
  maxFileSizeBytes: number;
}

class RotatingLogStream extends Writable {
  private readonly filePath: string;
  private readonly directory: string;
  private readonly maxFileSizeBytes: number;
  private currentSize: number;

  public constructor(directory: string, fileName: string, maxFileSizeBytes: number, currentSize: number) {
    super();
    this.directory = directory;
    this.filePath = join(directory, fileName);
    this.maxFileSizeBytes = maxFileSizeBytes;
    this.currentSize = currentSize;
  }

  public static async prepare(options: LogManagerOptions): Promise<RotatingLogStream> {
    await mkdir(options.directory, { recursive: true });
    const filePath = join(options.directory, options.fileName);
    let currentSize = 0;
    try {
      const fileStats = await stat(filePath);
      if (fileStats.isFile()) {
        await RotatingLogStream.renameWithTimestamp(options.directory, filePath, options.fileName);
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
    try {
      currentSize = (await stat(filePath)).size;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
    return new RotatingLogStream(options.directory, options.fileName, options.maxFileSizeBytes, currentSize);
  }

  private static async renameWithTimestamp(directory: string, filePath: string, fileName: string): Promise<void> {
    const extensionIndex = fileName.lastIndexOf('.');
    const stem = extensionIndex > 0 ? fileName.slice(0, extensionIndex) : fileName;
    const extension = extensionIndex > 0 ? fileName.slice(extensionIndex) : '';
    const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
    let index = 0;
    let backupPath: string;
    do {
      const suffix = index === 0 ? '' : `-${index}`;
      backupPath = join(directory, `${stem}-${timestamp}${suffix}${extension}`);
      index += 1;
      try {
        await stat(backupPath);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
          await rename(filePath, backupPath);
          return;
        }
        throw error;
      }
    } while (true);
  }

  private async rotate(): Promise<void> {
    await RotatingLogStream.renameWithTimestamp(this.directory, this.filePath, basename(this.filePath));
    this.currentSize = 0;
  }

  public override _write(chunk: Buffer | string, encoding: BufferEncoding, callback: (error?: Error | null) => void): void {
    const data = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, encoding);
    const write = async (): Promise<void> => {
      if (this.currentSize > 0 && this.currentSize + data.length >= this.maxFileSizeBytes) await this.rotate();
      await new Promise<void>((resolve, reject) => {
        const fileStream = createWriteStream(this.filePath, { flags: 'a' });
        fileStream.once('error', reject);
        fileStream.end(data, resolve);
      });
      this.currentSize += data.length;
    };
    write().then(() => callback(), (error: Error) => callback(error));
  }
}

/** 统一管理控制台和文件日志，并在启动及达到文件大小上限时归档日志*/
class LogManager {
  private readonly logger: winston.Logger;
  private readonly options: LogManagerOptions;

  public constructor(options: LogManagerOptions) {
    if (!Number.isInteger(options.maxFileSizeBytes) || options.maxFileSizeBytes <= 0) {
      throw new Error('maxFileSizeBytes must be a positive integer');
    }
    this.options = options;
    this.logger = winston.createLogger({
      levels: winston.config.npm.levels,
      level: 'info',
      format: winston.format.combine(
        winston.format.errors({ stack: true }),
        winston.format.timestamp(),
        winston.format.printf((info) => {
          const { timestamp, source, level, message, ...metadata } = info;
          const details = Object.keys(metadata).length === 0 ? '' : ` ${JSON.stringify(metadata)}`;
          return `${timestamp} [${source}] ${level}: ${message}${details}`;
        }),
      ),
      transports: [new winston.transports.Console()],
    });
  }

  /** 准备日志目录、归档上次运行的日志并挂载文件输出*/
  public async initialize(): Promise<void> {
    const stream = await RotatingLogStream.prepare(this.options);
    this.logger.add(new winston.transports.Stream({ stream }));
    this.info(LOG_SOURCE_FILE, '日志管理器已初始化', { directory: this.options.directory, fileName: this.options.fileName });
  }

  public error(source: string, message: string, metadata?: LogMetadata): void { this.write('error', source, message, metadata); }
  public warn(source: string, message: string, metadata?: LogMetadata): void { this.write('warn', source, message, metadata); }
  public info(source: string, message: string, metadata?: LogMetadata): void { this.write('info', source, message, metadata); }
  public debug(source: string, message: string, metadata?: LogMetadata): void { this.write('debug', source, message, metadata); }

  public close(): void { this.logger.close(); }

  private write(level: LogLevel, source: string, message: string, metadata?: LogMetadata): void {
    const safeMetadata = Object.fromEntries(Object.entries(metadata ?? {}).map(([key, value]) => [
      key,
      value instanceof Error ? { name: value.name, message: value.message, stack: value.stack } : value,
    ]));
    this.logger.log(level, message, { ...safeMetadata, source });
  }
}

let logManager: LogManager | undefined;

/** 使用给定配置创建并初始化唯一日志管理器。 */
async function initializeLogManager(options: LogManagerOptions): Promise<void> {
  if (logManager !== undefined) throw new Error('LogManager has already been initialized');
  const manager = new LogManager(options);
  await manager.initialize();
  logManager = manager;
}

/** 获取已初始化的唯一日志管理器。 */
function getLogManager(): LogManager {
  if (logManager === undefined) throw new Error('LogManager has not been initialized');
  return logManager;
}

export { initializeLogManager, getLogManager, LogManager };
