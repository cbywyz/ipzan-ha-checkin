# 品赞（ipzan.com）每周签到 + 出口 IP 白名单自动同步 · Home Assistant 完整部署教程

> 本仓库是 Home Assistant 中「品赞签到」整套部署的归档与复现基线：主脚本、HA 传感器/命令/自动化/脚本、Lovelace 单页面板、运行数据与日志、出口 IP 白名单同步与操作记录。
>
> **脱敏说明**：本仓库为公开仓库，所有账号凭据（`token`、手机号、密码）、真实网络地址、设备与拓扑信息均已剔除，统一使用占位符；`config.example.json` 仅为配置模板，真实 `config.json` 由 `.gitignore` 排除。面板截图与日志中的地址也已全部遮蔽为 `<IP>`。

## 面板与架构

![品赞签到面板](images/ipzan-dashboard.png)

![部署架构图](images/architecture.svg)

---

## 一、功能总览

| 功能 | 说明 |
| --- | --- |
| 每周金币签到 | 每天 09:05 调用 `userWallet-receive` 尝试领取一次（+3 金币）；本周已领则静默返回 `code=-1`，不会扣次数 |
| Token 自动续期 | JWT 有效期 7 天；失效（`code=10001`）时用前端同款混淆调用 `users-login` 自动换新并回写 `config.json` |
| 出口 IP 白名单自动同步 | 公网出口 IP 变化立即同步，另有每 10 分钟定时兜底；不在白名单就自动加入，并清理旧条目 / 过期条目 |
| 面板汇总刷新 | 每 15 分钟静默刷新余额、最近 10 条 IP 提取记录、白名单与更换历史，不推送通知 |
| 单页可视化面板 | 自研 `custom:ipzan-dashboard` 卡片 + `layout-card` 整页网格；余额、收益、4 个操作按钮、白名单与提取记录一屏闭环 |
| 通知 | 签到结果、白名单变更经 `cn_im_hub.send_message` 推送消息，并写入 HA 持久化通知 |

---

## 二、接口与鉴权（逆向自 www.ipzan.com 前端）

接口来自 `www.ipzan.com` 前端代码（`app.js` / `chunk-7b07e7d0`，2026-12-21 核对；白名单接口 `chunk-1027b3c6`，2026-12-25 核对）：

| 方法 | 路径 | 用途 |
| --- | --- | --- |
| `GET` | `https://service.ipzan.com/home/userWallet-find` | 钱包 / 余额 |
| `GET` | `https://service.ipzan.com/home/userWallet-receive` | 领取（每周一次，+3 金币） |
| `GET` | `https://service.ipzan.com/home/users-find` | 账号信息（含 `user_id`） |
| `POST` | `https://service.ipzan.com/users-login` | 账号密码登录换新 token |
| `GET` | `https://service.ipzan.com/home/public-get-client-ip` | 品赞服务端看到的当前出口 IP（`cliip`） |
| `GET` | `https://service.ipzan.com/home/userProduct-list` | 套餐列表（`no` / `status` / `white_list_total`） |
| `GET` | `https://service.ipzan.com/whiteList-get` | 白名单列表 |
| `POST` | `https://service.ipzan.com/home/whiteList-add-home` | 添加白名单（JSON `{no, ip, remarks}`） |
| `GET` | `https://service.ipzan.com/home/extractLog-log` | IP 提取记录 |

- 鉴权头：`Authorization: Bearer <TOKEN>`；`TOKEN` 取自浏览器 `localStorage["TOKEN"]`（不是 cookie，cookie 里的 `_qdda` / `_qddab` / `_qddaz` 只是统计）。
- 登录混淆：前端 `phone + "QWERIPZAN1290QWER" + password` 做标准 base64，与 400 位随机 hex 分 7 段交错；登录弹窗的图形验证码是纯前端算术题，接口本身不校验。
- 响应格式：`{"code": 0, "data": ..., "status": 200, "message": "..."}`；`code=0` 成功，`code=10001` 未登录，`code=-1` 业务拒绝（如「您已领取过了 请一周后再次领取」）。
- 脚本只依赖 Python 标准库，只访问 `service.ipzan.com`，不向第三方外发数据。

---

## 三、目录结构

