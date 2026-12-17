# ModKit Client 後續修正追蹤｜2026-12-17

分支 `fix/client-connection-reliability`，重現版本 `43784bce`。接續 [12/16 審查](../2026-12-16-client/README.md)，以下三項均為 Medium，已在 `0af2caae` 完成修正與驗收。編號沿用本輪審查順序。

| 追蹤 | 操作 | 預期結果 |
|---|---|---|
| [01](#01) | 自動重連後立刻按 Read | 手動讀取結束後恢復輪詢 |
| [02](#02) | Scan Registers 最後一批不足 Chunk Size | 只讀到指定的結束位址 |
| [03](#03) | MCP 發起連線，再由 MCP 取消 | 原連線立即結束，不必等到連上或逾時 |

## 修正與審查結果

| 項目 | 提交 | 修正後實測 |
|---|---|---|
| 01 | `fa7c6cdb` | 手動讀取延遲 1.5 秒期間無併發，設備隨後收到兩輪 Poll。停止、斷線或原先未輪詢時均未自啟。 |
| 02 | `b6e28cbb` | MCP FC03 送出 `(0, 2)`、`(2, 1)`，找到三點。65535 邊界及 Exception 02 後繼續掃描均通過。 |
| 03 | `0af2caae` | DNS 釋放前已回報取消及 disconnected，釋放後零連線。新增群組只執行一次，重新連線與 GUI 取消通過。 |

Codex 先重現再修正，Vitest 3,879/3,879、Electron E2E 40～53 共 116/116、型別檢查與變更檔 ESLint 均通過。兩輪獨立審查均未發現 Medium 以上問題，於 R2 結案。

- R1 Claude Code Opus 重跑 Vitest、型別檢查、變更檔 ESLint 及 E2E 52～53（11/11）。將新增測試套回舊版，三項原始問題均可重現。
- R2 agy 通過型別檢查、Vitest 與 E2E 52～53（11/11）。其中六個測試檔因沙箱限制改在沙箱外重跑。E2E 使用現有建置，未重跑 40～51。

未測實體 RTU。R1 留下兩項 Low 觀察。Renderer 收到 `connecting` 前送出的取消仍可能排隊，本次驗收從 GUI 顯示 Cancel 開始。取消佇列旁路已有 E2E 覆蓋，尚無獨立單元測試。

## 修正前的重現紀錄

前次驗證通過 3,876 項 Vitest 與 109 項既有 E2E（40～52）。下列結果來自額外的 Electron、本機 TCP 模擬設備與 MCP 操作，未使用實體 RTU 設備。詳見[實測紀錄節錄](evidence.txt)。以下各節的問題描述均為修正前行為。

<a id="01"></a>
## 01｜自動重連後，手動 Read 使輪詢停止

啟動 Poll，讓模擬設備關閉連線。自動重連成功約 240 ms 後按 Read，設備延遲 1.5 秒回覆。讀取完成後連線仍正常，但重連後約 4.4 秒檢查時，`reading`、`polling` 都是 false，設備只收到手動讀取。

[恢復輪詢的計時器](../../../src/main/modules/modbusClient.ts#L896) 只在重連後一秒檢查一次。當時 Client 忙碌就返回，保留旗標到下次重連。[既有測試](../../../src/main/modules/__tests__/modbusClient.test.ts#L1083) 驗證讀取中保持安靜，沒有檢查讀取結束後的行為。

- [x] 手動 Read 期間不併發。結束後自動恢復，從設備端確認至少兩個週期，且只有一條輪詢流程。
- [x] 等待期間明確停止輪詢或斷線，不得自行恢復。斷線前未輪詢也不得啟動。

<a id="02"></a>
## 02｜Scan Registers 最後一批超出指定範圍

[GUI](../../../src/renderer/src/components/client/ScanRegisters/ScanRegisters.tsx#L236) 和 [MCP](../../../src/main/modules/mcp/tools/scan.ts#L154) 共用[掃描迴圈](../../../src/main/modules/modbusClient.ts#L1778)。實測透過 MCP 掃描 FC03，起點 0、數量 3。模擬設備只支援 0～2，值皆為 42，超出範圍回 Exception 02。

| Chunk Size | 實際請求範圍 | 找到點數 | 失敗批數 |
|---|---|---:|---:|
| 2 | 0～1、2～3 | 2 | 1 |
| 1 | 0、1、2 | 3 | 0 |

設備拒絕 2～3 合理。問題在於使用者只要求掃到 2，最後一包卻多讀了 3。回傳前過濾越界資料無法挽回整批失敗。

- [x] 每包數量取已套用協定上限的批次大小與剩餘位址數 `end - address + 1` 的較小值。從封包確認上述案例送出起點與數量 `(0, 2)`、`(2, 1)`，找到 3 點。
- [x] 覆蓋單點、整除、尾批不足及結束位址 65535。範圍內有不支援的位址時仍記錄該批失敗並繼續，不自動拆包。一般 Read／Poll 維持原設定。

<a id="03"></a>
## 03｜MCP 的取消命令排在連線命令後面

透過 MCP 執行 `client_connect`，看到 GUI 顯示 Cancel 時立即呼叫 `client_disconnect`。延遲 DNS 1.3 秒時，先回報 connected，再回報 disconnected，共等 1,321 ms。DNS 持續等待時，原連線在 3,014 ms 左右逾時，取消才完成。

[兩個 MCP 命令](../../../src/main/modules/mcp/tools/client.ts#L99) 共用 [Renderer 循序佇列](../../../src/renderer/src/commands/index.ts#L20)。[E2E 52](../../../e2e/specs/01-main/52-mcp-connect-cancel.spec.ts#L103) 用 GUI 取消，可繞過該佇列。這次要補的是全程使用 MCP 的路徑。

- [x] 控制 DNS 尚未完成時取消。原命令明確回報已取消，取消命令回報 disconnected，兩者都須在釋放 DNS 前、連線逾時前完成。
- [x] 釋放延遲的 DNS 後，原設備收到零次連線。後續新增群組只執行一次，且可正常重新連線。保留 GUI 取消案例。

## 另案功能｜Adaptive Scan

另開功能分支評估，預設關閉，不列入本輪修正。啟用後只對 Exception 02 的失敗區間二分重讀，直到成功或縮至單點。Timeout、斷線及 Illegal Function 不拆分。保留取消操作，評估請求數上限與進度顯示。僅適用於掃描，Read／Poll 不變。
