# ModKit 發布前檢查｜2026-12-16
審查遠端 develop fd7abde5。建議暫緩發布，優先排除第 1、2 項。這是針對高風險流程的抽查，共 6 項可重現行為，並非所有缺陷的估計值。證據檔均在[evidence](evidence/) 目錄。

## 修正追蹤與驗收

基準為 `fd7abde5786da6a841434d52fdddb13c09855832`。以下均待修正，檔案行號以此版本為準。建議在 `fix/client-connection-reliability` 依表列順序分批提交，每項先建立能在基準版失敗的測試，再連同修正提交。前兩項處理相同的連線生命週期，應一起複驗。

| 編號 | 等級 | 修正目標 | 最低驗收條件 |
|---|---|---|---|
| 01 | Critical | 防止寫錯設備 | TCP 及 RTU over TCP 各測逾時與取消。連 B 成功後，A 收到 0 筆寫入、B 收到且只收到 1 筆。B 連不上時兩端皆不得寫入。 |
| 02 | High | 取消後釋放 MCP 命令佇列 | 原 connect 明確結束，下一次新增群組成功且只新增一次。另驗 GUI 仍能重連。 |
| 03 | Medium | 反映 TCP 重設 | FIN、RST 分別在閒置與輪詢時觸發，離開已連線狀態，最多一條重連流程。 |
| 04 | Medium | 取消後清除重試狀態 | 在重試間隔取消後，手動連線遭拒只送一次，等待兩個重試間隔確認沒有額外連線。 |
| 06 | Low | 重試次數一致 | 每次提示對應實際 socket 嘗試，驗證最後一次成功及全部失敗兩條路徑。 |
| 05 | Medium | 隔離設備狀態 | 同 Unit ID 切換主機、埠或 COM 後，GUI 與 MCP 不沿用舊端點的成功時間與失敗次數。 |

修正後以同一個 commit 重跑 Vitest、兩組 E2E 及下列自訂案例。紀錄修正版本、實際封包、結果與跳過原因。現有通過數僅代表修正前基準。

### 修正紀錄

六項均已修正，提交於 `fix/client-connection-reliability`。

| 編號 | 修正 commit |
|---|---|
| 01 | 99176229、2f08514f、d917630d |
| 02 | e6032bb7、2f08514f、f833bb24 |
| 03 | 8ef489a6 |
| 04 | f435e868 |
| 06 | b9563460 |
| 05 | 2de220eb、bded2abf |

在 1d632cbd 上的結果：`yarn lint` 與 `yarn typecheck` 結束碼為 0，`yarn test` 3,876 項通過，`yarn test:e2e` 793 項通過。

E2E 第 18 組「read generator and verify value」在 bded2abf 的一次完整執行中失敗（讀到 0），之後每次執行都通過，原因未經證實。

未執行：實體串列埠、Windows、打包後的應用程式與安裝升級。純 RTU 回覆晚於兩倍逾時的限制仍未處理，維持另列追蹤。

## 版本與方法
- icp.1 9fae5431 → icp.2 e47a6c91 包含 MCP 讀取與輪詢交接。icp.3 86339a66 包含交易、請求紀錄及故障注入等功能。icp.4 f19fb580 為 main，已含 Ramp。其後 develop 的第一父系合併為 #36 更名、#37 讀取群組、#38 取消 TCP 連線。
- 逐版比對連線程式與 yarn.lock。四個標籤同用 modbus-serial 8.0.25，已有相同的 isOpen 判斷、重試計數與取消結構。只有 icp.4 另建置並執行第 1 項 TCP。第 2、3、4、6 項的底層路徑早於 icp.1，未逐版執行，不歸責給 #38。第 5 項是 #37 新增的狀態。舊版使用同一份本機依賴，非已簽署安裝包。
- 原始 develop 的 Vitest 164 檔 3,792 項通過。實際 Electron 背景啟動，個別設定檔，多次主視窗抽查 isFocused=false、opacity=0，MCP 測試啟動時另一次為 false、1，無法保證全程透明。首次 E2E 因既有程序占用 502，cleanServerState 等不到 select-server-502 而中止，未計入產品問題。另建副本調整預設埠與測試使用的埠，502 改為 8502，15502 改為 25502。重跑 28、40–51 共 110 項全過。第 2、5 項另將 MCP 服務改至 25512，使用真實 SDK。其他自訂測試使用原建置與本機隨機埠。
- 未跑完整 E2E、實體串列埠、打包安裝升級、其他作業系統與長時間壓力測試。#36 的 appId、productName 已變，使用者資料是否隨安裝升級保留仍須驗證。既有讀取群組、掃描、寫入、Ramp、故障規則、紀錄和 v3 → v4 測試通過，不能推論其餘情境無錯。

