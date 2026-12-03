import { createHash, randomUUID } from 'node:crypto';
import { lstat, mkdir, readFile, realpath, rename, unlink, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { REPLAY_FILE_EXTENSION, SNAKE01_MATCH } from '../../../resources/scripts/common/agent_lab_protocol.js';
import { AGENT_ID_PATTERN, FILE_NOT_FOUND, UTF8_ENCODING } from './agent_constants.js';

const BIN_DIRECTORY = fileURLToPath(new URL('../../../../.bin', import.meta.url));
const UUID_PATTERN = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const DRAFT_FILE = SNAKE01_MATCH.botFile;
const FINAL_FILE = 'final_bot.js';
const TEMP_EXTENSION = '.tmp';
const MAX_REPLAY_BYTES = 12 * 1024 * 1024;
const HASH_ALGORITHM = 'sha256';
const HASH_ENCODING = 'hex';
const CREATE_FILE_EXCLUSIVELY = 'wx';
const REGULAR_FILE_LINK_COUNT = 1;
const INVALID_REPLAY_ID = '对局 ID 无效';
const REPLAY_VERSION_FIELD = 'formatVersion';

/** 校验服务器生成的工作区和对局 ID。 */
function isArtifactId(value: string): boolean {
  return UUID_PATTERN.test(value);
}

/** 计算源码指纹，用于约束测试和提交针对同一个版本。 */
function hashSource(source: string): string {
  return createHash(HASH_ALGORITHM).update(source).digest(HASH_ENCODING);
}

/** 仅管理隔离目录内几个固定名称的文件，工具不上收路径参数。 */
class AgentWorkspace {
  /** 创建指向已验证目录的工作区。 */
  private constructor(private readonly directory: string, private readonly maxSourceBytes: number) {}

  /** 创建 `.bin` 下的私有任务目录，或安全地重新打开已有目录。 */
  public static async open(directoryName: string, runId: string, maxSourceBytes: number, create = false): Promise<AgentWorkspace> {
    if (!isArtifactId(runId) || !AGENT_ID_PATTERN.test(directoryName)) throw new Error('工作区标识无效');
    if (create) await mkdir(BIN_DIRECTORY, { recursive: true });
    const base = await this.requireDirectory(BIN_DIRECTORY);
    const root = join(base, directoryName);
    if (create) await mkdir(root, { recursive: true });
    const safeRoot = await this.requireDirectory(root, base);
    const directory = join(safeRoot, runId);
    if (create) await mkdir(directory);
    return new AgentWorkspace(await this.requireDirectory(directory, safeRoot), maxSourceBytes);
  }

  /** 拒绝符号链接、挂接点以及解析到预期父目录以外的目录。 */
  private static async requireDirectory(path: string, parent?: string): Promise<string> {
    if (!(await lstat(path)).isDirectory()) throw new Error('工作区必须是实际目录');
    const canonical = await realpath(path);
    if (parent !== undefined && dirname(canonical) !== parent) throw new Error('工作区目录超出允许范围');
    return canonical;
  }

  /** 读取当前候选内容。 */
  public readDraft(): Promise<string> { return this.readArtifact(DRAFT_FILE, this.maxSourceBytes); }

  /** 将候选原子地保存到工作区，再返回实际写入版本的哈希。 */
  public async writeDraft(source: string): Promise<string> {
    if (!source.trim() || Buffer.byteLength(source) > this.maxSourceBytes) throw new Error('候选源码为空或超出体积限制');
    await this.writeArtifact(DRAFT_FILE, source);
    return hashSource(source);
  }

  /** 保存已提交的源码，后续网页只读取这份文件。 */
  public async writeFinal(source: string): Promise<void> { await this.writeArtifact(FINAL_FILE, source); }

  /** 验证成品与最后提交时的内容一致。 */
  public async readFinal(expectedHash: string): Promise<string> {
    const source = await this.readArtifact(FINAL_FILE, this.maxSourceBytes);
    if (hashSource(source) !== expectedHash) throw new Error('已提交源码校验失败');
    return source;
  }

  /** 使用 Snake01 回放入口所需的根级数据集保存录像。 */
  public async writeReplay(id: string, dataset: object): Promise<void> {
    if (!isArtifactId(id)) throw new Error(INVALID_REPLAY_ID);
    await this.writeArtifact(`${id}${REPLAY_FILE_EXTENSION}`, JSON.stringify(dataset));
  }

  /** 读取根级录像数据集，兼容早期保存的模拟响应包。 */
  public async readReplay(id: string): Promise<string> {
    if (!isArtifactId(id)) throw new Error(INVALID_REPLAY_ID);
    const json = await this.readArtifact(`${id}${REPLAY_FILE_EXTENSION}`, MAX_REPLAY_BYTES);
    const stored = JSON.parse(json) as { formatVersion?: unknown; replay?: object } | null;
    if (stored && !Object.hasOwn(stored, REPLAY_VERSION_FIELD) && stored.replay) {
      return JSON.stringify(stored.replay);
    }
    return json;
  }

  /** 确保读入的是工作区内的普通文件。 */
  private async readArtifact(name: string, maxBytes: number): Promise<string> {
    const filename = join(this.directory, name);
    const stats = await lstat(filename);
    if (!stats.isFile() || stats.nlink !== REGULAR_FILE_LINK_COUNT || stats.size > maxBytes || await realpath(filename) !== filename) {
      throw new Error('无法读取工作区文件');
    }
    return readFile(filename, UTF8_ENCODING);
  }

  /** 写入由服务端选择的临时文件，再替换固定目标。 */
  private async writeArtifact(name: string, contents: string): Promise<void> {
    const temp = join(this.directory, `${randomUUID()}${TEMP_EXTENSION}`);
    await writeFile(temp, contents, { encoding: UTF8_ENCODING, flag: CREATE_FILE_EXCLUSIVELY });
    try {
      await rename(temp, join(this.directory, name));
    } finally {
      await unlink(temp).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== FILE_NOT_FOUND) throw error;
      });
    }
  }
}

export { AgentWorkspace, hashSource, isArtifactId };
