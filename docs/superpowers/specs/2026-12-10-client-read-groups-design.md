# Client 讀取群組

## 為什麼要做

在現場的一台 gateway 上（TCP，unit 1），ModKit client 沒辦法讓使用者看出問題出在連線斷了，還是讀取被設備拒絕。以下是 2026-12-10 逐一讀取 coil 的結果：

| coil 位址 | 回應                  |
| --------- | --------------------- |
| 0 到 4    | 每次都回 exception 11 |
| 5、6      | 值為 0                |
| 7 到 10   | exception 11          |
| 11 到 31  | exception 2           |

所以只要讀 0 到 5，就一定失敗。這時 ModKit 只跳一則紅色 snackbar，連線狀態仍然是 `connected`，表格繼續顯示上一次讀到的值。原因是 `src/main/modules/modbusClient.ts` 的 `_read` 只在 `data.length > 0` 時才會送出資料列。

使用者要在畫面上看到兩件事：TCP 有沒有通，以及自己設定的每一筆讀取是成功、回了哪個 exception，還是 timeout。RTU 沒有連線狀態，只能從每筆讀取的結果判斷：如果全部 timeout，問題在接線或通訊參數；只要有一筆回 exception，就證明 bus 是通的。

## 目標

1. 使用者自己定義讀取群組。一個群組就是一筆 request，內容包含：register 類型、起始位址、長度、名稱。
2. 每個群組顯示各自的狀態：成功、exception（附代碼）、timeout，或尚未讀取。另外也顯示最後一次成功的時間，以及連續失敗了幾次。
3. TCP 連線狀態指示：顯示 socket 有沒有開著，以及距離最後一次收到回應過了多久。
4. 讀取失敗的群組不顯示任何值，絕對不能沿用上一次讀到的值。
5. 使用者可以自己選要顯示哪些表格欄位，而且這個選擇會被記住。
6. 舊的 client config 打開後會轉成群組，送出的 request 跟轉換前一模一樣。

## 不做的事

- RTU 的連線狀態指示。
- 把太長的群組自動拆成好幾筆 request。
- 修改 server 端。

## 反目標

以下任何一種情況，都算失敗：

- 讀取失敗的群組還在顯示數值。
- 某個群組失敗，連帶讓其他群組顯示失敗，或是改變了連線狀態。
- 舊的 config 檔轉換之後，送出的 request 跟以前不同。

## 考慮過的做法

**群組從哪裡來**

| 做法                                                | 取捨                                                                                         | 結果     |
| --------------------------------------------------- | -------------------------------------------------------------------------------------------- | -------- |
| 從點位對應自動切群組，再把這個做法延伸到 coil 和 DI | 改動小，但一段範圍要先設定點位對應，才能被當成群組讀取                                       | 不採用   |
| 使用者自己定義群組                                  | ModKit 要多一個新概念，但這就是 SCADA 輪詢的方式，所以能在 ModKit 重現現場的設定，RTU 也適用 | **採用** |

**群組跟工具列上「類型、位址、長度」的關係**

| 做法                                               | 取捨                                                                 | 結果     |
| -------------------------------------------------- | -------------------------------------------------------------------- | -------- |
| 兩者並存：工具列用來快速試讀，群組另外當成一個模式 | 現有的功能都不用動，但會有兩種讀取方式，使用者得記得目前用的是哪一種 | 不採用   |
| 用群組取代工具列上的範圍設定                       | 要改 config 格式和 e2e 測試，也要寫 migration，但讀取方式只剩一種    | **採用** |

**版面**（mockup 放在 `.superpowers/brainstorm/`）

| 做法                                         | 取捨                                                           | 結果           |
| -------------------------------------------- | -------------------------------------------------------------- | -------------- |
| 在工具列放一排 chip                          | 只占一行，但群組一多就會換行，變得很擠                         | 不採用         |
| 在表格上方放一個可以收合的群組表             | 一眼就能看完所有群組，但會擠壓表格的高度                       | 不採用         |
| 在左邊放群組清單，每個 register 類型各有一份 | 群組再多都放得下。表格會因此變窄，這點靠「可以自己選欄位」解決 | **使用者選定** |

