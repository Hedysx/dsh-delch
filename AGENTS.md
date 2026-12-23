# 版本发布

每次修复或版本变更后，使用命令行完成以下操作，无需用户重复提醒。不要控制桌面。
- 核对远端版本，统一更新 package.json 和 client.js，维护 README 和测试。
- 先 npm pack，再 npm test。检查包内容、敏感信息和版本。测试通过后仅保留最新 dsh-delch 压缩包和当前代码。
- 同步 GitHub main，发布对应标签和 Release，上传相同的 tgz，核对提交及附件摘要后清理旧 Release 和对应版本标签。保留 Git 历史。
- 将同一包发布到 npm，核对 latest 和摘要。保留 npm 历史版本。需要本人审批时明确说明待办，不将暂存当成发布成功。
