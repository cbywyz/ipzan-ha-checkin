/* 品赞签到 · 单页网页面板卡片 (custom:ipzan-dashboard)
 * 自研 Shadow DOM 自定义卡片：实时绑定 hass 状态，无第三方依赖。
 * 设计：Apple 流体界面风格（大圆角、毛玻璃、柔和阴影、按压即时反馈、弹簧过渡、减弱动效适配）。
 */
(function () {
  'use strict';

  const VERSION = '2026.12.25.4';

  const ENT = {
    checkin: 'sensor.pin_zan_qian_dao_zhuang_tai',
    panel: 'sensor.pin_zan_mian_ban_zhuang_tai',
    wl: 'sensor.pin_zan_bai_ming_dan_zhuang_tai',
    ip: 'sensor.wan_public_ip',
    scripts: {
      checkin: 'script.ipzan_checkin_now',
      refresh: 'script.ipzan_checkin_probe',
      wl: 'script.ipzan_whitelist_sync_now',
    },
  };

  const STATUS_MAP = {
    already: '本周已签到（已领取）',
    success: '签到成功',
    token_expired: '凭证失效',
    error: '签到失败',
    network: '网络异常',
    probe: '已刷新余额',
    cleaned: '白名单已清理',
    synced: '白名单已同步',
    partial: '部分成功',
    not_configured: '未配置',
    no_change: '已是最新',
  };

  const STATUS_TONE = {
    already: 'ok',
    success: 'ok',
    probe: 'ok',
    cleaned: 'ok',
    synced: 'ok',
    token_expired: 'warn',
    partial: 'warn',
    no_change: 'ok',
    error: 'err',
    network: 'err',
    not_configured: 'warn',
  };

  const ACTIONS = [
    { key: 'checkin', title: '立即签到', sub: '手动执行本周签到', icon: 'calendar', cls: 'primary', script: ENT.scripts.checkin },
    { key: 'refresh', title: '刷新状态', sub: '同步余额与记录', icon: 'refresh', cls: 'blue', script: ENT.scripts.refresh },
    { key: 'wl', title: '一键更新白名单', sub: '同步当前出口 IP', icon: 'shield', cls: 'teal', script: ENT.scripts.wl },
    { key: 'ip', title: '查看公网 IP', sub: '', icon: 'globe', cls: 'slate', entity: ENT.ip },
  ];

  const ICONS = {
    gift: '<rect x="3" y="8" width="18" height="4" rx="1"/><path d="M5 12v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7"/><path d="M12 8v13"/><path d="M12 8H7.5a2.5 2.5 0 0 1 0-5C11 3 12 8 12 8z"/><path d="M12 8h4.5a2.5 2.5 0 0 0 0-5C13 3 12 8 12 8z"/>',
    calendar: '<rect x="3" y="4" width="18" height="18" rx="3"/><path d="M16 2v4M8 2v4M3 10h18"/><path d="M9 16l2 2 4-4"/>',
    refresh: '<path d="M20.5 12a8.5 8.5 0 1 1-2.5-6"/><path d="M20.5 3.5V9H15"/>',
    shield: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="M9 12l2 2 4-4"/>',
    globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18"/><path d="M12 3a14.5 14.5 0 0 1 0 18"/><path d="M12 3a14.5 14.5 0 0 0 0 18"/>',
    layers: '<path d="M12 2l9 5-9 5-9-5 9-5z"/><path d="M3 12l9 5 9-5"/><path d="M3 17l9 5 9-5"/>',
    medal: '<circle cx="12" cy="9" r="5.5"/><path d="M8.5 13.6L7 22l5-3 5 3-1.5-8.4"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.2 2"/>',
    alert: '<path d="M10.3 3.9L1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/><path d="M12 9v4"/><path d="M12 17h.01"/>',
    check: '<circle cx="12" cy="12" r="9"/><path d="M8.5 12.4l2.4 2.4 4.6-4.8"/>',
    spinner: '<path d="M12 3a9 9 0 1 0 9 9" />',
    wallet: '<rect x="3" y="6" width="18" height="14" rx="3"/><path d="M3 10h18"/><path d="M16 15h2"/>',
    spark: '<path d="M12 3l1.8 4.9L18.7 9.7l-4.9 1.8L12 16.4l-1.8-4.9L5.3 9.7l4.9-1.8L12 3z"/>',
    history: '<path d="M3 12a9 9 0 1 0 3-6.7"/><path d="M3 4v5h5"/><path d="M12 8v4l3 2"/>',
  };

  function icon(name, size) {
    const s = size || 20;
    return '<svg class="ic ic-' + name + '" viewBox="0 0 24 24" width="' + s + '" height="' + s +
      '" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
      (ICONS[name] || '') + '</svg>';
  }

  function esc(v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function shortTime(v, withSeconds) {
    const s = String(v == null ? '' : v).trim();
    if (!s) return '—';
    const m = /^\d{4}-(\d{2}-\d{2})[ T](\d{2}:\d{2})(?::(\d{2}))?/.exec(s);
    if (m) return m[1] + ' ' + m[2] + (withSeconds !== false && m[3] ? ':' + m[3] : '');
    const m2 = /^(\d{2}:\d{2}):(\d{2})/.exec(s);
    if (m2) return withSeconds !== false ? s : m2[1];
    return s;
  }

  function fmtBalance(v) {
    const n = Number(v);
    if (v === '' || v == null || Number.isNaN(n)) return String(v == null || v === '' ? '—' : v);
    return String(Math.round(n * 100) / 100);
  }

  function fmtGained(v) {
    const n = Number(v);
    if (v === '' || v == null || Number.isNaN(n)) return '+0';
    return (n > 0 ? '+' : '') + (Math.round(n * 100) / 100);
  }

  function safeList(v) {
    return Array.isArray(v) ? v : [];
  }

  const CSS = `
    :host { display: block; --font: -apple-system, BlinkMacSystemFont, "SF Pro Text", "SF Pro Display", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Helvetica Neue", Arial, sans-serif;
      --mono: ui-monospace, "SF Mono", SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace; }
    * { box-sizing: border-box; }
    [hidden] { display: none !important; }
    .page {
      font-family: var(--font); color: var(--text); min-height: calc(100vh - 68px); padding: 22px 18px 44px;
      background:
        radial-gradient(1100px 520px at 8% -6%, var(--ambient-1), transparent 62%),
        radial-gradient(900px 480px at 102% 2%, var(--ambient-2), transparent 58%),
        var(--bg);
      -webkit-font-smoothing: antialiased; text-rendering: optimizeLegibility;
      --bg: #f2f5fa; --ambient-1: rgba(10,132,255,.13); --ambient-2: rgba(48,176,199,.12);
      --surface: rgba(255,255,255,.84); --surface-solid: #ffffff; --surface-2: #f5f7fb; --surface-3: #eef2f8;
      --border: rgba(15,23,42,.075); --hairline: rgba(15,23,42,.065);
      --text: #0f172a; --text-2: #475569; --text-3: #8892a6;
      --blue: #0a84ff; --blue-soft: rgba(10,132,255,.10); --teal: #24a8bf; --teal-soft: rgba(36,168,191,.11);
      --green: #28a745; --green-soft: rgba(52,199,89,.12); --amber: #d97706; --amber-soft: rgba(255,159,10,.14);
      --red: #e5484d; --red-soft: rgba(255,59,48,.11); --slate-soft: rgba(100,116,139,.11); --slate: #5b6b82;
      --shadow: 0 1px 2px rgba(15,23,42,.035), 0 10px 28px -14px rgba(15,23,42,.14);
      --shadow-hover: 0 2px 4px rgba(15,23,42,.04), 0 16px 34px -16px rgba(15,23,42,.22);
      --th-bg: #ffffff;
    }
    .page.dark {
      --bg: #0a0e15; --ambient-1: rgba(10,132,255,.16); --ambient-2: rgba(48,176,199,.11);
      --surface: rgba(22,29,40,.82); --surface-solid: #151c27; --surface-2: #1b2431; --surface-3: #202b3a;
      --border: rgba(255,255,255,.075); --hairline: rgba(255,255,255,.06);
      --text: #f2f5f9; --text-2: #a9b4c5; --text-3: #6f7c90;
      --blue: #4da3ff; --blue-soft: rgba(77,163,255,.16); --teal: #4cc4d8; --teal-soft: rgba(76,196,216,.14);
      --green: #4cd964; --green-soft: rgba(76,217,100,.14); --amber: #ffb340; --amber-soft: rgba(255,179,64,.15);
      --red: #ff6b6b; --red-soft: rgba(255,107,107,.15); --slate-soft: rgba(148,163,184,.14); --slate: #9aa8bc;
      --shadow: 0 1px 2px rgba(0,0,0,.28), 0 14px 30px -16px rgba(0,0,0,.55);
      --shadow-hover: 0 2px 6px rgba(0,0,0,.3), 0 20px 40px -18px rgba(0,0,0,.68);
      --th-bg: #151c27;
    }
    .page.bleed { margin: -4px -4px -8px; min-height: calc(100vh - 56px); }
    .wrap { max-width: 1120px; margin: 0 auto; }

    /* ── Hero 横幅 ── */
    .hero { position: relative; overflow: hidden; isolation: isolate; border-radius: 28px; padding: 24px 26px 22px; color: #fff;
      background: linear-gradient(135deg, #0573e6 0%, #0a84ff 44%, #2fb5cc 100%);
      box-shadow: 0 2px 4px rgba(6,64,140,.18), 0 26px 48px -22px rgba(8,105,210,.55), inset 0 1px 0 rgba(255,255,255,.26);
      border: 1px solid rgba(255,255,255,.16);
    }
    .hero::before { content: ""; position: absolute; z-index: -1; width: 420px; height: 420px; right: -110px; top: -220px; border-radius: 50%;
      background: radial-gradient(circle, rgba(255,255,255,.34) 0%, rgba(255,255,255,.08) 42%, rgba(255,255,255,0) 68%); }
    .hero::after { content: ""; position: absolute; z-index: -1; width: 360px; height: 360px; left: 26%; bottom: -250px; border-radius: 50%;
      background: radial-gradient(circle, rgba(255,255,255,.20) 0%, rgba(255,255,255,0) 66%); }
    .hero-top { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
    .brand { display: flex; align-items: center; gap: 11px; min-width: 0; }
    .brand-badge { width: 38px; height: 38px; border-radius: 12px; display: grid; place-items: center; flex: none;
      background: rgba(255,255,255,.20); border: 1px solid rgba(255,255,255,.26); backdrop-filter: blur(16px); -webkit-backdrop-filter: blur(16px);
      box-shadow: inset 0 1px 0 rgba(255,255,255,.28); }
    .brand-name { font-size: 16px; font-weight: 650; letter-spacing: .01em; line-height: 1.25; }
    .brand-sub { font-size: 11.5px; font-weight: 500; color: rgba(255,255,255,.72); letter-spacing: .05em; margin-top: 1px; }
    .status-pill { display: inline-flex; align-items: center; gap: 7px; flex: none; padding: 7px 13px; border-radius: 999px; font-size: 12.5px; font-weight: 600;
      background: rgba(255,255,255,.18); border: 1px solid rgba(255,255,255,.28); backdrop-filter: blur(18px) saturate(160%); -webkit-backdrop-filter: blur(18px) saturate(160%);
      box-shadow: inset 0 1px 0 rgba(255,255,255,.22); max-width: 62%; }
    .status-pill .dot { width: 7px; height: 7px; border-radius: 50%; flex: none; background: #b9ffd2; box-shadow: 0 0 0 3px rgba(185,255,210,.22); }
    .hero.is-warn .status-pill .dot { background: #ffe08a; box-shadow: 0 0 0 3px rgba(255,224,138,.22); }
    .hero.is-err .status-pill .dot { background: #ffc2bd; box-shadow: 0 0 0 3px rgba(255,194,189,.22); }
    .status-pill span:last-child { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }

    .hero-main { display: flex; align-items: flex-end; justify-content: space-between; gap: 22px; margin-top: 22px; }
    .balance-block { min-width: 0; }
    .balance-label { font-size: 12px; font-weight: 600; letter-spacing: .06em; color: rgba(255,255,255,.76); margin-bottom: 2px; }
    .balance { display: flex; align-items: baseline; gap: 8px; line-height: 1; }
    .balance-num { font-size: 58px; font-weight: 700; letter-spacing: -0.025em; font-variant-numeric: tabular-nums; text-shadow: 0 2px 18px rgba(4,60,130,.22); }
    .balance-unit { font-size: 16px; font-weight: 600; color: rgba(255,255,255,.86); letter-spacing: .02em; }
    .hero-stats { display: flex; gap: 10px; flex: none; }
    .stat { min-width: 118px; padding: 11px 14px 12px; border-radius: 16px; background: rgba(255,255,255,.15); border: 1px solid rgba(255,255,255,.22);
      backdrop-filter: blur(18px) saturate(150%); -webkit-backdrop-filter: blur(18px) saturate(150%); box-shadow: inset 0 1px 0 rgba(255,255,255,.2); }
    .stat-label { display: block; font-size: 11px; font-weight: 600; letter-spacing: .04em; color: rgba(255,255,255,.74); }
    .stat-val { display: inline-block; margin-top: 5px; font-size: 17px; font-weight: 650; letter-spacing: -0.01em; font-variant-numeric: tabular-nums; }
    .stat-sub { display: inline-block; margin-left: 5px; font-size: 11.5px; font-weight: 500; color: rgba(255,255,255,.76); }
    .hero-note { margin-top: 12px; font-size: 12.5px; line-height: 1.5; color: rgba(255,255,255,.82); min-height: 0; }
    .hero-meta { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-top: 14px; }
    .meta-chip { display: inline-flex; align-items: center; gap: 6px; padding: 5px 10px; border-radius: 999px; font-size: 12px; font-weight: 550;
      background: rgba(255,255,255,.14); border: 1px solid rgba(255,255,255,.20); color: rgba(255,255,255,.93);
      backdrop-filter: blur(14px); -webkit-backdrop-filter: blur(14px); font-variant-numeric: tabular-nums; }
    .meta-chip .ic { opacity: .82; }
    .meta-chip.mono { font-family: var(--mono); font-size: 11.5px; letter-spacing: -.01em; }

    /* ── 按钮排 ── */
    .actions { display: grid; grid-template-columns: 1.16fr 1fr 1.1fr 1fr; gap: 12px; margin-top: 16px; }
    .btn { appearance: none; -webkit-appearance: none; font-family: inherit; color: var(--text); cursor: pointer; text-align: left;
      display: flex; align-items: center; gap: 11px; height: 64px; padding: 0 15px; border-radius: 18px;
      background: var(--surface); border: 1px solid var(--border); box-shadow: var(--shadow);
      backdrop-filter: blur(20px) saturate(150%); -webkit-backdrop-filter: blur(20px) saturate(150%);
      transition: transform .22s cubic-bezier(.34,1.45,.64,1), box-shadow .25s ease, background .2s ease, opacity .2s ease;
      -webkit-tap-highlight-color: transparent; }
    .btn:hover { background: var(--surface-solid); box-shadow: var(--shadow-hover); }
    .btn:active { transform: scale(.962); }
    .btn:focus-visible { outline: 2px solid var(--blue); outline-offset: 2px; }
    .btn .ico { width: 38px; height: 38px; border-radius: 12px; display: grid; place-items: center; flex: none;
      background: var(--icon-bg, var(--blue-soft)); color: var(--icon-fg, var(--blue)); }
    .btn .txt { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
    .btn-title { font-size: 14.5px; font-weight: 620; letter-spacing: .005em; white-space: nowrap; }
    .btn-sub { font-size: 11.5px; font-weight: 500; color: var(--text-3); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .btn.primary { color: #fff; border-color: rgba(10,124,240,.55);
      background: linear-gradient(180deg, #1e90ff 0%, #0a7cf0 100%);
      box-shadow: 0 10px 22px -10px rgba(10,124,240,.62), inset 0 1px 0 rgba(255,255,255,.24); }
    .btn.primary:hover { background: linear-gradient(180deg, #2a98ff 0%, #0d82f5 100%); box-shadow: 0 14px 28px -12px rgba(10,124,240,.72), inset 0 1px 0 rgba(255,255,255,.26); }
    .btn.primary .ico { background: rgba(255,255,255,.2); color: #fff; }
    .btn.primary .btn-sub { color: rgba(255,255,255,.76); }
    .btn.teal .ico { --icon-bg: var(--teal-soft); --icon-fg: var(--teal); }
    .btn.slate .ico { --icon-bg: var(--slate-soft); --icon-fg: var(--slate); }
    .btn.running { pointer-events: none; opacity: .86; }
    .btn.running .ico .ic, .spin { animation: spin 1s linear infinite; }
    @keyframes spin { to { transform: rotate(360deg); } }

    /* ── 提醒条 ── */
    .alert { display: flex; align-items: flex-start; gap: 9px; margin-top: 14px; padding: 11px 14px; border-radius: 16px;
      background: var(--amber-soft); color: var(--amber); font-size: 12.5px; font-weight: 550; line-height: 1.5; }
    .alert .ic { flex: none; margin-top: 1px; }

    /* ── 面板 ── */
    .grid { display: grid; grid-template-columns: minmax(0, .92fr) minmax(0, 1.08fr); gap: 16px; margin-top: 16px; align-items: start; }
    .panel { border-radius: 24px; padding: 19px 18px 14px; background: var(--surface); border: 1px solid var(--border); box-shadow: var(--shadow);
      backdrop-filter: blur(22px) saturate(150%); -webkit-backdrop-filter: blur(22px) saturate(150%); min-width: 0; }
    .panel-head { display: flex; align-items: center; gap: 11px; }
    .panel-ico { width: 38px; height: 38px; border-radius: 12px; display: grid; place-items: center; flex: none; }
    .panel-ico.blue { background: var(--blue-soft); color: var(--blue); }
    .panel-ico.teal { background: var(--teal-soft); color: var(--teal); }
    .panel-titles { min-width: 0; flex: 1; }
    .panel-titles h2 { margin: 0; font-size: 16.5px; font-weight: 650; letter-spacing: -0.005em; line-height: 1.3; }
    .panel-titles p { margin: 2px 0 0; font-size: 12px; font-weight: 500; color: var(--text-3); line-height: 1.4; }
    .count-pill { flex: none; padding: 5px 10px; border-radius: 999px; font-size: 12px; font-weight: 600; color: var(--text-2);
      background: var(--surface-2); border: 1px solid var(--border); font-variant-numeric: tabular-nums; white-space: nowrap; }

    .table-wrap { margin-top: 13px; max-height: 436px; overflow: auto; border-radius: 12px; overscroll-behavior: contain;
      scrollbar-width: thin; scrollbar-color: rgba(120,135,160,.38) transparent; }
    .table-wrap::-webkit-scrollbar { width: 6px; height: 6px; }
    .table-wrap::-webkit-scrollbar-thumb { background: rgba(120,135,160,.35); border-radius: 6px; }
    .tbl { width: 100%; border-collapse: collapse; }
    .tbl th { position: sticky; top: 0; z-index: 1; text-align: left; padding: 8px 10px; font-size: 11.5px; font-weight: 600;
      letter-spacing: .035em; color: var(--text-3); background: var(--th-bg); border-bottom: 1px solid var(--hairline); white-space: nowrap; }
    .tbl td { padding: 11px 10px; font-size: 13px; font-weight: 500; color: var(--text); border-bottom: 1px solid var(--hairline); vertical-align: middle; }
    .tbl tbody tr:last-child td { border-bottom: none; }
    .tbl tbody tr { transition: background .18s ease; }
    .tbl tbody tr:hover { background: rgba(10,132,255,.035); }
    .tbl tbody tr.row-current { background: rgba(10,132,255,.05); }
    .tbl .cell-ip { font-family: var(--mono); font-size: 12.5px; letter-spacing: -0.01em; white-space: nowrap; font-weight: 600; }
    .tbl .cell-ip.soft { font-weight: 500; color: var(--text-2); }
    .tbl .cell-time { color: var(--text-2); font-size: 12.5px; font-variant-numeric: tabular-nums; white-space: nowrap; }
    .tbl .cell-muted { color: var(--text-3); }
    .tbl .num { text-align: right; font-variant-numeric: tabular-nums; }
    .tbl .cell-count { text-align: right; font-variant-numeric: tabular-nums; font-weight: 600; white-space: nowrap; }
    .tbl .cell-exit { font-family: var(--mono); font-size: 12.5px; white-space: nowrap; }
    .pill { display: inline-flex; align-items: center; gap: 5px; padding: 3px 9px; border-radius: 999px; font-size: 11.5px; font-weight: 600; white-space: nowrap; }
    .pill .pdot { width: 6px; height: 6px; border-radius: 50%; background: currentColor; }
    .pill.ok { background: var(--green-soft); color: var(--green); }
    .pill.old { background: var(--surface-2); color: var(--text-3); }
    .pill.remark { background: var(--blue-soft); color: var(--blue); }
    .old-dot { display: inline-block; width: 6px; height: 6px; border-radius: 50%; background: var(--amber); margin-right: 6px; vertical-align: 1px; }

    .empty { display: flex; flex-direction: column; align-items: center; gap: 6px; padding: 30px 12px 26px; color: var(--text-3); text-align: center; }
    .empty .ic { opacity: .55; }
    .empty-title { font-size: 13.5px; font-weight: 600; color: var(--text-2); }
    .empty-sub { font-size: 12px; }

    /* ── 更换记录 ── */
    .history { margin-top: 14px; padding-top: 13px; border-top: 1px solid var(--hairline); }
    .sub-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; font-size: 12px; font-weight: 600; color: var(--text-2); }
    .sub-head .lhs { display: inline-flex; align-items: center; gap: 6px; }
    .sub-head .lhs .ic { color: var(--text-3); }
    .sub-head .hint { font-size: 11px; font-weight: 500; color: var(--text-3); }
    .timeline { margin-top: 4px; }
    .tl-item { display: flex; align-items: flex-start; gap: 9px; padding: 8px 0; }
    .tl-item + .tl-item { border-top: 1px solid var(--hairline); }
    .tl-dot { width: 8px; height: 8px; border-radius: 50%; margin-top: 5px; flex: none; background: var(--blue); box-shadow: 0 0 0 3px var(--blue-soft); }
    .tl-dot.green { background: var(--green); box-shadow: 0 0 0 3px var(--green-soft); }
    .tl-dot.amber { background: var(--amber); box-shadow: 0 0 0 3px var(--amber-soft); }
    .tl-dot.red { background: var(--red); box-shadow: 0 0 0 3px var(--red-soft); }
    .tl-main { flex: 1; min-width: 0; }
    .tl-title { font-size: 12.5px; font-weight: 600; line-height: 1.45; color: var(--text); }
    .tl-title .mono { font-family: var(--mono); font-size: 11.5px; font-weight: 500; }
    .tl-detail { margin-top: 2px; font-size: 11.5px; line-height: 1.5; color: var(--text-3); word-break: break-word; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
    .tl-time { flex: none; font-size: 11px; color: var(--text-3); font-variant-numeric: tabular-nums; margin-top: 2px; white-space: nowrap; }

    .foot { margin-top: 18px; padding: 0 4px; display: flex; flex-wrap: wrap; justify-content: center; align-items: center; gap: 6px 10px;
      font-size: 11.5px; font-weight: 500; color: var(--text-3); text-align: center; }
    .foot .sep { opacity: .5; }

    /* ── Toast ── */
    .toast { position: fixed; left: 50%; bottom: 30px; z-index: 9; max-width: calc(100vw - 40px); pointer-events: none;
      padding: 10px 18px; border-radius: 999px; font-size: 13px; font-weight: 550; color: #fff; background: rgba(15,23,42,.86);
      border: 1px solid rgba(255,255,255,.12); box-shadow: 0 14px 34px rgba(0,0,0,.28);
      backdrop-filter: blur(20px) saturate(160%); -webkit-backdrop-filter: blur(20px) saturate(160%);
      opacity: 0; transform: translate(-50%, 14px) scale(.96); transition: opacity .22s ease, transform .34s cubic-bezier(.34,1.4,.64,1); }
    .page.dark .toast { background: rgba(238,243,252,.92); color: #0b1220; }
    .toast.show { opacity: 1; transform: translate(-50%, 0) scale(1); }

    /* ── 入场动效（Apple 弹簧感：快起慢收）── */
    .anim { animation: rise .62s cubic-bezier(.22,1.15,.36,1) both; }
    .a1 { animation-delay: .02s; } .a2 { animation-delay: .07s; } .a3 { animation-delay: .12s; }
    @keyframes rise { from { opacity: 0; transform: translateY(12px) scale(.988); } to { opacity: 1; transform: translateY(0) scale(1); } }

    /* ── 无障碍：减弱动效 / 降低透明度 ── */
    @media (prefers-reduced-motion: reduce) {
      .anim, .toast, .btn, .tbl tbody tr { animation: none !important; transition: none !important; }
      .btn:active { transform: none; }
      .spin, .btn.running .ico .ic { animation: none !important; }
    }
    @media (prefers-reduced-transparency: reduce) {
      .hero, .panel, .btn, .toast { backdrop-filter: none; -webkit-backdrop-filter: none; }
      .panel, .btn { background: var(--surface-solid); }
      .status-pill, .stat, .meta-chip, .brand-badge { backdrop-filter: none; -webkit-backdrop-filter: none; background: rgba(255,255,255,.24); }
    }
    @supports not ((backdrop-filter: blur(1px)) or (-webkit-backdrop-filter: blur(1px))) {
      .panel, .btn { background: var(--surface-solid); }
    }
    @media (prefers-contrast: more) {
      .panel, .btn { border-color: rgba(15,23,42,.32); }
      .tbl th { color: var(--text-2); }
    }

    /* ── 响应式 ── */
    @media (max-width: 900px) {
      .actions { grid-template-columns: 1fr 1fr; }
    }
    @media (max-width: 980px) {
      .grid { grid-template-columns: 1fr; }
      .table-wrap { max-height: 460px; }
    }
    @media (max-width: 760px) {
      .page { padding: 14px 12px 34px; }
      .hero { padding: 19px 17px 17px; border-radius: 24px; }
      .brand-badge { width: 34px; height: 34px; border-radius: 11px; }
      .brand-name { font-size: 15.5px; }
      .brand-sub { display: none; }
      .status-pill { font-size: 11.5px; padding: 6px 10px; max-width: 64%; }
      .hero-main { flex-direction: column; align-items: stretch; gap: 14px; margin-top: 17px; }
      .balance-num { font-size: 46px; }
      .hero-stats { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
      .stat { min-width: 0; padding: 9px 12px 10px; border-radius: 14px; }
      .actions { grid-template-columns: 1fr 1fr; gap: 10px; margin-top: 12px; }
      .btn { height: 56px; padding: 0 11px; gap: 9px; border-radius: 16px; }
      .btn .ico { width: 32px; height: 32px; border-radius: 10px; }
      .btn-title { font-size: 13px; white-space: normal; line-height: 1.25; }
      .btn-sub { display: none; }
      .grid { gap: 12px; margin-top: 12px; }
      .panel { padding: 15px 13px 11px; border-radius: 21px; }
      .panel-ico { width: 34px; height: 34px; border-radius: 10px; }
      .panel-titles h2 { font-size: 15.5px; }
      .count-pill { padding: 4px 8px; font-size: 11.5px; }
      .table-wrap { max-height: none; overflow: visible; margin-top: 10px; }
      .tbl, .tbl tbody, .tbl tr, .tbl td { display: block; width: 100%; }
      .tbl thead { display: none; }
      .tbl tbody tr { padding: 10px 12px; margin-top: 8px; border: 1px solid var(--border); border-radius: 14px; background: var(--surface-2); }
      .tbl tbody tr:first-child { margin-top: 0; }
      .tbl tbody tr.row-current { border-color: rgba(10,132,255,.22); background: rgba(10,132,255,.055); }
      .tbl td { border: none; padding: 3px 0; display: flex; align-items: center; justify-content: space-between; gap: 12px; text-align: right; font-size: 12.5px; white-space: normal; word-break: break-word; }
      .tbl td::before { content: attr(data-label); flex: none; font-size: 11.5px; font-weight: 550; color: var(--text-3); text-align: left; }
      .tbl td.cell-main { justify-content: flex-start; text-align: left; padding-bottom: 6px; margin-bottom: 4px; border-bottom: 1px dashed var(--hairline); font-size: 13.5px; }
      .tbl td.cell-main::before { display: none; }
      .tbl .cell-count, .tbl .num { text-align: right; }
      .tl-detail { -webkit-line-clamp: 3; }
    }
    @media (max-width: 380px) {
      .balance-num { font-size: 40px; }
      .btn { height: 52px; }
    }
  `;

  class IpzanDashboard extends HTMLElement {
    constructor() {
      super();
      this.attachShadow({ mode: 'open' });
      this._built = false;
      this._sig = '';
      this._toastTimer = null;
      this._pending = {};
      this._hass = null;
    }

    setConfig(config) {
      this._config = config || {};
      if (this._page) this._page.classList.toggle('bleed', !!this._config.bleed);
      if (this._built) this._update(true);
    }

    getCardSize() { return 18; }

    set hass(hass) {
      this._hass = hass;
      if (!this._built) this._build();
      this._update();
    }

    connectedCallback() {
      if (this._hass && this._built) this._update(true);
    }

    disconnectedCallback() {
      if (this._toastTimer) { clearTimeout(this._toastTimer); this._toastTimer = null; }
    }

    _isDark() {
      const h = this._hass;
      if (h && h.themes && typeof h.themes.darkMode === 'boolean') return h.themes.darkMode;
      return !!(window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
    }

    _state(id) {
      const h = this._hass;
      return (h && h.states && h.states[id]) || null;
    }

    _build() {
      const sh = this.shadowRoot;
      sh.innerHTML = '<style>' + CSS + '</style>' +
        '<div class="page" id="page">' +
          '<div class="wrap">' +
            '<section class="hero anim a1" id="hero">' +
              '<div class="hero-top">' +
                '<div class="brand">' +
                  '<span class="brand-badge">' + icon('gift', 20) + '</span>' +
                  '<div><div class="brand-name">品赞签到</div><div class="brand-sub">IPZAN · 自动签到与白名单</div></div>' +
                '</div>' +
                '<div class="status-pill" id="heroPill"><span class="dot"></span><span id="heroStatus">加载中…</span></div>' +
              '</div>' +
              '<div class="hero-main">' +
                '<div class="balance-block">' +
                  '<div class="balance-label">金币余额</div>' +
                  '<div class="balance"><span class="balance-num" id="balanceNum">—</span><span class="balance-unit">金币</span></div>' +
                '</div>' +
                '<div class="hero-stats">' +
                  '<div class="stat"><span class="stat-label">累计签到</span><span class="stat-val" id="totalGained">—</span><span class="stat-sub" id="totalCount"></span></div>' +
                  '<div class="stat"><span class="stat-label">本次获得</span><span class="stat-val" id="gained">+0</span><span class="stat-sub" id="lastRun"></span></div>' +
                '</div>' +
              '</div>' +
              '<div class="hero-note" id="heroNote"></div>' +
              '<div class="hero-meta">' +
                '<span class="meta-chip mono" id="metaIp">' + icon('globe', 14) + '<span>—</span></span>' +
                '<span class="meta-chip" id="metaWhite">' + icon('shield', 14) + '<span>白名单 —</span></span>' +
                '<span class="meta-chip" id="metaExtract">' + icon('layers', 14) + '<span>提取 —</span></span>' +
                '<span class="meta-chip" id="metaToken">' + icon('clock', 14) + '<span>凭证 —</span></span>' +
              '</div>' +
            '</section>' +

            '<section class="actions anim a2" id="actions">' + ACTIONS.map(this._buttonHTML).join('') + '</section>' +

            '<div class="alert anim a2" id="alertBar" hidden>' + icon('alert', 17) + '<span id="alertText"></span></div>' +

            '<div class="grid anim a3">' +
              '<section class="panel" id="wlPanel">' +
                '<header class="panel-head">' +
                  '<div class="panel-ico blue">' + icon('shield', 20) + '</div>' +
                  '<div class="panel-titles"><h2>当前白名单</h2><p id="wlSub">正在读取白名单…</p></div>' +
                  '<span class="count-pill" id="wlCount">— / 10</span>' +
                '</header>' +
                '<div class="table-wrap" id="wlWrap" hidden>' +
                  '<table class="tbl" id="wlTable">' +
                    '<thead><tr><th>IP 地址</th><th>加入时间</th><th>备注</th><th>状态</th></tr></thead>' +
                    '<tbody id="wlBody"></tbody>' +
                  '</table>' +
                '</div>' +
                '<div class="empty" id="wlEmpty">' + icon('shield', 30) + '<div class="empty-title">暂无白名单数据</div><div class="empty-sub">点「刷新状态」拉取最新白名单</div></div>' +
                '<div class="history" id="wlHistoryWrap" hidden>' +
                  '<div class="sub-head"><span class="lhs">' + icon('history', 15) + '最近更换记录</span><span class="hint">最近 5 条</span></div>' +
                  '<div class="timeline" id="wlHistory"></div>' +
                '</div>' +
              '</section>' +

              '<section class="panel" id="exPanel">' +
                '<header class="panel-head">' +
                  '<div class="panel-ico teal">' + icon('layers', 20) + '</div>' +
                  '<div class="panel-titles"><h2>IP 提取记录</h2><p id="exSub">正在读取提取记录…</p></div>' +
                  '<span class="count-pill" id="exCount">— 条</span>' +
                '</header>' +
                '<div class="table-wrap" id="exWrap" hidden>' +
                  '<table class="tbl" id="exTable">' +
                    '<thead><tr><th>时间</th><th>提取 IP</th><th class="num">数量</th><th>出口 IP</th></tr></thead>' +
                    '<tbody id="exBody"></tbody>' +
                  '</table>' +
                '</div>' +
                '<div class="empty" id="exEmpty">' + icon('layers', 30) + '<div class="empty-title">暂无提取记录</div><div class="empty-sub">点「刷新状态」拉取最近提取记录</div></div>' +
              '</section>' +
            '</div>' +

            '<footer class="foot" id="foot"></footer>' +
          '</div>' +
          '<div class="toast" id="toast" role="status" aria-live="polite"></div>' +
        '</div>';

      this._page = sh.getElementById('page');
      if (this._config && this._config.bleed) this._page.classList.add('bleed');
      this._toastEl = sh.getElementById('toast');
      sh.getElementById('actions').addEventListener('click', (e) => {
        const btn = e.target.closest('.btn');
        if (btn) this._onAction(btn.dataset.action);
      });
      this._built = true;
    }

    _buttonHTML(a) {
      return '<button type="button" class="btn ' + a.cls + '" data-action="' + a.key + '" aria-label="' + esc(a.title) + '">' +
        '<span class="ico">' + icon(a.icon, 20) + '</span>' +
        '<span class="txt"><span class="btn-title">' + esc(a.title) + '</span><span class="btn-sub" data-sub="' + a.key + '">' + esc(a.sub || '') + '</span></span>' +
        '</button>';
    }

    async _onAction(key) {
      const act = ACTIONS.find((a) => a.key === key);
      if (!act || !this._hass) return;
      if (key === 'ip') {
        this.dispatchEvent(new CustomEvent('hass-more-info', { bubbles: true, composed: true, detail: { entityId: ENT.ip } }));
        return;
      }
      if (this._pending[key]) return;
      const now = Date.now();
      if (now < (this._pending[key + '_until'] || 0)) return;
      this._pending[key] = true;
      this._pending[key + '_until'] = now + 1400;
      this._renderButtons();
      try {
        await this._hass.callService('script', 'turn_on', { entity_id: act.script });
        this._toast('已触发 · ' + act.title);
      } catch (err) {
        this._pending[key + '_until'] = 0;
        this._toast('调用失败：' + (err && err.message ? err.message : err));
      } finally {
        setTimeout(() => {
          this._pending[key] = false;
          this._pending[key + '_until'] = 0;
          if (this._built) this._renderButtons();
        }, 1400);
      }
    }

    _toast(msg) {
      if (!this._toastEl) return;
      this._toastEl.textContent = msg;
      this._toastEl.classList.add('show');
      if (this._toastTimer) clearTimeout(this._toastTimer);
      this._toastTimer = setTimeout(() => {
        this._toastEl.classList.remove('show');
        this._toastTimer = null;
      }, 2400);
    }

    _signature() {
      const h = this._hass;
      if (!h || !h.states) return 'none|' + this._isDark();
      const c = h.states[ENT.checkin], p = h.states[ENT.panel], w = h.states[ENT.wl], ip = h.states[ENT.ip];
      const pick = (s, keys) => s ? [s.state, keys.map((k) => (s.attributes || {})[k])] : null;
      try {
        return JSON.stringify([
          this._isDark(),
          pick(c, ['status', 'stamp', 'message', 'balance', 'gained', 'total_gained', 'checkin_count', 'ok']),
          pick(p, ['stamp', 'balance', 'extract_total', 'whitelist_total', 'token_exp', 'checkin_status', 'warnings', 'extracts', 'whitelists', 'whitelist_history']),
          w ? w.state : null,
          ip ? ip.state : null,
          ACTIONS.map((a) => a.script ? ((h.states[a.script] || {}).state || '') : ''),
          ACTIONS.map((a) => !!this._pending[a.key]),
        ]);
      } catch (e) {
        return 'err|' + Date.now();
      }
    }

    _update(force) {
      if (!this._built) return;
      const sig = this._signature();
      if (!force && sig === this._sig) return;
      this._sig = sig;

      const h = this._hass || {};
      const states = h.states || {};
      const chk = states[ENT.checkin] || null;
      const pan = states[ENT.panel] || null;
      const wlS = states[ENT.wl] || null;
      const ipS = states[ENT.ip] || null;
      const ca = (chk && chk.attributes) || {};
      const pa = (pan && pan.attributes) || {};
      const wa = (wlS && wlS.attributes) || {};

      const dark = this._isDark();
      this._page.classList.toggle('dark', dark);

      const curIp = ipS && ipS.state && !/^(unknown|unavailable)$/i.test(ipS.state) ? String(ipS.state).trim() : '';

      // ── 状态 ──
      const rawStatus = String(ca.status || pa.checkin_status || wa.status || '').trim();
      const statusText = STATUS_MAP[rawStatus] || rawStatus || '未运行';
      const tone = STATUS_TONE[rawStatus] || 'ok';
      const hero = this.shadowRoot.getElementById('hero');
      hero.classList.toggle('is-warn', tone === 'warn');
      hero.classList.toggle('is-err', tone === 'err');
      this.shadowRoot.getElementById('heroStatus').textContent = statusText;

      // ── 余额 / 累计 / 本次 ──
      const balRaw = ca.balance != null && ca.balance !== '' ? ca.balance : (pa.balance != null ? pa.balance : '');
      this.shadowRoot.getElementById('balanceNum').textContent = fmtBalance(balRaw);

      const totalRaw = ca.total_gained != null && ca.total_gained !== '' ? ca.total_gained : '0';
      const totalNum = Number(totalRaw);
      const totalTxt = Number.isNaN(totalNum) ? String(totalRaw) : String(Math.round(totalNum * 100) / 100);
      this.shadowRoot.getElementById('totalGained').textContent = totalTxt + ' 金币';
      const cnt = ca.checkin_count != null && ca.checkin_count !== '' ? ca.checkin_count : null;
      this.shadowRoot.getElementById('totalCount').textContent = cnt != null ? '· ' + cnt + ' 次' : '';

      this.shadowRoot.getElementById('gained').textContent = fmtGained(ca.gained != null ? ca.gained : 0) + ' 金币';
      const stamp = String(ca.stamp || pa.stamp || '').trim();
      const stampShort = shortTime(stamp, false);
      this.shadowRoot.getElementById('lastRun').textContent = stampShort !== '—' ? '· ' + stampShort : '';

      // ── 提示语 ──
      let msg = String(ca.message || '').trim();
      if (msg === 'ok' || msg === 'OK') msg = '';
      if (!msg) msg = String(wa.message || '').trim();
      if (msg === 'ok' || msg === 'OK') msg = '';
      const noteEl = this.shadowRoot.getElementById('heroNote');
      if (msg) { noteEl.textContent = msg; noteEl.hidden = false; } else { noteEl.hidden = true; }

      // ── 顶部 meta ──
      this.shadowRoot.querySelector('#metaIp span').textContent = curIp || '未获取';
      const wlList = Array.isArray(pa.whitelists) ? pa.whitelists : safeList(wa.whitelist);
      const wlTotal = Number(pa.whitelist_total != null ? pa.whitelist_total : (wa.whitelist_total != null ? wa.whitelist_total : 10)) || 10;
      this.shadowRoot.querySelector('#metaWhite span').textContent = '白名单 ' + wlList.length + ' / ' + wlTotal;
      const exList = safeList(pa.extracts);
      const exTotal = pa.extract_total != null && pa.extract_total !== '' ? Number(pa.extract_total) || exList.length : exList.length;
      this.shadowRoot.querySelector('#metaExtract span').textContent = '提取 ' + (Number.isFinite(exTotal) ? exTotal : exList.length) + ' 条';
      const tokenExp = String(pa.token_exp || '').trim();
      const tokenTxt = tokenExp ? ('凭证至 ' + shortTime(tokenExp, false).slice(0, 11)) : '凭证 —';
      this.shadowRoot.querySelector('#metaToken span').textContent = tokenTxt;

      // ── 提醒条 ──
      const warns = safeList(pa.warnings).filter(Boolean);
      const alertBar = this.shadowRoot.getElementById('alertBar');
      if (warns.length) {
        this.shadowRoot.getElementById('alertText').textContent = warns.join('；');
        alertBar.hidden = false;
      } else {
        alertBar.hidden = true;
      }

      // ── 白名单表 ──
      const wlWrap = this.shadowRoot.getElementById('wlWrap');
      const wlEmpty = this.shadowRoot.getElementById('wlEmpty');
      const wlBody = this.shadowRoot.getElementById('wlBody');
      const wlCount = this.shadowRoot.getElementById('wlCount');
      wlCount.textContent = wlList.length + ' / ' + wlTotal;
      if (wlList.length) {
        wlEmpty.hidden = true;
        wlWrap.hidden = false;
        wlBody.innerHTML = wlList.map((r) => {
          const ip = String((r && r.ip) || '').trim();
          const isCur = curIp && ip === curIp;
          const rem = String((r && r.remarks) || '').trim();
          const time = String((r && r.time) || '').trim();
          return '<tr class="' + (isCur ? 'row-current' : '') + '">' +
            '<td class="cell-ip cell-main" data-label="IP 地址">' + esc(ip || '—') + '</td>' +
            '<td class="cell-time" data-label="加入时间" title="' + esc(time) + '">' + esc(shortTime(time)) + '</td>' +
            '<td data-label="备注">' + (rem ? '<span class="pill remark">' + esc(rem) + '</span>' : '<span class="cell-muted">—</span>') + '</td>' +
            '<td data-label="状态">' + (isCur ? '<span class="pill ok"><span class="pdot"></span>当前</span>' : '<span class="pill old">历史</span>') + '</td>' +
            '</tr>';
        }).join('');
        const hasCurrent = !!(curIp && wlList.some((r) => String((r && r.ip) || '').trim() === curIp));
        const wlSub = hasCurrent
          ? '当前出口 IP 已登记，异常时自动清理旧条目'
          : (curIp ? '当前出口 IP 尚未在名单中，点「一键更新白名单」' : '正在获取当前出口 IP…');
        this.shadowRoot.getElementById('wlSub').textContent = wlSub;
      } else {
        wlWrap.hidden = true;
        wlEmpty.hidden = false;
        this.shadowRoot.getElementById('wlSub').textContent = pan ? '名单为空，点「一键更新白名单」登记当前出口 IP' : '正在读取白名单…';
      }

      // ── 更换记录 ──
      const hist = safeList(pa.whitelist_history);
      const histWrap = this.shadowRoot.getElementById('wlHistoryWrap');
      const histEl = this.shadowRoot.getElementById('wlHistory');
      if (hist.length) {
        histWrap.hidden = false;
        histEl.innerHTML = hist.slice(0, 5).map((ev) => {
          const action = String((ev && ev.action) || '').trim();
          const removed = safeList(ev && ev.removed);
          const ipText = removed.map((x) => String((x && x.ip) || '')).filter(Boolean).join('、');
          const reasons = Array.from(new Set(removed.map((x) => String((x && x.reason) || '').trim()).filter(Boolean))).join('；');
          const evMsg = String((ev && ev.message) || '').trim();
          let title = '';
          let dot = 'green';
          if (action === 'partial') {
            title = '部分成功' + (removed.length ? ' · 移除 ' + removed.length + ' 个' : '');
            dot = 'amber';
          } else if (action === 'cleaned') {
            title = '清理旧白名单' + (removed.length ? ' ' + removed.length + ' 个' : '');
            dot = 'green';
          } else if (action === 'added') {
            title = ev && ev.added ? '添加当前出口 IP' : '同步白名单';
            dot = 'green';
          } else if (action === 'failed' || action === 'error') {
            title = '同步失败';
            dot = 'red';
          } else {
            title = evMsg || '白名单变更';
            dot = 'green';
          }
          const detailParts = [];
          if (ipText) detailParts.push('移除 ' + ipText + (reasons ? '（' + reasons + '）' : ''));
          if (action === 'partial' && evMsg) detailParts.push(evMsg);
          else if (!ipText && evMsg && evMsg !== title) detailParts.push(evMsg);
          const detail = detailParts.join(' · ');
          return '<div class="tl-item">' +
            '<span class="tl-dot ' + dot + '"></span>' +
            '<div class="tl-main"><div class="tl-title">' + esc(title) + '</div>' +
            (detail ? '<div class="tl-detail" title="' + esc(detail) + '">' + esc(detail) + '</div>' : '') +
            '</div>' +
            '<span class="tl-time" title="' + esc(ev && ev.time) + '">' + esc(shortTime(ev && ev.time, false)) + '</span>' +
            '</div>';
        }).join('');
      } else {
        histWrap.hidden = true;
      }

      // ── 提取记录表 ──
      const exWrap = this.shadowRoot.getElementById('exWrap');
      const exEmpty = this.shadowRoot.getElementById('exEmpty');
      const exBody = this.shadowRoot.getElementById('exBody');
      const exCount = this.shadowRoot.getElementById('exCount');
      exCount.textContent = (Number.isFinite(exTotal) ? exTotal : exList.length) + ' 条';
      if (exList.length) {
        exEmpty.hidden = true;
        exWrap.hidden = false;
        exBody.innerHTML = exList.map((r) => {
          const t = String((r && r.time) || '').trim();
          const ips = String((r && r.ips) || '').trim();
          const count = String((r && r.count) != null ? r.count : '—');
          const cliip = String((r && r.cliip) || '').trim();
          const oldExit = curIp && cliip && cliip !== curIp;
          return '<tr>' +
            '<td class="cell-time cell-main" data-label="时间" title="' + esc(t) + '">' + esc(shortTime(t)) + '</td>' +
            '<td class="cell-ip" data-label="提取 IP">' + esc(ips || '—') + '</td>' +
            '<td class="cell-count" data-label="数量">' + esc(count) + '</td>' +
            '<td class="cell-exit" data-label="出口 IP">' + (oldExit ? '<span class="old-dot" title="历史出口 IP"></span>' : '') + esc(cliip || '—') + '</td>' +
            '</tr>';
        }).join('');
        this.shadowRoot.getElementById('exSub').textContent = '最近 ' + exList.length + ' 条 · 共提取 ' + (Number.isFinite(exTotal) ? exTotal : exList.length) + ' 条';
      } else {
        exWrap.hidden = true;
        exEmpty.hidden = false;
        this.shadowRoot.getElementById('exSub').textContent = pan ? '暂无提取记录' : '正在读取提取记录…';
      }

      // ── 页脚 ──
      const panelStamp = String(pa.stamp || '').trim();
      const footBits = [];
      footBits.push('数据更新于 ' + (panelStamp ? shortTime(panelStamp) : '—'));
      footBits.push('每 15 分钟自动刷新');
      footBits.push('凭证有效期至 ' + (tokenExp ? shortTime(tokenExp, false).slice(0, 11) : '—'));
      this.shadowRoot.getElementById('foot').innerHTML = footBits.map(esc).join('<span class="sep">·</span>');

      // ── 按钮状态 ──
      this._renderButtons(ipS, curIp);
    }

    _renderButtons(ipS, curIp) {
      const h = this._hass || {};
      const states = h.states || {};
      if (curIp == null) {
        const s = ipS || states[ENT.ip];
        curIp = s && s.state && !/^(unknown|unavailable)$/i.test(s.state) ? String(s.state).trim() : '';
      }
      const root = this.shadowRoot;
      ACTIONS.forEach((a) => {
        const btn = root.querySelector('.btn[data-action="' + a.key + '"]');
        if (!btn) return;
        let running = false;
        if (a.script) {
          const st = states[a.script];
          running = !!(st && st.state === 'on') || !!this._pending[a.key];
        }
        btn.classList.toggle('running', running);
        btn.disabled = running;
        const ico = btn.querySelector('.ico');
        if (running) {
          ico.innerHTML = icon('spinner', 20);
        } else if (ico.dataset.icon !== a.icon) {
          ico.dataset.icon = a.icon;
          ico.innerHTML = icon(a.icon, 20);
        }
        const sub = btn.querySelector('.btn-sub');
        if (sub) {
          if (a.key === 'ip') sub.textContent = curIp || '查看实体详情';
          else if (running) sub.textContent = a.key === 'checkin' ? '正在签到…' : (a.key === 'refresh' ? '正在刷新…' : '正在同步…');
          else sub.textContent = a.sub;
        }
      });
    }
  }

  if (!customElements.get('ipzan-dashboard')) {
    customElements.define('ipzan-dashboard', IpzanDashboard);
  }
  window.customCards = window.customCards || [];
  if (!window.customCards.some((c) => c.type === 'ipzan-dashboard')) {
    window.customCards.push({
      type: 'ipzan-dashboard',
      name: '品赞签到 · 单页面板',
      description: '品赞签到单页网页面板：状态横幅、快捷操作、白名单与提取记录（Apple 流体风格）',
      preview: false,
      documentationURL: 'https://www.ipzan.com/',
    });
  }
  console.info('%c IPZAN-DASHBOARD %c ' + VERSION + ' ', 'background:#0a84ff;color:#fff;border-radius:3px 0 0 3px;padding:2px 4px', 'background:#e8f2ff;color:#0a84ff;border-radius:0 3px 3px 0;padding:2px 4px');
})();