```text
.
├── README.md                                 本说明
├── .gitignore                                排除真实凭据 config.json
├── images/
│   ├── ipzan-dashboard.png                   面板实景配图（已遮蔽地址）
│   └── architecture.svg                      部署架构图
├── ipzan-checkin/
│   ├── ipzan_checkin.py                      主脚本（50714 B，当前线上版）
│   ├── ipzan_checkin.py.bak-1227             历史版本备份
│   ├── config.example.json                   脱敏配置模板
│   ├── data/
│   │   ├── last_run.json                     最近一次签到结果
│   │   ├── whitelist.json                    最近一次白名单同步结果
│   │   ├── whitelist_history.json            白名单更换历史
│   │   ├── checkin_stats.json                累计签到与金币统计
│   │   ├── checkin_alerts_history.json       历史告警 / 成功记录
│   │   ├── panel.json                        面板聚合数据（余额 / 提取记录 / 白名单 / 更换记录）
│   │   └── wan_ip.txt                        最近一次记录的出口地址
│   └── logs/
│       ├── ipzan.log                         HA 侧运行日志（去重合并后）
│       └── nz_job_history.log                临时部署期任务日志
├── ha/
│   ├── configuration.ipzan.yaml              4 个 sensor + 3 条 shell_command 片段
│   ├── automations.ipzan.yaml                3 条品赞自动化
│   ├── scripts.ipzan.yaml                    3 个品赞手动脚本
│   ├── lovelace-ipzan-view.json              品赞签到视图配置
│   ├── lovelace-ipzan-resources.json         前端资源注册项
│   └── www/community/
│       ├── ipzan-dashboard/ipzan-dashboard.js  自研单页卡片（VERSION 2026.12.25.4）
│       └── layout-card/layout-card.js          Layout Card v2.4.7（第三方，MIT）
└── docs/
    ├── 更换IP操作记录.md                     出口 IP 白名单同步机制与历史操作时间线
    ├── 操作记录.md                           从初版到完整收敛的部署变更记录
    └── 品赞签到面板改版_变更说明_20261225.md   前端改版变更说明原文（含验证与回滚）
```

---

## 四、部署步骤

以 HA 容器内的 `/config` 对应宿主机配置卷为例：

1. **放置脚本与私有配置**

   ```bash
   mkdir -p /config/ipzan-checkin/{data,logs}
   cp ipzan-checkin/ipzan_checkin.py /config/ipzan-checkin/
   cp ipzan-checkin/config.example.json /config/ipzan-checkin/config.json
   # 编辑 /config/ipzan-checkin/config.json，填入 token（或 phone + password）与 timeout
   chmod +x /config/ipzan-checkin/ipzan_checkin.py
   ```

   容器需安装 Python 3（脚本使用 `/usr/local/bin/python3`）；仅使用标准库。

2. **合并 HA 配置**
   - 把 `ha/configuration.ipzan.yaml` 中的 4 条 `- sensor:` 并入 `configuration.yaml` 的 `sensor:` 列表；把 `shell_command:` 段内的 3 条命令并入 `configuration.yaml` 的 `shell_command:` 键。
   - 把 `ha/automations.ipzan.yaml` 的 3 条自动化并入 `automations.yaml`。
   - 把 `ha/scripts.ipzan.yaml` 的 3 个脚本并入 `scripts.yaml`。
   - 若使用消息通知，把 YAML 中的 `target: REPLACE_WITH_FEISHU_CHAT_ID` 换成自己的群组 ID；无 `cn_im_hub` 集成时可删除对应 `cn_im_hub.send_message` 步骤。
   - 出口 IP 传感器实体 ID 在本仓库统一为 `sensor.wan_public_ip`，可按实际部署改名，需同步修改 `automations.ipzan.yaml` 与 `ipzan-dashboard.js` 的 `ENT.ip`。

3. **安装前端卡片**
   ```bash
   mkdir -p /config/www/community/{ipzan-dashboard,layout-card}
   cp ha/www/community/ipzan-dashboard/ipzan-dashboard.js /config/www/community/ipzan-dashboard/
   cp ha/www/community/layout-card/layout-card.js /config/www/community/layout-card/
   ```
   在「设置 → 仪表盘 → 资源」注册两条 `module` 资源（详见 `ha/lovelace-ipzan-resources.json`）：
   - `/local/community/layout-card/layout-card.js?v=2.4.7`
   - `/local/community/ipzan-dashboard/ipzan-dashboard.js?v=20261225.4`

   把 `ha/lovelace-ipzan-view.json` 的视图加入目标仪表盘（`path: ipzan` 子视图）。

