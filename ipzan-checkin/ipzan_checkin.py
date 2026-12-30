#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""品赞(ipzan.com)「免费领取 3 金币」每周签到 + 网络出口 IP 白名单自动同步 —— HA 部署版。

接口来自 www.ipzan.com 前端代码（app.js / chunk-7b07e7d0，2026-12-21 核对；
白名单接口 chunk-1027b3c6，2026-12-25 核对）：
  GET  https://service.ipzan.com/home/userWallet-find     钱包/余额
  GET  https://service.ipzan.com/home/userWallet-receive  领取（每周一次，+3 金币）
  GET  https://service.ipzan.com/home/users-find          账号信息（只读，含 user_id）
  POST https://service.ipzan.com/users-login              账号密码登录换新 token
  GET  https://service.ipzan.com/home/public-get-client-ip  当前出口 IP（cliip）
  GET  https://service.ipzan.com/home/userProduct-list    套餐列表（no / status / white_list_total）
  GET  https://service.ipzan.com/whiteList-get            白名单列表（no + userId）
  POST https://service.ipzan.com/home/whiteList-add-home  添加白名单（JSON {no, ip, remarks}）
鉴权：请求头 `Authorization: Bearer <TOKEN>`。
      TOKEN 取自浏览器 localStorage["TOKEN"]（www.ipzan.com 页面 F12 可见），
      **不是** cookie（cookie 里的 _qdda/_qddab/_qddaz 只是统计）。
      TOKEN 是 JWT，实测有效期 7 天；失效（code 10001 / 未登录）时若 config.json
      里同时有 phone + password，本脚本会用前端同款混淆（base64(手机号+盐+密码)
      与 400 位随机 hex 分 7 段交错）调 users-login 自动换新 token 并回写 config.json。
      前端登录弹窗里的「图形验证码」是纯前端随机 4 位数字（本地的算术式），
      users-login 接口本身不校验，无需处理。
返回：{"code": 0, "data": ..., "status": 200, "message": "..."}；
      code 0 = 成功；code 10001 = 未登录（token 失效）。
      实际签到限频规则由服务端判定：一周内重复调用只会被拒绝，不会扣次数
      （实测原文：{"code":-1,"message":"您已领取过了 请一周后再次领取"}）。
      本脚本每天都可以安全地跑：先读钱包 → 领取 → 再读钱包核对。

用法：
  python3 ipzan_checkin.py --config /config/ipzan-checkin/config.json
  python3 ipzan_checkin.py --check      # 只读：钱包+账号，不领取
  python3 ipzan_checkin.py --sync-whitelist  # 只同步白名单：出口 IP 不在白名单就自动添加，并清理旧 IP
  python3 ipzan_checkin.py --prune-others    # 手动清理白名单：仅保留当前出口 IP
  python3 ipzan_checkin.py --refresh    # 只刷新面板：实时余额 + IP 提取记录 + 白名单列表
  python3 ipzan_checkin.py --quiet      # 只输出一行摘要（给 HA 自动化用）
  python3 ipzan_checkin.py --debug      # 额外记录脱敏响应

白名单同步（--sync-whitelist）：
  1) 用当前 token 查 users-find 拿 user_id，查 userProduct-list 拿使用中的套餐 no；
  2) 查 public-get-client-ip 拿品赞服务端看到的当前出口 IP（即网络出口 IP）；
  3) 查 whiteList-get；当前 IP 已在列表里 → 什么都不写，状态 unchanged；
  4) 不在列表里 → POST home/whiteList-add-home 添加（备注默认 router-auto），
     再查一次 whiteList-get 复核。token 失效复用上面的 phone/password 自动续期。
  白名单上限（10 个）自动维护：新增前若档位已满，按添加时间删除最旧的非当前 IP；
  新增后会清理历史出口 IP、本次自动添加的旧 IP，以及超过 whitelist_stale_days
  （默认 7 天）的过期条目；每次变更追加记录到 data/whitelist_history.json。
  状态写入 data/whitelist.json，日志追加到 logs/ipzan.log。

面板刷新（--refresh）：
  实时查钱包余额并回写 data/last_run.json；拉取最近 10 条 IP 提取记录
  （home/extractLog-log）、当前套餐白名单与更换历史，写入 data/panel.json 供 HA 面板展示。

