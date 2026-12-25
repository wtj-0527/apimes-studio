import type { Item } from './model'
import { CHAT_UPLOAD_LIMITS } from '../../../src/shared/agent-session/agent-session-attachments'

export const mb = (bytes: number) => Number((bytes / 1000000).toFixed(1))
export function issue(error: Item['error'] | 'legacy' | 'retry' | 'restart' | 'disk', zh: boolean) {
  const messages = {
    size: [
      `超过 ${mb(CHAT_UPLOAD_LIMITS.fileBytes)} MB，未加入`,
      `Over ${mb(CHAT_UPLOAD_LIMITS.fileBytes)} MB, not added`
    ],
    total: [
      `合计超过 ${mb(CHAT_UPLOAD_LIMITS.batchBytes)} MB，未加入`,
      `Total exceeds ${mb(CHAT_UPLOAD_LIMITS.batchBytes)} MB, not added`
    ],
    count: ['超过 20 项，未加入', 'Over 20 items, not added'],
    images: ['图片超过限制，未加入', 'Image limit exceeded, not added'],
    read: ['读取失败，未加入', 'Could not read, not added'],
    type: ['类型不支持，未加入', 'Unsupported type, not added'],
    text: ['文字太长，未加入', 'Text too long, not added'],
    space: ['本机空间不足，未加入', 'Not enough storage, not added'],
    disk: ['电脑空间不足，请清理后重试', 'Free up space on the computer and retry'],
    retry: ['上传中断，请重试', 'Upload paused. Retry'],
    restart: ['电脑已清理临时文件，正在重新上传', 'Temporary file expired. Restarting upload'],
    legacy: ['这台电脑需要更新后才能接收更大的文件', 'Update this computer to receive larger files']
  }
  return messages[error ?? 'read'][zh ? 0 : 1]
}