**輪詢範圍**：每一輪都讀四種 register 類型的所有群組。這是使用者選的，理由有兩個：SCADA 就是這樣讀；而且就算錯誤發生在目前沒顯示的類型，也要能看得到。

## 已決定的設計

### 上方工具列

```
[TCP 已連線，0.4 s 前]                                    [Read] [Polling] [View]
[COILS (!) 2 (時鐘) 1] [DISCRETE INPUTS (勾) 2] [INPUT REGISTERS] [HOLDING REGISTERS (時鐘) 1]
```

- 位址和長度欄位從上方工具列移走，改到群組編輯框裡。
- 拿掉 read configuration 開關。點位對應本身保留，照樣決定 data type、縮放和註解。
- protocol 是 `ModbusTcp` 或 `ModbusRtuOverTcp` 時，才顯示連線狀態指示。它有三種狀態：
  - 已連線：綠色，顯示距離最後一次回應過了幾秒。
  - 已連線但沒有回應：超過設定的秒數（預設 10 秒）沒收到任何回應時變成橘色。現場那台 gateway 只要 10 秒沒有收到 request 就會斷線，這個狀態可以在斷線之前提醒使用者。
  - 斷線：紅色，重連時顯示重連次數。

### Type 分頁

- Type 下拉選單改成四個分頁，放在工具列下方。點分頁就切換群組清單和表格要顯示的 Type。
- 每個分頁上標示該 Type 的群組狀態，被隱藏的群組也算進去，因為它們照樣會被讀取：
  - 有 exception 的群組：紅色圖示加群組數。
  - 有 timeout 的群組：橘色圖示加群組數。
  - 兩種失敗同時存在時，兩個都顯示。exception 代表通訊正常但點位有問題，timeout 代表設備或線路沒有回應，合併顯示就分不出是哪一種。
  - 全部群組都成功：綠色勾勾加群組數。
  - 沒有失敗但仍有尚未讀取的群組：中性灰色圓圈加群組數（避免剛開檔還沒讀就誤判為全部成功）。
  - 沒有群組：不標示。

### 群組清單（左側，只列出目前選的類型）

- 左側面板可收合，避免在 Split View 或窄視窗下過度壓縮右側表格寬度。
- 每一列依序顯示：狀態圖示、名稱（register 群組旁附 byte order 標籤）、操作按鈕（顯示或隱藏、編輯、刪除；Coils 群組另有 Write multiple 入口）、範圍、狀態說明。
  - 狀態說明：成功時顯示回應時間和時間戳；失敗時顯示 exception 代碼（紅色）或 timeout（橘色），以及連續失敗次數。
- 點一下可見群組列，表格就捲到該群組的第一個位址；點擊已隱藏群組時，先取消隱藏再捲到該群組。
- 清單下方有操作按鈕：新增群組、隱藏所有失敗的群組（有群組被隱藏時提供「Show all」可一鍵恢復顯示）、依點位自動分組（按下後會先問要取代現有群組，還是加在後面）。
- 被隱藏的群組不會出現在表格裡。
- 當某個 Type 分頁完全沒有群組時，顯示空狀態引導，直接提供新增群組與依點位自動分組按鈕。

### 表格（右側）

- 目前類型的所有可見群組全部展開，依清單順序排列。每個群組上方有一列標題，顯示名稱、範圍和狀態（Coils 群組標題列亦提供 Write multiple 入口）。Exception 失敗的群組標題列為紅色，Timeout 的群組標題列為橘色。
- 讀取失敗或 Timeout 的群組，數值欄位一律留白，但寫入操作欄（Coils 的 `Control`、Holding registers 的 `Write`）仍保留，支援 write-only 暫存器與現場寫入測試。
- 群組可以重疊。同一個位址如果屬於兩個群組，就在兩個群組底下各出現一次，各自顯示該群組讀到的值。
- 表格預設顯示套用 Scaling 後的工程值（切換 `Raw values` 才顯示未縮放原始值）。多暫存器型別（如 float32、uint32）的 `Hex` 欄顯示完整的多 word 內容（依該群組 byte order 排列），避免摺疊列時只看到單一 word 造成誤判。
- 寫入結果顯示在群組標題列的最後面，與讀取狀態分開，並附關閉按鈕（`×`）或於一段時間後淡化清除，避免舊寫入訊息長期殘留。