只依赖 Python 标准库，只访问 service.ipzan.com；不向任何第三方外发数据。
"""
from __future__ import annotations

import argparse
import base64
import ipaddress
import json
import os
import random
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone
from decimal import Decimal, InvalidOperation
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent
BASE_URL = "https://service.ipzan.com"
UA = ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
      "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36")
CST = timezone(timedelta(hours=8))

# 前端登录混淆常量（chunk-7b07e7d0.js：phone + "QWERIPZAN1290QWER" + password，标准 base64）
LOGIN_SALT = "QWERIPZAN1290QWER"
LOGIN_SOURCE = "ipzan-home-one"

HDR_EXTRA = {
    "Accept": "application/json, text/plain, */*",
    "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8",
    "Origin": "https://www.ipzan.com",
    "Referer": "https://www.ipzan.com/",
    "User-Agent": UA,
}


def now_cn() -> datetime:
    return datetime.now(CST)


def _mask(s: str) -> str:
    s = str(s or "")
    if len(s) <= 10:
        return "***"
    return s[:4] + "***" + s[-4:]


def _dec(v):
    try:
        return Decimal(str(v))
    except (InvalidOperation, ValueError, TypeError):
        return None


def _fmt(v):
    """原样保留服务端小数位；无法解析就原样返回。"""
    if v is None:
        return None
    try:
        return format(Decimal(str(v)).normalize(), "f")
    except (InvalidOperation, ValueError, TypeError):
        return str(v)


def _parse_json(status, body: str):
    try:
        data = json.loads(body)
        if not isinstance(data, dict):
            return status, None, f"响应不是 JSON 对象: {body[:200]}"
        return status, data, ""
    except Exception:
        return status, None, f"响应无法解析(HTTP {status}): {body[:200]}"


def api_get(path: str, token: str, timeout: int = 15):
    """GET service.ipzan.com 接口，返回 (http_status|None, parsed_dict|None, err_text)。"""
    url = BASE_URL + path
    headers = dict(HDR_EXTRA)
    headers["Authorization"] = f"Bearer {token}"
    req = urllib.request.Request(url, headers=headers, method="GET")
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            status = resp.status
            body = resp.read().decode("utf-8", "replace")
    except urllib.error.HTTPError as e:
        status = e.code
        body = e.read().decode("utf-8", "replace") if e.fp else ""
    except Exception as e:  # 网络异常/超时
        return None, None, f"{type(e).__name__}: {e}"
    return _parse_json(status, body)


def api_post_json(path: str, payload: dict, timeout: int = 15, token: str = ""):
    """POST JSON 到 service.ipzan.com，返回 (http_status|None, parsed_dict|None, err_text)。
    token 非空时附带 Authorization: Bearer <token>（白名单添加等登录态接口需要）。"""
    url = BASE_URL + path
    headers = dict(HDR_EXTRA)
    headers["Content-Type"] = "application/json;charset=UTF-8"
    if token:
        headers["Authorization"] = f"Bearer {token}"
    data = json.dumps(payload, ensure_ascii=False).encode("utf-8")
    req = urllib.request.Request(url, data=data, headers=headers, method="POST")
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            status = resp.status
            body = resp.read().decode("utf-8", "replace")
    except urllib.error.HTTPError as e:
        status = e.code
        body = e.read().decode("utf-8", "replace") if e.fp else ""
    except Exception as e:
        return None, None, f"{type(e).__name__}: {e}"
    return _parse_json(status, body)


def api_delete_json(path: str, payload: dict, timeout: int = 15, token: str = ""):
    """DELETE JSON 到 service.ipzan.com，返回 (http_status|None, parsed_dict|None, err_text)。"""
    url = BASE_URL + path
    headers = dict(HDR_EXTRA)
    headers["Content-Type"] = "application/json;charset=UTF-8"
    if token:
        headers["Authorization"] = f"Bearer {token}"
    data = json.dumps(payload, ensure_ascii=False).encode("utf-8")
    req = urllib.request.Request(url, data=data, headers=headers, method="DELETE")
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            status = resp.status
            body = resp.read().decode("utf-8", "replace")
    except urllib.error.HTTPError as e:
        status = e.code
        body = e.read().decode("utf-8", "replace") if e.fp else ""
    except Exception as e:
        return None, None, f"{type(e).__name__}: {e}"
    return _parse_json(status, body)


def _is_valid_ip(ip: str) -> bool:
    try:
        ipaddress.ip_address(str(ip or "").strip())
        return True
    except Exception:
        return False


def _obfuscate_account(phone: str, password: str) -> str:
    """复刻前端登录混淆：base64(手机号+盐+密码) 与 400 位随机 hex 分 7 段交错。"""
    enc = base64.b64encode((phone + LOGIN_SALT + password).encode("utf-8")).decode("ascii")
    rng = random.SystemRandom()
    t = "".join(rng.choice("0123456789abcdef") for _ in range(400))
    return (t[:100] + enc[:8] + t[100:200] + enc[8:20] + t[200:300]
            + enc[20:] + t[300:400])


def jwt_exp(token: str):
    """只读解出 JWT payload 里的 exp（不验签）；解析失败返回 None。"""
    try:
        seg = token.split(".")[1]
        seg += "=" * (-len(seg) % 4)
        payload = json.loads(base64.urlsafe_b64decode(seg).decode("utf-8"))
        exp = payload.get("exp")
        if isinstance(exp, (int, float)):
            return datetime.fromtimestamp(exp, CST).strftime("%Y-%m-%d %H:%M:%S")
    except Exception:
        pass
    return None


def login_password(phone: str, password: str, timeout: int = 15):
    """账号密码登录换新 token，返回 (token|None, msg)。不打印/记录密码与 token。"""
    account = _obfuscate_account(phone, password)
    _, d, err = api_post_json("/users-login", {"account": account, "source": LOGIN_SOURCE}, timeout)
    if d is None:
        return None, f"自动登录请求失败：{err}"
    if d.get("code") != 0:
        return None, f"自动登录被拒：{d.get('message') or ('code=%s' % d.get('code'))}"
    tok = (d.get("data") or {}).get("token")
    if not tok:
        return None, "自动登录响应里没有 token"
    return str(tok), ""


def _is_auth_error(d) -> bool:
    if not isinstance(d, dict):
        return False
    code = d.get("code")
    msg = str(d.get("message") or "")
    return code == 10001 or "未登录" in msg or "登录已过期" in msg or "重新登陆" in msg or "重新登录" in msg


def write_json_atomic(path: Path, obj) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(json.dumps(obj, ensure_ascii=False), encoding="utf-8")
    os.replace(tmp, path)


def append_log(log_path: Path, line: str) -> None:
    try:
        log_path.parent.mkdir(parents=True, exist_ok=True)
        with log_path.open("a", encoding="utf-8") as f:
            f.write(line.rstrip("\n") + "\n")
    except Exception:
        pass


def load_config(cfg_path: Path) -> dict:
    if not cfg_path.exists():
        return {}
    try:
        return json.loads(cfg_path.read_text(encoding="utf-8"))
    except Exception as e:
        return {"_error": f"config.json 解析失败: {e}"}


def read_json_file(path: Path, default):
    try:
        if path.exists():
            return json.loads(path.read_text(encoding="utf-8"))
    except Exception:
        pass
    return default


def parse_cst(text: str):
    try:
        return datetime.strptime(str(text or "").strip(), "%Y-%m-%d %H:%M:%S").replace(tzinfo=CST)
    except Exception:
        return None


def load_checkin_stats(path: Path) -> dict:
    """读取累计签到金币统计（缺失时返回 0）。"""
    raw = read_json_file(path, {})
    if not isinstance(raw, dict):
        raw = {}
    try:
        total = float(raw.get("total_gained") or 0)
    except Exception:
        total = 0.0
    try:
        count = int(raw.get("count") or 0)
    except Exception:
        count = 0
    events = raw.get("events") if isinstance(raw.get("events"), list) else []
    return {"total_gained": round(total, 4), "count": count,
            "updated": str(raw.get("updated") or ""), "events": events}


def accumulate_checkin(path: Path, amount, stamp: str) -> dict:
    """把一次成功签到的金币数累加写入统计文件，返回最新统计。"""
    st = load_checkin_stats(path)
    try:
        amt = float(amount)
    except Exception:
        amt = 0.0
    if amt > 0:
        st["total_gained"] = round(st["total_gained"] + amt, 4)
        st["count"] = st["count"] + 1
        st["updated"] = stamp
        evs = list(st.get("events") or [])
        evs.insert(0, {"time": stamp, "gained": round(amt, 4)})
        st["events"] = evs[:30]
        write_json_atomic(path, st)
    return st


def main() -> int:
    ap = argparse.ArgumentParser(description="品赞每周金币签到（HA 版）")
    ap.add_argument("--config", default=str(BASE_DIR / "config.json"))
    ap.add_argument("--data-dir", default=str(BASE_DIR / "data"))
    ap.add_argument("--log-dir", default=str(BASE_DIR / "logs"))
    ap.add_argument("--check", action="store_true", help="只读查询，不领取")
    ap.add_argument("--sync-whitelist", action="store_true",
                    help="只同步品赞白名单：当前出口 IP 不在白名单就自动添加，并清理旧 IP")
    ap.add_argument("--prune-others", action="store_true",
                    help="手动清理白名单：确保当前出口 IP 在白名单后，删除其余所有 IP（仅保留当前）")
    ap.add_argument("--refresh", action="store_true",
                    help="只刷新面板：实时余额 + IP 提取记录 + 白名单列表")
    ap.add_argument("--quiet", action="store_true", help="stdout 只输出一行摘要")
    ap.add_argument("--debug", action="store_true", help="记录脱敏后的原始响应")
    args = ap.parse_args()

    cfg_path = Path(args.config)
    data_dir = Path(args.data_dir)
    log_dir = Path(args.log_dir)
    last_run_path = data_dir / "last_run.json"
    stats_path = data_dir / "checkin_stats.json"
    log_path = log_dir / "ipzan.log"

    cfg = load_config(cfg_path)
    token = (cfg.get("token") or "").strip()
    phone = str(cfg.get("phone") or "").strip()
    password = str(cfg.get("password") or "")
    timeout = int(cfg.get("timeout") or 15)

    if cfg.get("_error"):
        if args.sync_whitelist or args.prune_others:
            print(f"⚠️ 品赞白名单同步失败：{cfg['_error']}")
        else:
            print(f"⚠️ 品赞签到失败：{cfg['_error']}")
        return 0
    if not token and not (phone and password):
        # 未配置时静默：自动化里有 '未配置' 条件会跳过通知
        print("未配置：请把 TOKEN 写入 /config/ipzan-checkin/config.json")
        return 0

    stamp = now_cn().strftime("%Y-%m-%d %H:%M:%S")
    today = now_cn().strftime("%Y-%m-%d")
    stats_snap = load_checkin_stats(stats_path)
    can_relogin = bool(phone and password)
    relogin_err = ""

    def relogin() -> bool:
        """用 phone+password 换新 token 并回写 config.json。成功 True。"""
        nonlocal token, relogin_err, cfg
        if not can_relogin:
            relogin_err = "config.json 未配置 phone/password，无法自动续期"
            return False
        new_tok, lerr = login_password(phone, password, timeout)
        if not new_tok:
            relogin_err = lerr
            append_log(log_path, f"[{now_cn().strftime('%Y-%m-%d %H:%M:%S')}] RELOGIN FAIL {lerr}")
            return False
        token = new_tok
        cfg = dict(cfg)
        cfg.pop("_error", None)
        cfg["token"] = token
        write_json_atomic(cfg_path, cfg)
        try:
            os.chmod(cfg_path, 0o600)
        except Exception:
            pass
        relogin_err = ""
        append_log(log_path, f"[{now_cn().strftime('%Y-%m-%d %H:%M:%S')}] RELOGIN ok token_exp={jwt_exp(token)}")
        return True

    def auth_get(path: str):
        """带 token 的 GET；遇到登录失效自动续期后重试一次。"""
        _, d, err = api_get(path, token, timeout)
        if isinstance(d, dict) and _is_auth_error(d) and can_relogin:
            if relogin():
                _, d, err = api_get(path, token, timeout)
        return d, err

    def auth_post(path: str, payload: dict):
        """带 token 的 POST JSON；遇到登录失效自动续期后重试一次。"""
        _, d, err = api_post_json(path, payload, timeout, token)
        if isinstance(d, dict) and _is_auth_error(d) and can_relogin:
            if relogin():
                _, d, err = api_post_json(path, payload, timeout, token)
        return d, err

    def auth_delete(path: str, payload: dict):
        """带 token 的 DELETE JSON；遇到登录失效自动续期后重试一次。"""
        _, d, err = api_delete_json(path, payload, timeout, token)
        if isinstance(d, dict) and _is_auth_error(d) and can_relogin:
            if relogin():
                _, d, err = api_delete_json(path, payload, timeout, token)
        return d, err

    # ── 可选分支：同步当前出口 IP 到品赞白名单（--sync-whitelist / --prune-others）──
    if args.sync_whitelist or args.prune_others:
        wl_state_path = data_dir / "whitelist.json"
        wl_hist_path = data_dir / "whitelist_history.json"
        remarks = str(cfg.get("whitelist_remarks") or "router-auto").strip() or "router-auto"
        try:
            stale_days = float(cfg.get("whitelist_stale_days") or 7)
        except Exception:
            stale_days = 7.0
        old_state = read_json_file(wl_state_path, {})
        if not isinstance(old_state, dict):
            old_state = {}
        prev_ip = str(old_state.get("ip") or "").strip()

        def wl_finish(ok, status, state, stdout, message="", ip="", products=None,
                      changed=False, whitelist=None, whitelist_total=None,
                      removed=None, history_event=None):
            if history_event:
                hist = read_json_file(wl_hist_path, [])
                if not isinstance(hist, list):
                    hist = []
                hist.insert(0, history_event)
                write_json_atomic(wl_hist_path, hist[:30])
            write_json_atomic(wl_state_path, {
                "state": state[:255],
                "stamp": stamp,
                "date": today,
                "ok": ok,
                "status": status,
                "message": message,
                "ip": ip,
                "changed": changed,
                "products": products or [],
                "whitelist": whitelist or [],
                "whitelist_total": whitelist_total,
                "removed": removed or [],
            })
            append_log(log_path, f"[{stamp}] WHITELIST {status} ip={ip or '-'} "
                                 f"changed={str(changed).lower()} msg={message!r}")
            print(stdout)
            return 0

        if not token:
            if not can_relogin:
                msg = "未配置 token 或 phone/password"
                return wl_finish(False, "not_configured", f"⚠️ 白名单同步失败 · {msg}",
                                 f"⚠️ 品赞白名单同步失败：{msg}", msg)
            if not relogin():
                msg = f"自动登录失败：{relogin_err}"
                return wl_finish(False, "token_expired", f"⚠️ 白名单同步失败 · {msg}",
                                 f"⚠️ 品赞白名单同步失败：{msg}", msg)

        # 1) 账号信息 → user_id
        user_resp, err = auth_get("/home/users-find")
        if user_resp is None:
            msg = f"账号信息查询失败：{err}"
            return wl_finish(False, "network", f"❌ 白名单同步失败 · {msg}",
                             f"⚠️ 品赞白名单同步失败：{msg}", msg)
        if user_resp.get("code") != 0:
            ucode = user_resp.get("code")
            msg = str(user_resp.get("message") or f"code={ucode}")
            status = "token_expired" if _is_auth_error(user_resp) else "error"
            return wl_finish(False, status, f"❌ 白名单同步失败 · {msg}",
                             f"⚠️ 品赞白名单同步失败：{msg}", msg)
        user_id = str((user_resp.get("data") or {}).get("user_id") or "").strip()
        if not user_id:
            msg = "账号信息里没有 user_id"
            return wl_finish(False, "error", f"❌ 白名单同步失败 · {msg}",
                             f"⚠️ 品赞白名单同步失败：{msg}", msg)

        # 2) 当前出口 IP（以品赞服务端看到的来源为准 = 网络出口 IP）
        ip_resp, err = auth_get("/home/public-get-client-ip")
        if ip_resp is None or ip_resp.get("code") != 0:
            msg = f"出口 IP 查询失败：{err or (ip_resp or {}).get('message') or '未知错误'}"
            return wl_finish(False, "network", f"❌ 白名单同步失败 · {msg}",
                             f"⚠️ 品赞白名单同步失败：{msg}", msg)
        ip = str((ip_resp.get("data") or {}).get("cliip") or "").strip()
        if not _is_valid_ip(ip):
            msg = f"出口 IP 异常：{ip or '空'}"
            return wl_finish(False, "error", f"❌ 白名单同步失败 · {msg}",
                             f"⚠️ 品赞白名单同步失败：{msg}", msg)

        # 3) 使用中的套餐 no
        prod_resp, err = auth_get("/home/userProduct-list?page=1&size=50")
        if prod_resp is None or prod_resp.get("code") != 0:
            msg = f"套餐列表查询失败：{err or (prod_resp or {}).get('message') or '未知错误'}"
            return wl_finish(False, "network", f"❌ 白名单同步失败 · {msg}",
                             f"⚠️ 品赞白名单同步失败：{msg}", msg, ip=ip)
        raw_products = (prod_resp.get("data") or {}).get("content") or []
        active = [p for p in raw_products if isinstance(p, dict) and p.get("no")
                  and str(p.get("status") or "使用中") == "使用中"]
        if not active:
            msg = "没有使用中的品赞套餐"
            return wl_finish(False, "error", f"❌ 白名单同步失败 · {msg}",
                             f"⚠️ 品赞白名单同步失败：{msg}", msg, ip=ip)

        def list_whitelist(no: str):
            q = (f"/whiteList-get?no={urllib.parse.quote(no)}"
                 f"&userId={urllib.parse.quote(user_id)}")
            resp, werr = auth_get(q)
            if resp is None or resp.get("code") != 0:
                e = werr or (resp or {}).get("message") or "未知错误"
                return None, str(e)
            items = resp.get("data") if isinstance(resp.get("data"), list) else []
            return items, ""

        def norm_items(items, alias: str, no: str):
            out = []
            for it in items or []:
                if not isinstance(it, dict):
                    continue
                ipv = str(it.get("id") or it.get("ip") or "").strip()
                if not ipv:
                    continue
                out.append({
                    "ip": ipv,
                    "time": str(it.get("time") or ""),
                    "remarks": str(it.get("remarks") or ""),
                    "product": alias,
                    "no": no,
                })
            return out

        results = []
        added_any = False
        removed_total = []
        failed_msgs = []
        all_wl = []
        total_limit = None

        for prod in active:
            no = str(prod.get("no"))
            alias = str(prod.get("alias") or no)
            try:
                limit = int(prod.get("white_list_total") or 0)
            except Exception:
                limit = 0
            if limit > 0:
                total_limit = max(total_limit or 0, limit)
            entry = {"no": no, "alias": alias, "action": "unchanged",
                     "count": None, "message": "", "removed": [], "added": False}

            items, werr = list_whitelist(no)
            if items is None:
                msg = f"白名单查询失败（{alias}）：{werr}"
                entry.update(action="error", message=msg)
                results.append(entry)
                failed_msgs.append(msg)
                continue

            local_removed = []

            def del_entry(item, reason: str):
                ipv = str(item.get("id") or item.get("ip") or "").strip()
                if not ipv or ipv == ip:
                    return False, "拒绝删除当前 IP"
                # 品赞删除接口限流：白名单仅支持 1 秒访问一次；被限流时退避重试
                resp, derr = None, ""
                detail = ""
                for attempt in range(4):
                    resp, derr = auth_delete("/whiteList-del",
                                             {"ip": ipv, "no": no, "userId": user_id})
                    if resp is not None and resp.get("code") == 0:
                        break
                    if resp is None:
                        detail = derr or "网络错误"
                    else:
                        detail = (derr or resp.get("message")
                                  or f"code={resp.get('code')}")
                    if "频率过快" in str(detail) or "1秒" in str(detail):
                        time.sleep(1.6 + attempt * 0.6)
                        continue
                    break
                # 无论成功与否都留出间隔，避免连续删除触发限流
                time.sleep(1.2)
                if resp is None or resp.get("code") != 0:
                    return False, str(detail or "网络错误")
                rec = {"ip": ipv, "time": str(item.get("time") or ""),
                       "remarks": str(item.get("remarks") or ""),
                       "reason": reason, "product": alias}
                local_removed.append(rec)
                removed_total.append(rec)
                return True, str(resp.get("data") or "")

            ips = {str(it.get("id") or it.get("ip") or "").strip()
                   for it in items if isinstance(it, dict)}

            # 3a) 当前 IP 不在白名单 → 必要时腾位置后添加
            if ip not in ips:
                if limit > 0 and len(items) >= limit:
                    def sort_key(it):
                        dt = parse_cst(str(it.get("time") or ""))
                        return dt or datetime.max.replace(tzinfo=CST)
                    candidates = [it for it in items
                                  if str(it.get("id") or it.get("ip") or "").strip() != ip]
                    candidates.sort(key=sort_key)
                    while limit > 0 and len(items) >= limit and candidates:
                        victim = candidates.pop(0)
                        okdel, dmsg = del_entry(victim, "满额清理最旧")
                        if not okdel:
                            failed_msgs.append(f"清理旧白名单失败（{alias}）：{dmsg}")
                            break
                        fresh, _ = list_whitelist(no)
                        if fresh is not None:
                            items = fresh
                if limit > 0 and len(items) >= limit:
                    msg = f"白名单已满（{len(items)}/{limit}），无法添加 {ip}（{alias}）"
                    entry.update(action="error", count=len(items), message=msg,
                                 removed=local_removed)
                    results.append(entry)
                    failed_msgs.append(msg)
                    all_wl.extend(norm_items(items, alias, no))
                    continue

                add_resp, aerr = auth_post("/home/whiteList-add-home",
                                           {"no": no, "ip": ip, "remarks": remarks})
                if add_resp is None or add_resp.get("code") != 0:
                    if add_resp is None:
                        detail = aerr or "网络错误"
                    else:
                        detail = (aerr or add_resp.get("message")
                                  or f"code={add_resp.get('code')}")
                    msg = f"添加白名单失败（{alias}）：{detail}"
                    entry.update(action="error", message=msg, removed=local_removed)
                    results.append(entry)
                    failed_msgs.append(msg)
                    all_wl.extend(norm_items(items, alias, no))
                    continue

                add_msg = str(add_resp.get("data") or add_resp.get("message") or "添加成功")
                entry.update(action="added", added=True, message=add_msg)
                added_any = True
                fresh, _ = list_whitelist(no)
                if fresh is not None:
                    items = fresh
                check_ips = {str(it.get("id") or it.get("ip") or "").strip()
                             for it in items if isinstance(it, dict)}
                if ip not in check_ips:
                    msg = f"接口返回「{add_msg}」，但复核白名单仍未包含 {ip}（{alias}）"
                    entry.update(action="error", message=msg, removed=local_removed)
                    results.append(entry)
                    failed_msgs.append(msg)
                    all_wl.extend(norm_items(items, alias, no))
                    continue

            # 3b) 清理过期/历史网络出口/自动添加的旧白名单条目
            now = now_cn()
            to_delete = []
            for it in list(items):
                ipv = str(it.get("id") or it.get("ip") or "").strip()
                if not ipv or ipv == ip:
                    continue
                rmk = str(it.get("remarks") or "").strip()
                dt = parse_cst(str(it.get("time") or ""))
                age = ((now - dt).total_seconds() / 86400.0) if dt else None
                if args.prune_others:
                    reason = "手动仅保留当前IP"
                elif rmk == remarks:
                    reason = "自动添加的旧IP"
                elif prev_ip and ipv == prev_ip:
                    reason = "历史出口IP"
                elif age is not None and stale_days > 0 and age > stale_days:
                    reason = f"过期超过{stale_days:g}天"
                else:
                    continue
                to_delete.append((it, reason))

            for victim, reason in to_delete:
                okdel, dmsg = del_entry(victim, reason)
                if okdel:
                    vip = str(victim.get("id") or victim.get("ip") or "").strip()
                    items = [x for x in items
                             if str(x.get("id") or x.get("ip") or "").strip() != vip]
                else:
                    vip = str(victim.get("id") or victim.get("ip") or "").strip()
                    failed_msgs.append(f"清理白名单失败（{alias} {vip}）：{dmsg}")

            fresh, _ = list_whitelist(no)
            if fresh is not None:
                items = fresh
            entry["count"] = len(items)
            entry["removed"] = local_removed
            if local_removed and not entry["added"]:
                entry["action"] = "cleaned"
                entry["message"] = f"清理旧白名单 {len(local_removed)} 个"
            all_wl.extend(norm_items(items, alias, no))
            results.append(entry)

        changed_any = added_any or bool(removed_total)
        if failed_msgs and not changed_any:
            msg = failed_msgs[0] if len(failed_msgs) == 1 else "；".join(failed_msgs)
            return wl_finish(False, "error", f"❌ 白名单同步失败 · {msg}"[:255],
                             f"⚠️ 品赞白名单同步失败：{msg}", msg, ip=ip,
                             products=results, whitelist=all_wl,
                             whitelist_total=total_limit)
        if failed_msgs:
            msg = "部分套餐同步失败：" + "；".join(failed_msgs)
            event = {"time": stamp, "action": "partial", "ip": ip,
                     "added": added_any, "removed": removed_total,
                     "message": msg}
            return wl_finish(False, "partial", f"⚠️ {msg}"[:255],
                             f"⚠️ 品赞白名单部分同步失败：{msg}", msg, ip=ip,
                             products=results, changed=True, whitelist=all_wl,
                             whitelist_total=total_limit, removed=removed_total,
                             history_event=event)

        if changed_any:
            names = "、".join(str(r["alias"]) for r in results
                              if r.get("added"))
            if added_any:
                msg = f"已添加 {ip}（{names}）"
                if removed_total:
                    msg += f"，清理旧白名单 {len(removed_total)} 个"
                stdout = f"✅ 品赞白名单已更新：{ip}"
                if removed_total:
                    stdout += f"（清理旧IP {len(removed_total)} 个）"
                state = f"✅ 白名单已更新 · {ip}"
                action = "added"
            else:
                msg = f"清理旧白名单 {len(removed_total)} 个"
                stdout = f"🧹 品赞白名单已清理 {len(removed_total)} 个旧IP（当前 {ip}）"
                state = f"🧹 白名单已清理 · {ip}"
                action = "cleaned"
            event = {
                "time": stamp,
                "action": action,
                "ip": ip,
                "added": added_any,
                "removed": [{"ip": r["ip"], "reason": r["reason"],
                             "remarks": r["remarks"], "time": r["time"]}
                            for r in removed_total],
                "products": [str(r["alias"]) for r in results],
                "message": msg,
            }
            return wl_finish(True, action, state, stdout, msg, ip=ip,
                             products=results, changed=True, whitelist=all_wl,
                             whitelist_total=total_limit, removed=removed_total,
                             history_event=event)

        msg = f"{ip} 已在白名单中"
        return wl_finish(True, "unchanged", f"☑️ 白名单已是最新 · {ip}",
                         f"☑️ 品赞白名单已是最新：{ip}", msg, ip=ip,
                         products=results, whitelist=all_wl,
                         whitelist_total=total_limit)

    # ── 可选分支：刷新面板（--refresh）：实时余额 + IP 提取记录 + 白名单 ────
    if args.refresh:
        panel_path = data_dir / "panel.json"
        wl_hist_path = data_dir / "whitelist_history.json"

        def refresh_finish(ok, state, stdout, message="", panel=None, log_status="ok"):
            data = dict(panel or {})
            data.update({
                "state": state[:255],
                "stamp": stamp,
                "date": today,
                "ok": ok,
                "message": message,
            })
            write_json_atomic(panel_path, data)
            append_log(log_path, f"[{stamp}] REFRESH {log_status} {message}")
            print(stdout)
            return 0

        if not token:
            if not can_relogin:
                msg = "未配置 token 或 phone/password"
                return refresh_finish(False, f"⚠️ {msg}",
                                      f"⚠️ 品赞面板刷新失败：{msg}", msg,
                                      log_status="fail")
            if not relogin():
                msg = f"自动登录失败：{relogin_err}"
                return refresh_finish(False, f"⚠️ {msg}",
                                      f"⚠️ 品赞面板刷新失败：{msg}", msg,
                                      log_status="fail")

        # 1) 实时钱包余额（并回写 last_run.json，原有签到卡立即同步余额）
        wallet_resp, werr = auth_get("/home/userWallet-find")
        if wallet_resp is None or wallet_resp.get("code") != 0:
            detail = (werr or (wallet_resp or {}).get("message")
                      or f"code={(wallet_resp or {}).get('code')}")
            msg = f"钱包查询失败：{detail}"
            return refresh_finish(False, f"⚠️ 刷新失败 · {msg}",
                                  f"⚠️ 品赞面板刷新失败：{msg}", msg,
                                  log_status="fail")
        wd = wallet_resp.get("data") or {}
        bal = wd.get("balance")
        bal_txt = _fmt(bal)
        old_last = read_json_file(last_run_path, {})
        if not isinstance(old_last, dict):
            old_last = {}
        old_status = str(old_last.get("status") or "")
        if old_status == "already":
            new_checkin_state = f"☑️ 本周已签到 · 余额 {bal_txt}"
        elif old_status == "success":
            new_checkin_state = f"✅ 签到成功 · 余额 {bal_txt}"
        else:
            new_checkin_state = f"☑️ 余额 {bal_txt} 金币"
        new_last = dict(old_last)
        stats_snap = load_checkin_stats(stats_path)
        new_last.update({
            "state": new_checkin_state[:255],
            "stamp": stamp,
            "date": today,
            "balance": bal_txt,
            "total_gained": _fmt(stats_snap["total_gained"]),
            "checkin_count": stats_snap["count"],
        })
        if not new_last.get("status"):
            new_last["status"] = "probe"
            new_last["ok"] = True
            new_last["message"] = "已刷新余额"
        write_json_atomic(last_run_path, new_last)

        warnings = []

        # 2) IP 提取记录（最近 10 条）
        extracts = []
        extract_total = None
        ex_resp, ex_err = auth_get("/home/extractLog-log?page=1&size=10")
        if ex_resp is None or ex_resp.get("code") != 0:
            detail = ex_err or (ex_resp or {}).get("message") or "未知错误"
            warnings.append(f"提取记录查询失败：{detail}")
        else:
            ex_data = ex_resp.get("data") or {}
            if isinstance(ex_data, dict):
                extract_total = ex_data.get("totalElements")
                for it in (ex_data.get("content") or [])[:10]:
                    if not isinstance(it, dict):
                        continue
                    extracts.append({
                        "time": str(it.get("time") or ""),
                        "ips": str(it.get("ips") or "").strip().rstrip(","),
                        "count": str(it.get("total") or ""),
                        "minute": str(it.get("minute") or ""),
                        "cliip": str(it.get("cliip") or ""),
                        "price": str(it.get("price") or ""),
                        "pool": str(it.get("pool_value") or ""),
                    })

        # 3) 当前白名单列表 + 自动更换历史
        whitelists = []
        wl_limit = None
        user_resp, uerr = auth_get("/home/users-find")
        if user_resp is None or user_resp.get("code") != 0:
            detail = uerr or (user_resp or {}).get("message") or "未知错误"
            warnings.append(f"账号信息查询失败：{detail}")
        else:
            user_id = str((user_resp.get("data") or {}).get("user_id") or "").strip()
            prod_resp, perr = auth_get("/home/userProduct-list?page=1&size=50")
            if prod_resp is None or prod_resp.get("code") != 0:
                detail = perr or (prod_resp or {}).get("message") or "未知错误"
                warnings.append(f"套餐查询失败：{detail}")
            elif user_id:
                raw_products = (prod_resp.get("data") or {}).get("content") or []
                active = [p for p in raw_products if isinstance(p, dict) and p.get("no")
                          and str(p.get("status") or "使用中") == "使用中"]
                for prod in active:
                    no = str(prod.get("no"))
                    alias = str(prod.get("alias") or no)
                    try:
                        lim = int(prod.get("white_list_total") or 0)
                    except Exception:
                        lim = 0
                    if lim > 0:
                        wl_limit = max(wl_limit or 0, lim)
                    q = (f"/whiteList-get?no={urllib.parse.quote(no)}"
                         f"&userId={urllib.parse.quote(user_id)}")
                    wresp, werr2 = auth_get(q)
                    if wresp is None or wresp.get("code") != 0:
                        detail = werr2 or (wresp or {}).get("message") or "未知错误"
                        warnings.append(f"白名单查询失败（{alias}）：{detail}")
                        continue
                    for it in (wresp.get("data") if isinstance(wresp.get("data"), list) else []):
                        if not isinstance(it, dict):
                            continue
                        ipv = str(it.get("id") or it.get("ip") or "").strip()
                        if ipv:
                            whitelists.append({
                                "ip": ipv,
                                "time": str(it.get("time") or ""),
                                "remarks": str(it.get("remarks") or ""),
                                "product": alias,
                            })
        try:
            whitelists.sort(key=lambda x: x.get("time") or "", reverse=True)
        except Exception:
            pass
        hist = read_json_file(wl_hist_path, [])
        if not isinstance(hist, list):
            hist = []

        panel = {
            "balance": bal_txt,
            "checkin_state": new_checkin_state,
            "checkin_status": old_status or "probe",
            "token_exp": jwt_exp(token),
            "extract_total": extract_total,
            "extracts": extracts,
            "whitelists": whitelists,
            "whitelist_total": wl_limit,
            "whitelist_history": hist[:20],
            "warnings": warnings,
        }
        warn_txt = ("；" + "；".join(warnings)) if warnings else ""
        state = (f"余额 {bal_txt} 金币 · 提取 {len(extracts)} 条 · "
                 f"白名单 {len(whitelists)}" + (f"/{wl_limit}" if wl_limit else ""))
        stdout = (f"☑️ 品赞面板已刷新：余额 {bal_txt} 金币，提取记录 {len(extracts)} 条，"
                  f"白名单 {len(whitelists)}" + (f"/{wl_limit}" if wl_limit else "") + warn_txt)
        return refresh_finish(not warnings, state, stdout,
                              "ok" if not warnings else "partial", panel=panel,
                              log_status="ok" if not warnings else "partial")

    # 没有 token 但有账号密码：直接登录
    if not token and can_relogin:
        if not relogin():
            msg = f"自动登录失败：{relogin_err}"
            write_json_atomic(last_run_path, {
                "state": f"❌ {msg}", "stamp": stamp, "date": today,
                "ok": False, "status": "token_expired", "message": msg, "code": None,
                "balance": None, "prev_balance": None, "gained": None,
                "total_gained": _fmt(stats_snap["total_gained"]),
                "checkin_count": stats_snap["count"],
            })
            print(f"⚠️ 品赞签到失败：{msg}")
            return 0

    # ── 1) 先读钱包（只读）──────────────────────────────────────────────
    st, wallet, err = api_get("/home/userWallet-find", token, timeout)
    if isinstance(wallet, dict) and _is_auth_error(wallet) and can_relogin:
        # token 过期：自动续期后重试一次
        if relogin():
            st, wallet, err = api_get("/home/userWallet-find", token, timeout)

    if wallet is None:
        msg = f"钱包查询失败：{err}"
        write_json_atomic(last_run_path, {
            "state": f"❌ {msg}", "stamp": stamp, "date": today,
            "ok": False, "status": "network", "message": err,
            "balance": None, "prev_balance": None, "gained": None,
            "total_gained": _fmt(stats_snap["total_gained"]),
            "checkin_count": stats_snap["count"],
        })
        append_log(log_path, f"[{stamp}] ERROR wallet: {err}")
        print(f"⚠️ 品赞签到失败：{msg}")
        return 0

    code = wallet.get("code")
    wmsg = str(wallet.get("message") or "")
    if code != 0:
        status = "token_expired" if _is_auth_error(wallet) else "error"
        if status == "token_expired":
            text = ("登录凭证已失效（未登录），自动续期失败：" + relogin_err) if relogin_err else \
                   "登录凭证已失效（未登录），请更新 config.json 里的 token 或补上 phone/password"
        else:
            text = wmsg or f"code={code}"
        write_json_atomic(last_run_path, {
            "state": f"❌ {text}"[:255], "stamp": stamp, "date": today,
            "ok": False, "status": status, "message": wmsg, "code": code,
            "balance": None, "prev_balance": None, "gained": None,
            "total_gained": _fmt(stats_snap["total_gained"]),
            "checkin_count": stats_snap["count"],
        })
        append_log(log_path, f"[{stamp}] ERROR wallet code={code} msg={wmsg}")
        print(f"⚠️ 品赞签到失败：{text}")
        return 0

    wd = wallet.get("data") or {}
    before_balance = wd.get("balance")

    if args.check:
        # 只读体检：钱包 + 账号，不签到
        us, ud, uerr = api_get("/home/users-find", token, timeout)
        out = {
            "ok": True,
            "checked_at": stamp,
            "wallet": wd,
            "user": (ud or {}).get("data") if isinstance(ud, dict) else None,
            "user_err": uerr or None,
            "token_exp": jwt_exp(token),
        }
        print(json.dumps(out, ensure_ascii=False))
        append_log(log_path, f"[{stamp}] CHECK ok balance={before_balance} token_exp={jwt_exp(token)}")
        return 0

    # ── 2) 领取（写请求；服务端按周限频，重复调用只会被拒绝）──────────────
    def classify_receive(recv, rerr):
        """→ (status, ok, rec_msg, rec_code)"""
        if recv is None:
            return "error", False, f"领取请求失败：{rerr}", None
        rc = recv.get("code")
        rm = str(recv.get("message") or "")
        rdata = recv.get("data")
        detail = rm or (str(rdata) if rdata is not None else "")
        if rc == 0:
            return "success", True, (str(rdata) if isinstance(rdata, str) and rdata else (rm or "领取成功")), rc
        blob = f"{rm} {rdata}"
        if any(k in blob for k in ("已领取", "已领", "已签到", "已经领取", "重复", "本周已", "下周")):
            return "already", False, rm, rc
        if rc == 10001 or "未登录" in blob or "登录已过期" in blob or "重新登陆" in blob or "重新登录" in blob:
            return "token_expired", False, "登录凭证已失效（未登录）", rc
        return "error", False, (rm or detail or f"code={rc}"), rc

    _rst, recv, rerr = api_get("/home/userWallet-receive", token, timeout)
    # 领取时若遇到 token 失效：自动续期后重试一次领取
    if isinstance(recv, dict) and _is_auth_error(recv) and can_relogin:
        if relogin():
            before_balance = before_balance  # 余额已在上面读过，保持不变
            _rst, recv, rerr = api_get("/home/userWallet-receive", token, timeout)
    status, ok, rec_msg, rec_code = classify_receive(recv, rerr)

    if args.debug and recv is not None:
        append_log(log_path, f"[{stamp}] DEBUG receive={json.dumps(recv, ensure_ascii=False)}")

    # ── 3) 再读钱包核对余额（失败时保留旧值）────────────────────────────
    _, wallet2, _ = api_get("/home/userWallet-find", token, timeout)
    after_balance = before_balance
    if isinstance(wallet2, dict) and wallet2.get("code") == 0:
        after_balance = (wallet2.get("data") or {}).get("balance")

    gained = None
    b1, b2 = _dec(before_balance), _dec(after_balance)
    if b1 is not None and b2 is not None:
        gained = b2 - b1

    gained_txt = None
    if gained is not None:
        gained_txt = ("+" if gained > 0 else "") + _fmt(gained)

    if status == "success":
        add_amt = float(gained) if (gained is not None and gained > 0) else 3.0
        stats_snap = accumulate_checkin(stats_path, add_amt, stamp)

    bal_txt = _fmt(after_balance)

    # ── 4) 摘要 & 状态落盘 ──────────────────────────────────────────────
    if status == "success":
        state = f"✅ 签到成功 · {gained_txt or '+3'} 金币 · 余额 {bal_txt}"
        stdout = f"✅ 品赞签到成功：{rec_msg or '领取成功'}，{gained_txt or '+3'} 金币，余额 {bal_txt}"
    elif status == "already":
        state = f"☑️ 本周已签到 · 余额 {bal_txt}"
        stdout = f"☑️ 品赞本周已签到：{rec_msg or '已领取'}，余额 {bal_txt}"
    elif status == "token_expired":
        extra = f"（自动续期失败：{relogin_err}）" if relogin_err else ""
        state = "❌ 凭证失效 · 请更新 token"
        stdout = f"⚠️ 品赞签到失败：{rec_msg}{extra}"
    else:
        state = f"⚠️ 签到失败 · {rec_msg}"
        stdout = f"⚠️ 品赞签到失败：{rec_msg}"

    last = {
        "state": state[:255],
        "stamp": stamp,
        "date": today,
        "ok": ok,
        "status": status,
        "message": rec_msg,
        "code": rec_code,
        "balance": bal_txt,
        "prev_balance": _fmt(before_balance),
        "gained": gained_txt,
        "total_gained": _fmt(stats_snap["total_gained"]),
        "checkin_count": stats_snap["count"],
    }
    write_json_atomic(last_run_path, last)
    append_log(log_path, f"[{stamp}] {status} code={rec_code} msg={rec_msg!r} "
                         f"balance={_fmt(before_balance)}->{bal_txt} gained={gained_txt}")
    print(stdout)
    return 0


if __name__ == "__main__":
    sys.exit(main())