4. **重启 HA 并验收**

   ```bash
   docker restart homeassistant
   ```
   检查实体：`sensor.pin_zan_qian_dao_zhuang_tai`、`sensor.pin_zan_bai_ming_dan_zhuang_tai`、`sensor.pin_zan_mian_ban_zhuang_tai`、`sensor.wan_public_ip`，以及 `ipzan` 面板渲染。

---

## 五、脚本命令行

```bash
python3 /config/ipzan-checkin/ipzan_checkin.py --config /config/ipzan-checkin/config.json
python3 /config/ipzan-checkin/ipzan_checkin.py --check            # 只读：钱包 + 账号，不领取
python3 /config/ipzan-checkin/ipzan_checkin.py --sync-whitelist   # 只同步白名单（自动清理旧条目）
python3 /config/ipzan-checkin/ipzan_checkin.py --prune-others     # 手动清理：仅保留当前出口 IP
python3 /config/ipzan-checkin/ipzan_checkin.py --refresh          # 只刷新面板数据
python3 /config/ipzan-checkin/ipzan_checkin.py --quiet            # 只输出一行摘要（HA 自动化用）
python3 /config/ipzan-checkin/ipzan_checkin.py --debug            # 额外记录脱敏响应
```

---

## 六、HA 实体、自动化与脚本清单

| 类型 | ID | 作用 |
| --- | --- | --- |
| sensor | `sensor.pin_zan_qian_dao_zhuang_tai` | 最近一次签到结果、余额、累计收益 |
| sensor | `sensor.pin_zan_bai_ming_dan_zhuang_tai` | 白名单同步结果与白名单数组 |
| sensor | `sensor.pin_zan_mian_ban_zhuang_tai` | 面板聚合：余额、提取记录、白名单、更换历史、凭证到期时间 |
| sensor | `sensor.wan_public_ip` | 公网出口 IP（每 60 秒查询，变化时触发白名单同步） |
| shell_command | `ipzan_checkin_run` / `ipzan_whitelist_sync` / `ipzan_refresh_run` | 三个执行入口 |
| automation | `ipzan_weekly_checkin` | 每天 09:05 尝试签到 |
| automation | `ipzan_whitelist_sync` | 出口 IP 变化 + 每 10 分钟兜底 + HA 启动 |
| automation | `ipzan_panel_refresh` | 每 15 分钟静默刷新面板 |
| script | `script.ipzan_checkin_now` / `script.ipzan_checkin_probe` / `script.ipzan_whitelist_sync_now` | 面板 3 个操作按钮 |

---

## 七、运行数据快照（脱敏后）

- 本周状态：`已签到`
- 累计签到收益：`+3` 金币 / `1` 次；余额见 `data/last_run.json`
- 白名单：`1 / 10`，当前出口地址已登记（具体值以 `<IP>` 占位）
- 最近白名单更换：`1` 条历史清理记录（见 `data/whitelist_history.json`）
- 凭证有效期与详细业务状态见 `data/panel.json`；仓库内所有日志与数据中的地址均已遮蔽

---

## 八、更换 IP 机制与操作记录

详见 [`docs/更换IP操作记录.md`](docs/更换IP操作记录.md) 与 [`docs/操作记录.md`](docs/操作记录.md)，日志原文见 `ipzan-checkin/logs/`。

---

## 九、第三方组件与许可

