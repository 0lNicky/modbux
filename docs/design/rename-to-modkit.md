# 專案更名紀錄：Modbux → ModKit

- **日期**：2026-12-10
- **分支**：`chore/rename-to-modkit`
- **作者**：Nicky Feng

## 1. 背景與命名決策

本專案原為 Fork 自 [ploxc/modbux](https://github.com/ploxc/modbux)，經過多次演進（包含內建 MCP 伺服器、故障注入、並排模式強化、點位表匯入、專案檔與狀態自動保存等），已與上游有顯著差異。為避免與上游混淆並建立獨立識別，決定更換專案名稱。

### 命名原則與結論

- **目標**：英文不熟的使用者也能好念、好拼、好記，且一眼能聯想到 Modbus。
- **品牌顯示名稱**：`ModKit`（大寫 `K` 讓視覺自然拆成 `Mod + Kit`，降低辨識與發音門檻，也符合 `HomeKit`、`WebKit` 等開發者工具慣例）。
- **套件 / Repo / CLI / MCP 名稱**：`modkit`（全小寫）。
- **撞名確認**：Modbus 與工業通訊領域無同名軟體。

## 2. 識別資訊與 MIT 授權合規

| 項目 | 變更前 | 變更後 |
| :--- | :--- | :--- |
| 品牌 / 產品名稱 | `Modbux` | `ModKit` |
| 套件 / Repo 名稱 | `modbux` | `modkit` |
| Electron `appId` | `com.ploxc.modbux` | `com.nickyfeng.modkit` |
| Windows 執行檔名 | `Modbux` | `ModKit` |
| Author / Linux Maintainer | `Jens De Ketelaere` | `Nicky Feng <fengchyunbih@gmail.com>` |
| Repository / Homepage / Bugs | `ploxc/modbux` | `https://github.com/0lNicky/modkit` |
| 更新檢查 API | `0lNicky/modbux` | `0lNicky/modkit` |

### MIT 授權處理

依照 MIT License 條款（必須完整保留原作者著作權聲明與授權條文）：

1. `LICENSE` 保留 `Copyright (c) 2025 Jens De Ketelaere (original Modbux)`，並在下方新增 `Copyright (c) 2026 Nicky Feng (ModKit)`。
2. `package.json` 將原作者移至 `contributors`，`author` 與 `repository` / `bugs` 改為 ModKit 維護者與 repo，避免使用者誤回報至上游。
3. `README.md` 與 `README.en.md` 保留 Fork 自 `ploxc/modbux` 的出處說明與上游連結。

## 3. 技術變更範圍

### 打包與專案設定
- `package.json`、`yarn.lock`（更新 workspace 項目為 `modkit@workspace:.`）
- `electron-builder.yml`
- `.github/workflows/release.yml`

### UI 與資源
- 主視窗標題（`src/main/index.ts`）、啟動畫面（`resources/splash.html`）、`src/renderer/index.html`
- 自動更新檢查（`src/renderer/src/components/UpdateBanner.tsx`）
- 錯誤與提示訊息全面改為 `ModKit`
- 截圖檔更名：`resources/modbux-client.png` → `resources/modkit-client.png`
- Home 畫面左下角 Logo：將 `Ploxc.tsx` 替換為 `ModKit.tsx`（MK Monogram 圓角方框雙色向量標誌），連結指向 `https://github.com/0lNicky/modkit`
- 應用程式主圖示與背景浮水印：以深色圓角底塊版 MK Monogram 生成並替換全部 16 個圖示檔（`resources/icon.{png,icns,ico}`、`build/icon.{png,icns,ico}`、`build/icons/{mac,win,png}/*`），同步更新 Home 背景浮水印、Splash 啟動畫面、README Logo 與各平台打包圖示

### MCP 伺服器與 Stdio Shim
- MCP Server 名稱與標題：`modbux` / `Modbux` → `modkit` / `ModKit`
- Resource URI：`modbux://...` → `modkit://...`（`modkit://encoding`、`modkit://client/config`、`modkit://server/list`、`modkit://server/{uuid}/config`、`modkit://schema/*`）
- 環境變數：`MODBUX_MCP_URL` / `MODBUX_MCP_TOKEN` / `MODBUX_USER_DATA` → `MODKIT_MCP_URL` / `MODKIT_MCP_TOKEN` / `MODKIT_USER_DATA`
- 註冊指令範例：`claude mcp add ... modkit ...`

### 資料與相容性策略
- **Electron `userData` 目錄**：隨 `productName` 切換為全新的 `ModKit` 目錄（不自動搬移舊 `Modbux` 設定）。
- **JSON 設定檔 / 專案檔**：
  - 新寫出的 client config、server config 與 project file 改用 `modkitVersion` 欄位。
  - 在 `src/shared/migrations/shared.ts` 的 `parseConfigFile()` 加入向下相容：讀取檔案時若僅存在舊版 `modbuxVersion`，會自動對應為 `modkitVersion`，確保既有的點位表與專案檔皆可正常開啟（並於 `src/shared/__tests__/configFile.test.ts` 新增對應單元測試）。

### 文件與測試
- 更新 `README.md`、`README.en.md`、`docs/mcp.md`、`docs/manual/README.md`、`CONTRIBUTING.md`、`CLAUDE.md`。
- 同步更新 `src/**/__tests__/**` 與 `e2e/**`（含 `e2e/fixtures/launch.ts` 的打包執行檔路徑與 74 個測試／fixture 檔案）。

## 4. 刻意保留未變更的項目

- `README.md`、`README.en.md`、`CONTRIBUTING.md`、`CLAUDE.md` 中指向上游 `ploxc/modbux`、`ploxc.com/modbux` 與歷史版本（`Modbux 2.2.1` / `Modbux 2.3`）的說明。
- `CHANGELOG.md` 的過往版本歷史紀錄。

## 5. 驗證紀錄

- `yarn lint`：通過
- `yarn typecheck`（node / web / e2e）：通過
- `electron-vite build`：通過
- `vitest run`：147 / 147 測試檔、3,145 / 3,145 測試全部通過

## 6. 手動後續步驟

1. 前往 GitHub `0lNicky/modbux` → Settings → Repository name 更名為 `modkit`。
2. 更新本機遠端位址：
   ```bash
   git remote set-url origin https://github.com/0lNicky/modkit.git
   ```
