# DeepSeek Balance

[![CI](https://github.com/varenyzc1/ds-balance/actions/workflows/ci.yml/badge.svg)](https://github.com/varenyzc1/ds-balance/actions/workflows/ci.yml) [![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE) [![在线演示](https://img.shields.io/badge/%E5%9C%A8%E7%BA%BF%E6%BC%94%E7%A4%BA-GitHub%20Pages-4d6bfe.svg)](https://varenyzc1.github.io/ds-balance/)

**给团队用的 DeepSeek API 预算与用量管理工具。** 管理员为每个 API Key 分配预算；成员打开网页、粘贴自己的 Key，就能看到用了多少、还剩多少，不用注册账号，也不用登录官方后台。额度不足或官方 Token 过期时，飞书机器人会自动提醒。

![用户端：粘贴 Key 查看用量与剩余额度](docs/screenshots/portal-report.png)

**[在线演示 →](https://varenyzc1.github.io/ds-balance/)** 直接在浏览器里体验用户端和管理端（示例数据，不连接任何服务，底部可切换两端）。

> 本项目与 DeepSeek 官方无关，是社区开发的自托管工具。部分数据通过 DeepSeek 平台网页使用的接口读取，官方可能随时调整，详见[已知限制](#已知限制)。

## 目录

- [解决什么问题](#解决什么问题)
- [功能](#功能)
- [截图](#截图)
- [五分钟体验](#五分钟体验)
- [部署](#部署)
- [使用](#使用)
- [记账规则](#记账规则)
- [安全与权限](#安全与权限)
- [开发](#开发)
- [已知限制](#已知限制)
- [许可证](#许可证)

## 解决什么问题

DeepSeek 官方的计费单位是**账号**：一个账号下的所有 API Key 共用同一个钱包，官方不能给单个 Key 设额度，也看不到“这个 Key 还能用多少”。团队共用一个账号时，常会遇到这些麻烦：

| 痛点                                                     | DeepSeek Balance 的做法                                                                 |
| -------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| 想给每个人、每个项目一份预算，官方做不到                 | 为每个 Key 记一本**内部预算账**：剩余额度 = 分配预算 − 已同步消费                       |
| 成员想知道自己用了多少，只能找管理员截图，或共享官方账号 | **用户端**：成员粘贴自己的完整 Key 即可查看消费趋势、模型明细和剩余额度，无需账号       |
| 额度快用完了才发现                                       | **飞书告警**：Key 剩余预算低于阈值时自动推送；成员也能用自己的飞书机器人订阅自己的 Key  |
| 想定期看团队花了多少                                     | **每日日报**：每天定时推送昨日各 Key 的消费、请求次数和剩余额度                         |
| 团队有好几个官方账号，要分别登录查看                     | **管理端**集中接入多个官方账号，统一展示余额、同步状态和按 Key 的消费                   |
| 官方登录 Token 过期后，数据悄悄停止更新                  | **同步失败告警**：同步失败（最常见的是 Token 过期）会通知管理群，恢复后再发一条“已恢复” |

适合**小团队、工作室或公司内部**，用一个或几个 DeepSeek 账号给多名成员或多个项目分配 API 用量的场景。

## 功能

**用户端（`/`，成员使用，无需登录）**

- 一次粘贴一个或多个 API Key，合并查看消费金额、请求次数、Tokens 和每日消费柱状图（可按模型或按 Key 分组）。
- 显示每个 Key 的预算、已用和剩余额度，并按近 7 天日均消费预估还能用几天、哪天用完。
- 消费金额、请求次数和 Tokens 与上一周期对比（本月对上月同期，其他区间对紧挨着的前一段同样天数）。
- 按当前分组（API Key 或调用类型）把每日明细导出为 CSV。
- 可以点 Key 前的眼睛图标暂时隐藏它，隐藏的 Key 不参与查询。
- 查询时如果数据超过 5 分钟没更新，会先向官方同步再返回。
- 可选择让浏览器记住 Key（默认不记住）。
- 可用自己的飞书自建应用订阅低余额告警和每日用量日报。
- 适配手机。

**管理端（`/admin`，仅管理员）**

- 接入多个 DeepSeek 官方账号，查看充值余额、赠送余额和同步状态。
- 自动导入官方 Key 列表，为每个 Key 设置预算、告警阈值和归属人。
- 全团队用量总览，可按时间、币种和 Key 筛选。
- 飞书告警与日报（企业自建应用机器人，消息卡片样式）。
- 用量异常提醒：监控中的 Key 今日消费达到近 7 天日均的指定倍数（且不低于设定金额）时推送，每个 Key 每天最多一次。
- 官方同步失败时区分原因：登录 Token 失效、官方接口变更（需要升级本程序）、网络暂时不通，分别给出处理建议和告警。
- 预算调整记录：每次登记 Key、修改预算或告警阈值都会记下操作人、前后金额和说明。
- 总览页同样提供上一周期对比、预算预估和 CSV 导出。
- 同步频率、日志保留时间和审计日志。

**浏览器插件（Chrome / Edge，管理员使用）**

- 在 DeepSeek 开放平台（platform.deepseek.com）的 API keys 页面，表格里多出一列「DS Balance 预算」。官方的「编辑」按钮会改为打开 DS Balance 的管理窗口：可以修改官网上的 API Key 名称（会同步改掉 DeepSeek 官网的名称，账本照常保留），以及显示名称、归属人、预算、低余额阈值、监控开关，或绑定完整 Key；需要官方自带的设置时，窗口里可以点「使用官方编辑」。官网上有、DS Balance 还没登记的 Key 标为「未登记」，可直接登记。
- 官网用量页面最多只能查 31 天。插件会在它的时间菜单里加一项「全部」：选中后，页面原来的图表位置直接换成 DS Balance 账本的全部用量（最多最近 366 天），和管理端一样有消费金额、请求数、Tokens 三张卡片，按日或按月的堆叠柱状图（可按 API Key 或按模型分组，悬停看当天明细），以及按 Key 或按模型的明细表。官网自己的 API Key 筛选同样生效。再选回官方的任一时间范围，页面就恢复原样。用量页面的 Key 筛选和图表不会被加上任何标注。
- API keys 页面里，「DS Balance 预算」一列和管理端一样显示剩余预算、进度条、归属人和预计用完时间，跟随官网的浅色或深色主题；页面原本限制的宽度会放开，表格不再需要左右滚动。
- 页面右下角的面板显示当前登录的官方账号在 DS Balance 里的同步状态。官网的登录和 DS Balance 保存的 Token 不一致时，可一键用当前登录更新（先向 DeepSeek 验证，并确认是同一个官方账号，再立即同步）。
- 安装：在管理端「系统设置 → 浏览器插件」下载插件并生成访问令牌，按页面上的步骤加载。令牌只能操作 Key、预算和官方登录 Token，服务端只保存哈希，可随时撤销。
- 版本号：`chrome://extensions` 和插件设置页显示的版本号来自 `apps/extension/release.json`。修改插件代码后运行 `npm run release:extension`，会把补丁版本号加一，并记下新的内容哈希；如果插件有改动但忘了升版本号，CI 会构建失败。
- 更新：插件会对比自己和服务端提供的构建号，有新版本时面板和插件设置页会提示。点「立即更新」会打开插件自带的更新页，在原来的插件文件夹里直接更新（桌面版 Chrome / Edge，借助浏览器的 File System Access API）：第一次需要选择 Chrome 正在加载的插件文件夹并允许修改，之后会记住。更新页会先写一个探测文件，确认选中的就是插件实际加载的文件夹；通过访问令牌下载插件包，核对大小和 SHA-256，检查是不是同一个插件、同一个构建；先备份要覆盖的文件，最后写 `manifest.json`，写完逐个读回比对。全部成功后插件会自动重新加载，并刷新发起更新的 DeepSeek 页面；中途出错会自动恢复原文件，页面被意外关闭时可以在更新页点「恢复原版本」。设置和访问令牌都会保留。浏览器不支持时，插件设置里仍可生成一条终端命令来更新（macOS / Linux 用终端，Windows 用 PowerShell）。从旧版本升级到带一键更新的版本，需要最后再用一次命令或手动覆盖。
- 插件依赖官网页面的显示方式和它读取 Key 列表的接口；官网改版后，名称旁的标注可能失效，右下角面板仍可使用。

**工程**

- 单个 Node.js 进程、单个端口提供全部页面和接口，数据库是 SQLite，不依赖外部服务。
- 上游凭据用 AES-256-GCM 加密，管理员密码用 scrypt 哈希；用户端只保存 Key 的 SHA-256 指纹。
- 提供 Docker 镜像和 compose 配置。
- 服务端测试、Playwright 浏览器测试，以及 GitHub Actions CI。

## 截图

> 以下截图来自内置的演示模式，金额均为示例数据。可以用 `npm run screenshots` 重新生成。也可以直接打开[在线演示](https://varenyzc1.github.io/ds-balance/)亲手操作：页面底部的切换条可在用户端和管理端之间切换，还能一键恢复示例数据。

### 用户端

|                       填写 Key                       |                    手机端                     |
| :--------------------------------------------------: | :-------------------------------------------: |
| ![填写 API Key](docs/screenshots/portal-welcome.png) | ![手机端](docs/screenshots/portal-mobile.png) |

**查不到的 Key 会单独标出，并说明原因：**

![未登记的 Key](docs/screenshots/portal-unregistered.png)

**成员可以配置自己的飞书通知：**

![用户端飞书通知设置](docs/screenshots/portal-feishu.png)

### 管理端

**用量总览**：官方账号余额、团队消费、按 Key 堆叠的每日消费，以及每个 Key 的预算进度。

![管理端用量总览](docs/screenshots/admin-overview.png)

**Key 与预算**：每个 Key 的归属人、能否在用户端查到、预算使用情况和监控状态。

![Key 与预算](docs/screenshots/admin-keys.png)

|                        登记 Key                        |                     官方账号                     |
| :----------------------------------------------------: | :----------------------------------------------: |
| ![登记 API Key](docs/screenshots/admin-key-editor.png) | ![官方账号](docs/screenshots/admin-accounts.png) |

**告警与日报**：

![告警与日报](docs/screenshots/admin-notifications.png)

## 五分钟体验

想先看看界面，可以打开[在线演示](https://varenyzc1.github.io/ds-balance/)：它是用真实前端加浏览器内的模拟接口构建的静态站点（`npm run build:demo -w @ds-balance/web`，由 `.github/workflows/pages.yml` 发布到 GitHub Pages），修改只保存在你的浏览器里。想在本机跑完整服务：

不需要真实账号。演示模式会自动生成两个官方账号、四个 Key 和 60 天用量，并且不会连接 DeepSeek 或飞书。

```bash
git clone https://github.com/varenyzc1/ds-balance.git ds-balance && cd ds-balance
npm ci
npm run build
DATA_DIR="$PWD/.data/demo" DEMO_MODE=true PORT=3101 npm start
```

- 用户端：<http://127.0.0.1:3101>，粘贴示例 Key `sk-demo-key-0-for-preview-only`（把 `0` 换成 `1`、`2`、`3` 是另外三个）。
- 管理端：<http://127.0.0.1:3101/admin>，用户名 `admin`，密码 `DemoAdmin2026!`。

> 演示数据只在数据目录为空时生成。**不要在真实数据目录上开启 `DEMO_MODE`**。

## 部署

需要 **Node.js 22.13 或更高版本**（使用内置的 `node:sqlite`；Node 22 启动时会打印 SQLite ExperimentalWarning，这是正常现象），或者 Docker。

生产环境由一个进程、一个端口（默认 3001）提供全部内容：

| 路径            | 内容                             |
| --------------- | -------------------------------- |
| `/`             | 用户端                           |
| `/admin`        | 管理端                           |
| `/api/portal/*` | 用户端接口（不使用登录会话）     |
| `/api/*`        | 管理端接口（Cookie 会话 + CSRF） |
| `/health`       | 健康检查                         |

### 方式一：Docker Compose（推荐）

```bash
git clone https://github.com/varenyzc1/ds-balance.git ds-balance && cd ds-balance
# 对外访问的地址，例如 https://balance.example.com
export PUBLIC_ORIGIN=https://balance.example.com
export COOKIE_SECURE=true
docker compose up -d --build
```

- 容器只监听本机的 `127.0.0.1:3001`，需要再配一层反向代理（见下文）对外提供 HTTPS。
- 数据保存在名为 `balance-data` 的 Docker volume 中。
- compose 默认设置 `TRUST_PROXY=1`（信任一层代理），这样限流能识别真实客户端 IP。
- 容器里没有图形界面，无法使用“弹出浏览器登录”，接入官方账号时请手动粘贴 Token（见[接入官方账号](#1-接入官方账号)）。

### 方式二：直接用 Node.js 运行

```bash
git clone https://github.com/varenyzc1/ds-balance.git ds-balance && cd ds-balance
npm ci
npm run build
cp .env.example .env     # 按下文“环境变量”修改
NODE_ENV=production npm start
```

建议用 systemd、pm2 等工具守护进程。定时同步、告警和日报都由这个进程内置的调度器执行，**服务需要常驻运行**，不依赖 crontab。

### 方式三：GitHub Actions 自动部署到自己的服务器

`deploy/` 目录是一套不依赖 Docker 的部署方案（systemd + nginx），CI 通过后自动发布新版本：

- `server-setup.sh`：在服务器上以 root 运行一次，创建 `ds-balance` 用户、目录（程序 `/opt/ds-balance`，数据 `/var/lib/ds-balance`，配置 `/etc/ds-balance/server.env`），安装独立的 Node 22、systemd 服务和 nginx 入口，并把 CI 部署公钥绑定到部署命令上（这把密钥不能开终端、不能转发端口）。
- `remote-deploy.sh`：每次部署时在服务器上执行。解压新版本、备份数据库、切换版本、健康检查，失败自动回滚；版本和备份各保留 5 份。
- `.github/workflows/deploy.yml`：在 GitHub 上构建，将前端构建产物和服务端运行依赖打包后通过 SSH 上传。在仓库的 `production` 环境中配置三个 Secrets：`DEPLOY_HOST`（服务器 IP 或主机名）、`DEPLOY_SSH_KEY`（部署私钥）和 `DEPLOY_KNOWN_HOSTS`（核对指纹后的 SSH 主机公钥记录）。部署后从外网检查 `/health`，默认使用 HTTP 8080 端口，可以通过 Secret `DEPLOY_PUBLIC_PORT` 调整检查端口。

脚本里的端口（nginx 对外 8080，应用 127.0.0.1:3110）和宝塔 nginx 路径按自己的服务器调整。

### 反向代理（nginx 示例）

```nginx
server {
    listen 443 ssl;
    server_name balance.example.com;
    # ssl_certificate ...; ssl_certificate_key ...;

    location / {
        proxy_pass http://127.0.0.1:3001;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

用户端只调用 `/api/portal/*`。如果只想把用户端开放到公网，可以在代理上对外屏蔽 `/admin` 和 `/api/` 下除 `/api/portal/` 以外的路径，管理端只在内网访问。

### 环境变量

| 变量             | 默认值           | 说明                                                                                                                                          |
| ---------------- | ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `HOST`           | `127.0.0.1`      | 监听地址。Docker 镜像内为 `0.0.0.0`                                                                                                           |
| `PORT`           | `3001`           | 监听端口                                                                                                                                      |
| `PUBLIC_ORIGIN`  | 空               | 对外访问的完整地址，如 `https://balance.example.com`。用于管理端写操作的来源校验，以及飞书卡片上的按钮链接                                    |
| `COOKIE_SECURE`  | `false`          | 通过 HTTPS 访问时设为 `true`                                                                                                                  |
| `TRUST_PROXY`    | `loopback`       | 允许哪些代理传递 `X-Forwarded-For`：`loopback`（同机 nginx）、数字（代理层数，Docker 一般为 `1`）、`false`（不经代理直接对外）。不支持 `true` |
| `PORTAL_URL`     | `PUBLIC_ORIGIN/` | 飞书卡片里“查看用量”按钮指向的用户端地址                                                                                                      |
| `DATA_DIR`       | `<项目>/.data`   | 数据目录，存放数据库和自动生成的 `master.key`                                                                                                 |
| `ENCRYPTION_KEY` | 自动生成         | 64 位十六进制的 AES 主密钥。不设置时自动在数据目录生成 `master.key`                                                                           |
| `BROWSER_LOGIN`  | 开启             | 设为 `false` 关闭“弹出浏览器登录官方账号”。没有图形界面的 Linux 会自动关闭                                                                    |
| `DEMO_MODE`      | `false`          | 演示模式，仅用于独立的体验环境                                                                                                                |

### 首次初始化

部署完成后打开 `https://你的域名/admin`。第一次访问会要求**创建管理员账号**，请在对外开放之前完成这一步。

### 备份与升级

- **备份**：先停止服务，再备份整个数据目录（或 Docker volume），包括 `balance.sqlite`、WAL 文件和 `master.key`，恢复时一起还原。如果用了自定义的 `ENCRYPTION_KEY`，要另外妥善保存它：丢失后无法解密已保存的上游凭据。
- **升级**：先备份，然后拉取新代码，执行 `npm ci && npm run build` 再重启；Docker 部署执行 `docker compose up -d --build`。
- 系统设置里的“保留天数”只清理通知和审计日志，消费历史始终保留，以保证预算计算准确。

### 只能部署单实例

以下状态保存在进程内存中，多个进程共用同一个数据库会导致通知重复发送、限流失效：

- 定时任务（同步、告警、日报）的运行锁和上次执行时间；
- 各 IP 的限流计数（登录、用户端查询、Key 验证、飞书操作）；
- 用户端按需同步的节流记录和正在进行的同步；
- 飞书 `tenant_access_token` 缓存。

重启进程会清空这些状态：限流计数归零，调度器会立即同步一次。告警和日报的去重记录保存在数据库里，重启不会导致重复发送。

## 使用

### 管理员

#### 1. 接入官方账号

管理端 → **官方账号 → 接入账号**，填写名称、币种和记账起始日，然后用下面任一方式取得官方登录 Token（`userToken`）：

- **弹出浏览器登录**（推荐，需要服务端有图形界面）：在运行服务的电脑上弹出一个无痕 Chrome 窗口，你在官方页面自己登录（验证码、MFA 都在官方页面完成），系统只读取登录后的 Token，不经手密码。
- **手动粘贴 Token**（适合 Docker 和远程服务器）：在自己的浏览器登录 <https://platform.deepseek.com>，打开开发者工具，在控制台执行：

  ```js
  localStorage.getItem('userToken');
  ```

  复制结果（不要包含外层引号），粘贴到「登录 Token」。

- **官方密码直接登录**：官方会用浏览器设备指纹做风控，服务端直接提交密码通常会被判为“风险设备”而拒绝。本项目不会伪造指纹绕过风控，所以这种方式只作为备选。

Token 是账号级的登录凭据，只由管理员配置在服务端，加密保存，不会交给成员。**Token 过期后同步会失败**；如果开启了告警，管理群会收到提醒，按上面步骤重新取得 Token 即可。

#### 2. 设置 Key 与预算

点击同步后，官方账号下的 Key 会自动导入。在 **Key 与预算** 中为每个 Key 设置：

- **预算**：分配给这个 Key 的总额度（账号币种）。
- **低余额告警阈值**：剩余额度低于这个值时提醒。
- **归属人**（可选）：先在 **归属人** 页面添加成员或团队名称。归属人只是标签，会显示在列表、告警和日报里，没有密码，也不能登录。

「用户端」一列显示这个 Key 能不能被成员查到：

| 状态               | 含义                                                                                             |
| ------------------ | ------------------------------------------------------------------------------------------------ |
| **可查询**         | 已经有指纹，成员粘贴 Key 即可查看                                                                |
| **待首次验证**     | 同步导入的 Key。成员第一次在用户端粘贴完整 Key 时，系统向 DeepSeek 验证通过后自动绑定            |
| **需填写完整 Key** | 手动登记的 Key，或官方返回的掩码不完整，无法自动绑定。需要管理员编辑这个 Key，填入完整的 API Key |

> 自动绑定的原理：官方只返回 Key 的掩码（前 6 位 + 后 4 位）。成员提交完整 Key 后，系统找到掩码唯一匹配的那条记录，再用这个 Key 调一次 DeepSeek 公开余额接口确认它有效，然后保存 SHA-256 指纹。掩码匹配到多条记录，或官方拒绝这个 Key 时，都不会绑定。每个 IP 每 15 分钟最多验证 10 次。

#### 3. 把用户端地址发给成员

把 `https://你的域名/` 发给成员即可。

#### 4. 配置飞书告警与日报（可选）

通知通过飞书**企业自建应用**的机器人发送，不使用群自定义机器人的 Webhook。

1. 在[飞书开放平台](https://open.feishu.cn/app)（Lark 用户请用 open.larksuite.com）创建企业自建应用，在「添加应用能力」中启用**机器人**。
2. 在「权限管理」中开通 `im:message:send_as_bot`（以应用身份发消息）和 `im:chat:readonly`（读取机器人所在的群，用于选群），然后创建版本并发布。
3. 在接收通知的飞书群里，通过「设置 → 群机器人」添加这个应用的机器人。
4. 管理端 **告警与日报**：填写 App ID（`cli_` 开头）和 App Secret，点「读取群列表」选择接收群，保存。
5. 点「发送测试消息」，确认机器人能在群里发言。

开启后，管理群会收到：

- **低余额告警**（红色卡片）：Key 剩余预算低于阈值时发送，同一个 Key 至少间隔 24 小时；调整额度或阈值后会重新计算。
- **官方登录失效提醒**（红色卡片，有单独的开关）：官方登录 Token 过期或被 DeepSeek 拒绝、余额和用量停止更新时发送，卡片里写明处理办法（用 DS Balance 助手插件「用当前登录更新 Token」，或在管理端重新登录）。同一账号 12 小时内最多一次，恢复后发一条绿色卡片。设置页可以「发送登录失效示例」看看效果。
- **同步失败告警**（橙色或红色卡片）：官方接口变更、网络长时间不通等其他原因导致同步失败时发送，规则同上。
- **每日日报**（蓝色卡片）：在设定时间发送昨日（北京时间）各 Key 的消费、请求次数和剩余额度。没有同步、同步过期等情况会单独标注，不会把缺失的数据当成 0。

卡片里的 Key 名称等文本都会转义，无法注入格式或 @所有人。发送失败 5 分钟后重试，发送记录可以在页面上查看。

### 成员

1. 打开管理员发来的地址，粘贴自己的完整 API Key（多个 Key 每行一个），点「查询用量」。
2. 查看剩余额度、区间消费、每日柱状图和每个 Key 的预算进度；可以按时间和 Key 筛选。
3. 页面底部「飞书通知」可以用**自己的**飞书自建应用（同样需要上面的机器人能力和两项权限）订阅：
   - **低余额告警**：自己的 Key 剩余额度低于自己设定的阈值时提醒，同一个 Key 24 小时内最多一次；没有分配预算的 Key 不提醒。
   - **每日用量日报**：每天在指定时间（北京时间）推送每个 Key 昨日的消费、请求次数和剩余额度。

查询结果里的状态标签：

- **已找到**：正常显示。
- **未登记**：团队账号里找不到这个 Key。请确认粘贴的是完整的 Key，并联系管理员登记。
- **暂未验证**：暂时无法向 DeepSeek 验证，稍后刷新即可。

如果 Key 已经登记，但管理员没有分配预算，用量照常显示，「剩余额度」处会显示“未分配”。

## 记账规则

```
Key 剩余额度 = 管理员分配的预算 − 记账起始日以来这个 Key 的已同步消费
```

- **这是内部账本，不是官方钱包。** 预算不会在官方转账，也不锁定官方钱包里的资金。预算用完后剩余额度显示为负数并告警，但**不会阻断官方调用**：本系统不是推理代理，调用仍然直连 DeepSeek。
- **记账起始日**：每个官方账号可以设置，默认是北京时间当天，最多回溯 365 天。修改后会重新核算已用金额。历史数据持续保留，不会因为跨年而重置。
- **同步**：默认每 15 分钟同步一次。重新同步会覆盖对应日期的数据，不会重复扣账；每次还会重查最近两天，以纠正官方的统计延迟，断线后会补齐缺口。
- **预算字段是总额度**：想追加 100 元，应在原预算上加 100 后保存。
- **币种分开计算**：CNY 和 USD 分别汇总，不换算、不混加。金额在数据库中以百万分之一单位的整数存储。
- **按官方 Key 名称入账**：请给每个官方 Key 起唯一的名称并保持不变。已有消费记录的 Key 不能直接改官方名称；改名或更换账号时，应新建一条记录，避免串账。
- 账号接入时填写的 API Key 和 userToken 必须属于**同一个官方账号**。

## 安全与权限

**管理端**：只有管理员有账号。密码使用 scrypt 哈希，会话使用 HttpOnly Cookie，写操作需要 CSRF Token 并校验来源；登录按 IP 限流。

**用户端**：没有账号体系，**谁持有完整的 Key，谁就拥有这个 Key 的权限**：

- 可以查看这个 Key 的用量、预算和剩余额度，但看不到官方账号余额、归属人和其他 Key。
- 可以查看、修改、删除包含这个 Key 的飞书通知配置。多人共用同一个 Key 时，任何人都能改掉别人设置的通知；需要隔离的话，请给每人单独发 Key。
- Key 泄露就意味着用量信息泄露。在 DeepSeek 平台删除 Key 后，系统里的记录和指纹仍然保留，旧 Key 依然能在用户端查到历史用量；如需彻底收回，请管理员在「Key 与预算」中删除这条记录。
- Key 原文不保存、也基本不传输：浏览器在本地算出 SHA-256 指纹，查询和飞书设置只发送指纹；服务端也只保存指纹。「在本浏览器记住这些 Key」保存的同样是指纹和掩码（旧版本保存的原文会在打开页面时自动替换）。唯一的例外是同步导入、还没有指纹的 Key 第一次被查询时：服务端回复“可绑定”后，浏览器才把这个 Key 的原文发送一次，用于向 DeepSeek 验证并绑定。管理端和浏览器插件绑定完整 Key 时也只发送指纹和掩码。
- 指纹本身可以查询用量、修改这个 Key 的飞书通知，但不能调用 DeepSeek，也无法还原出 Key。
- 查询、Key 验证和飞书操作都按 IP 限流。部署在反向代理之后时，请正确设置 `TRUST_PROXY`，否则所有请求会被当成来自同一个 IP。

**传输**：请务必通过 HTTPS 访问（并设置 `COOKIE_SECURE=true`）。使用 http 时，管理员密码、会话 Cookie、插件访问令牌以及插件更新时发送的官方登录 Token 都会以明文经过网络。用 http 访问管理端时，「系统设置 → 浏览器插件」会显示警告；插件在 http 服务地址上发送官方登录 Token 之前也会先确认。

**凭据存储**：官方 API Key、userToken 和飞书 App Secret 都用 AES-256-GCM 加密后入库，接口和页面只返回“是否已配置”。更换飞书 App ID 或平台时必须重新填写 Secret，避免旧密钥被发给另一个应用。

## 开发

```bash
npm ci
cp .env.example .env
npm run dev
```

`npm run dev` 会同时启动三个服务，两个前端都把 `/api` 代理到 3001：

| 服务       | 地址                           |
| ---------- | ------------------------------ |
| 服务端 API | <http://127.0.0.1:3001>        |
| 管理端     | <http://localhost:5173/admin/> |
| 用户端     | <http://localhost:5174>        |

修改服务端端口时，用 `API_PROXY_TARGET=http://127.0.0.1:新端口 npm run dev` 指定代理地址。

### 测试

```bash
npm run typecheck
npm test                 # 服务端测试，用本地模拟的上游响应，不使用真实凭据
npm run build
npx playwright install chromium
npm run test:e2e         # 浏览器测试
npm run screenshots      # 重新生成 docs/screenshots 中的截图
```

- 浏览器测试和截图脚本都会自动在独立端口启动一个全新的演示服务（数据在 `.data/e2e`，每次运行前清空，不会碰到真实数据）。运行前需要先 `npm run build`。
- 已安装 Chrome 时，可以设置 `CHROME_PATH="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"`，免去下载 Playwright 浏览器。
- 设置 `E2E_URL` 可以改为对已经在运行的服务测试，此时请只指向演示环境：测试流程会创建并删除数据。

浏览器测试覆盖桌面和 390px 手机宽度下的管理端登录、导航、图表、弹窗和横向溢出检查，用户端的多 Key 查询、筛选、记住与清空，以及“添加归属人 → 接入账号 → 登记 Key → 用户端查看额度”的完整流程。

GitHub Actions（`.github/workflows/ci.yml`）在每次推送和 PR 时运行格式检查、类型检查、服务端测试、构建、浏览器测试和 Docker 构建。

### 用真实账号自检

在 `.data/deepseek.env`（已被 Git 忽略）中写入 `DS_USER_TOKEN=...`（或 `DS_EMAIL` / `DS_PASSWORD`），然后运行：

```bash
node --experimental-strip-types scripts/verify-official.ts 30
```

脚本会依次读取余额、全部 API Key 和最近 N 天按 Key 的用量，只输出脱敏后的结果。

### 项目结构

```
apps/server/        Express + SQLite：认证、用户端接口 (portal.ts)、账本、DeepSeek 适配 (deepseek.ts)、飞书 (notifications.ts / portalNotify.ts)、调度
apps/web/           React + Vite + Recharts：管理端 (src/main.tsx, src/pages/) 和用户端 (portal/ → src/portal.tsx) 两个入口
packages/shared/    前后端共用的 TypeScript 类型和接口约定
tests/              Playwright 浏览器测试
scripts/            演示服务启动、截图生成和真实账号自检脚本
```

接口的请求和响应类型定义在 `packages/shared/src/index.ts`。错误响应统一为 `{ error, code? }`。

## 已知限制

- **依赖非公开接口**：有登录 Token 时，余额和按 Key 的用量来自 DeepSeek 平台用量页使用的接口（公开的 `GET /user/balance` 只在没有 Token 时使用）。这些接口没有公开文档，官方可能随时调整。接口结构变化、出现未知计费类型、币种对不上时，同步会直接报错，而不是把账号总额摊到各个 Key 上。
- **结算前请核对**：建议接入后先拿同一天、同一个 Key 的数据和官方账单核对一遍，再用于内部结算。
- **只统计按 Key 拆分的数据**：包括缓存命中输入、未命中输入、输出和请求次数，费用使用官方返回的金额。
- **查询窗口**：用量按北京时间查询，单次最多约 31 天，历史区间较长时会分段查询。
- **分小时用量**：时间范围选单天（今天、昨天或自定义的某一天）时，图表像官网一样按小时显示。每次同步会按天重新读取最近 7 天的分小时数据；更早的日子，以及官方返回的数据分不清是按小时还是按天的日子，仍按整天显示。
- **官方 Key 改名或删除**后，名称对不上已有的账本，需要新建记录。
- **Token 会过期**：过期后需要管理员重新登录取得，开启告警后会收到通知。

协议参考：

- <https://api-docs.deepseek.com/zh-cn/api/get-user-balance/>
- <https://github.com/AzureHalcyon/dsh-deepseek-usage>

## 许可证

[MIT](LICENSE)
