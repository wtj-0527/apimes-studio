# Home 聊天里的 Bot 文件回复

可行。预计 3–5 人日，范围为本机 Bot 向当前 Home 会话发送文件，桌面和已配对手机均可读取。暂不包含远端 Bot 从另一台机器上传，也不引入云端文件托管。

## 实现顺序

1. CLI 与路由（约 1 日）。在 `src/cli/bots/bot-reply.ts`、`src/cli/specs/bot.ts` 和 `src/main/runtime/rpc/methods/connectors/connector.ts` 区分 Home 和外部会话。现有文件回复依赖外部线程上传槽。由主机根据唤醒上下文确认 Home 身份，支持 `bot reply --file ... [--text ...]`，保留外部服务的上传协议。拒绝指定其他会话、远端路径和未授权调用。外部上传失败时禁止转投 Home。
2. 存储与消息（1–2 日）。在 `src/main/bots/bot-structured-session-wiring.ts` 接入当前会话，提取 `src/main/bots/bot-item-comment-attachments.ts` 和 `bot-attachment-images.ts` 的文件准入与引用逻辑。只允许本地受信 CLI 提交有权读取的常规文件，复用图片限制、文件数量和可配置大小限制。复制到附件库后绑定会话，写入带文件引用的独立回复事件。按 postId 去重，失败撤销新绑定，让清理任务回收孤儿文件。验证重启后仍能读取，避免最终回复重复发文件。
3. 展示与验收（1–2 日）。复用桌面聊天文件引用和手机 `mobile/src/files/attachments/SaveAttachment.tsx`、`mobile/src/platform/host-file-handoff/native-host-file-handoff.ts`。核对共享会话的读取权限，测试越权、超限、重试、取消、跨端下载哈希和外部线程回归。更新 `src/cli/skills/guides/apimes-studio-cli/references/bots.md`。如需远端上传，另估 2–3 日用于分块上传、配额及断线清理。