### 測試紀錄

| 執行範圍 | 結果 | 紀錄 |
|---|---|---|
| Vitest | 164 檔、3,792 項通過 | [unit](evidence/unit.txt) |
| E2E 28、40–51 | 110 項通過 | [ui](evidence/ui.txt) |
| E2E 16、23、28 | 67 項通過 | [rtu](evidence/rtu.txt) |
| TCP 立即取消後重連 | 4 次均可再次連線 | [probe](evidence/probe.txt) |

兩輪 E2E 重複執行第 28 組的 5 項，共 172 個不同案例。第 16 組包含設定介面測試，並非每項都傳輸串列封包。紀錄已去除終端色碼及行尾空白，並以代稱取代建置目錄。

## 1｜Critical｜逾時後改連 B，寫入仍送到 A
在 Electron 主程序只延後 localhost 的 DNS 查詢至 4.2 秒，保留真實 socket、驅動及兩個本機監聽器。A 超過 3 秒後顯示逾時，等 A 稍後接通，再於 GUI 改用 127.0.0.1 及 B 的埠，按 Connect。畫面提示 Already connected。以正式 window.api.write 送出單線圈位址 7、true，預期只有 B 收到。實際 B 沒有連上，A 收到 TCP 00010000000601050007ff00，RTU over TCP 則收到 01050007ff003dfb。確認錯送，未主張實體設備執行成功。icp.4 的 TCP 同樣錯送。對照組在 500 ms 手動取消再切 B，只有 B 收到。
- src/main/modules/modbusClient.ts:718–722、739–751、808–834。驅動 timeout 只通知失敗，未中止底層連線。後續 connect 只檢查 isOpen，未核對目標。另見 node_modules/modbus-serial/ports/tcpport.js:137–168。
- 測試缺口在於拒絕連線、永久等待與逾時後仍成功三者不同。補雙端監聽，直接斷言 A 零封包及 B 實收。證據 [wrong](evidence/wrong.txt)、[tel2](evidence/tel2.txt)、[icp4](evidence/icp4.txt)、[cancel2](evidence/cancel2.txt)。

## 2｜High｜MCP 發起連線、GUI 取消後，後續操作連續逾時
延遲本機 DNS，透過 MCP client_connect 連線，約 600 ms 後按 GUI 取消。按鈕已回 Connect，原命令及兩次 client_add_read_group 仍各逾時 10 秒。影響經 renderer 執行的命令，未證明所有 MCP 工具失效。
- src/main/modules/modbusClient.ts:857–864 放行新連線，舊 Promise 未結束。src/renderer/src/context/clientConnection.ts 等待原 connect，src/renderer/src/commands/index.ts:20 起依序執行，因此後續命令無法開始。主程序 rendererCommands.ts:120–132 只讓呼叫端逾時。
- __tests__/modbusClient.test.ts:591 使用 void client.connect()，只確認第二次可連。E2E 28 是 RTU。補跨 GUI/MCP 取消，驗證原呼叫結束且下一個命令生效。證據 [mcp](evidence/mcp.txt)，正常新增群組見 [status](evidence/status.txt)。

## 3｜Medium｜TCP 重設後仍顯示已連線
本機伺服器接受連線後呼叫 resetAndDestroy，保留 listener。閒置未輪詢，每秒檢查一次，連續 6 秒皆為 DISCONNECT、TCP connected，未進入重連。預期應反映斷線。未推論持續讀取時也有相同結果。
- tcpport.js:145–160 先在 error 清 openFlag，close 只在旗標為真時向上通知。modbusClient.ts:290–324 依賴 close。_requireConnected 在下一次操作才另行檢查。補 RST 與正常 FIN 兩種測試，不能只模擬 client.emit('close')。證據 [rst](evidence/rst.txt)。

