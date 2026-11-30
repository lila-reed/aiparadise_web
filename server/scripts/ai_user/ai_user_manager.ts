import type { IncomingMessage } from 'node:http';
import { normalize } from 'node:path';
import aiUserConfig from '../../config/ai_user.json';
import authConfig from '../../config/auth.json';
import { AIUserBase } from './ai_user.js';
import type { AIBaseGroup, AIBaseInfo } from './ai_user.config.js';
import { getLoginManager } from '../login/login_manager.js';
import type { HTTPResponse, LoginManager } from '../login/login_manager.js';

interface AIUserConfiguration {
  constants: {
    base_dir: string;
    icon_images: {
      logo: string;
      portrait: string;
      chibi_waiting: string;
    };
    cartoon_actions: Record<string, string>;
    chibi_animations: Record<string, string>;
  };
  ai_groups: Record<string, AIBaseGroup>;
  ai_base_infos: Record<string, AIBaseInfo>;
}

interface AIUserListEntry {
  aiUser: AIUserBase;
  logoPath: string;
  portraitPath: string;
  chibiWaitingPath: string;
}

const AI_USER_CONFIG = aiUserConfig as AIUserConfiguration;
const HTTP_HEADER_CONTENT_TYPE = 'Content-Type';

/** 管理 AI 基础资料，并提供仅管理员可访问的资料和图片接口。 */
class AIUserManager {
  private readonly loginManager: LoginManager;
  private readonly aiUsers = new Map<string, AIUserBase>();

  public constructor() {
    this.loginManager = getLoginManager();
  }

  /** 读取 AI 配置并为每条基础资料创建 AIUserBase 实例。 */
  public initialize(): void {
    for (const baseInfo of Object.values(AI_USER_CONFIG.ai_base_infos)) {
      const group = AI_USER_CONFIG.ai_groups[baseInfo.groupId];
      if (group === undefined) {
        throw new Error(`AI group not found for base info: ${baseInfo.id}`);
      }
      this.aiUsers.set(baseInfo.id, new AIUserBase(group, baseInfo));
    }
  }

  /** 返回 AI 列表和由 AIUserBase 生成的图片资源 URL。 */
  public handleListAIUsersRequest(request: IncomingMessage): HTTPResponse {
    const deniedResponse = this.loginManager.authorizeAdminRequest(request);
    if (deniedResponse !== undefined) return deniedResponse;

    const aiUsers: AIUserListEntry[] = [...this.aiUsers.values()]
      .sort((left, right) => left.base.sort - right.base.sort)
      .map((aiUser) => ({
        aiUser,
        logoPath: this.getResourceUrl(aiUser, AI_USER_CONFIG.constants.icon_images.logo),
        portraitPath: this.getResourceUrl(aiUser, AI_USER_CONFIG.constants.icon_images.portrait),
        chibiWaitingPath: this.getResourceUrl(aiUser, AI_USER_CONFIG.constants.icon_images.chibi_waiting),
      }));

    return this.createResponse(authConfig.successStatusCode, { aiUsers });
  }

  /** 返回指定 AI 的全部立绘动作或 Q 版动画资源。 */
  public handleGetAIUserResourcesRequest(
    request: IncomingMessage,
    aiUserId: string,
    resourceType: 'cartoon-actions' | 'chibi-animations',
  ): HTTPResponse {
    const deniedResponse = this.loginManager.authorizeAdminRequest(request);
    if (deniedResponse !== undefined) return deniedResponse;

    const aiUser = this.aiUsers.get(aiUserId);
    if (aiUser === undefined) {
      return this.createResponse(authConfig.notFoundStatusCode, { error: authConfig.aiUserNotFoundError });
    }

    const resourceMap = resourceType === 'cartoon-actions'
      ? AI_USER_CONFIG.constants.cartoon_actions
      : AI_USER_CONFIG.constants.chibi_animations;
    const resources = Object.entries(resourceMap).map(([key, relativePath]) => ({
      key,
      path: this.getResourceUrl(aiUser, relativePath),
    }));
    return this.createResponse(authConfig.successStatusCode, { resources });
  }

  private getResourceUrl(aiUser: AIUserBase, relativePath: string): string {
    const imagePath = aiUser.getImagePath(AI_USER_CONFIG.constants.base_dir, relativePath);
    const pathSegments = normalize(imagePath).replaceAll('\\', '/').split('/').filter(Boolean);
    return `/${pathSegments.map((segment) => encodeURIComponent(segment)).join('/')}`;
  }

  private createResponse(statusCode: number, payload: object): HTTPResponse {
    return {
      statusCode,
      headers: { [HTTP_HEADER_CONTENT_TYPE]: authConfig.jsonContentType },
      body: JSON.stringify(payload),
    };
  }
}

let manager: AIUserManager | undefined;

/** 创建并初始化唯一 AIUserManager。 */
function initializeAIUserManager(): void {
  if (manager !== undefined) throw new Error('AIUserManager has already been initialized');
  manager = new AIUserManager();
  manager.initialize();
}

/** 获取已初始化的唯一 AIUserManager。 */
function getAIUserManager(): AIUserManager {
  if (manager === undefined) throw new Error('AIUserManager has not been initialized');
  return manager;
}

export { initializeAIUserManager, getAIUserManager };
export type { AIUserManager };