- `ha/www/community/layout-card/layout-card.js`：Layout Card v2.4.7，来自 [thomasloven/lovelace-layout-card](https://github.com/thomasloven/lovelace-layout-card)（MIT License），随仓库提供以便离线复现。
- `ha/www/community/ipzan-dashboard/ipzan-dashboard.js`：本项目自研单页卡片，无外部 CDN、图标库或字体请求。

---

## 十、相关教程仓库（互推）

| 仓库 | 内容 |
| --- | --- |
| [ha-qqmusic-checkin](https://github.com/cbywyz/ha-qqmusic-checkin) | QQ 音乐超级会员福利站每日签到 · Home Assistant 完整部署教程 |
| [ha-midea-hualing-ac](https://github.com/cbywyz/ha-midea-hualing-ac) | Home Assistant 接入美的 / 华凌空调完整教程 |
| [ha-hualing-fan-broadlink](https://github.com/cbywyz/ha-hualing-fan-broadlink) | Home Assistant 接入华凌风扇：红外学码 + 遥控面板 + 编码库 |
| [gree-yapqf-broadlink-smartir](https://github.com/cbywyz/gree-yapqf-broadlink-smartir) | 格力空调 + 博联 RM Mini 3 + Home Assistant SmartIR 完整部署教程 |
| [ha-tv-kids-lock](https://github.com/cbywyz/ha-tv-kids-lock) | 电视家长管控：音量上限锁、信号源锁、儿童观看定时与配额 |
| [phicomm-aircat-m1](https://github.com/cbywyz/phicomm-aircat-m1) | 斐讯悟空 M1 空气检测器 Home Assistant 本地复活集成 |
| [phicomm-t1-android-tv](https://github.com/cbywyz/phicomm-t1-android-tv) | 斐讯 T1 盒子接入 Home Assistant：ADB 遥控与中文输入 |
| [hisense-vidaa-tv-optimize](https://github.com/cbywyz/hisense-vidaa-tv-optimize) | 海信 VIDAA 电视优化实录：开启 ADB、去广告、桌面与性能调优 |
| [jdcloud-re-sp-01b-flash](https://github.com/cbywyz/jdcloud-re-sp-01b-flash) | 京东云无线宝一代刷官方 OpenWrt 并设为 AP 中继模式教程 |
| [jdcloud-nezha-ax3000-rescue](https://github.com/cbywyz/jdcloud-nezha-ax3000-rescue) | 京东云 AX3000 刷机变砖与救砖完整实录 |
| [tmall-genie-cc7-flash](https://github.com/cbywyz/tmall-genie-cc7-flash) | 天猫精灵 CC7 刷机全流程：BROM、解锁、分区备份与精简 |

---

## 相关教程 · 互推

- [ha-auto-gate](https://github.com/cbywyz/ha-auto-gate) — Home Assistant 自动回家开门：网关 FDB + SSID 反查 + webhook 秒级触发完整部署教程（含架构图与排障手册）
- [ha-qqmusic-checkin](https://github.com/cbywyz/ha-qqmusic-checkin) — QQ 音乐超级会员福利站每日签到 · Home Assistant 完整部署教程
- [ha-midea-hualing-ac](https://github.com/cbywyz/ha-midea-hualing-ac) — Home Assistant 接入美的 / 华凌空调完整教程
- [ha-hualing-fan-broadlink](https://github.com/cbywyz/ha-hualing-fan-broadlink) — Home Assistant 接入华凌风扇：红外学码 + 遥控面板 + 编码库
- [gree-yapqf-broadlink-smartir](https://github.com/cbywyz/gree-yapqf-broadlink-smartir) — 格力空调 + 博联 RM Mini 3 + Home Assistant SmartIR 完整部署教程
- [ha-tv-kids-lock](https://github.com/cbywyz/ha-tv-kids-lock) — 电视家长管控：音量上限锁、信号源锁、儿童观看定时与配额
- [phicomm-aircat-m1](https://github.com/cbywyz/phicomm-aircat-m1) — 斐讯悟空 M1 空气检测器 Home Assistant 本地复活集成
- [phicomm-t1-android-tv](https://github.com/cbywyz/phicomm-t1-android-tv) — 斐讯 T1 盒子接入 Home Assistant：ADB 遥控与中文输入
- [hisense-vidaa-tv-optimize](https://github.com/cbywyz/hisense-vidaa-tv-optimize) — 海信 VIDAA 电视优化实录：开启 ADB、去广告、桌面与性能调优
- [jdcloud-re-sp-01b-flash](https://github.com/cbywyz/jdcloud-re-sp-01b-flash) — 京东云无线宝一代刷官方 OpenWrt 并设为 AP 中继模式教程
- [jdcloud-nezha-ax3000-rescue](https://github.com/cbywyz/jdcloud-nezha-ax3000-rescue) — 京东云 AX3000 刷机变砖与救砖完整实录
- [tmall-genie-cc7-flash](https://github.com/cbywyz/tmall-genie-cc7-flash) — 天猫精灵 CC7 刷机全流程：BROM、解锁、分区备份与精简
