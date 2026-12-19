const TRANSLATIONS = {
  'zh-Hant': {
    pageTitle: 'ModKit — 開源 Modbus Client、Server 模擬與 AI MCP 工具',
    'nav.features': '核心功能',
    'nav.showcase': '介面預覽',
    'nav.mcp': 'AI 與 MCP',
    'nav.download': '下載安裝',
    'nav.cta': '下載最新版',
    'hero.title1': '真正看懂每一個暫存器的',
    'hero.titleAccent': 'Modbus 工程工作站',
    'hero.subtitle':
      '跨平台開源 Modbus Client 與 Server 模擬工具。整合讀取群組、多資料型別解碼、多伺服器故障注入與內建 AI MCP 伺服器，從現場除錯到本機模擬對測一次完成。',
    'hero.downloadBtn': '下載最新版本',
    'hero.mcpBtn': '交由 AI 代理安裝 (MCP)',
    'hero.githubBtn': '檢視原始碼',
    'hero.license': 'MIT 開源授權',
    'hero.fork': 'Fork 自 ploxc/modbux',
    'telemetry.transport': '支援傳輸層',
    'telemetry.byteOrder': '每群組位元組順序',
    'telemetry.mcp': '內建 MCP 端點',
    'telemetry.sim': '伺服器與故障規則',
    'metrics.mcp': 'MCP 工具 / 資源 / 提示詞範本，讓 AI 直接操作 Client 與 Server',
    'metrics.servers': '同時模擬多達 10 台 TCP 伺服器，每台完整支援 Unit ID 0–255',
    'metrics.log': '筆即時通訊紀錄，完整保留原始 Hex 封包、延遲時間並匯出 CSV',
    'metrics.undo': '復原與重做歷史，重啟自動保留設定並支援 JSON 專案檔',
    'features.eyebrow': 'Core Architecture',
    'features.title': '從底層封包到工程數值，專為工業現場打造',
    'features.desc':
      '從日常設備連線除錯、模擬測試到 AI 輔助建置，一個工作站涵蓋完整的 Modbus 開發與維運流程。',
    'feat.groups.title': '讀取群組（Read Groups）與獨立位元組順序',
    'feat.groups.desc':
      '自行定義每一筆請求的暫存器類型、起始位址與長度，一次讀取或輪詢所有群組，並逐組顯示回應延遲、Modbus 例外碼或逾時狀態。支援 Big-Endian (ABCD)、Little-Endian (DCBA) 與字組／位元組交換（CDAB / BADC），同一閘道器下不同設備也能同時正確解碼，並提供 Group from mapping 與掃描結果一鍵轉群組。',
    'feat.decode.title': '全資料型別解碼與 Bitmap 面板',
    'feat.decode.desc':
      '支援 int/uint 16/32/64、float、double、UTF-8、UNIX 與 IEC 870-5 DATETIME。Bitmap 可展開檢視 16 位元燈號、顏色、反相與行內註解，並支援縮放與線性內插。',
    'feat.scan.title': '智慧掃描、封包驗證與診斷紀錄',
    'feat.scan.desc':
      '即時掃描 Unit ID 與暫存器位址，清楚區分資料回覆（OK）、一般例外（EXCEPTION）、閘道錯誤（GATEWAY，例外碼 10／11）與無回覆（NO REPLY）。內建嚴格封包驗證、TCP／序列埠斷線自動重連，以及 1,000 筆原始 Hex 通訊紀錄與 CSV 匯出。',
    'feat.server.title': '多伺服器模擬器與故障注入引擎',
    'feat.server.desc':
      '同時執行最多 10 台 Modbus TCP 伺服器或 RTU 伺服器（實體序列埠／USB／socat），提供固定值、隨機值、斜坡（Ramp）與即時系統時間產生器。每台伺服器支援多達 32 條故障注入規則，可依 everyNth 與 forSeconds 模擬 Modbus 例外碼、無回應或延遲回應。',
    'feat.split.title': 'Split Mode 並排本機對測',
    'feat.split.desc':
      '一鍵開啟雙視窗同時執行 Client 與 Server，直接透過 127.0.0.1 驗證點位表、寫入流程與例外處理，無須實體 PLC 即可完成本機雙向實測。',
    'feat.mcp.title': '內建 MCP 伺服器與寫入保護',
    'feat.mcp.desc':
      '支援 Streamable HTTP（Bearer Token）與 stdio 橋接器，貼上設備點位表即可讓 AI 代理程式自動建立讀取群組、模擬伺服器與雙向驗證；寫入設備須由使用者手動開啟保護開關。',
    'feat.persist.title': '狀態保存與專案檔管理',
    'feat.persist.desc':
      'Client 連線、讀取群組、點位對應表與 Server 暫存器設定會在重啟間自動保留，並支援完整專案檔（Save / Open project JSON）與 100 步 Undo / Redo。',
    'showcase.eyebrow': 'Interactive Tour',
    'showcase.title': '實機介面一覽',
    'showcase.desc':
      '切換下方分頁檢視 Client、Unit ID 掃描、Server、故障注入與並排模式的實際操作畫面，點擊圖片可放大檢視細節。',
    'showcase.zoomHint': '點擊放大檢視',
    'tab.groups': '讀取群組',
    'tab.bitmap': 'Bitmap 明細',
    'tab.scan': 'Unit ID 掃描',
    'tab.log': '通訊紀錄',
    'tab.server': 'Server 模擬器',
    'tab.fault': '故障注入規則',
    'tab.split': 'Split 並排模式',
    'mcp.eyebrow': 'AI-Native Workflow',
    'mcp.title': '內建 MCP 伺服器，讓 AI 代理接手繁瑣設定',
    'mcp.desc':
      '將下方提示詞直接貼給 Claude Code、Codex、Antigravity 或任何可執行終端機指令的 AI 代理程式，即可自動下載安裝 ModKit 並完成 MCP 連線設定。',
    'mcp.promptLabel': 'AI 代理一鍵安裝提示詞',
    'mcp.copy': '複製提示詞',
    'mcp.copied': '已複製！',
    'mcp.card1.title': '貼上點位表，自動產生設定與測試',
    'mcp.card1.desc':
      '內建 point_table_to_client、point_table_to_simulator 與 closed_loop_test 提示詞範本，貼上規格書即可自動建好讀取群組、模擬伺服器並互相驗證。',
    'mcp.card2.title': '預設唯讀的安全寫入保護',
    'mcp.card2.desc':
      'MCP 伺服器預設關閉，僅能由使用者在介面啟用；寫入實體設備須額外開啟「Allow writes to devices」，保護現場設備安全。',
    'dl.eyebrow': 'Cross-Platform Releases',
    'dl.title': '立即下載 ModKit',
    'dl.desc': '透過 GitHub Releases 提供各平台原生安裝檔，免費開源且無須帳號登入。',
    'dl.mac.desc': '提供 Apple Silicon（M 系列）與 Intel Mac 的 .dmg 安裝映像檔。',
    'dl.mac.btn': '下載 macOS (.dmg)',
    'dl.win.desc': '提供標準 Windows x64 安裝程式（setup.exe），支援自動偵測 COM 序列埠。',
    'dl.win.btn': '下載 Windows (.exe)',
    'dl.linux.desc': '提供 Debian/Ubuntu .deb 與可攜式 .AppImage，支援實體與 socat 虛擬序列埠。',
    'dl.linux.btn': '下載 Linux (.deb / .AppImage)',
    'docs.title': '想深入了解進階功能與 MCP API？',
    'docs.desc': '完整正體中文使用手冊、MCP 工具參考文件與版本更新紀錄皆收錄於 GitHub 專案中。',
    'docs.manual': '使用手冊',
    'docs.mcp': 'MCP 說明文件',
    'docs.changelog': '更新紀錄',
    'footer.forkPrefix': 'Fork 自'
  },
  en: {
    pageTitle: 'ModKit — Open Source Modbus Client, Server Simulator & MCP Tool',
    'nav.features': 'Features',
    'nav.showcase': 'Interface',
    'nav.mcp': 'AI & MCP',
    'nav.download': 'Download',
    'nav.cta': 'Download',
    'hero.title1': 'Actually Understand Every Register with',
    'hero.titleAccent': 'ModKit',
    'hero.subtitle':
      'An open-source Modbus Client & Server workbench for Windows, macOS, and Linux. Featuring Read Groups, full datatype decoding, multi-server fault injection, and a built-in MCP server for AI agents.',
    'hero.downloadBtn': 'Download Latest Release',
    'hero.mcpBtn': 'Let an AI Agent Install (MCP)',
    'hero.githubBtn': 'View on GitHub',
    'hero.license': 'MIT Licensed',
    'hero.fork': 'Fork of ploxc/modbux',
    'telemetry.transport': 'Transports',
    'telemetry.byteOrder': 'Per-Group Byte Order',
    'telemetry.mcp': 'Built-in MCP Endpoint',
    'telemetry.sim': 'Simulation & Faults',
    'metrics.mcp': 'MCP tools, resources, and prompts to drive Client & Server from AI agents',
    'metrics.servers': 'Simultaneous TCP servers with full protocol Unit ID range 0–255',
    'metrics.log': 'Transaction log entries with raw hex frames, latency, and CSV export',
    'metrics.undo': 'Undo / Redo history with automatic state persistence & JSON project files',
    'features.eyebrow': 'Core Architecture',
    'features.title': 'From raw hex frames to decoded engineering values',
    'features.desc':
      'From daily field debugging and multi-server simulation to AI-assisted setup—everything you need in one Modbus workbench.',
    'feat.groups.title': 'Read Groups & Per-Group Byte Order',
    'feat.groups.desc':
      'Define each request by register type, start address, and length. Poll all groups together while tracking per-group latency, Modbus exceptions, or timeouts. Mix Big-Endian (ABCD), Little-Endian (DCBA), and Word/Byte Swap (CDAB, BADC) behind one gateway, or generate groups straight from mappings and scans.',
    'feat.decode.title': 'Full Datatype Decoding & Bitmap Panel',
    'feat.decode.desc':
      'Decode int/uint 16/32/64, float, double, UTF-8, UNIX and IEC 870-5 DATETIME. Expandable 16-bit Bitmap panel with per-bit LED colors, invert, inline comments, scaling, and linear interpolation.',
    'feat.scan.title': 'Smart Scanning, Validation & Diagnostics',
    'feat.scan.desc':
      'Scan Unit IDs and register ranges while distinguishing data replies (OK), ordinary exceptions (EXCEPTION), gateway errors (GATEWAY 10/11), and silence (NO REPLY). Includes strict response validation, automatic reconnect on TCP/serial loss, and a 1,000-entry raw hex log with CSV export.',
    'feat.server.title': 'Multi-Server Simulator & Fault Injection',
    'feat.server.desc':
      'Run up to 10 Modbus TCP servers or an RTU server (serial, USB, socat) with static, random, ramp, and live-time generators. Configure up to 32 fault rules per server for exceptions, no_response, or delay with everyNth and forSeconds triggers.',
    'feat.split.title': 'Split Mode Closed-Loop Testing',
    'feat.split.desc':
      'Launch Client and Server side by side in separate windows and connect over 127.0.0.1 to validate point tables, writes, and fault handling without physical hardware.',
    'feat.mcp.title': 'Built-in MCP Server with Write Guard',
    'feat.mcp.desc':
      'Streamable HTTP (Bearer token) plus stdio bridge. Paste a device point table so an AI agent configures read groups, spins up a simulator, and runs closed-loop checks—while device writes stay locked until you flip the switch.',
    'feat.persist.title': 'State Persistence & Project Files',
    'feat.persist.desc':
      'Client connections, read groups, register mappings, and server setups persist across restarts. Save or share complete workspaces as JSON project files with 100-step Undo / Redo.',
    'showcase.eyebrow': 'Interactive Tour',
    'showcase.title': 'Inside ModKit',
    'showcase.desc':
      'Switch tabs below to inspect real screenshots of Client, Unit ID Scan, Server, Fault Injection, and Split Mode. Click any image to zoom.',
    'showcase.zoomHint': 'Click to zoom',
    'tab.groups': 'Read Groups',
    'tab.bitmap': 'Bitmap Panel',
    'tab.scan': 'Unit ID Scan',
    'tab.log': 'Transaction Log',
    'tab.server': 'Server Simulator',
    'tab.fault': 'Fault Rules',
    'tab.split': 'Split Mode',
    'mcp.eyebrow': 'AI-Native Workflow',
    'mcp.title': 'Built-in MCP Server for AI Agents',
    'mcp.desc':
      'Paste this prompt into Claude Code, Codex, Antigravity, or any shell-capable agent to download ModKit and wire up the MCP server automatically.',
    'mcp.promptLabel': 'One-Paste AI Agent Setup Prompt',
    'mcp.copy': 'Copy Prompt',
    'mcp.copied': 'Copied!',
    'mcp.card1.title': 'Point Table to Live Client & Simulator',
    'mcp.card1.desc':
      'Built-in point_table_to_client, point_table_to_simulator, and closed_loop_test prompts turn raw specs into configured read groups and automated verification.',
    'mcp.card2.title': 'Read-Only by Default Safety Gate',
    'mcp.card2.desc':
      'MCP starts disabled and can only be toggled by a human in Settings. Writing to real devices requires explicitly enabling "Allow writes to devices".',
    'dl.eyebrow': 'Cross-Platform Releases',
    'dl.title': 'Download ModKit',
    'dl.desc':
      'Native installers published via GitHub Releases—free, open source, and offline-ready.',
    'dl.mac.desc': 'Universal support via Apple Silicon (arm64) and Intel (x64) .dmg disk images.',
    'dl.mac.btn': 'Download for macOS (.dmg)',
    'dl.win.desc': 'Standard Windows x64 installer (setup.exe) with automatic COM port discovery.',
    'dl.win.btn': 'Download for Windows (.exe)',
    'dl.linux.desc':
      'Debian/Ubuntu .deb and portable .AppImage for x64 and arm64 with socat support.',
    'dl.linux.btn': 'Download for Linux (.deb / .AppImage)',
    'docs.title': 'Explore the Full Manual & MCP Reference',
    'docs.desc':
      'Detailed user manual, MCP tool schemas, and release notes live right in the repository.',
    'docs.manual': 'User Manual',
    'docs.mcp': 'MCP Docs',
    'docs.changelog': 'Changelog',
    'footer.forkPrefix': 'Fork of'
  }
}

