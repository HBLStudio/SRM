import 'dotenv/config';
import path from 'node:path';
export type Config = {
  env: 'development'|'test'|'production'; origin: string; databaseUrl: string; port: number; host: string;
  pushSecret: string; pushKeyId: string; sourceEnv: string; dataScope: string;
  aibjBaseUrl: string; attachmentDir: string;
  sessionHours: number; feishuAppId: string; feishuAppSecret: string; feishuRedirect: string;
  feishuNotifyEnabled: boolean; feishuLocalPreview?: boolean;
};
export function loadConfig(): Config {
  const env = process.env.APP_ENV ?? 'development';
  if (!['development','test','production'].includes(env)) throw new Error('运行环境无效');
  const defaultAttachmentBase = process.env.DOTENV_CONFIG_PATH ? path.dirname(path.resolve(process.env.DOTENV_CONFIG_PATH)) : process.cwd();
  const rawAttachmentDir = (process.env.ATTACHMENT_STORAGE_DIR ?? '').trim();
  const attachmentDir = rawAttachmentDir ? path.resolve(defaultAttachmentBase, rawAttachmentDir) : path.resolve(defaultAttachmentBase, env === 'production' ? '.local/attachments' : 'data/attachments');
  const config: Config = {
    env: env as Config['env'], origin: process.env.APP_ORIGIN ?? 'http://127.0.0.1:4317',
    databaseUrl: process.env.DATABASE_URL ?? '', port: Number(process.env.PORT ?? 4318), host: process.env.HOST ?? '127.0.0.1',
    pushSecret: process.env.AIBJ_PUSH_SECRET ?? '', pushKeyId: process.env.AIBJ_KEY_ID ?? '',
    sourceEnv: process.env.AIBJ_SOURCE_ENV ?? '开发', dataScope: process.env.AIBJ_DATA_SCOPE ?? '隔离测试',
    aibjBaseUrl: (process.env.AIBJ_API_BASE_URL ?? '').trim().replace(/\/+$/, ''),
    attachmentDir,
    sessionHours: Number(process.env.SESSION_HOURS ?? 12), feishuAppId: process.env.FEISHU_APP_ID ?? '',
    feishuAppSecret: process.env.FEISHU_APP_SECRET ?? '', feishuRedirect: process.env.FEISHU_REDIRECT_URI ?? '',
    feishuNotifyEnabled: (process.env.FEISHU_NOTIFY_ENABLED ?? '').trim().toLowerCase() === 'true',
    feishuLocalPreview: process.env.FEISHU_LOCAL_PREVIEW_ENABLED === 'true'
  };
  if (!config.databaseUrl) throw new Error('请配置独立业务数据库');
  if (config.pushSecret.length < 32 || !config.pushKeyId) throw new Error('请配置至少32位的独立推送密钥和密钥编号');
  if (!Number.isInteger(config.sessionHours) || config.sessionHours < 1 || config.sessionHours > 72) throw new Error('会话时长应在1至72小时之间');
  if (env === 'production' && (!config.origin.startsWith('https://') || config.sourceEnv !== '正式' || config.dataScope !== '正式业务')) throw new Error('正式环境必须使用 HTTPS 和正式推送范围');
  return config;
}
