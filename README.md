# VoiceLens AI · 用户反馈智能洞察平台 V1.0

VoiceLens AI 面向产品经理、产品运营和客户体验团队。项目源于我在安克创新实习时处理海外用户反馈、复核 AI 标签和统计高频问题的经历。我把这套流程做成了可交互的个人作品，用来演示反馈如何从原文进入分类、人工复核和产品优先级讨论。内置 30 条中英文智能摄像头反馈均为虚构数据。

## 功能与演示流程

1. 首次打开会加载 30 条虚构样例，也可一键加载、上传 UTF-8 CSV 或手动录入反馈。CSV 支持「反馈内容」、`feedback`、`text` 等表头。
2. 查看反馈的分类、情绪、关键词和严重度，以及由当前数据计算的看板、高频问题和优化建议。
3. 从高频问题筛选反馈，或在明细搜索原文和关键词。人工复核后，统计和优先级自动重算。
4. 导出 CSV 明细或 Markdown 分析报告。

| 分析方式 | 手动录入 | CSV 导入与样例 |
| --- | --- | --- |
| 本地规则（默认、公开演示唯一模式） | 支持 | 始终使用本地规则 |
| 百炼 `qwen3.8-flash`（仅本机） | 仅支持单条 | 批量数据继续走本地规则 |

本机的「测试模型连接」每次发送一条虚构反馈，测试结果不写入工作区。模型只输出分类、情绪、关键词和严重度。失败时页面保留草稿，可手动切换到规则分析。

## 技术架构

- **前端**使用 React、TypeScript 和 Vite。规则分析、统计、优先级、安全预警、复核和导出在浏览器中运行。反馈及复核结果保存在当前浏览器对应站点的 `localStorage`。
- **本机模型接口**由 Vite 的 Node 服务提供。同源的 `POST /api/analyze` 接收单条文本，服务端读取 `DASHSCOPE_API_KEY`，再请求百炼的 OpenAI 兼容接口并校验返回字段。仅模型分析和连接测试会向百炼发送反馈文本。发送真实反馈前应先去除敏感信息。
- **公开演示**由 Vercel 静态托管 `dist/`。发布配置会构建 `public-demo` 模式，界面只启用规则分析，部署中没有模型接口或密钥。

每类问题分数为高严重度 × 5 + 中严重度 × 3 + 低严重度 × 1。P0 ≥ 15，P1 为 7–14，P2 ≤ 6。同时为正面和低严重度的反馈不计入问题。单条明确或无法排除的安全信号可独立触发 P0，优先人工复核。情绪占比使用最大余数法，非空数据合计 100%。

## 本地运行

使用 Node.js 24 和 pnpm。进入项目目录后运行：

```sh
pnpm install --frozen-lockfile
pnpm dev
```

打开 [http://127.0.0.1:5173](http://127.0.0.1:5173)。若端口被占用，以终端的 `Local` 地址为准。规则模式无需填写 API Key。

### 可选：在 Mac 上启用本地模型

```sh
(umask 077; cp -n .env.example .env.server.local)
chmod 600 .env.server.local
open -e .env.server.local
```

在「文本编辑」中把 Key 填到 `DASHSCOPE_API_KEY=` 后，按 **⌘S** 保存。默认使用北京公共接口；其他地域或专属业务空间可填写百炼控制台提供的 `DASHSCOPE_BASE_URL`。重启 `pnpm dev` 后，从右上角打开分析模式，进行一次连接测试，再选择「大模型分析」。 [百炼 OpenAI 兼容接口说明](https://help.aliyun.com/zh/model-studio/compatibility-of-openai-with-dashscope)

## 测试记录

- **开发者人工验证**覆盖手动录入、动态看板、关键词搜索、人工复核、优先级重算、报告导出、缺陷修复、真实百炼单条调用、规则与大模型对照实验及 CSV 导入。
- **自动化测试**覆盖中英文规则及否定范围、单条安全风险预警、百分比舍入、CSV 解析、复核后重算，以及使用模拟响应验证模型接口、失败处理和模型结果保留。测试代码位于 `tests/`。
- 当前验证范围是产品功能和缺陷回归。准确率、效率提升和商业收益尚未量化。

```sh
pnpm test
pnpm run build
pnpm run build --mode public-demo
```

如需在本机查看最后一条命令生成的公开版构建，运行 `pnpm preview --mode public-demo`。

## 已知局限

- 规则可能误判反讽、长上下文和新同义词。大模型也可能误判，安全信号和优化建议都需要人工核实。
- 大模型模式仅支持本机单条手动录入。模型可用性取决于百炼地域、业务空间、权限及额度。
- 数据随浏览器与站点保存。本机与线上 Demo 的数据各自独立，清理浏览器数据会删除对应记录。V1.0 通过导出留存结果。
- 内置样例用于演示反馈流程，优先级分值是演示规则，不代表真实客户数据或业务收益。

## 上传 GitHub 与部署 Vercel

1. 在 GitHub 创建一个空仓库，先设为 **Private**，创建时跳过自动添加 README、许可证和 `.gitignore`。复制仓库 HTTPS 地址。 [GitHub 上传指南](https://docs.github.com/en/migrations/importing-source-code/using-the-command-line-to-import-source-code/adding-locally-hosted-code-to-github?platform=mac)
2. 在 Mac 终端进入本项目目录，执行 `git init -b main`。用 `git check-ignore .env.server.local` 确认密钥文件被忽略，再用 `git add --dry-run .` 预览将加入的文件。保留空白的 `.env.example`，把真实密钥、客户反馈及本地导出的报告留在本机。
3. 确认预览列表后，执行以下命令。把 URL 换成你刚复制的仓库地址。

   ```sh
   git add .
   git diff --cached --name-only
   git commit -m "Release VoiceLens AI v1.0"
   git remote add origin https://github.com/YOUR-USERNAME/VoiceLens-AI.git
   git push -u origin main
   ```

4. 在 Vercel 选择 **Add New → Project**，导入该 GitHub 仓库。框架选择 **Vite**，Root Directory 使用仓库根目录，Node.js 选择 **24.x**。项目内的 `vercel.json` 已指定公开版构建命令及输出目录 `dist`。保留默认安装命令，公开项目的 Environment Variables 留空，再点 **Deploy**。 [Vercel 的 Vite 部署说明](https://vercel.com/docs/frameworks/frontend/vite)
5. 用浏览器打开部署地址，确认显示「规则分析模式」、大模型与连接测试按钮不可用，再用虚构样例检查导出。确认后再决定是否将 GitHub 仓库切换为公开。