const SHOWCASE_DATA = {
  groups: {
    image: './assets/client-read-groups.png',
    badge: 'CLIENT · READ GROUPS',
    'zh-Hant': {
      title: '讀取群組與逐組狀態監控',
      text: '將不同區段與資料類型的暫存器分組輪詢，每一組都能獨立設定 Big-Endian (ABCD)、Little-Endian (DCBA) 或字組／位元組交換（CDAB / BADC），並清楚回報回應延遲、Modbus 例外碼或逾時。',
      bullets: [
        '支援 Coils、Discrete Inputs、Input Registers 與 Holding Registers 獨立分頁',
        '輪詢進行中可直接從群組寫入暫存器或線圈，並自動回讀受影響的群組',
        '一鍵執行 Group from mapping，自動依點位對應表生成最佳化讀取群組'
      ]
    },
    en: {
      title: 'Read Groups & Per-Group Diagnostics',
      text: 'Organize requests into independent read groups with per-group byte order (Big-Endian ABCD, Little-Endian DCBA, or Word/Byte Swap CDAB/BADC) and live status badges for latency, Modbus exceptions, or timeouts.',
      bullets: [
        'Dedicated tabs for Coils, Discrete Inputs, Input Registers, and Holding Registers',
        'Write coils or holding registers directly during active polling with automatic read-back',
        'Generate read groups in one click from mapped registers via Group from mapping'
      ]
    }
  },
  bitmap: {
    image: './assets/client-bitmap.png',
    badge: 'CLIENT · 16-BIT BITMAP',
    'zh-Hant': {
      title: '可展開 16-bit Bitmap 明細面板',
      text: '告別手動將十六進位換算成二進位。展開任一暫存器的 16 個位元狀態，自訂燈號顏色、反相邏輯（Invert）與每個位元的工程註解。',
      bullets: [
        '逐位元直覺顯示開關狀態與自訂指示燈顏色',
        '支援反相（Invert）顯示，對應低電位觸發或常閉接點',
        '與 Advanced Mode 並用，同時檢視所有數值型別解碼結果'
      ]
    },
    en: {
      title: 'Expandable 16-Bit Bitmap Detail Panel',
      text: 'Stop converting hex to binary by hand. Expand any register into 16 labeled bits with custom LED colors, invert flags, and inline engineering notes.',
      bullets: [
        'Per-bit status indicators with configurable color coding and toggles',
        'Invert support for active-low alarms and normally-closed contacts',
        'Pairs with Advanced Mode to inspect every numeric interpretation at once'
      ]
    }
  },
  scan: {
    image: './assets/client-scan-unit-ids.png',
    badge: 'CLIENT · UNIT ID SCAN',
    'zh-Hant': {
      title: 'Unit ID 掃描與四態結果篩選',
      text: '快速掃描匯流排上的站號並依暫存器類型即時呈現結果，將資料回覆、一般例外、閘道錯誤與無回覆分開標示，避免將閘道逾時誤判為設備存在。',
      bullets: [
        '以 OK（綠）、EXCEPTION（橘）、GATEWAY（藍）與 NO REPLY（紅）四種標籤分類，支援單選篩選',
        '清楚區分閘道例外 10／11 與一般設備例外，並於 Error 欄完整保留原始例外訊息',
        '內建 RTU 遲到回覆防護與 2× Timeout 保護，避免前一站逾時回覆干擾下一站判讀'
      ]
    },
    en: {
      title: 'Unit ID Scanning with Four-State Filtering',
      text: 'Probe bus Unit IDs across selected register types and clearly separate data replies, ordinary exceptions, gateway errors, and silence—so gateway timeouts are never mistaken for live devices.',
      bullets: [
        'Filterable OK, EXCEPTION, GATEWAY, and NO REPLY badges per register type',
        'Separates gateway exceptions 10 and 11 from ordinary device exceptions with full error details',
        'RTU late-reply protection prevents a slow timeout from corrupting the next Unit ID result'
      ]
    }
  },
  log: {
    image: './assets/client-transaction-log.png',
    badge: 'DIAGNOSTICS · HEX LOG',
    'zh-Hant': {
      title: '1,000 筆通訊紀錄與原始 Hex 封包',
      text: '完整追蹤每一筆 Modbus 請求與回應，包含原始十六進位封包、回應延遲與例外碼，協助快速定位閘道器或設備通訊異常。',
      bullets: [
        '最多保留 1,000 筆即時通訊紀錄，支援快速篩選與檢視',
        '同時呈現 Tx / Rx 原始十六進位位元組與毫秒級延遲',
        '一鍵匯出 CSV 檔案，方便附於問題回報或驗收文件'
      ]
    },
    en: {
      title: '1,000-Entry Transaction Log & Raw Hex',
      text: 'Trace every Modbus request and response with raw hexadecimal payloads, millisecond latency, and exception details for fast field debugging.',
      bullets: [
        'Retains up to 1,000 live transactions for rapid inspection',
        'Displays raw Tx / Rx hex frames alongside round-trip latency',
        'Export logs directly to CSV for bug reports and commissioning docs'
      ]
    }
  },
  server: {
    image: './assets/server-overview.png',
    badge: 'SERVER · MULTI-INSTANCE',
    'zh-Hant': {
      title: '多伺服器模擬與動態數值產生器',
      text: '同時模擬最多 10 台不同連接埠的 Modbus TCP 伺服器或 RTU 伺服器，完整涵蓋 Unit ID 0–255 與所有資料型別。',
      bullets: [
        '支援固定值、隨機區間、斜坡（Ramp）與即時 UNIX／IEC 870-5 時間產生器',
        '新版布林點位介面：逐列圓點切換開關、行內註解與快速刪除',
        '啟動即自動監聽，支援完整專案檔儲存與載入'
      ]
    },
    en: {
      title: 'Multi-Server Simulation & Value Generators',
      text: 'Simulate up to 10 Modbus TCP servers on separate ports or an RTU server across the full Unit ID 0–255 range with rich data generators.',
      bullets: [
        'Static, random, ramp, and live UNIX / IEC 870-5 clock generators',
        'Redesigned boolean editor with per-address toggles and inline comments',
        'Instant auto-start with full JSON project save and restore'
      ]
    }
  },
  fault: {
    image: './assets/server-fault-rules.png',
    badge: 'SERVER · FAULT INJECTION',
    'zh-Hant': {
      title: '彈性故障注入規則（Fault Rules）',
      text: '每台伺服器最多可設定 32 條故障規則，精準重現現場最難釐清的間歇性異常、回應逾時與 Modbus 例外碼。',
      bullets: [
        '支援回傳指定 Modbus 例外碼、no_response（模擬斷線逾時）與 delay（回應延遲）',
        '可搭配 everyNth（每 N 次觸發）與 forSeconds（持續秒數）條件',
        '驗證 SCADA 或 Client 重試與連線存活偵測機制的最佳利器'
      ]
    },
    en: {
      title: 'Precision Fault Injection Rules',
      text: 'Define up to 32 fault rules per server to reliably reproduce flaky field conditions, timeouts, and Modbus exception codes.',
      bullets: [
        'Inject custom Modbus exceptions, silent no_response timeouts, or latency delays',
        'Combine with everyNth and forSeconds schedules for intermittent fault testing',
        'Validate client retry logic, exception handling, and liveness indicators'
      ]
    }
  },
  split: {
    image: './assets/split-view-client.png',
    badge: 'WORKFLOW · SPLIT MODE',
    'zh-Hant': {
      title: 'Split Mode 雙視窗並排實測',
      text: '無須額外啟動第二套工具。點擊主畫面並排按鈕即可同時開啟 Client 與 Server 視窗，在本機 127.0.0.1 即時互動。',
      bullets: [
        '主視窗自動切換為 Client，第二視窗即時啟動 Server 模擬器',
        '適合開發通訊兩端程式、教學示範或上線前的點位表本機對測',
        '搭配 Save project 一鍵打包 Client 與 Server 完整測試環境'
      ]
    },
    en: {
      title: 'Split Mode Dual-Window Loopback',
      text: 'Launch Client and Server simultaneously in two windows and connect over 127.0.0.1 for instant hands-on testing without external tools.',
      bullets: [
        'Main window switches to Client while a second window opens Server',
        'Ideal for learning Modbus, developing both ends, or pre-deployment checks',
        'Save both Client and Server configurations together as one JSON project'
      ]
    }
  }
}

