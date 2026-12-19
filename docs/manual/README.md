# ModKit 使用手冊

版本：`2.3.0-icp.2` | [回到中文 README](../../README.md) | [English README](../../README.en.md)

---

## 目錄

1. [安裝與啟動](#1-安裝與啟動)
2. [視窗與版面配置](#2-視窗與版面配置)
3. [Client 模式（Master 主站）](#3-client-模式master-主站)
   - [3.1 連線設定（TCP、RTU、RTU over TCP）](#31-連線設定tcprturtu-over-tcp)
   - [3.2 讀取群組與輪詢（Read Groups / Read / Poll）](#32-讀取群組與輪詢read-groups--read--poll)
   - [3.3 暫存器表格與 View 選單](#33-暫存器表格與-view-選單)
   - [3.4 資料型別、位元組順序與工程值換算](#34-資料型別位元組順序與工程值換算)
   - [3.5 BITMAP 位元面板與燈號設定](#35-bitmap-位元面板與燈號設定)
   - [3.6 依點位對應自動分組（Group from mapping）](#36-依點位對應自動分組group-from-mapping)
   - [3.7 寫入操作（Write Coils / Holding Registers）](#37-寫入操作write-coils--holding-registers)
   - [3.8 掃描工具（Scan Unit ID's / Scan Registers）](#38-掃描工具scan-unit-ids--scan-registers)
   - [3.9 通訊紀錄（Transactions）](#39-通訊紀錄transactions)
   - [3.10 Client 設定檔儲存、載入與清除](#310-client-設定檔儲存載入與清除)
4. [Server 模式（Slave 從站模擬器）](#4-server-模式slave-從站模擬器)
   - [4.1 TCP 與 RTU 伺服器設定、多伺服器實例與 Unit ID](#41-tcp-與-rtu-伺服器設定多伺服器實例與-unit-id)
   - [4.2 布林點位管理（Coils 與 Discrete Inputs）](#42-布林點位管理coils-與-discrete-inputs)
   - [4.3 數值暫存器管理（Input Registers 與 Holding Registers）](#43-數值暫存器管理input-registers-與-holding-registers)
   - [4.4 故障注入規則（Fault Rules）](#44-故障注入規則fault-rules)
   - [4.5 Server 請求紀錄與擷取限制](#45-server-請求紀錄與擷取限制)
   - [4.6 Server 設定檔儲存、載入與清除](#46-server-設定檔儲存載入與清除)
5. [齒輪選單與系統設定（Settings）](#5-齒輪選單與系統設定settings)
6. [JSON 設定檔、專案檔與 MCP 整合](#6-json-設定檔專案檔與-mcp-整合)
   - [6.1 JSON 設定檔與專案檔結構](#61-json-設定檔與專案檔結構)
   - [6.2 MCP 伺服器連線設定（Streamable HTTP 與 stdio）](#62-mcp-伺服器連線設定streamable-http-與-stdio)
   - [6.3 MCP Tools、Resources 與 Prompts 一覽](#63-mcp-toolsresources-與-prompts-一覽)
7. [狀態保存與復原（Persistence & Undo/Redo）](#7-狀態保存與復原persistence--undoredo)
8. [疑難排解（Troubleshooting）](#8-疑難排解troubleshooting)

---

## 1. 安裝與啟動

### 系統需求與安裝方式

| 作業系統 | 安裝套件 | 最低需求與啟動方式 |
| --- | --- | --- |
| **Windows** | `modkit-<version>-x64-setup.exe` | Windows 10/11 (x64)。執行安裝程式；若出現 Windows SmartScreen 提示，點擊 **More info → Run anyway**（其他資訊 → 仍要執行）。 |
| **macOS** | `modkit-<version>-arm64.dmg` / `modkit-<version>-x64.dmg` | macOS 12+（Apple Silicon 選 `arm64`，Intel 選 `x64`）。將 `ModKit.app` 拖曳至 `/Applications`，首次開啟前，於終端機執行 `xattr -dr com.apple.quarantine /Applications/ModKit.app`。 |
| **Linux (`.deb`)** | `modkit_<version>_amd64.deb` / `modkit_<version>_arm64.deb` | 執行 `sudo apt install ./modkit_<version>_amd64.deb`，再執行 `modkit`。 |
| **Linux (`.AppImage`)** | `modkit-<version>-<arch>.AppImage` | 執行 `chmod +x modkit-<version>-<arch>.AppImage && ./modkit-<version>-<arch>.AppImage`。 |

### 從原始碼啟動

1. 安裝 Node.js LTS，並執行 `corepack enable`。專案在 `package.json` 的 `packageManager` 指定 Yarn 4.10.3，Corepack 會自動使用該版本。
2. 於專案根目錄執行 `yarn install`。
3. 執行 `yarn dev` 啟動開發視窗，或執行 `yarn build` 編譯主行程（`out/main`）、Preload（`out/preload`）與前端（`out/renderer`）。

### 單一實例鎖定（Single Instance Lock）

ModKit 啟動時會向作業系統請求單一實例鎖定：

- 若已有 ModKit 執行中，第二次啟動會將焦點切回既有的主視窗並結束新行程。
- 在 macOS 上，關閉所有視窗後程式仍駐留於 Dock；點擊 Dock 圖示或再次啟動時會重新建立主視窗。

---

## 2. 視窗與版面配置

主視窗預設尺寸為 `1480 × 1000`（最小 `820 × 800`）。

### 首頁（Home）

啟動後顯示首頁，畫面包含版本號與六項控制元件：

![首頁畫面](./images/home.png)

| UI 元件 | 功能說明 |
| --- | --- |
| **Server** | 進入主視窗內的 Server 模式。 |
| **Client** | 進入主視窗內的 Client 模式。 |
| **獨立視窗按鈕**（`Server` 與 `Client` 之間的分叉圖示） | 開啟獨立的 `Server` 視窗（預設 `1400 × 920`），並將主視窗自動切換至 Client 模式。 |
| **Save project** | 將目前 Client 設定與所有 Server 設定匯出為單一 `modkit_project.json` 檔案。獨立 `Server` 視窗開啟期間無法使用。 |
| **Open project** | 載入專案檔（`.json`），取代目前 Client 與所有 Server 設定。Client 連線中若連線參數變更、或獨立 `Server` 視窗開啟期間會拒絕載入。 |
| **Settings**（右上角齒輪圖示） | 進入系統設定頁面（MCP server 設定）。 |

### 雙視窗並排模式（Split Mode）

在首頁點擊 **Server** 與 **Client** 之間的分叉圖示（**Open server in separate window**）即可進入並排模式：

| 主視窗（Client） | 獨立視窗（Server） |
| :---: | :---: |
| ![並排模式 — Client](./images/split-view-client.png) | ![並排模式 — Server](./images/split-view-server.png) |

- 獨立 `Server` 視窗開啟期間，主視窗固定顯示 Client 畫面，且左上角的回首頁按鈕會自動隱藏。
- 關閉獨立 `Server` 視窗後，主視窗會重新載入 Server 狀態並恢復回首頁按鈕。
- 關閉主視窗時，獨立 `Server` 視窗會一併關閉。

### 版本更新提示列（Update Banner）

啟動時若檢查到 GitHub Releases 有高於目前版本的正式版，視窗頂部會顯示更新提示列：點擊 **Download latest release** 可在瀏覽器開啟下載頁面；點擊 `×` 關閉後，於本次執行期間不再顯示（記錄於 `sessionStorage` 的 `updateBannerDismissed`）。

---

## 3. Client 模式（Master 主站）

![Client 畫面總覽](./images/client-raw-data.png)

### 3.1 連線設定（TCP、RTU、RTU over TCP）

Client 頂部第一列為連線設定列。未處於斷線狀態（`disconnected`）時，除了 **Unit ID** 之外，其餘連線參數皆會鎖定無法修改。

改用另一個通訊協定、Host、Port 或 COM Port 時，即使 Unit ID 相同，也會清除所有讀取群組的數值與狀態，以及掃描結果，因為那是另一台設備的回應。把欄位設成它原本的值則全部保留。手動斷線會清除群組的數值，但保留群組狀態與掃描結果；之後重新連到同一個端點，狀態會接續計算。

#### 通訊協定切換與 TCP 設定

| 欄位 / 按鈕 | 範圍 / 選項 | 預設值 | 說明 |
| --- | --- | --- | --- |
| **TCP / RTU** | `ModbusTcp`（或 `ModbusRtuOverTcp`）、`ModbusRtu` | `TCP` | 切換乙太網路或序列埠傳輸。勾選齒輪選單的 **RTU over TCP** 時，**TCP** 按鈕會轉為橘色（warning 色）以提示目前為封裝 RTU 模式。 |
| **Host** | IPv4 位址或主機名稱（不可空白） | `192.168.1.10`（連線本機 Server 時改填 `127.0.0.1`） | 目標 Modbus TCP 伺服器或閘道器位址。空白時欄位標紅且 **Connect** 按鈕停用。 |
| **Port** | `0`–`65535` | `502` | 目標 TCP 連接埠。 |
| **Connect / Disconnect / Cancel** | — | `Connect` | 未連線時顯示 `Connect`；連線建立中顯示橘色 `Cancel`（點擊立即中止連線嘗試）；已連線時顯示橘色 `Disconnect`。 |
| **Unit ID** | `0`–`255` | `1` | 目標從站 Unit ID。連線中可隨時修改。修改後會清除所有讀取群組的數值與狀態，以及掃描結果；要看新 Unit ID 的數值，再按一次 **Read**。輪詢中則由下一輪讀取帶入。 |

#### TCP 連線狀態指示

協定為 TCP 或 RTU over TCP 時，畫面會顯示連線狀態指示。它只反映 TCP 連線本身：讀取群組回傳例外或逾時，不會改變它。

| 顏色 | 顯示文字 | 意義 |
| --- | --- | --- |
| 綠色 | `TCP connected · last reply <N> s ago` | 已連線。任何回應都算，Modbus 例外也算。 |
| 橘色 | `TCP connected · no reply for <N> s` | 連線仍在，但已超過設定的秒數沒有收到回應。秒數在齒輪選單的 **Warn after no reply for (s)** 設定，預設 `10`，範圍 `1`–`3600`。 |
| 紅色 | `TCP disconnected` | 未連線。重連期間顯示第幾次嘗試（`reconnecting, attempt <N>`）。 |

RTU 序列埠沒有這個指示，請由讀取群組的結果判斷：全部逾時時，先檢查接線與通訊參數；只要有一個群組回傳例外，就代表匯流排是通的。

#### RTU 序列埠設定

點擊 **RTU** 後，連線列切換為序列埠參數：

![Client RTU 連線設定列](./images/client-rtu-config.png)

| 欄位 / 按鈕 | 選項 / 範圍 | 預設值 | 說明 |
| --- | --- | --- | --- |
| **COM Port** | 自動偵測清單或手動輸入路徑（如 `COM3`、`/dev/ttyUSB0`） | `COM3` | 下拉選單顯示系統偵測到的序列埠路徑與製造商名稱。空白時標紅並停用 **Connect**。 |
| **Refresh COM ports** | — | — | 重新掃描系統序列埠清單。 |
| **Validate COM port** | — | — | 測試開啟再關閉目前選取的序列埠，並於右下角彈出成功或錯誤訊息。 |
| **Baud Rate** | `1200`, `2400`, `4800`, `9600`, `14400`, `19200`, `38400`, `57600`, `115200` | `9600` | 序列埠鮑率（bps）。 |
| **Parity** | `none`, `even`, `odd`, `mark`, `space` | `none` | 同位元檢查。 |
| **Data** | `5`, `6`, `7`, `8` | `8` | 資料位元數。 |
| **Stop** | `1`, `2` | `1` | 停止位元數。 |

#### RTU over TCP（透明閘道器模式）

在未連線狀態下，點擊第二列右側齒輪按鈕並勾選 **RTU over TCP**：

![齒輪選單 — RTU over TCP](./images/cog-menu-rtu-over-tcp.png)

- 啟用後，Client 會將含 16-bit CRC 的完整 Modbus RTU 封包直接寫入 TCP socket（底層使用 `connectTelnet`），而非加上 MBAP 表頭。
- 勾選時 **TCP** 按鈕與齒輪選單中的核取方塊皆顯示為橘色。

#### 自動重連機制（Auto-Reconnect）

當已建立的連線意外中斷時：

1. Client 自動進入 `connecting` 狀態，斷線 **3 秒**（`3000 ms`）後開始重試；每次重試失敗後，再等 3 秒才送出下一次，最多連續重試 **5 次**。訊息中的 `(N/5)` 與狀態指示的 `attempt <N>`，都對應實際送出的第 N 次連線。
2. 若重連成功且斷線前處於輪詢（Polling）狀態，Client 會在連線穩定 **1 秒**後自動恢復輪詢；連線維持 **10 秒**後重試計數歸零。
3. 若 5 次重連都失敗，Client 顯示 `Too many consecutive reconnect attempts, giving up`，停止重試並切回 `disconnected`，之後不再自動連線。每次重試本身花的時間會加在 3 秒等待之上：連線立即遭拒（例如設備未監聽、序列埠已拔除）時，約在斷線 **15 秒**後放棄；每次連線都等到 3 秒連線逾時才失敗時，約在 **30 秒**後放棄。

---

### 3.2 讀取群組與輪詢（Read Groups / Read / Poll）

一個**讀取群組**就是一筆 Modbus 讀取請求：一種暫存器類型、一個起始位址、一個長度。四種類型各有自己的群組清單，每個群組各自顯示讀取結果。

![讀取群組：一個成功、一個例外、一個逾時](./images/client-read-groups.png)

#### 暫存器類型分頁

![暫存器類型分頁](./images/client-type-tabs.png)

點擊 **Coils**、**Discrete Inputs**、**Input Registers** 或 **Holding Registers** 分頁（分別對應 FC01、FC02、FC04、FC03），群組清單與表格就切換到該類型。分頁名稱旁的圖示與數字是該類型的群組狀態，隱藏的群組也算在內：

| 圖示顏色 | 意義 |
| --- | --- |
| 綠色 | 所有群組都讀取成功。 |
| 紅色 | 回傳 Modbus 例外，或發生逾時以外錯誤的群組數。 |
| 橘色 | 逾時的群組數。與紅色同時存在時，兩者都會顯示。 |
| 灰色 | 沒有失敗，但仍有尚未讀取的群組。 |

#### 群組清單

| 按鈕 | 說明 |
| --- | --- |
| **Add group** | 開啟群組編輯框，新增一個目前類型的群組。 |
| **Group from mapping** | 依點位對應產生群組，見[第 3.6 節](#36-依點位對應自動分組group-from-mapping)。 |
| **Hide failed** | 把目前類型中讀取失敗的群組從表格隱藏。 |
| **Show all** | 有群組被隱藏時出現，點擊後全部恢復顯示。 |
| 群組列上的眼睛、鉛筆、垃圾桶圖示 | 隱藏或顯示、編輯、刪除該群組。Coils 群組另有 **Write multiple (FC15)** 圖示。 |
| 清單右上角的箭頭 | 收合或展開整個清單。 |

- 點擊群組列，表格會捲到該群組。點擊已隱藏的群組會先恢復顯示。
- 隱藏只影響表格：隱藏的群組照樣會被讀取。
- 群組列的最後一行是讀取結果：成功時為回應時間與時刻；失敗時為例外代碼（`Exception <代碼>`）或 `Timeout <毫秒> ms`，並附上連續失敗次數與最後一次成功的時刻。

#### 群組編輯框

![群組編輯框](./images/client-read-group-dialog.png)

| 欄位 | 範圍 | 說明 |
| --- | --- | --- |
| **Name** | 字串 | 預先填入類型與範圍，例如 `Holding Registers 0–9`，並隨範圍更新，直到手動修改為止。編輯既有群組時不會改動名稱。 |
| **Start address** | `0`–`65535`（1-based 時為 `1`–`65536`） | 起始位址，依 View 選單的位址基底輸入。 |
| **Length** | Coils / Discrete Inputs：`1`–`2000`<br>Input / Holding Registers：`1`–`125` | 一筆請求讀取的數量。範圍不可超過最後一個 Modbus 位址。 |
| **Byte order** | `ABCD`、`CDAB`、`BADC`、`DCBA` | 僅 Input / Holding Registers 群組有此欄位。每個選項旁列出 float32 `1.0` 在該順序下的十六進位內容。 |

範圍不合法時，編輯框會說明原因並停用送出按鈕。群組可以重疊：同一個位址會在每個涵蓋它的群組底下各出現一次。

#### 讀取與輪詢

| 按鈕 | 選項 / 範圍 | 預設值 | 說明 |
| --- | --- | --- | --- |
| **Read** | — | — | 讀取一次，依序送出四種類型的所有群組。未連線或正在輪詢、掃描時停用。 |
| **Poll** | — | — | 啟動或停止連續輪詢，每一輪同樣讀取四種類型的所有群組。輪詢期間按鈕轉為橘色。 |
| **Time settings**（時鐘圖示） | `Poll Rate`：`1000`–`10000` ms（步進 `1000` ms / `1` 秒）<br>`Timeout`：`1000`–`10000` ms（步進 `1000` ms / `1` 秒） | `Poll Rate`: `1000` ms（1s）<br>`Timeout`: `5000` ms（5s） | 點擊開啟滑桿彈出視窗，調整輪詢間隔與請求逾時時間（滑桿右側即時顯示目前秒數）。 |

![時間設定滑桿](./images/client-time-settings.png)

- 某個群組失敗不會影響其他群組，也不會彈出通知。失敗的群組不顯示任何數值，表格中的列仍會保留。
- **RTU 與 RTU over TCP 的逾時**：RTU 封包不帶請求編號，遲到的回應無法與下一筆請求的回應區分。因此請求沒有得到回應時（逾時，或收到校驗錯誤的資料），Client 會等到該請求送出後滿兩倍 `Timeout`，丟棄這段期間收到的資料，才送出下一筆請求，不論下一筆是給哪個 Unit ID。讀取、寫入、暫存器掃描與 Unit ID 掃描都適用；Modbus TCP 不受影響。
  - 一個沒有回應的群組最多佔用兩倍的 `Timeout`。
  - 停止輪詢、停止掃描、斷線、修改 Unit ID 或修改群組都不必等這段時間結束。之後的第一筆請求會先等完剩餘的時間；斷線後重新連到同一個序列埠，或同一個主機與連接埠時也一樣。
  - 回應時間超過兩倍 `Timeout` 的資料仍可能被當成另一個群組的值。請把 `Timeout` 設得比最慢的設備（含閘道器）的回應時間長。
- 四種類型都沒有群組時，按 **Read** 或 **Poll** 不會送出請求，並顯示 `There are no read groups to read` 或 `There are no read groups to poll`。

![連續輪詢畫面](./images/client-polling.png)

---

### 3.3 暫存器表格與 View 選單

表格依清單順序列出目前類型的所有可見群組。每個群組上方有一列標題，顯示名稱、範圍、位元組順序與讀取結果；例外的標題列為紅色，逾時為橘色。

![已解碼的暫存器表格](./images/client-decoded-values.png)

#### View 選單

工具列的 **View** 按鈕集中所有表格顯示設定：

![View 選單](./images/client-view-menu.png)

| 設定 | 說明 |
| --- | --- |
| **Address base** | `0` 為 PDU 位址，`1` 為 `PDU 位址 + 1`。群組清單、群組標題、表格、編輯框與掃描工具都會套用，實際送出的 PDU 位址不變。 |
| **Default byte order (new groups)** | 新群組的位元組順序。既有群組不受影響。 |
| **<類型> columns** | 勾選要顯示的欄位。每種類型分開設定，重新啟動後仍會保留。 |
| **Show all 16/32-bit types**（Advanced mode） | 加入 `INT16`、`UINT16`、`INT32`、`UINT32`、`FLOAT` 預覽欄。 |
| **Include 64-bit types** | 須先勾選上一項。再加入 `INT64`、`UINT64`、`DOUBLE` 預覽欄。 |
| **Raw values (ignore scaling)** | `Value` 欄改為顯示未縮放的原始值。開啟時 **View** 按鈕轉為橘色。 |
| **Mapped points only** | 只顯示有設定 `Data Type` 的列；Coils / Discrete Inputs 則只顯示有註解的列。重新啟動後仍會保留。 |

位元組順序、Advanced mode 與 Raw values 只在 Input / Holding Registers 時出現。

#### 表格欄位一覽

| 欄位標題 | 顯示條件 | 內容與操作說明 |
| --- | --- | --- |
| **Address (0-based)** / **Address (1-based)** | 永遠顯示 | 依 View 選單的 **Address base** 顯示的位址。 |
| **Bit** | `Coils` 或 `Discrete Inputs` | 顯示布林值 `TRUE`（粗體）或 `FALSE`。 |
| **Data Type** | `Input Registers` 或 `Holding Registers` | 點擊兩下（或選取該儲存格時按空白鍵 / Enter / 下方向鍵）開啟下拉選單，設定該位址的資料型別。未設定時顯示空白。 |
| **Value** | `Input Registers` 或 `Holding Registers` | 顯示依 **Data Type**、位元組順序、**Scale** 與線性內插計算後的工程值。若選擇 `BITMAP` 則顯示展開按鈕（`> show` / `v hide`）；該群組讀取失敗或尚未讀取時留白。 |
| **Scale** | `Input Registers` 或 `Holding Registers` | 點擊兩下編輯數值縮放係數（預設視為 `1`）。僅對數值型別（`INT16`、`UINT16`、`INT32`、`UINT32`、`INT64`、`UINT64`、`FLOAT`、`DOUBLE`）生效。 |
| **Σ**（線性內插欄） | `Input Registers` 或 `Holding Registers` | 點擊 `Σ` 圖示開啟兩點線性內插設定視窗。已設定內插時圖示會以主色高亮顯示。 |
| **HEX** | `Input Registers` 或 `Holding Registers` | 線上收到的 16-bit word，以 4 位十六進位字串表示（如 `0183`）。多暫存器型別會依收到的順序列出整個值的所有 word（如 `3F80 0000`）。 |
| **BIN** | `Input Registers` 或 `Holding Registers` | 該位址 16-bit word 的 16 位元圓點預覽。 |
| **INT16** | 勾選 **Show all 16/32-bit types** | 即時預覽該位址解碼為 `INT16` 的值。 |
| **UINT16** | 勾選 **Show all 16/32-bit types** | 即時預覽該位址解碼為 `UINT16` 的值。 |
| **INT32** | 勾選 **Show all 16/32-bit types** | 即時預覽從該位址起 2 個暫存器解碼為 `INT32` 的值。 |
| **UINT32** | 勾選 **Show all 16/32-bit types** | 即時預覽從該位址起 2 個暫存器解碼為 `UINT32` 的值。 |
| **FLOAT** | 勾選 **Show all 16/32-bit types** | 即時預覽從該位址起 2 個暫存器解碼為 `FLOAT` 的值。 |
| **INT64** | 勾選 **Include 64-bit types** | 即時預覽從該位址起 4 個暫存器解碼為 `INT64` 的值。 |
| **UINT64** | 勾選 **Include 64-bit types** | 即時預覽從該位址起 4 個暫存器解碼為 `UINT64` 的值。 |
| **DOUBLE** | 勾選 **Include 64-bit types** | 即時預覽從該位址起 4 個暫存器解碼為 `DOUBLE` 的值。 |
| **Comment** | 永遠顯示 | 點擊兩下輸入該點位的文字註解。 |
| **Control** | `Coils` | **ON** / **OFF** 按鈕，目前狀態的按鈕會高亮；尚未讀取或讀取失敗時兩者皆不高亮。未連線時停用。 |
| **寫入欄**（鉛筆圖示） | `Holding Registers` | 點擊鉛筆按鈕開啟寫入對話框。未連線時停用，輪詢期間仍可寫入。 |

除了 **Address**、**Bit** 與 **Value**，其他欄位都可在 View 選單中隱藏。

![Advanced mode 與 64-bit 預覽欄](./images/client-advanced-mode.png)

#### 欄位篩選與工具列操作

- 點擊任一欄位標題右側的選單按鈕並選擇 **Filter**，可依條件篩選顯示列；啟用篩選期間，工具列會出現橘色的 **Clear filters** 按鈕（劃掉的漏斗圖示），點擊即可一鍵清除所有篩選條件。
- 表格左下角顯示 `Last transaction time:` 及最近一筆成功通訊的時間（`yyyy-MM-dd HH:mm:ss`，尚無紀錄時顯示 `n/a`）。
- 工具列右側的 **Clear** 按鈕會清空所有類型已讀取的數值與掃描結果，不刪除讀取群組與點位對應。

| 欄位篩選器 | 一鍵清除篩選（Clear filters） |
| :---: | :---: |
| ![欄位篩選器](./images/client-column-filter.png) | ![Clear filters 按鈕](./images/client-clear-filters.png) |

---

### 3.4 資料型別、位元組順序與工程值換算

#### 12 種資料型別規格表

| 資料型別 | 佔用暫存器數（Words） | 數值範圍 / 編碼格式 | 顯示格式與說明 |
| --- | --- | --- | --- |
| `INT16` | 1（16-bit） | `-32,768` 至 `32,767` | 有號 16 位元整數。 |
| `UINT16` | 1（16-bit） | `0` 至 `65,535` | 無號 16 位元整數。 |
| `BITMAP` | 1（16-bit） | `0` 至 `65,535`（bit `0`–`15`） | 16 位元狀態旗標，可展開檢視與編輯各 bit 註解與燈號。 |
| `INT32` | 2（32-bit） | `-2,147,483,648` 至 `2,147,483,647` | 有號 32 位元整數。受位元組順序影響。 |
| `UINT32` | 2（32-bit） | `0` 至 `4,294,967,295` | 無號 32 位元整數。受位元組順序影響。 |
| `FLOAT` | 2（32-bit） | IEEE 754 單精度浮點數（`±3.4e38`） | 預設四捨五入至小數點後 5 位。受位元組順序影響。 |
| `UNIX` | 2（32-bit） | `0` 至 `4,294,967,295` 秒（1970–2106 UTC） | 自 `1970-01-01 00:00:00 UTC` 起的無號秒數，顯示為 `yyyy/MM/dd HH:mm:ss`（UTC）。受位元組順序影響。 |
| `INT64` | 4（64-bit） | `-9,223,372,036,854,775,808` 至 `9,223,372,036,854,775,807` | 有號 64 位元整數。未縮放且未內插時以精確十進位呈現。受位元組順序影響。 |
| `UINT64` | 4（64-bit） | `0` 至 `18,446,744,073,709,551,615` | 無號 64 位元整數。未縮放且未內插時以精確十進位呈現。受位元組順序影響。 |
| `DOUBLE` | 4（64-bit） | IEEE 754 雙精度浮點數 | 預設四捨五入至小數點後 10 位。受位元組順序影響。 |
| `DATETIME` | 4（64-bit） | IEC 870-5 CP56Time2a 延伸格式（2000–2127 UTC） | Word 0 為年份（自 2000 起算），Word 1 高位元組為月、低位元組低 5 bits 為日、高 3 bits 為星期，Word 2 高位元組為時、低位元組為分，Word 3 為毫秒（`0`–`59999`）。顯示為 `yyyy/MM/dd HH:mm:ss`（UTC）。受位元組順序影響。 |
| `UTF-8` | Client：依群組剩餘長度或預設<br>Server：`1`–`124`（預設 `10`） | 每個暫存器存放 2 個位元組（高位元組在前） | 將 `0x00` 轉為空白字元後以 UTF-8 解碼。不受位元組順序影響。 |

> **多暫存器型別佔用規則**：當某位址設定為佔用 2 或 4 個暫存器的型別時，僅需在起始位址設定 `Data Type`，後續被佔用的位址留空即可（勾選 **Mapped points only** 時會隱藏未設定型別的列；未勾選時這些列仍會保留各自的 `HEX`、`BIN` 與進階預覽）。讀取群組的範圍請涵蓋該型別所需的完整暫存器數量；群組在該值的最後一個暫存器之前就結束時，`Value` 與進階預覽欄位留白，`HEX` 仍顯示讀到的暫存器。

#### 四種位元組順序（Byte Order：`ABCD` / `CDAB` / `BADC` / `DCBA`）

位元組順序由每個 Input / Holding Registers 群組各自設定，因此同一台閘道器後方不同廠牌的設備可以同時正確顯示。在群組編輯框的 **Byte order** 欄位選擇；滑鼠停留在欄位旁的資訊圖示上會顯示對照表。群組清單與群組標題都會標示該群組的位元組順序。

![位元組順序對照表](./images/client-endian-table.png)

| 代號 | 名稱 | `littleEndian`（Word Swap） | `byteSwap`（Byte Swap） | 32-bit `0x12345678`（Reg 0, Reg 1） | 64-bit `0x0102030405060708`（Reg 0..3） |
| --- | --- | --- | --- | --- | --- |
| **ABCD** | Big-Endian | `false` | `false` | `12 34` \| `56 78` | `01 02` \| `03 04` \| `05 06` \| `07 08` |
| **CDAB** | Little-Endian (Word Swap) | `true` | `false` | `56 78` \| `12 34` | `07 08` \| `05 06` \| `03 04` \| `01 02` |
| **BADC** | Big-Endian Byte Swap | `false` | `true` | `34 12` \| `78 56` | `02 01` \| `04 03` \| `06 05` \| `08 07` |
| **DCBA** | Little-Endian Byte Swap | `true` | `true` | `78 56` \| `34 12` | `08 07` \| `06 05` \| `04 03` \| `02 01` |

- 位元組順序僅套用於 32-bit 與 64-bit 型別（`INT32`、`UINT32`、`FLOAT`、`UNIX`、`INT64`、`UINT64`、`DOUBLE`、`DATETIME`）。
- 16-bit 型別（`INT16`、`UINT16`、`BITMAP`）與 `UTF-8` 在所有位元組順序下解碼結果相同。
- 修改群組的位元組順序、位址或長度後，該群組的數值會清空，直到下一次讀取。

#### 縮放係數（Scale）、線性內插（Linear Interpolation）與原始值

工程值的計算順序為：

1. **原始值解碼**：依 `Data Type` 與群組的位元組順序解出原始數值 $v_{\text{raw}}$。
2. **乘上縮放係數**：$v_{\text{scaled}} = v_{\text{raw}} \times \text{Scale}$（未設定時 $\text{Scale} = 1$）。
3. **套用兩點線性內插**（若有設定 `x1`, `x2`, `y1`, `y2` 且 $x_1 \neq x_2$）：
   $$v_{\text{eng}} = y_1 + \frac{(v_{\text{scaled}} - x_1) \times (y_2 - y_1)}{x_2 - x_1}$$

點擊表格 `Σ` 欄位的按鈕可開啟 **Linear Interpolation** 設定視窗：

![線性內插設定視窗](./images/client-interpolation.png)

- 四個參數 `x1`、`x2`、`y1`、`y2` 皆填寫完畢後，內插公式立即生效；任一欄留空則不套用內插。
- 在 View 選單勾選 **Raw values (ignore scaling)** 可暫時略過所有 `Scale` 與線性內插，在 `Value` 欄直接顯示未縮放的原始解碼值。

---

### 3.5 BITMAP 位元面板與燈號設定

將暫存器的 `Data Type` 設為 `BITMAP` 後，`Value` 欄會顯示展開按鈕（`> show` / `v hide`），`BIN` 欄則顯示 16 個位元的圓點預覽。點擊 `> show` 會在該列下方展開 16 位元（`00`–`15`）明細面板：

![Client BITMAP 位元明細面板](./images/client-bitmap.png)

| 操作項目 | 行為說明 |
| --- | --- |
| **檢視位元狀態** | 圓點亮起代表該位元在套用 `Invert` 後為 Active（預設 bit = `1` 為亮起，綠色）。未填寫註解的位元列會半透明淡化顯示。 |
| **點擊圓點直接寫入位元** | 當暫存器類型為 **Holding Registers**、Client 已連線，且該群組已成功讀取時，輪詢期間也可以直接點擊任一位元圓點，Client 會將該位元反轉（XOR）並以 **FC06** 將更新後的 16-bit word 寫回設備。 |
| **編輯位元註解** | 點擊位元右側文字（預設顯示 `...`），行內輸入位元說明文字，按 `Enter` 或點擊外部儲存，按 `Escape` 取消。 |
| **位元燈號顏色與反相設定** | 點擊位元列右側的齒輪圖示，開啟設定彈出視窗：<br>• **Invert**：開啟後 bit = `0` 時亮燈、bit = `1` 時熄燈。<br>• **Color**：選擇亮燈顏色為綠色（`success`，預設）、橘色（`warning`）或紅色（`error`）。 |

---

### 3.6 依點位對應自動分組（Group from mapping）

點擊群組清單的 **Group from mapping**，ModKit 會依目前類型的點位對應產生讀取群組，並先詢問要如何處理既有群組：

- **Replace**：取代目前類型的所有群組。
- **Add after**：加在既有群組後面。

「點位」在 Input / Holding Registers 是設有 `Data Type` 的位址，在 Coils / Discrete Inputs 是有註解的位址。沒有任何點位時，兩個按鈕都會停用。

- **分組規則**（`addressGrouping.ts`）：
  1. 依位址由小到大排序所有點位，並計算每個點位的結尾位址（`address + width - 1`）。
  2. 加入下一個點位後，若從區塊起點算起的總跨距不超過 **100 個暫存器**（Coils / Discrete Inputs 為 **2000** 個位元），則合併為同一個群組；否則從該點位起建立新的群組。
  3. 舊設定檔中標記 `groupEnd`（舊版表格的 **End** 欄）的點位仍有效：群組在該點位結束。
- 產生的群組使用 View 選單的 **Default byte order**。
- 分組只在按下按鈕時執行一次。之後修改點位對應，不會改變既有群組。
- 只想看有設定型別的列，可在 View 選單勾選 **Mapped points only**。

---

### 3.7 寫入操作（Write Coils / Holding Registers）

Client 已連線時即可寫入，輪詢期間也可以。讀取失敗的群組同樣保留寫入按鈕，可用於只能寫入的暫存器。

- 寫入後，ModKit 會重新讀取同類型中與寫入範圍重疊的群組。
- 寫入結果顯示在群組標題列的最後面。點擊 `×` 可關閉，10 秒後也會自動消失。

#### 寫入 Holding Registers（FC06 / FC16）

點擊列尾的鉛筆按鈕開啟寫入對話框：

![寫入 Holding Register 對話框](./images/client-write-register.png)

- **數值欄位輸入的是表格顯示的工程值。** 位址設定 `Scale = 0.1` 時，要寫入 `12.3` 就輸入 `12.3`，ModKit 會換算成原始值 `123` 並顯示在對話框中。整數型別換算後若不是整數，會四捨五入。
- 下列情況欄位標題為 **Raw value**，輸入的是原始值：View 選單已勾選 **Raw values**，或縮放設定無法反向換算。
- 對話框中選擇的型別與點位對應不同時，不套用縮放，輸入的值會直接送出。
- 對話框會顯示所屬群組、位元組順序，以及實際送出的暫存器十六進位內容（`Sends …`）。編碼使用該列所屬群組的位元組順序。
- `UTF-8` 不能寫入。
- 點擊功能碼按鈕即送出，並關閉對話框：
  - **Write FC6**（Write single register）：僅在 `Data Type` 為 `INT16` 或 `UINT16` 時可用。
  - **Write FC16**（Write multiple registers）：適用於所有可寫入的型別。

#### 寫入 Coils（FC05 / FC15）

| FC05 單一 Coil 寫入 | FC15 多筆 Coils 寫入 |
| :---: | :---: |
| ![寫入單一 Coil (FC5)](./images/client-write-coil.png) | ![寫入多筆 Coils (FC15)](./images/client-write-coil-fc15.png) |

- **單一 Coil（FC5）**：點擊 **Control** 欄的 **ON** 或 **OFF**，在確認框按下 **Write** 後送出。
- **多筆 Coils（FC15）**：點擊群組標題列的 **Write multiple**，或群組清單中的對應圖示。
  - **From** / **To** 設定寫入範圍，必須在該群組內，預設為整個群組。一次最多寫入 **1968** 個；群組更長時，預設為前 1968 個。
  - 點擊方格切換單一 Coil，或使用 **Set all ON**、**Set all OFF**、**Reset**。
  - 群組沒有讀取到的數值時，方格顯示 `?`，範圍內的所有 Coils 都設定後才能送出。

---: | :---: |
| ![寫入單一 Coil (FC5)](./images/client-write-coil.png) | ![寫入多筆 Coils (FC15)](./images/client-write-coil-fc15.png) |

- 對話框以 **5** / **15** 切換功能碼，按鈕上顯示位址號碼的方塊代表各 Coil：實心填滿為 `TRUE`，外框空心為 `FALSE`，點擊切換。設定完成後點擊 **5** / **15** 右側的上傳圖示按鈕（Write coils）送出。
- **5**（FC5）：只顯示並寫入所點的那一個 Coil。
- **15**（FC15）：顯示並寫入從所點位址到讀取視窗（工具列 **Address** + **Length**）結尾的所有 Coils，沒有可設定的長度欄位。一次最多寫入 1968 個；超過時只寫前 1968 個，並顯示 `One request writes 1968 coils, so the last <N> were left alone`。

---

### 3.8 掃描工具（Scan Unit ID's / Scan Registers）

點擊工具列右側的齒輪按鈕 **More options** 可開啟掃描工具：

![Client 齒輪選單](./images/cog-menu.png)

#### Scan Unit ID's（掃描匯流排從站 ID）

點擊 **Scan Unit ID's** 開啟從站掃描對話框：

![Scan Unit ID's 對話框](./images/client-scan-unit-ids.png)

| 欄位 / 按鈕 | 範圍 / 選項 | 預設值 | 說明 |
| --- | --- | --- | --- |
| **Start Unit ID** | `0`–`255` | `0` | 掃描起始 Unit ID。 |
| **Count** | `1`–`256`（超過 `255` 的部分不掃描） | `10` | 掃描的 Unit ID 數量。 |
| **Address** | `0`–`65535` | `0` | 對每個 Unit ID 試讀的起始位址，依位址基底顯示。 |
| **Length** | 僅勾選 Coils / Discrete Inputs 時上限為 `2000`；包含 Input / Holding Registers 時上限為 `125` | `2` | 每次試讀的長度。 |
| **Timeout (ms)** | `100`–`10000` ms | `500` | 單次請求逾時毫秒數。 |
| **Register Types** | 四種暫存器類型（至少勾選一項） | `Holding Registers` | 對每個 Unit ID 依序測試勾選的暫存器類型。 |
| **Start Scanning / Stop Scanning** | — | — | 開始或中途停止掃描。 |

掃描結果表格針對每個已測試的 Unit ID 與暫存器類型顯示四種可篩選的狀態標籤：

- **OK**（綠底）：設備正常回傳資料。
- **EXCEPTION**（橘底）表示收到一般例外回覆，例如例外碼 02。請查看 Error 欄的原始訊息。
- **GATEWAY**（藍底）表示閘道回報路徑不可用（10）或目標未回應（11）。單憑這筆結果無法判斷目標站號是否存在。
- **NO REPLY**（紅底）表示未收到有效回覆。請檢查連線與逾時設定。

在 RTU 與 RTU over TCP 下，沒有回應的請求最多佔用兩倍的 `Timeout`，見[讀取與輪詢](#讀取與輪詢)。否則遲到的回應可能讓下一個存在的 Unit ID 被誤判為沒有回應。要縮短掃描時間，請調低 `Timeout`，但仍要高於最慢設備的回應時間。

#### Scan Registers / Scan TRUE Bits（掃描非零暫存器或 TRUE 位元）

點擊齒輪選單的 **Scan Registers**（當類型為 `Coils` 或 `Discrete Inputs` 時按鈕名稱為 **Scan TRUE Bits**）會在工具列上方展開掃描控制列：

![暫存器掃描畫面](./images/client-scanning.png)

| 欄位 / 按鈕 | 範圍 / 預設值 | 說明 |
| --- | --- | --- |
| **Unit ID** | `0`–`255`（同目前 Unit ID） | 掃描目標 Unit ID。 |
| **Address** | `0`–`65535`（預設 `0`） | 掃描起始 PDU 位址。 |
| **Length** | 預設 `10000`（`Address + Length <= 65536`） | 掃描位址總數。 |
| **Chunk Size** | Coils/DI：`1`–`2000`<br>Registers：`1`–`125`（預設 `100`） | 單筆 Modbus 讀取請求涵蓋的位址數。 |
| **Timeout (ms)** | `100`–`10000` ms（預設 `500`） | 單筆請求逾時毫秒數。RTU 與 RTU over TCP 下，逾時的請求最多佔用兩倍時間，見[讀取與輪詢](#讀取與輪詢)。 |
| **隱藏/顯示表格按鈕**（眼睛圖示） | 預設開啟 | 掃描期間是否即時渲染下方表格；關閉可降低大量命中時的畫面更新負載。 |
| **Start Scanning / Stop Scanning** | — | 啟動或停止掃描。掃描進行期間，眼睛圖示左側會即時顯示已發現的非零暫存器或 `TRUE` 位元數量（`Found: N`）。 |

#### 掃描結果

![掃描結果群組](./images/client-scan-group.png)

掃描找到的點會組成一個青色的 **Scan results** 群組，固定在該類型的清單與表格最上方，並顯示掃描範圍、找到的點數與時刻。它不會被 **Read** 或 **Poll** 讀取，表格中也沒有寫入按鈕。

- **To groups**：把找到的位址轉成讀取群組，加在既有群組後面，並移除掃描結果。
- **Clear**：移除掃描結果。
- 每種類型只保留一份掃描結果，重新掃描會取代舊的。

---

### 3.9 通訊紀錄（Transactions）

點擊工具列的 **Show Log**（展開後顯示為 **Hide Log**）可切換顯示通訊紀錄表格：

![Client 通訊紀錄表格](./images/client-transaction-log.png)

- 系統於記憶體中保留最新 **1,000 筆**（`MAX_TRANSACTIONS = 1000`）Modbus 交易紀錄。
- **欄位說明**：

| 欄位標題 | 內容說明 |
| --- | --- |
| **Timestamp** | 交易記錄時間（`yyyy-MM-dd HH:mm:ss.SSS`）。 |
| **ID** | 目標 Unit ID。 |
| **Addr** | 請求起始 PDU 位址。 |
| **Fn** | Modbus Function Code（如 `3`, `4`, `6`, `16`）。 |
| **ms** | 從送出請求至收到回應（或發生逾時）的耗時毫秒數（`durationMs`）。 |
| **Request** | 送出的原始請求封包十六進位字串（含 Unit ID、Function Code、資料與 CRC，不含 TCP MBAP 表頭）。 |
| **responses** | 收到的原始回應封包十六進位字串（多筆時會依序編號列出）。 |
| **Error** | 逾時或 Modbus 例外訊息（正常時顯示 `-`）。 |

- 點擊 **Export** 會匯出為 `transaction_log_<yyyyMMdd_HHmmss>.csv`，包含上表的所有欄位。
- 點擊 **Clear** 清空通訊紀錄。

---

### 3.10 Client 設定檔儲存、載入與清除

表格工具列最右側提供設定名稱與檔案管理按鈕：

| 元件 | 功能說明 |
| --- | --- |
| **Client Configuration Name** 文字框 | 設定目前 Client 組態名稱（最多 32 字元），會一併寫入匯出的 JSON 檔名與內容。 |
| **Save**（磁碟片圖示） | 將目前 Client 名稱、連線設定（`connectionConfig`）、讀取設定（`registerConfig`）、預設位元組順序、四種暫存器類型的讀取群組（`readGroups`）與點位對應表（`registerMapping`）匯出為 `.json` 檔案。 |
| **Open**（資料夾圖示） | 選擇並載入 Client JSON 設定檔（支援 v0 至 v4 格式；v3 檔案的工具列讀取範圍會轉成一個讀取群組，v2 以前的檔案不含讀取範圍，開啟後保留目前的群組）。若 Client 處於連線中且檔案內的連線參數（協定、Host、Port、RTU 參數）與目前不同，系統會拒絕套用那些連線參數並顯示提示。 |
| **Clear**（垃圾桶圖示） | 清空所有點位對應表與組態名稱，保留讀取群組。有內容可清除時，會先彈出 **Clear the register configuration?** 確認對話框。 |

---

## 4. Server 模式（Slave 從站模擬器）

![Server 模式總覽](./images/server-overview.png)

### 4.1 TCP 與 RTU 伺服器設定、多伺服器實例與 Unit ID

#### TCP 與 RTU 模式切換與多台 TCP 伺服器

Server 頂部工具列可切換 **TCP** 與 **RTU** 模式：

- **TCP 模式（支援最多 10 台獨立伺服器）**：
  - 預設包含一台主伺服器（`MAIN_SERVER_UUID`，預設監聽 Port `502`，不可刪除）。
  - 點擊左上角 `+` 按鈕可新增額外的 TCP 伺服器實例，最多同時執行 **10 台**（達到 10 台時 `+` 按鈕隱藏）。
  - 新增伺服器時，系統會從 Port `502` 起尋找第一個未被其他 Server 佔用、且非 MCP 專用埠（`15502`）的可用連接埠自動綁定。
  - 點擊伺服器按鈕（顯示連接埠號，如 `502`、`503`）可切換目前編輯的伺服器；選取非主伺服器時，右側會顯示紅色垃圾桶按鈕可刪除該伺服器並釋放連接埠。
- **RTU 模式**：
  - 切換至 **RTU** 時，系統會停止所有 TCP 監聽器，並以主伺服器（`MAIN_SERVER_UUID`）的暫存器資料透過指定的序列埠提供服務。
  - 工具列顯示 **COM Port**、重新整理按鈕、USB 狀態指示燈（綠色 USB 圖示代表監聽中，點擊可重啟 RTU 伺服器）、**Baud Rate**、**Parity**、**Data** 與 **Stop**。

#### Server 頂部設定欄

| 欄位 / 按鈕 | 範圍 / 選項 | 預設值 | 說明 |
| --- | --- | --- | --- |
| **Open / Save / Clear** | — | — | 載入、匯出或清空目前選取伺服器的設定與所有 Unit ID 暫存器。 |
| **Port**（僅 TCP 模式） | `1`–`65535`（輸入欄可輸入 `0`–`65535`） | `502` | 修改目前 TCP 伺服器的監聽埠（輸入後離開焦點生效）。不可與其他伺服器重複，且不可使用 `15502`。 |
| **Unit ID** | `0`–`255` | `0` | 切換目前檢視與編輯的 Unit ID 點位表。下拉選單中已設定任何點位的 Unit ID 會以主色高亮標示。 |
| **Server Name** | 字串 | 空字串 | 目前伺服器的識別名稱。 |
| **Byte Order** | `ABCD`, `CDAB`, `BADC`, `DCBA` | `ABCD` | 設定該伺服器編碼 32-bit 與 64-bit 暫存器時的位元組順序。切換時會立即重新編碼並同步所有 Unit ID 的暫存器。 |
| **Fault rules** | — | `Fault rules` | 開啟故障注入規則對話框。當該伺服器設有規則時，按鈕轉為橘色並顯示規則數量（如 `Fault rules (2)`）。 |

#### 未設定 Unit ID 與 RTU 廣播（Unit ID 0）行為

- **讀取已託管 Unit ID（Hosted Unit）的未定義位址**：當某個 Unit ID 至少已建立一個點位時，即視為「已託管」。在有效位址範圍（`0`–`65535`）內讀取該 Unit ID 尚未定義的位址，會回傳 `0`（暫存器）或 `false`（位元）。
- **請求未託管的 Unit ID（Un-hosted Unit ID）**：
  - **TCP 模式**：回傳 Modbus 例外碼 **11**（`Gateway Target Device Failed to Respond`）。
  - **RTU 模式**：保持靜默不回應（`no_response`），避免在共用 RS-485 匯流排上與其他實體從站發生封包碰撞。
- **RTU 廣播位址（Unit ID `0`）**：
  - 在 **RTU 模式**下，Unit ID `0` 為 Modbus 廣播位址：主站對 Unit ID `0` 發送寫入請求時，Server 會將數值寫入該伺服器上**所有已託管的 Unit ID**，且依規範不回傳任何封包；對 Unit ID `0` 發送讀取請求則不回應。
  - 在 **TCP 模式**下，Unit ID `0` 視為一般可讀寫的獨立 Unit ID（常見於直連 TCP 設備）。

---

### 4.2 布林點位管理（Coils 與 Discrete Inputs）

畫面左側兩個面板分別為 **Coils** 與 **Discrete Inputs**（面板標題括號內顯示目前已建立的點位數量，點擊標題可摺疊或展開面板）：

![Server Coils 面板](./images/server-coils.png)

1. **新增點位**：在清單底部的輸入框輸入位址（`0`–`65535`）並按 `Enter` 或點擊 `+`。若輸入的位址已存在，會自動跳至下一個空閒位址並遞增預填值。
2. **切換 ON / OFF**：點擊位址左側的圓點即可在 `true`（綠燈發光）與 `false`（灰色）之間切換。
3. **編輯註解**：點擊位址右側的註解文字（未設定時顯示 `...`）可直接行內輸入註解，按 `Enter` 儲存。
4. **刪除單一點位或全部點位**：滑鼠移至該列右側點擊垃圾桶圖示刪除單一點位；點擊面板標題列左側的垃圾桶圖示清空該 Unit ID 下所有 Coils 或 Discrete Inputs。

---

### 4.3 數值暫存器管理（Input Registers 與 Holding Registers）

畫面右側兩個面板分別為 **Input Registers** 與 **Holding Registers**。點擊面板標題列右側的 `+` 按鈕開啟 **Add Input Register** / **Add Holding Register** 對話框；點擊既有暫存器列右側的鉛筆按鈕則開啟 **Edit** 對話框。

#### 固定值（Fixed）、隨機產生器（Generator）與遞增/遞減（Ramp）

| 固定值模式（Fixed） | 產生器模式（Generator） | 遞增/遞減模式（Ramp） |
| :---: | :---: | :---: |
| ![新增固定值暫存器](./images/add-register-uint16-fixed.png) | ![新增產生器暫存器](./images/add-register-float-generator.png) | ![新增 Ramp 暫存器](./images/add-register-uint16-ramp.png) |

| 欄位 / 按鈕 | 顯示條件與範圍 | 說明 |
| --- | --- | --- |
| **Fixed / Generator / Ramp** | 除 `UTF-8` 與 `BITMAP` 外皆顯示；`UNIX` 與 `DATETIME` 不顯示 **Ramp** | 選擇固定數值、隨機更新，或依固定步進遞增/遞減。`UTF-8` 與 `BITMAP` 強制為 `Fixed`。在 **Ramp** 下把型別換成 `UNIX` 或 `DATETIME`，會退回 **Generator**。 |
| **Address** | `0`–`65535` | 起始 PDU 位址。若與既有暫存器重疊會標紅並顯示 `In use`；若起始位址加上型別寬度超出 `65535` 則顯示 `Data type does not fit at this address`。 |
| **Data Type** | 12 種資料型別 | 選擇暫存器編碼型別。 |
| **Value** | 數值型別 + `Fixed` | 輸入符合該型別範圍的固定數值。 |
| **Min Value / Max Value** | 數值型別 + `Generator` 或 `Ramp` | `Generator`：隨機數值的下限與上限（含小數，針對整數型別會取整）。`Ramp`：數值的界限，Min 不可大於 Max。兩種模式共用這兩格，切換時保留已輸入的值。 |
| **Start** | 數值型別 + `Ramp`（預設 `0`） | Ramp 的初始值，須介於 Min 與 Max 之間。新增或編輯後，暫存器從這個值開始。 |
| **Step** | 數值型別 + `Ramp`（預設 `1`） | 每個間隔加上的步進。正數遞增，負數遞減，不可為 `0`。整數型別只接受整數。 |
| **Restart** | 數值型別 + `Ramp`（預設勾選） | 下一個值越過 Min 或 Max 時：勾選則回到 Start 重新開始；不勾選則停在最後一個界內的值，不再更新。 |
| **Interval (s)** | `Generator` 或 `Ramp` 模式（`1`–`3600` 秒） | 每隔幾秒更新一次數值。 |
| **String Value / Registers** | `UTF-8` 型別（長度 `1`–`124`，預設 `10`） | 輸入字串內容與佔用的暫存器數量（每暫存器 2 bytes，下方即時顯示 `<目前已用> / <上限> bytes`）。 |
| **Date & Time / UTC** | `UNIX` 或 `DATETIME` + `Fixed` | 選擇固定時間；點擊 **UTC** 按鈕切換以本機時區或 UTC 顯示選擇器（底層暫存器永遠以 UTC 編碼）。 |
| **Comment** | 任意文字 | 暫存器註解。 |
| **Add & Close / Add & Next** | 新增模式 | **Add & Close** 新增後關閉視窗；**Add & Next** 新增後保留型別設定並自動跳至下一個可用位址。編輯模式下顯示 **Submit Change** 與 **Remove**（當表單未修改時可點擊刪除該暫存器）。 |

#### 字串（UTF-8）與時間（UNIX / DATETIME）設定畫面

| UTF-8 字串暫存器 | UNIX 固定時間（含 UTC 切換） |
| :---: | :---: |
| ![新增 UTF-8 暫存器](./images/add-register-utf8-fixed.png) | ![新增 UNIX 固定時間](./images/add-register-unix-fixed.png) |

| UNIX 系統時間產生器 | DATETIME 系統時間產生器 |
| :---: | :---: |
| ![UNIX 產生器](./images/add-register-unix-generator.png) | ![DATETIME 產生器](./images/add-register-datetime-generator.png) |

> **時間產生器行為**：當 `UNIX` 或 `DATETIME` 選擇 **Generator** 模式時，不需設定 Min/Max；Server 會依 **Interval (s)** 秒數定期讀取本機系統時鐘（`Date.now()`）並寫入暫存器。

#### Server 端 BITMAP 展開編輯

對於 `Data Type` 為 `BITMAP` 的暫存器，點擊該列位址旁的展開箭頭即可在 Server 面板內展開 `00`–`15` 共 16 個位元：

![Server BITMAP 展開面板](./images/server-bitmap.png)

- 點擊任一位元圓點可即時翻轉該 bit 並更新暫存器數值。
- 點擊位元旁的 `...` 可行內編輯該 bit 的文字註解，儲存設定檔時會一併寫入該暫存器的 `bitMap` 欄位。

---

### 4.4 故障注入規則（Fault Rules）

點擊 Server 頂部工具列的 **Fault rules** 按鈕可開啟故障注入規則管理對話框，模擬現場設備離線、忙碌、拒絕寫入或回應緩慢等異常情境：

![Server Fault rules 對話框](./images/server-fault-rules.png)

#### 規則匹配邏輯與優先順序

- 每台伺服器最多可設定 **32 條**（`MAX_FAULT_RULES = 32`）故障規則，依清單順序（`1`, `2`, `3`…）由上而下比對。
- 當請求進入時，**第一條所有條件皆符合**的規則即決定該請求的行為；後續規則不會再看到該請求。
- 若第一條符合的規則設有 **Every Nth match**（例如每 3 次觸發 1 次），則未觸發的那幾次請求會**正常回應**，且不會往下交給後面的規則。

#### 規則欄位說明

| 類別 | 欄位名稱 | 範圍 / 選項 | 說明 |
| --- | --- | --- | --- |
| **匹配條件** | **Unit ID** | `0`–`255`（留空代表任意 Unit ID） | 限制僅比對特定 Unit ID。 |
| **匹配條件** | **Register type** | `Any`, `coils`, `discrete_inputs`, `input_registers`, `holding_registers` | 限制比對特定暫存器類型。 |
| **匹配條件** | **Direction** | `Any`, `Read`, `Write` | 限制比對讀取或寫入請求。 |
| **匹配條件** | **Address from / Address to** | `0`–`65535`（兩端皆包含；留空代表任意位址） | 只要請求涵蓋的位址範圍與 `[from, to]` 有任何交集即視為符合。兩欄須同時填寫或同時留空，且 `from <= to`。 |
| **故障動作** | **Exception** | 例外碼 `1`–`255`（預設 `6` Server Device Busy） | 回傳指定的 Modbus 例外碼；若是寫入請求，**不會**寫入任何數值。 |
| **故障動作** | **No response** | — | 完全不回傳封包（讓主站逾時）；若是寫入請求，**不會**寫入任何數值。 |
| **故障動作** | **Delay** | `1`–`30000` ms（預設 `500` ms） | 請求到達當下照常讀寫暫存器，但將回應封包延遲指定毫秒數後才送出。清除或修改規則不會取消已在等待送出的延遲回應（停止或刪除伺服器才會取消）。 |
| **觸發控制** | **Every Nth match** | 正整數（`>= 1`，留空代表每次符合皆觸發） | 每符合 N 次才觸發 1 次故障動作。 |
| **觸發控制** | **For seconds** | 大於 `0`、最多 `86400` 秒，可輸入小數（如 `0.5`；留空代表持續有效直到手動移除） | 規則儲存後經過指定秒數即自動從清單移除。清單列會顯示剩餘秒數（`<N> s left`）。 |

#### 清單操作與生命週期

- 每條規則列顯示 `triggered <觸發次數> / matched <符合次數>`；點擊對話框底部的 **Refresh** 可更新最新計數與剩餘秒數。
- 可透過每列右側的上下箭頭（`Move up` / `Move down`）、鉛筆（`Edit`）與垃圾桶（`Delete`）調整順序、修改或刪除規則，或點擊 **Clear all** 清空全部規則。
- **TCP 與 RTU 的差異**：在 RTU 模式下，針對未託管（Un-hosted）Unit ID 的請求會直接靜默忽略，不會進入故障規則比對；RTU 廣播（Unit ID `0`）永遠不回傳封包，但若命中 `Exception` 或 `No response` 規則會阻止該筆廣播寫入。
- **生命週期**：故障規則僅存於主行程記憶體中，不會寫入設定檔或 `localStorage`；重啟程式、刪除伺服器或載入 Server 設定檔 / 專案檔時皆會自動清除該伺服器的故障規則。

---

### 4.5 Server 請求紀錄與擷取限制

每台 Server 在主行程記憶體中會記錄最新 **1,000 筆**（`SERVER_REQUEST_LOG_LIMIT = 1000`）收到的主站請求，可透過 MCP 工具 `server_get_requests` 查詢（UI 畫面不直接顯示此清單）。

#### 每筆請求紀錄欄位

- `timestamp`：收到請求的毫秒時間戳記（Epoch ms）。
- `uuid`：伺服器 UUID。
- `unitId`：請求封包攜帶的 Unit ID（RTU 模式下包含廣播位址 `0`）。
- `direction`：`'read'` 或 `'write'`。
- `registerType`：`coils`、`discrete_inputs`、`input_registers` 或 `holding_registers`。
- `address` 與 `count`：起始 PDU 位址與數量。
- `outcome`：`'ok'`、`'exception'`（附帶 `exceptionCode`）或 `'no_response'`。
- `values`：寫入請求攜帶的數值或布林陣列（讀取請求無此欄位）。
- `fault`：若該請求是由故障規則決定，記錄 `{ rule: <規則索引(0-based)>, delayMs?: <毫秒> }`。

#### 請求紀錄看不到的封包（擷取限制）

由於請求紀錄與故障規則皆運作於 `modbus-serial` 的 `IServiceVector` 層，**由 `modbus-serial` 底層協定解析器直接攔截並回覆的封包不會進入 Vector，因此不會出現在請求紀錄中，也不會觸發故障規則**：

1. **數量為 0 的請求**：Function Code `1`、`2`、`3`、`4`、`15` 請求數量為 `0` 時，`modbus-serial` 直接攔截（注意：FC16 數量為 `0` 時 `modbus-serial` 送出例外碼 2 後仍會呼叫 `setRegisterArray([])`，因此 FC16 數量 0 會被記錄為 `exception` 2）。
2. **超出協定單筆數量上限的讀取請求**：FC1 / FC2 數量大於 `2040`，或 FC3 / FC4 數量大於 `127` 時，因回應的位元組長度欄位無法容納，`modbus-serial` 直接回傳例外碼 4（不會進入 Vector 也不留紀錄）。
3. **未實作的 Function Code**：例如 FC7、FC43 等 Vector 未註冊存取器的功能碼，`modbus-serial` 直接回傳例外碼 1。
4. **長度不合法的封包**：位元組長度與表頭或數量不符的異常封包（不回應且不記錄）。
5. **RTU CRC 錯誤的特殊行為**：`modbus-serial` 的 RTU Server 處理器在收到封包時會重新計算並覆寫緩衝區末端的 CRC，而未拒絕壞 CRC 的封包；因此 CRC 錯誤的 RTU 封包若長度與功能碼合法，仍會進入 Vector 被記錄及套用故障規則。

---

### 4.6 Server 設定檔儲存、載入與清除

Server 頂部工具列左側提供三個檔案管理按鈕：

| 按鈕 | 功能說明 |
| --- | --- |
| **Open**（資料夾圖示） | 載入 Server JSON 設定檔（支援 v0–v4 自動遷移）並取代目前選取伺服器的設定，同時清除該伺服器的故障規則。 |
| **Save**（磁碟片圖示） | 將目前選取伺服器的名稱、連接埠、位元組順序與所有 Unit ID（`0`–`255`）的暫存器匯出為 `.json` 檔案（格式版本 v4）。 |
| **Clear**（垃圾桶圖示） | 清空目前選取伺服器的所有 Unit ID 點位與故障規則，並將 Unit ID 切回 `0`。 |

---

## 5. 齒輪選單與系統設定（Settings）

### Client 齒輪選單（More options）

在 Client 畫面點擊工具列右側齒輪按鈕（More options）開啟選單，項目由上而下為：

| 選單項目 | 顯示 / 啟用條件 | 功能說明 |
| --- | --- | --- |
| **RTU over TCP** | 未連線且協定非純 RTU | 切換 `ModbusTcp` 與 `ModbusRtuOverTcp` 協定。 |
| **Warn after no reply for (s)** | 協定非純 RTU | 連線狀態指示在多少秒沒有回應後轉為橘色，見[第 3.1 節](#31-連線設定tcprturtu-over-tcp)。 |
| **Scan Unit ID's** | 已連線且未在輪詢/掃描 | 開啟 Unit ID 掃描對話框。 |
| **Scan Registers** / **Scan TRUE Bits** | 已連線且未在輪詢/掃描 | 展開非零暫存器或 `TRUE` 位元掃描工具列。 |

清除欄位篩選的 **Clear filters** 按鈕位於表格工具列；表格顯示設定都在 **View** 選單，見[第 3.3 節](#33-暫存器表格與-view-選單)。

### 首頁系統設定（Settings — MCP server）

從首頁右上角點擊齒輪按鈕 **Settings** 進入系統設定畫面：

![Settings — MCP server 設定畫面](./images/settings-mcp.png)

| 設定項目 / 元件 | 預設值 | 功能說明 |
| --- | --- | --- |
| **Enable MCP** | 關閉（`false`） | 啟用或停用內建的 MCP HTTP 伺服器（`127.0.0.1:15502`）。設定立即寫入 `<userData>/mcp.json`，下次啟動時自動依此狀態決定是否監聽。 |
| **Allow writes to devices** | 關閉（`false`） | 控制是否允許 MCP 的 `client_write` 工具向真實連線設備發送寫入指令（FC5/FC6/FC15/FC16）。關閉時呼叫 `client_write` 會回傳權限拒絕錯誤。修改本機 Server 模擬器數值不受此開關限制。 |
| **Status** | `Stopped` | 顯示目前 MCP 伺服器狀態：`Stopped`、`Running` 或 `Error: <原因>`（例如連接埠 `15502` 被其他程式佔用）。 |
| **URL** | `http://127.0.0.1:15502/mcp` | Streamable HTTP 端點位址，右側提供複製按鈕。 |
| **Bearer token** 與 **Regenerate token** | 初次啟動隨機產生 43 字元 base64url 字串 | HTTP `Authorization: Bearer <token>` 驗證金鑰。點擊 **Regenerate token** 會立即產生新金鑰並使舊金鑰失效。 |
| **Claude Code（HTTP 指令）** | — | 顯示包含目前 Token 的 `claude mcp add --transport http modkit ...` 完整指令，可一鍵複製。 |
| **Claude Code over stdio** / **Any client that starts a stdio server** | — | 顯示透過 `out/main/mcpStdio.js` 轉接至本機 HTTP 端點的 `claude mcp add` 指令與通用執行指令。 |

---

## 6. JSON 設定檔、專案檔與 MCP 整合

### 6.1 JSON 設定檔與專案檔結構

ModKit 的設定檔與專案檔皆為 UTF-8 JSON 格式（通訊紀錄的匯出檔為 CSV，見第 3.9 節），且載入時皆經過 Zod Schema 驗證與舊版自動遷移（同時支援透過 MCP Resource `modkit://schema/*` 取得 Draft-07 JSON Schema）。

| 檔案類型 | 最新 `version` | 關鍵頂層欄位 | 版本相容與遷移行為 |
| --- | --- | --- | --- |
| **Client 設定檔** | `4` | `version`, `modkitVersion`, `name`, `littleEndian`, `byteSwap`, `connectionConfig`, `registerConfig`（讀取設定，不含位元組順序）, `readGroups`, `registerMapping` | 自動相容無 `version`（v0）及 `version: 1`–`3` 舊檔，v3 的讀取範圍會轉成一個讀取群組；若檔案由更新版本的 ModKit 儲存（`version > 4`），仍會提取相容欄位並提示通知。 |
| **Server 設定檔** | `4` | `version`, `modkitVersion`, `name`, `port`, `littleEndian`, `byteSwap`, `serverRegistersPerUnit`（依 Unit ID `'0'`–`'255'` 分層，只含有設定的 Unit ID） | 自動相容 v0–v3 舊檔（例如將舊版布林陣列轉為 `{ value, comment }` 對應結構、補齊 `byteSwap` 與 `port`）。 |
| **Project 專案檔** (`modkit_project.json`) | `1` | `kind: "project"`, `version: 1`, `modkitVersion`, `client`, `servers`（陣列，1–10 台）, `selectedServer`, `serverMode`, `serialConfig` | 載入時第 1 台 Server 放入主伺服器，其餘依序建立新 Server；若某連接埠無法綁定會於結果中回報並繼續載入其餘設定。 |

**Modbux 的檔案**：ModKit 無法開啟 Modbux 2.0.0 以上版本儲存的設定檔，也無法開啟 Modbux 的專案檔。這些檔案沒有 `modkitVersion` 欄位，載入時會被拒絕，錯誤訊息會指出 `modkitVersion`，畫面上的設定維持不變。

---

### 6.2 MCP 伺服器連線設定（Streamable HTTP 與 stdio）

1. 開啟 ModKit，於首頁點擊右上角 **Settings**，開啟 **Enable MCP**（確認 **Status** 顯示 `Running`）。
2. **方式 A — Streamable HTTP（直接連線）**：
   複製畫面上的 Claude Code HTTP 指令並在終端機執行：
   ```bash
   claude mcp add --transport http modkit http://127.0.0.1:15502/mcp --header "Authorization: Bearer <token>"
   ```
3. **方式 B — Stdio 轉接程式（適用於僅支援啟動子行程的 MCP Client）**：
   `out/main/mcpStdio.js` 會自動讀取與 ModKit 相同的 `<userData>/mcp.json` 設定檔並將 JSON-RPC 訊息轉發至 `http://127.0.0.1:15502/mcp`。可複製 Settings 畫面底部的 Stdio 指令，或在 MCP Client 設定中填入該執行檔與參數。

> **注意**：所有仰賴前端 Store 運作的 MCP 工具皆需保持 ModKit 主視窗開啟；而操作 Server 與專案的工具（`server_list`、`server_create`、`server_delete`、`server_apply_point_table`、`server_set_values`、`server_get_values`、`server_export_config`、`server_import_config`、`project_export`、`project_import`）在 Server 視窗處於獨立並排模式（Split Mode）時會拒絕執行，請先關閉獨立 Server 視窗回到單一主視窗。`server_get_requests` 與 `server_*_faults` / `server_drop_connections` 則直接讀寫主行程記憶體，不受並排視窗影響。

---

### 6.3 MCP Tools、Resources 與 Prompts 一覽

#### MCP Tools（共 33 項）

| 分類 | 工具名稱 | 主要參數 | 功能說明 |
| --- | --- | --- | --- |
| **Client 連線與狀態** | `client_get_config` | 無 | 取得目前 Client 連線設定、讀取設定、讀取群組、點位對應表與連線狀態（`connectState`）。 |
| **Client 連線與狀態** | `client_set_connection` | `protocol`, `unitId`, `tcp`, `rtu`（皆選填） | 修改 Client 連線設定（記錄為 1 步 Undo）。連線中僅允許修改 `unitId`。 |
| **Client 連線與狀態** | `client_connect` | 無 | 依目前設定建立連線，並等待連線完成或回報失敗原因。 |
| **Client 連線與狀態** | `client_disconnect` | 無 | 中斷目前連線或取消正在進行中的連線嘗試。 |
| **Client 讀取群組** | `client_list_read_groups` | 無 | 列出四種類型的讀取群組與各群組最後一次讀取的狀態。 |
| **Client 讀取群組** | `client_add_read_group` | `registerType`, `address`, `length`, `name`, `byteOrder`, `notation`（後三項選填） | 新增一個讀取群組。 |
| **Client 讀取群組** | `client_update_read_group` | `id`, `name`, `address`, `length`, `byteOrder`, `hidden`（除 `id` 外皆選填） | 修改一個讀取群組。 |
| **Client 讀取群組** | `client_remove_read_group` | `id` | 刪除一個讀取群組。 |
| **Client 讀寫與輪詢** | `client_read_points` | `registerType`（選填） | 執行單次讀取並回傳一個類型的群組，每個群組含狀態與各位址的原始 word/hex（或 bit）及工程值（`value`），另列出尚未讀取到的已設定位址（`unread`）。 |
| **Client 讀寫與輪詢** | `client_start_polling` | 無 | 啟動 Client 連續輪詢（輪詢期間 `client_read_points` 會拒絕執行，須先停止輪詢）。 |
| **Client 讀寫與輪詢** | `client_stop_polling` | 無 | 停止 Client 連續輪詢，並等待最後一筆進行中的讀取完成後才回傳結果。 |
| **Client 讀寫與輪詢** | `client_write` | `address`, `notation`, `registerType`, `coils` 或 `value`+`dataType` 或 `words`, `single` | 寫入 Coils 或 Holding Registers 並自動回讀（須在 Settings 開啟 **Allow writes to devices**）。 |
| **Client 點位表與除錯** | `client_apply_point_table` | `points` (1–10000), `notation` (`pdu0`/`one_based`/`modicon`), `byteOrder`, `unitId`, `dryRun` | 將規格書點位表轉換並套用至 Client 點位對應表，並把有點位的類型的讀取群組換成涵蓋這些點位的群組（支援 `dryRun: true` 試跑驗證）。 |
| **Client 點位表與除錯** | `client_get_transactions` | `limit` (1–1000, 預設 50), `sinceTimestamp`, `failedOnly` | 查詢 Client 通訊紀錄（含原始請求/回應 hex、耗時 `durationMs`、逾時旗標與 `exceptionCode`）。 |
| **Client 掃描** | `client_scan_registers` | `registerType`, `startAddress`, `count` (1–10000), `chunkSize` (預設 100), `timeoutMs` (100–5000, 預設 500) | 掃描位址範圍並回傳非零暫存器或 `TRUE` 位元（單次最長執行 120 秒，最多回傳 2000 筆命中列）。 |
| **Client 掃描** | `client_scan_unit_ids` | `startUnitId`, `endUnitId`, `registerTypes`, `address`, `length`, `timeoutMs` | 掃描 Unit ID 範圍（單次請求總數上限 `1000`，最長 120 秒），回傳有資料回應與回傳例外的 Unit ID。 |
| **Client 設定檔** | `client_export_config` | 無 | 匯出目前 Client 設定檔的完整 JSON 字串。 |
| **Client 設定檔** | `client_import_config` | `json` | 匯入 Client 設定檔 JSON 字串（支援舊版遷移，記錄為 1 步 Undo）。 |
| **Server 管理與設定檔** | `server_list` | 無 | 列出所有 Server 的 `uuid`、`name`、`port`、`unitId`、`main` 旗標與目前選取的 `selectedUuid`。 |
| **Server 管理與設定檔** | `server_create` | `name`, `port`（選填） | 新增一台 Modbus TCP Server（記錄為 1 步 Undo）。 |
| **Server 管理與設定檔** | `server_delete` | `uuid` | 刪除指定的非主伺服器（記錄為 1 步 Undo）。 |
| **Server 管理與設定檔** | `server_export_config` | `uuid` | 匯出指定 Server 的設定檔 JSON 字串。 |
| **Server 管理與設定檔** | `server_import_config` | `uuid`, `json` | 將 Server 設定檔 JSON 字串匯入指定 Server（記錄為 1 步 Undo）。 |
| **Server 點位與數值** | `server_apply_point_table` | `uuid` 或 `port`, `unitId`, `points`, `notation`, `byteOrder`, `dryRun` | 將點位表（含固定工程值或產生器範圍）反向換算為原始值後，套用設定至指定 Server（支援 `dryRun: true`）。 |
| **Server 點位與數值** | `server_get_values` | `uuid` 或 `port`, `unitId`（選填） | 讀取指定 Server 各 Unit ID 目前持有的所有點位、原始 words、解碼值與產生器參數。 |
| **Server 點位與數值** | `server_set_values` | `uuid` 或 `port`, `unitId`, `notation`, `values`, `dryRun` | 將工程值寫入 Server 既有的固定值點位（由產生器驅動的點位會拒絕寫入）。 |
| **Server 請求與故障注入** | `server_get_requests` | `uuid`（預設主伺服器）, `limit` (1–1000, 預設 50), `sinceTimestamp`, `failedOnly` | 查詢主站對該 Server 發送的請求紀錄。 |
| **Server 請求與故障注入** | `server_set_faults` | `uuid`（預設主伺服器）, `rules` (0–32 條) | 取代指定 Server 的故障注入規則清單。 |
| **Server 請求與故障注入** | `server_get_faults` | `uuid`（預設主伺服器） | 讀取指定 Server 目前的故障規則、符合次數（`matched`）、觸發次數（`triggered`）與到期時間（`expiresAt`）。 |
| **Server 請求與故障注入** | `server_clear_faults` | `uuid`（預設主伺服器） | 清除指定 Server 的所有故障規則。 |
| **Server 請求與故障注入** | `server_drop_connections` | `uuid`（預設主伺服器） | 立即中斷所有連入該 TCP Server 的主站連線（Server 持續監聽，供測試主站斷線重連）。 |
| **Project 專案檔** | `project_export` | 無 | 匯出包含 Client 與所有 Server 的完整專案檔 JSON 字串。 |
| **Project 專案檔** | `project_import` | `json` | 匯入完整專案檔 JSON 字串，取代目前 Client 與所有 Server。 |

> 註：上表包含 `client`（10 項）、`readGroups`（4 項）、`configFiles`（2 項）、`servers`（5 項）、`project`（2 項）、`scan`（2 項）、`serverPoints`（3 項）、`serverRequests`（1 項）、`serverFaults`（4 項），共計 **33 項**已註冊 MCP 工具。

#### MCP Resources（共 7 項）

| Resource URI | MIME Type | 內容說明 |
| --- | --- | --- |
| `modkit://encoding` | `text/markdown` | ModKit 位址表示法（0-based、1-based、Modicon）、資料型別寬度、四種位元組順序（`ABCD`/`CDAB`/`BADC`/`DCBA`）與縮放內插規則說明。 |
| `modkit://client/config` | `application/json` | 目前 Client 的即時設定（同 `client_get_config`）。 |
| `modkit://server/list` | `application/json` | 目前所有 Server 清單（同 `server_list`）。 |
| `modkit://server/{uuid}/config` | `application/json` | 指定 `uuid` 之 Server 的完整設定檔 JSON（Resource Template）。 |
| `modkit://schema/client-config` | `application/schema+json` | Client 設定檔（v4）的 JSON Schema (draft-07)。 |
| `modkit://schema/server-config` | `application/schema+json` | Server 設定檔（v4）的 JSON Schema (draft-07)。 |
| `modkit://schema/project` | `application/schema+json` | Project 專案檔（v1）的 JSON Schema (draft-07)。 |

#### MCP Prompts（共 4 組）

| Prompt 名稱 | 參數 | 工作流程說明 |
| --- | --- | --- |
| `point_table_to_client` | `pointTable` | 將貼入的點位表文字透過 `dryRun` 驗證後載入 Client、連線讀取，並檢查多暫存器數值合理性以自動確認位元組順序與縮放係數。 |
| `point_table_to_simulator` | `pointTable` | 依點位表建立新的 ModKit TCP Server 模擬器，自動設定固定值與合理的動態產生器範圍。 |
| `closed_loop_test` | `pointTable` | 建立 Server 模擬器並將 Client 指向該 Server，執行閉迴路讀取比對所有點位。 |
| `simulate_device_fault` | `situation` | 根據描述的異常情境（離線、忙碌、延遲、斷線、數值凍結或溢位）設定 `server_set_faults` 或 `server_set_values`，並透過 `server_get_requests` 驗證故障是否觸發。 |

---

## 7. 狀態保存與復原（Persistence & Undo/Redo）

### 自動保存項目

ModKit 關閉重開後會自動保留以下設定：

| 儲存位置 | Key / 檔名 | 儲存內容 |
| --- | --- | --- |
| `localStorage` | `client.zustand`（v5） | Client 名稱（`name`）、連線設定（`connectionConfig`）、讀取設定（`registerConfig`）、四種暫存器類型的讀取群組（`readGroups`）與點位對應表（`registerMapping`）。 |
| `localStorage` | `layout.zustand` | 群組清單是否收合、連線狀態指示的秒數、各類型顯示的欄位與 **Mapped points only**。 |
| `localStorage` | `server.zustand`（v5） | 目前選取的伺服器（`selectedUuid`）、所有伺服器的連接埠/名稱/Unit ID/位元組順序/暫存器（`servers`）、伺服器模式（`serverMode`）與 RTU 序列埠設定（`serialConfig`）。 |
| `localStorage` | `privilegedPortPromptDismissed` | Linux 特權連接埠 502 提示對話框的「不再詢問」勾選狀態。 |
| `<userData>/mcp.json` | `mcp.json`（v1，權限 `0600`） | MCP 伺服器的 `enabled`、`allowWrites` 與 `token`。 |

> **損毀自動修復與備份**：若 `localStorage` 中的設定因結構損毀或版本不相容而無法通過局部欄位驗證，ModKit 只會將損毀的欄位重設為預設值並保留其餘有效欄位，同時將原始內容備份於 `client.zustand.corrupt` 或 `server.zustand.corrupt`，並於畫面顯示提示訊息。

### 不會保存的執行期狀態

以下狀態僅存在於當次執行期間，關閉或重啟程式後會重設：

- Client 的連線狀態（啟動時永遠為 `disconnected`）、輪詢與掃描狀態、**Raw values** 顯示切換、讀取群組的狀態、已讀取的暫存器數值、掃描結果與通訊紀錄（Transactions）。
- Server 的請求紀錄（Request Log）、故障注入規則（Fault Rules）與面板摺疊狀態。
- Linux 序列埠群組提示對話框的本次略過狀態（與更新提示列的 `sessionStorage` 鍵值 `updateBannerDismissed` 皆僅於當次執行期間有效）。
- 復原與重做歷史堆疊（Undo / Redo Stack）。

### 復原與重做（Undo / Redo）

在 **Client** 與 **Server** 畫面下可使用鍵盤快捷鍵進行最多 **100 步**（`UNDO_LIMIT = 100`）的復原與重做：

- **復原（Undo）**：macOS 按 `Cmd + Z`，Windows / Linux 按 `Ctrl + Z`。
- **重做（Redo）**：macOS 按 `Cmd + Shift + Z` 或 `Cmd + Y`，Windows / Linux 按 `Ctrl + Shift + Z` 或 `Ctrl + Y`。
- **獨立堆疊與觸發條件**：
  - Client 與 Server 各自擁有獨立的 100 步堆疊，依目前畫面決定觸發哪一個堆疊。
  - 當焦點位於文字輸入框（`<input>`、`<textarea>`）或有任何對話框（Modal / Dialog）開啟時，快捷鍵會交還給輸入框本身的原生文字復原功能，不會觸發全域設定復原。
  - 連續修改同一個欄位（例如連續打字修改 Host、Scale 或 Server Name）會自動合併為單一步驟。
  - 在 Client 已連線時，若復原步驟涉及修改連線參數（如 Host、Port、協定），系統會拒絕該步復原並顯示提示，請先點擊 **Disconnect** 再執行復原。
  - 對 Server 執行復原操作時，未變動的暫存器會保留目前由主站或產生器寫入的最新即時數值。

---

## 8. 疑難排解（Troubleshooting）

### 8.1 Linux 無法綁定連接埠 502（Port 502 needs a system setting）

- **原因**：Linux 核心預設將 `1024` 以下的連接埠保留給 `root`（`net.ipv4.ip_unprivileged_port_start = 1024`）。當 ModKit 無法綁定 `502` 時，Server 會自動改綁定至可用的非特權連接埠（例如 `1024`），並彈出 **Port 502 needs a system setting** 對話框。
- **解決方式**：
  1. 在對話框中選擇 **Permanently**（寫入 `/etc/sysctl.d/50-unprivileged-ports.conf` 並執行 `sysctl --system`）或 **Until reboot**（僅執行 `sysctl net.ipv4.ip_unprivileged_port_start=502`）。
  2. 點擊 **Run command** 並透過 `pkexec` 輸入系統密碼授權，授權完成後 Server 會自動切回連接埠 `502`。
  3. 若在 Flatpak / Snap 沙盒或無 `pkexec` 環境中執行，請複製對話框顯示的指令至系統終端機手動執行：
     ```bash
     echo 'net.ipv4.ip_unprivileged_port_start=502' | sudo tee /etc/sysctl.d/50-unprivileged-ports.conf && sudo sysctl --system
     ```

### 8.2 Linux 無法開啟 RTU 序列埠（Permission denied on `/dev/ttyUSB*`）

- **原因**：目前登入的 Linux 使用者未加入序列埠設備所屬的系統群組（Ubuntu/Debian 為 `dialout`，Arch Linux 為 `uucp`）。
- **解決方式**：
  1. 切換至 RTU 或開啟序列埠權限不足時，ModKit 會彈出 **Serial ports need the `<group>` group** 對話框。
  2. 點擊 **Run command** 並透過 `pkexec` 授權執行 `usermod -aG <group> <user>`（亦可於終端機手動執行 `sudo usermod -aG dialout "$USER"`）。
  3. 點擊 **Log out now** 或手動**登出桌面工作階段並重新登入**（Linux 群組權限僅在重新登入後才會生效）。

### 8.3 macOS 顯示「"ModKit" 已損毀，無法打開」或遭 Gatekeeper 阻擋

- **原因**：預先建置的 `.dmg` 未包含 Apple Developer ID 簽章與公證，macOS 下載後會附加 `com.apple.quarantine` 延伸屬性。
- **解決方式**：開啟終端機執行：
  ```bash
  xattr -dr com.apple.quarantine /Applications/ModKit.app
  ```

### 8.4 MCP 伺服器顯示 `Error` 或無法連線

- **連接埠衝突（`EADDRINUSE`）**：MCP 伺服器固定綁定 `127.0.0.1:15502`。若 **Status** 顯示 `Error: listen EADDRINUSE: address already in use 127.0.0.1:15502`，請檢查是否有另一個 ModKit 實例或其他程式佔用連接埠 `15502`。
- **HTTP 401 Unauthorized**：確認 MCP Client 帶入的 `Authorization: Bearer <token>` 與 Settings 畫面顯示的 **Bearer token** 完全一致（若曾點擊 **Regenerate token**，需重新執行 `claude mcp add` 等設定步驟以更新 Token）。
- **工具回報 `ModKit's server view is in its own window`**：關閉獨立的 `Server` 視窗，使 ModKit 回到單一主視窗後再呼叫 Server 或 Project 相關 MCP 工具。