### View 選單

- 工具列上原本的 `0|1`、「欄位」按鈕，以及齒輪選單裡與表格欄位相關的 `Advanced mode` / `Show 64 bit values`（與 `Raw values`），統一整合進 View 選單，讓所有表格顯示設定集中在一處：
  - **Address base**：位址基準（0-based / 1-based），也就是現在的 `registerConfig.addressBase`，一樣存在 config 檔裡。所有顯示或輸入位址的地方都套用它：群組清單、群組標題、表格、編輯框。表格的位址欄標題寫成 `Address (0-based)` 或 `Address (1-based)`，群組編輯框的起始位址底下也會註明，避免位址差 1 的錯誤。
  - **Default byte order**：新群組的預設 byte order（ABCD / CDAB / BADC / DCBA），只用在 register 群組（Coils / DI 隱藏）。
  - **Columns**：欄位勾選，每個 register 類型分開設定，存在 `useLayoutZustand`，重開 app 也會保留。Register 類型固定顯示 `Address` 和 `Value`，可勾選 `Data type`、`Scaling`、`Interpolation`、`Hex`、`Binary`、`Comment`（Holding registers 另可勾選 `Write` 欄）；Coils / DI 固定顯示 `Address` 和 `Bit`，可勾選 `Comment`（Coils 另可勾選 `Control` 欄）。可寫入的類型都能隱藏寫入欄，方便純監看時避免誤觸。
  - **Decoded columns（Advanced mode）**：僅 register 類型顯示（Coils / DI 隱藏），提供 `Show all 16/32-bit types`（一次顯示 int16 / uint16 / int32 / uint32 / float）與子選項 `Include 64-bit types`（int64 / uint64 / double）。沿用現有 config 的 `advancedMode` / `show64BitValues` 欄位，`ScanRegisters` 開始掃描時仍自動開啟。
  - **Display options**：`Raw values`（僅 register 類型顯示，切換顯示原始值或工程值）與全域選項 `Mapped points only`（打開後，register 類型只顯示有設定 data type 的點、每個點只占一列；Coils / DI 則只顯示有填寫 Comment 的點）。

### 圖示

- 狀態、顯示或隱藏、編輯、刪除、掃描，一律使用 `@mui/icons-material` 的 MUI 圖示。整個 UI 都不使用 emoji。

### 掃描暫存器的結果

- 掃描找到的點會組成一個臨時的掃描群組，固定在該類型的最上方，清單和表格都一樣，並用獨立的**藍／青色**標示（與橘色的 Timeout 狀態明確區分）。
- 掃描群組不會被輪詢。
- 掃描群組的標題列和清單列都顯示掃描範圍、找到幾個點、掃描時間，並提供兩個操作：
  - 轉成群組：用 `groupAddressInfos` 把找到的點切成一般群組。
  - 清除。
- 每個類型只保留一個掃描群組，重新掃描就會取代舊的。
- 掃描進行中，表格會跟現在一樣，一列一列持續長出來。

### 輪詢

- 每一輪讀取所有類型的所有群組，被隱藏的群組也照讀。
- 每個群組各自記錄自己的狀態。

### 寫入控制（Coils 與 Holding registers）

- 輪詢中也可以寫入；讀取失敗或 Timeout 的群組同樣保留寫入入口。
- **Coils 單點控制（FC5）**：每列 `Control` 欄提供 `ON / OFF` 按鈕，區分三態：`Bit = 1` 時 `ON` 高亮、`Bit = 0` 時 `OFF` 高亮、讀取失敗或未讀時兩者皆為中性灰（不預選）。按下後跳確認框，確認後用 FC5 寫入並立刻重讀該群組。
- **Coils 多點寫入（FC15）**：可從 Coils 群組標題列或群組清單操作區的 `Write multiple` 進入。範圍限定在該群組內，預設為整個群組，但受 Modbus FC15 單次上限 **1968 coils** 限制（若群組長度超過 1968，開啟時預設截斷為前 1968 點並提示使用者可調整 `From / To` 範圍）。方格區設定最大高度可捲動，並提供 `Set all ON`、`Set all OFF`、`Reset` 快捷按鈕。若該群組尚無成功讀取紀錄，不預填任何值（顯示 `?`），並要求使用者設定範圍內所有點位後才允許送出。
- **Holding registers 寫入（FC6 / FC16）**：每列 `Write` 欄點擊筆圖示打開寫入視窗。視窗顯示所屬群組的 byte order、data type、scaling 以及實際會送出的 register hex，寫入前即可核對。