let currentLang = 'zh-Hant'
let currentTab = 'groups'

function detectInitialLang() {
  const params = new URLSearchParams(window.location.search)
  const qLang = params.get('lang')
  if (qLang === 'en' || qLang === 'zh-Hant') return qLang
  try {
    const saved = localStorage.getItem('modkit-site-lang')
    if (saved === 'en' || saved === 'zh-Hant') return saved
  } catch {
    // ignore storage restrictions
  }
  return 'zh-Hant'
}

function renderShowcase() {
  const item = SHOWCASE_DATA[currentTab]
  if (!item) return
  const copy = item[currentLang] || item['zh-Hant']

  const img = document.getElementById('showcase-img')
  const zoomTrigger = document.getElementById('showcase-zoom-trigger')
  const badge = document.getElementById('showcase-badge')
  const heading = document.getElementById('showcase-heading')
  const text = document.getElementById('showcase-text')
  const bullets = document.getElementById('showcase-bullets')

  if (img) {
    img.src = item.image
    img.alt = copy.title
  }
  if (zoomTrigger) {
    zoomTrigger.dataset.zoom = item.image
  }
  if (badge) badge.textContent = item.badge
  if (heading) heading.textContent = copy.title
  if (text) text.textContent = copy.text
  if (bullets) {
    bullets.innerHTML = ''
    copy.bullets.forEach((line) => {
      const li = document.createElement('li')
      li.textContent = line
      bullets.appendChild(li)
    })
  }
}

