# 出口 IP 白名单同步与更换记录（脱敏版）

> 本文记录品赞白名单自动同步机制与历史更换轨迹。所有真实网络地址均以 `<IP>` 占位，不含设备型号与拓扑描述。

## 一、为什么要同步白名单

品赞按「出口 IP」限制领取与 IP 提取权益：只有登记在套餐白名单里的公网出口 IP 才能正常领取金币 / 提取。家庭宽带的公网出口 IP 会随重拨、网络切换而变化，因此部署了自动同步机制。

触发链路：

```text
公网出口 IP 变化
   │  sensor.wan_public_ip（每 60 秒查询一次出口地址）
   ▼
automation.ipzan_whitelist_sync（状态变化 + 每 10 分钟兜底 + HA 启动）
   │  shell_command.ipzan_whitelist_sync
   ▼
ipzan_checkin.py --sync-whitelist
   ├─ users-find             → user_id
   ├─ userProduct-list       → 使用中的套餐 no / white_list_total(10)
   ├─ public-get-client-ip   → 品赞服务端看到的当前出口 IP（cliip）
   ├─ whiteList-get          → 现有白名单
   ├─ 当前 IP 不在名单 → POST home/whiteList-add-home（备注 router-auto）
   ├─ 复核 whiteList-get；满 10 个时按添加时间删除最旧的非当前 IP
   └─ 清理历史出口 IP、本次自动添加的旧 IP，以及超过 whitelist_stale_days(7 天) 的过期条目
   ▼
data/whitelist.json + data/whitelist_history.json + logs/ipzan.log
   ▼
面板「一键更新白名单」按钮 / 消息通知
```

手动操作入口：

- `script.ipzan_whitelist_sync_now`（面板按钮）：同步 + 刷新面板 + 变更时推送消息。
- `python3 ipzan_checkin.py --sync-whitelist`：只同步白名单。
- `python3 ipzan_checkin.py --prune-others`：手动清理，仅保留当前出口 IP。

---

## 二、历史更换时间线（按记录时间顺序，地址已脱敏）

| 时间 | 出口地址 | 操作与结果 | 证据 |
| --- | --- | --- | --- |
| 2026-12-25 14:57:58 | `<IP>` | 早期登记的白名单条目 | `data/whitelist_history.json` 的 `removed[0].time` |
| 2026-12-25 | — | 白名单自动同步功能上线（含 10 个名额自动维护与清理逻辑），新增白名单状态传感器、出口地址传感器、同步自动化、手动脚本与面板改版 | `docs/品赞签到面板改版_变更说明_20261225.md`、`ha/` 片段 |
| 2026-12-26 00:36:49 | `<IP>` | 出口地址变化后自动加入白名单，备注 `router-auto`，套餐「按量计费套餐」 | `data/panel.json` 的 `whitelists[0]`、`data/whitelist.json` |
| 2026-12-27 01:01:57 | `<IP>` | 恢复运行后首次同步：`WHITELIST unchanged`，已在白名单中 | `logs/ipzan.log` |
| 2026-12-27 01:02:03 | `<IP>` | **清理旧白名单 1 个**：移除早期出口地址（原因「手动仅保留当前IP」），白名单收敛为 `1 / 10` | `data/whitelist_history.json`、`logs/ipzan.log` `WHITELIST cleaned` |
| 2026-12-27 02:03:33 / 05:38:32 | — | 临时部署期间两次任务超时 `timeout(180s)` | `data/checkin_alerts_history.json` |
| 2026-12-29 00:10:02 / 00:20:00 / 00:30:00 | — | 出口地址查询与账号信息查询超时（`TimeoutError: The read operation timed out`）；00:30:05 面板刷新钱包查询失败；随后自动恢复，未产生错误白名单写入 | `logs/ipzan.log` `WHITELIST network`、`data/checkin_alerts_history.json` |
| 2026-12-30 22:00 | `<IP>` | 状态 `白名单已是最新`，`changed=false`，白名单 `1 / 10` | `data/whitelist.json`、`data/panel.json` |

---

## 三、当前白名单状态（脱敏）

```json
{
  "ip": "<IP>",
  "time": "2026-12-26 00:36:49",
  "remarks": "router-auto",
  "product": "按量计费套餐"
}
```

- 白名单总数：`1 / 10`
- 更换历史：`1` 条（2026-12-27 01:02:03 清理旧出口地址）
- 面板最近 10 条 IP 提取记录中的出口地址均为 `<IP>`（见 `data/panel.json` 的 `extracts`）

---

## 四、网络切换后的标准处置流程

1. 网络出口切换后先确认容器网络出口正常，例如 `curl -4 https://ip.3322.net`。
2. 触发一次同步：`python3 /config/ipzan-checkin/ipzan_checkin.py --sync-whitelist --quiet`，或在面板点「一键更新白名单」。
3. 核对 `data/whitelist.json` 的 `ip` 是否等于新出口地址、`status` 是否为 `unchanged`，以及 `data/whitelist_history.json` 是否记录了旧地址清理。
4. 如旧地址未被自动清理，执行 `python3 /config/ipzan-checkin/ipzan_checkin.py --prune-others` 仅保留当前出口地址。
5. 触发面板刷新（`/config/ipzan-checkin/ipzan_checkin.py --refresh`）并检查 `sensor.pin_zan_mian_ban_zhuang_tai` 的 `whitelist_history`。

> 在网络切换过程中，该自动同步机制完成了白名单收敛，无需人工登录品赞网页操作。