## 4｜Medium｜取消自動重連後，下一次手動失敗仍自動重試
連上本機 A，停止監聽並關閉已接通的 socket，等首次自動重試遭拒後按取消，確認回到 Connect。手動再連未開放的埠，預期失敗後回到 Connect，實際進入新一輪自動重試。
- modbusClient.ts:658–660、816–834、842–865。失敗分支提前 return，取消等待中的重試沒有清掉 _reconnectTriggered。補在第一次 ECONNREFUSED 後、下一次計時器前取消，檢查後續手動失敗不再排程。既有測試覆蓋重試耗盡後再手動連。證據 [retry](evidence/retry.txt)。

## 5｜Medium｜換端點保留相同 Unit ID，群組沿用舊設備成功紀錄
建立 FC03 位址 0、長度 2 的群組，A 回覆 42、43。手動斷線，僅切換 TCP 埠至 B。B 尚未讀取時 client_list_read_groups 仍回 ok。B 首讀逾時後仍顯示 A 的 lastSuccessAt。預期不同端點應區分來源，或清除該狀態。確認為狀態混用，未證明暫存器值混用。
- src/main/modules/modbusClient.ts:262–270、1040–1076，src/main/state.ts:74–82，src/main/modules/mcp/tools/readGroups.ts:58–64。狀態按群組 ID 保存，切 Unit ID 會清除，單改埠不會。補相同群組與 Unit ID 切埠測試，檢查第一次回覆前及失敗後的時間與失敗次數。證據 [status](evidence/status.txt)。

## 6｜Low｜顯示第 5 次重連，實際只嘗試 4 次
初次成功後才開始記錄 net.Socket.connect，關閉伺服器並持續拒絕連線。每隔約 3 秒一次，共 4 次，畫面顯示 Reconnecting (5/5) 後放棄。至少顯示與實際次數不符。
- modbusClient.ts:641–660、820–827 在排程前先遞增，達 5 即返回。__tests__/modbusClient.test.ts:1055 驗證最終放棄和不再增加，未比對顯示次數與底層呼叫。補逐次計數及最後一次成功的邊界。證據 [count](evidence/count.txt)。

## 純 RTU 補測｜已知限制，另列追蹤

使用兩組獨立 socat PTY，Electron 透過 GUI 連線，測試程式透過正式 IPC 設定群組及讀寫。模擬端驗證請求 CRC，記錄原始收發資料。設定 9600、8N1，Timeout 1,000 ms。FC03 每次讀取一個暫存器，位址 0 回 111，位址 1 回 222。詳見 [串列埠紀錄](evidence/serial2.txt)，RX、TX 以模擬設備為準，DISCONNECT 是連線成功後的按鈕文字。

| 情境 | 觀察結果 |
|---|---|
| 位址 0 立即回答 | 正確讀到 111 |
| 舊回覆延遲 1,350 ms | 位址 0 逾時，位址 1 正確讀到 222 |
| 同樣延遲，改為 Unit 2 | 下一筆請求送至 Unit 2，讀到 222 |
| 同樣延遲，斷線再開同一個 PTY | 重連後讀到 222 |
| 正常關閉 A 再開 B，FC05 寫入位址 7 | 只有 B 收到 01050007ff003dfb，回傳 written=true |
| 舊回覆延遲 2,200 ms，同 Unit、同功能碼及長度 | 位址 1 被標為成功，值卻是 111 |

### 錯值時間線

以模擬端收到第一筆請求為起點。約 1 秒後第一筆逾時，2,001 ms 收到位址 1 的請求，2,202 ms 送出位址 0 的舊回覆。2,254 ms 測試程式讀到位址 1 的結果為 111、狀態 ok。2,403 ms 模擬端才送出真正的 222。

RTU 的 FC03 回覆沒有交易編號與起始位址，CRC 正確也無法確認是哪一次請求。[使用手冊](../../manual/README.md#L225-L228) 與 `src/main/modules/modbusClient.ts:585–603` 已說明兩倍等待時間的界線。這是已重現的資料正確性風險，未列為第七個回歸缺陷。建議保留界線內的自動回歸案例，界線外另評估逾時後中止讀取或提示資料不可靠的操作選項。正常切換 PTY 未涵蓋 USB 拔除或驅動程式延遲開啟。