function applyLanguage(lang) {
  currentLang = lang === 'en' ? 'en' : 'zh-Hant'
  document.documentElement.lang = currentLang
  const dict = TRANSLATIONS[currentLang]
  document.title = dict.pageTitle

  document.querySelectorAll('[data-i18n]').forEach((el) => {
    const key = el.getAttribute('data-i18n')
    if (key && dict[key]) {
      el.textContent = dict[key]
    }
  })

  document.querySelectorAll('.lang-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.lang === currentLang)
  })

  try {
    localStorage.setItem('modkit-site-lang', currentLang)
  } catch {
    // ignore storage restrictions
  }

  renderShowcase()
}

function setupTabs() {
  const tabs = document.querySelectorAll('.tab-btn')
  tabs.forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = btn.dataset.tab
      if (!target || !SHOWCASE_DATA[target]) return
      currentTab = target
      tabs.forEach((t) => {
        const isActive = t.dataset.tab === target
        t.classList.toggle('active', isActive)
        t.setAttribute('aria-selected', String(isActive))
      })
      renderShowcase()
    })
  })
}

function setupCopyPrompt() {
  const copyBtn = document.getElementById('copy-prompt-btn')
  const codeEl = document.getElementById('mcp-prompt-code')
  if (!copyBtn || !codeEl) return

  let resetTimer = null
  copyBtn.addEventListener('click', async () => {
    const labelSpan = copyBtn.querySelector('span')
    const text = codeEl.textContent || ''
    try {
      await navigator.clipboard.writeText(text)
    } catch {
      const ta = document.createElement('textarea')
      ta.value = text
      ta.style.position = 'fixed'
      ta.style.opacity = '0'
      document.body.appendChild(ta)
      ta.select()
      document.execCommand('copy')
      document.body.removeChild(ta)
    }

    copyBtn.classList.add('copied')
    if (labelSpan) labelSpan.textContent = TRANSLATIONS[currentLang]['mcp.copied']
    if (resetTimer) clearTimeout(resetTimer)
    resetTimer = setTimeout(() => {
      copyBtn.classList.remove('copied')
      if (labelSpan) labelSpan.textContent = TRANSLATIONS[currentLang]['mcp.copy']
    }, 2000)
  })
}