### 群組編輯框

- 欄位有名稱、起始位址、長度。類型就是畫面上目前選的類型。
- 新增群組時，名稱預先填「類型加範圍」，例如 `Coils 5–6`，位址照 View 選單的位址基準顯示。使用者改過名稱之前，改起始位址或長度，名稱會跟著更新。名稱留空就按下新增，會用自動產生的名稱。編輯既有群組時，不會改它的名稱。
- 長度超過該類型的 `maxReadQuantity`（Coils/DI 2000、Registers 125），或 `start + length` 超出 16-bit Modbus 位址上限（0-based 為 `65536`）時，編輯框會直接擋下並顯示錯誤說明。
- Input registers 和 holding registers 的群組多一個 Byte order 欄位，選項是 `ByteOrderSchema` 的四種（ABCD、CDAB、BADC、DCBA），每個選項旁邊列出 float32 1.0 在該排序下的 hex。新群組預設帶入 View 選單的預設值。

### Byte order

- byte order 改成每個 register 群組各自設定。理由是同一台 gateway 後面常接不同廠牌的設備，各自的 32 bit 排序不同，整個 client 共用一組設定時，一次只能讓其中一台的值正確。
- 群組清單的名稱旁邊，以及表格的群組標題，都會顯示該群組的 byte order。
- 工具列上的 `ToggleEndianButton` 拿掉。
- coil 和 DI 的群組沒有 byte order。

### Config 與 migration

- client config 的版本號加 1，新增一個群組欄位，每個 register 類型分開存放。`registerMapping` 不變。
- read configuration 從來沒有被存下來過：`client.zustand.ts` 的 `partialize` 不存它，app 啟動時和 `applyClientConfig` 執行時，都會把它設成 false。所以舊的設定打開之後，實際只會讀工具列上的那一段範圍，migration 保留的也就是這一段。
- 不管是 config 檔，還是 app 自己存下來的 client 設定，都用同一套 migration：
  - 工具列上的類型、位址、長度轉成該類型的一個群組。
  - 長度的截斷方式跟 `_read` 一樣，以 `maxReadQuantity` 和 `registersFrom` 為上限。
  - 其他三個類型一開始沒有群組。
  - 原本整個 client 共用的 byte order（`littleEndian`、`byteSwap`）會變成轉換出來的那個群組的 byte order，同時也成為 View 選單的預設值，所以轉換後顯示的數值不會變。
- 點位對應不會自動轉成群組，要使用者按下「依點位自動分組」才會轉。
- 新格式的檔案拿到舊版 ModKit 打開時，會走 `src/shared/migrations` 裡現有的 `futureVersion` 流程：群組被捨棄，點位對應保留下來。

## 交給實作者決定

以下是 Claude 自己做的判斷，都可以改：

- 「最後回應」只要有收到回應就算，exception 也算。
- 尚未讀取過的群組，顯示灰色的「尚未讀取」狀態。
- 群組 id 用 uuid，表格每一列的 row id 是「群組 id 加位址」，這樣重疊的群組才不會撞號。
- MCP 工具：
  - `client_get_config`、`client_read_points`、`client_export_config`、`client_import_config` 都要帶上群組。
  - 新增工具，用來新增、編輯、刪除群組，以及讀取群組狀態。
  - `client_apply_point_table` 產生群組的方式，跟「依點位自動分組」相同。
- 從表格寫入 holding register 時，使用該列所屬群組的 byte order。同一個位址屬於兩個 byte order 不同的群組時，每一列各自用自己群組的 byte order 顯示和寫入。
- 掃描群組使用 View 選單的預設 byte order。
- 掃描 unit id 的功能不變。
- v2 的 client config 沒有 `registerConfig`，`applyClientConfig` 會拿 client 目前的設定補上。所以打開這種檔案時，會保留 client 現有的群組，跟現在的行為一樣。
- 跟 client 工具列有關的 e2e 測試，會依照新的 UI 重寫。使用者已經說過舊的測試不用保留。