function setupLightbox() {
  const lightbox = document.getElementById('lightbox')
  const lightboxImg = document.getElementById('lightbox-img')
  const closeBtn = document.getElementById('lightbox-close')
  if (!lightbox || !lightboxImg || !closeBtn) return

  function close() {
    lightbox.classList.remove('open')
  }

  document.querySelectorAll('[data-zoom]').forEach((el) => {
    el.addEventListener('click', () => {
      const src = el.getAttribute('data-zoom')
      if (!src) return
      lightboxImg.src = src
      lightbox.classList.add('open')
    })
  })

  closeBtn.addEventListener('click', close)
  lightbox.addEventListener('click', (e) => {
    if (e.target === lightbox) close()
  })
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && lightbox.classList.contains('open')) close()
  })
}

function setupSubtleTelemetryPulse() {
  const rttEl = document.getElementById('live-rtt')
  if (!rttEl) return
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return

  const samples = ['FC03 · 11 ms', 'FC03 · 9 ms', 'FC04 · 12 ms', 'FC01 · 8 ms', 'FC03 · 10 ms']
  let idx = 0
  setInterval(() => {
    idx = (idx + 1) % samples.length
    rttEl.textContent = samples[idx]
  }, 2800)
}

document.addEventListener('DOMContentLoaded', () => {
  document.querySelectorAll('.lang-btn').forEach((btn) => {
    btn.addEventListener('click', () => applyLanguage(btn.dataset.lang))
  })

  setupTabs()
  setupCopyPrompt()
  setupLightbox()
  setupSubtleTelemetryPulse()
  applyLanguage(detectInitialLang())
})
