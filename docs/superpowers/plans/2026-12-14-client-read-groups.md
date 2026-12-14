# Client 讀取群組 實作計畫

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 用使用者自訂的讀取群組取代工具列上的「類型、位址、長度」，讓每一筆 request 各自顯示成功、exception、timeout 或尚未讀取。

**Architecture:** 群組是 `@shared` 裡的一個 Zod 型別，存在 client store 和 config 檔，並透過一個新的 IPC channel 同步到 main 的 `AppState`。`ModbusClient` 每一輪依序讀取四種類型的所有群組，每個群組讀完就送出一個 `read_group_result` 事件，內容是該群組的狀態和資料列；失敗的群組資料列是空的。Renderer 把群組、狀態、資料列組成一份帶標題列的表格列清單，其餘 UI 都讀這份清單。

**Tech Stack:** Electron、React、MUI（含 `@mui/x-data-grid` community）、Zustand + Mutative、Zod、modbus-serial、Vitest、Playwright。

**Spec:** `docs/superpowers/specs/2026-12-10-client-read-groups-design.md`。執行者要同時讀規格和本計畫。Mockup 在 `.superpowers/brainstorm/2110-1797174093/content/client-groups-full-v6.html`。

## Global Constraints

- `CLAUDE.md` 和 `CONTRIBUTING.md` 的每一條規則都適用。寫任何非程式碼的文字前先跑 `/prose`，決定測試前先跑 `/test`，commit 前先跑 `/precommit`。
- 每個 Task 結束時 `yarn lint && yarn typecheck && yarn test` 必須通過，然後 commit。Commit 訊息用 Conventional Commits，小寫，句尾不加句點。
- 不新增任何 dependency。UI 只用 MUI，圖示只用 `@mui/icons-material`，整個 UI 不出現 emoji。
- 每個可互動元素都帶 `data-testid`。本計畫指定的 testid 是 e2e 的介面，不可改名。
- 一個 selector 只選一個欄位；action 用 `getState()` 取；每個 component 都包 `meme`；MUI 一律 deep import。
- 上限照規格：Coils 和 Discrete Inputs 一筆讀取最多 2000，Input 和 Holding Registers 最多 125，FC15 一次最多 1968 coils。程式裡用 `MAX_READ_BITS`、`MAX_READ_REGISTERS`、`MAX_WRITE_BITS`，不寫字面數字。
- 「連線中但沒有回應」的門檻預設 10 秒。
- Task 2 到 Task 8 之間，`yarn test:e2e` 允許是紅的。每個 UI Task 只負責它自己新增的 e2e spec 通過，整套 e2e 由 Task 9 收尾。
- 不 push，不開 PR。

## Review Focus

規格沒有寫到、但使用者一定會碰到的輸入。每一條都在負責的 Task 裡有對應的測試。

1. **群組在它的 request 還沒回來時被編輯或刪除。** 回來的資料不可以落進新的群組。Task 2 的測試：讀取途中呼叫 `setReadGroups`，該輪結果不送出，`read` 回 `superseded`。
2. **存下來的 store 或 config 檔裡有不合法的群組**（長度 0、超過上限、`start + length` 超出範圍、id 重複、coil 群組帶 byte order）。App 要開得起來，壞掉的群組被丟掉，其餘保留。Task 1 的測試。
3. **四種類型都沒有群組時按 Read 或 Polling。** 不送任何 request，`reading` 不會卡在 true，使用者看到一則說明。Task 2 的測試。
4. **一輪讀到一半斷線。** 還沒讀的群組不可以被標成 timeout，它們保留原本的狀態。Task 2 的測試。
5. **很多群組同時 timeout，一輪的時間超過 poll rate。** 按停止後，最多等目前這一筆 request 結束，不會把剩下的群組讀完。Task 2 的測試。

## 本計畫自己做的決定

規格沒有規定，實作時需要一個答案。使用者確認計畫時可以改。

- 群組的 `hidden` 存在群組裡，所以會跟著 config 檔和重開 app 保留。
- 每種類型最多 256 個群組（`MAX_READ_GROUPS_PER_TYPE`）。
- 失敗分三種：`exception`、`timeout`、`error`。`error` 是另外兩種以外的失敗（例如 RTU 的 CRC 錯誤、port 已關閉），顏色和計數都跟 `exception` 一起算紅色，說明文字顯示錯誤訊息。
- 群組讀取失敗不再跳 snackbar，狀態只顯示在群組上。否則二十個失敗的群組每一輪跳二十則。
- 手動按 Read 跟一輪 polling 一樣，讀四種類型的所有群組。
- 寫入之後重讀的範圍，是同類型中跟寫入範圍有重疊的所有群組。
- 多 word 型別的 `Hex` 欄顯示整個值的所有 word，順序是線上收到的順序，例如 float32 顯示 `3F80 0000`。
- 「依點位自動分組」對 Coils 和 Discrete Inputs 的「點」，是有填 Comment 的位址。
- 「連線中但沒有回應」的秒數放在齒輪選單的連線選項裡，存在 `useLayoutZustand`。
- 這份計畫用中文寫，跟規格一致；程式碼、註解、commit 訊息、`docs/mcp.md` 用英文。

## 檔案結構

新增：

| 檔案                                                                                        | 責任                                                                               |
| ------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| `src/shared/types/readGroup.ts`                                                             | 群組、狀態、結果、連線健康度的 schema 和型別                                       |
| `src/shared/readGroups.ts`                                                                  | 純函式：命名、驗證、從工具列範圍轉換、從點位或位址清單分組、狀態統計、連線指示狀態 |
| `src/renderer/src/components/client/ConnectionIndicator/`                                   | TCP 連線狀態指示                                                                   |
| `src/renderer/src/components/client/TypeTabs/`                                              | 四個類型分頁和狀態標示                                                             |
| `src/renderer/src/components/client/ReadGroupList/`                                         | 左側群組清單、群組編輯框、自動分組確認框，以及它們的 store                         |
| `src/renderer/src/components/client/ClientGrids/RegisterGrid/gridRows.ts`                   | 純函式：把群組、狀態、資料列組成表格列                                             |
| `src/renderer/src/components/client/ClientGrids/RegisterGrid/GroupHeaderRow.tsx`            | 群組標題列                                                                         |
| `src/renderer/src/components/client/ClientGrids/RegisterGrid/RegisterGridToolbar/ViewMenu/` | View 選單                                                                          |
| `src/renderer/src/components/client/ClientGrids/RegisterGrid/columns/control.tsx`           | Coils 的 `ON / OFF` 欄                                                             |
| `src/renderer/src/components/client/WriteCoilsDialog/`                                      | FC15 多點寫入視窗和它的 store                                                      |
| `src/main/modules/mcp/tools/readGroups.ts`                                                  | 群組的 MCP 工具                                                                    |

刪除：`src/renderer/src/components/client/RegisterConfig/`、`RegisterGridToolbar/ToggleEndianButton.tsx`、`RegisterGridToolbar/RawButton.tsx`、`MenuButton/MenuRegisterOptions.tsx`、`columns/groupIndex.tsx`、`columns/groupEnd.tsx`。

主要修改：`src/shared/types/client.ts`、`src/shared/types/ipc.ts`、`src/shared/migrations/client/`、`src/shared/configFile.ts`、`src/main/state.ts`、`src/main/ipc.ts`、`src/main/modules/modbusClient.ts`、`src/renderer/src/context/client.zustand.ts`、`data.zustand.ts`、`layout.zustand.ts`、`clientUndo.ts`、`RegisterGrid.tsx`、`columns/`、`WriteModal/`、`ScanRegisters/`、`src/main/modules/mcp/tools/client.ts`、`e2e/fixtures/helpers.ts`。

---

### Task 1: Shared 的群組模型、純函式、migration

**模型：** Opus

**Files:**

- Create: `src/shared/types/readGroup.ts`、`src/shared/readGroups.ts`
- Modify: `src/shared/types/index.ts`、`src/shared/index.ts`、`src/shared/types/client.ts`（`RegisterMapConfigSchema`、`ClientConfigReadSettingsSchema`）、`src/shared/configFile.ts`、`src/shared/migrations/client/config.ts`、`src/shared/migrations/client/zustand.ts`、`src/shared/migrations/shared.ts`
- Test: `src/shared/__tests__/readGroups.test.ts`、`src/shared/migrations/__tests__/readGroups.test.ts`，並更新 `src/shared/__tests__/configFile.test.ts`、`migrations.test.ts`

**Interfaces:**

- Consumes: `RegisterAddressSchema`、`maxReadQuantity`、`registersFrom`、`ByteOrderSchema`、`byteOrderOf`、`groupAddressInfos`、`repairPersisted`。
- Produces:

```ts
// src/shared/types/readGroup.ts
export const MAX_READ_GROUPS_PER_TYPE = 256
export const ReadGroupSchema: z.ZodType<ReadGroup>
export interface ReadGroup {
  id: string
  name: string
  address: number
  length: number // 至少 1
  hidden?: boolean
  byteOrder?: ByteOrder // register 類型必有，bit 類型必無
}
export const ReadGroupsSchema: z.ZodType<ReadGroups>
export type ReadGroups = Record<RegisterType, ReadGroup[]>
export const emptyReadGroups: () => ReadGroups

export type ReadGroupOutcome = 'ok' | 'exception' | 'timeout' | 'error'
export interface ReadGroupStatus {
  outcome: ReadGroupOutcome
  exceptionCode?: number
  message?: string
  attemptedAt: number
  durationMs: number
  lastSuccessAt?: number
  consecutiveFailures: number
}
export interface ReadGroupResult {
  groupId: string
  type: RegisterType
  status: ReadGroupStatus
  rows: RegisterData[] // outcome 不是 'ok' 時一定是空陣列
}
export interface ConnectionHealth {
  lastResponseAt: number | undefined
  reconnectAttempt: number // 0 代表不在重連
}

// src/shared/readGroups.ts
export const readGroupName: (
  type: RegisterType,
  address: number,
  length: number,
  addressBase: '0' | '1'
) => string
export const readGroupProblem: (
  type: RegisterType,
  address: number,
  length: number
) => string | undefined
export const groupsFromToolbarRange: (
  range: {
    type: RegisterType
    address: number
    length: number
    littleEndian: boolean
    byteSwap: boolean
    addressBase: '0' | '1'
  },
  createId: () => string
) => ReadGroups
export const groupsFromAddresses: (
  type: RegisterType,
  addresses: readonly number[],
  options: { byteOrder: ByteOrder; addressBase: '0' | '1'; createId: () => string }
) => ReadGroup[]
export const groupsFromMapping: (
  type: RegisterType,
  mapping: RegisterMapObject,
  options: { byteOrder: ByteOrder; addressBase: '0' | '1'; createId: () => string }
) => ReadGroup[]
export const dropUnreadableReadGroups: (groups: unknown) => ReadGroups
export interface ReadGroupTally {
  ok: number
  exception: number
  timeout: number
  unread: number
}
export const tallyReadGroups: (
  groups: readonly ReadGroup[],
  statuses: Record<string, ReadGroupStatus | undefined>
) => ReadGroupTally
export type ConnectionIndicatorState =
  | 'hidden'
  | 'connected'
  | 'stale'
  | 'reconnecting'
  | 'disconnected'
export const connectionIndicatorState: (input: {
  protocol: Protocol
  connectState: ClientState['connectState']
  health: ConnectionHealth
  now: number
  staleAfterMs: number
}) => ConnectionIndicatorState
```

`RegisterMapConfig`（config 檔 v4）多一個 `readGroups?: ReadGroups`，`ClientConfigReadSettingsSchema` 再多 omit `address` 和 `length`。檔案最上層的 `littleEndian`、`byteSwap` 保留，意義變成「新群組的預設 byte order」。記憶體裡的 `RegisterConfig` 這個 Task 不動，`address` 和 `length` 在 Task 3 才移除。

- [ ] **Step 1: 寫 `readGroups.test.ts` 的失敗測試**，斷言如下：
  - `readGroupName('coils', 5, 2, '0')` 是 `'Coils 5–6'`；`addressBase` 是 `'1'` 時是 `'Coils 6–7'`；長度 1 時是 `'Coils 5'`。四種類型的字首是 `Coils`、`Discrete Inputs`、`Input Registers`、`Holding Registers`。
  - `readGroupProblem('holding_registers', 0, 126)` 和 `('coils', 0, 2001)` 和 `('coils', 65535, 2)` 和 `('coils', 0, 0)` 都回字串；`('holding_registers', 0, 125)` 和 `('coils', 65535, 1)` 回 `undefined`。
  - `ReadGroupsSchema` 拒絕：重複的 id、coil 群組帶 `byteOrder`、register 群組沒有 `byteOrder`、超過 `MAX_READ_GROUPS_PER_TYPE`。
  - `groupsFromToolbarRange`：`{type:'holding_registers', address:10, length:20, littleEndian:true, byteSwap:false}` 得到 holding 一個群組 `[10, 20]`、`byteOrder: 'CDAB'`，其他三種類型是空陣列。`{type:'coils', address:65500, length:2000}` 的長度是 36。`{type:'holding_registers', address:0, length:2000}` 的長度是 125。`length: 0` 得到四個空陣列。
  - `groupsFromMapping('holding_registers', ...)` 的 `[address, length]` 序列等於 `groupAddressInfos(mapping)` 的回傳值。對 `coils`，只有帶 `comment` 的位址成為點，相鄰的合成一個群組。
  - `dropUnreadableReadGroups`：Review Focus 第 2 條列的每一種壞群組都被丟掉，同一個輸入裡的好群組留著；輸入不是物件時回 `emptyReadGroups()`。
  - `tallyReadGroups`：`error` 算進 `exception`；沒有狀態的群組算 `unread`；隱藏的群組照算。
  - `connectionIndicatorState`：`ModbusRtu` 回 `'hidden'`；已連線且 `now - lastResponseAt` 小於門檻回 `'connected'`，大於等於門檻回 `'stale'`；已連線但 `lastResponseAt` 是 `undefined` 時，以 `'connected'` 計；`reconnectAttempt > 0` 且未連線回 `'reconnecting'`。
- [ ] **Step 2:** 跑 `yarn vitest run src/shared/__tests__/readGroups.test.ts`，預期因為模組不存在而失敗。
- [ ] **Step 3:** 實作 `types/readGroup.ts` 和 `readGroups.ts`，並從 `types/index.ts`、`shared/index.ts` 匯出。`groupsFromAddresses` 用 `groupAddressInfos` 的合併規則，bit 類型的 `maxLength` 用 `MAX_READ_BITS`。
- [ ] **Step 4:** 跑同一個指令，預期通過。
- [ ] **Step 5: 寫 migration 的失敗測試**（`migrations/__tests__/readGroups.test.ts`）：
  - Config 檔 v3 帶 `registerConfig {type:'input_registers', address:100, length:50}`、`littleEndian:false`、`byteSwap:true`，`migrateClientConfig` 之後：`version` 是 4，`readGroups.input_registers` 是一個 `[100, 50]`、`byteOrder:'BADC'` 的群組，其他三種是空陣列，`registerConfig` 沒有 `address` 和 `length`，`littleEndian` 和 `byteSwap` 不變，`registerMapping` 不變。
  - Config 檔 v3 沒有 `registerConfig`（從 v2 轉上來的）：`readGroups` 是 `undefined`。
  - Config 檔 v1 和 v2 的 fixture 一路轉到 v4 不丟 `registerMapping`。
  - 版本 9 的檔案帶一個壞掉的 `readGroups`：走 `futureVersion`，`registerMapping` 保留，壞群組被丟掉。
  - `migrateClientState(state, 4)`：`registerConfig {type, address, length, littleEndian, byteSwap}` 產生 `readGroups`，規則跟 config 檔相同；`registerConfig.address` 和 `registerConfig.length` 這個 Task 先留著。
  - `migrateClientState(state, 5)` 帶壞群組：`dropUnreadableReadGroups` 之後好的留著。
- [ ] **Step 6:** 跑 `yarn vitest run src/shared/migrations`，預期新測試失敗。
- [ ] **Step 7:** 實作：`CURRENT_CLIENT_CONFIG_VERSION = 4` 加 `migrateClientV3toV4`；`CURRENT_CLIENT_ZUSTAND_VERSION = 5` 加 v4→v5 步驟；`buildClientConfig` 的 `ClientConfigSource` 多 `readGroups`，寫檔時帶上。兩個 migration 都用 `groupsFromToolbarRange`，id 用 `crypto.randomUUID`。
- [ ] **Step 8:** 更新 `configFile.test.ts`、`migrations.test.ts`、`projectFile.test.ts` 裡寫死版本 3 的斷言，然後跑 `yarn lint && yarn typecheck && yarn test`，預期全部通過。
- [ ] **Step 9:** Commit：`feat: add the read group model and migrate the toolbar range into it`

---

### Task 2: Main 逐群組讀取，renderer 接上資料路徑

**模型：** Opus

**Files:**

- Modify: `src/main/state.ts`、`src/main/ipc.ts`、`src/main/modules/modbusClient.ts`、`src/shared/types/ipc.ts`、`src/shared/types/client.ts`（`WriteParametersSchema`）、`src/shared/addressGrouping.ts`（刪 `configuredReadGroups`）
- Modify（renderer 最小接線）: `src/renderer/src/context/client.zustand.ts`、`client.zustand.types.ts`、`data.zustand.ts`、`data.zustand.types.ts`、`clientConfigFile.ts`、`clientUndo.ts`、`undo.zustand.types.ts`、`commands/pointTableHandlers.ts`、`components/client/RegisterConfig/RegisterConfig.tsx`、`RegisterGrid.tsx`、`columns/index.tsx`、`columns/convertedValue.tsx`、`src/shared/engineeringValue.ts`
- Modify: `src/main/modules/mcp/tools/client.ts`、`resources.ts`（只改到能編譯、行為跟著新的 `ReadOutcome`）
- Test: `src/main/modules/__tests__/modbusClient.test.ts`、`src/main/__tests__/state.test.ts`、`ipc.test.ts`、`src/renderer/src/context/__tests__/` 裡受影響的檔案、`src/__tests__/conformance.test.ts`

**Interfaces:**

- Consumes: Task 1 的全部 Produces。
- Produces:

```ts
// AppState
get readGroups(): ReadGroups
setReadGroups(groups: ReadGroups): void // readGeneration 加 1
// readGeneration 只在 unitId 或 readGroups 改變時加 1。readConfiguration 整個移除。

// ModbusClient
type ReadOutcome =
  | { read: false; reason: 'busy' | 'not_connected' | 'superseded' | 'no_groups' }
  | { read: true; results: ReadGroupResult[] }
read(scope?: { groupIds: readonly string[] }): Promise<ReadOutcome>
get groupStatuses(): Record<string, ReadGroupStatus>
get health(): ConnectionHealth
write(parameters: WriteParameters): Promise<WriteOutcome>

// IPC
'set_read_groups': { args: [ReadGroups]; return: true | undefined } // 帶 ReadGroupsSchema，列進 CLIENT_CHANNELS
'write':           { args: [WriteParameters]; return: WriteOutcome | undefined }
// 移除 'set_read_configuration'
// 事件新增 'read_group_result': [ReadGroupResult]、'connection_health': [ConnectionHealth]
// 事件移除 'address_groups'。'register_data' 只剩掃描在用。

// WriteParametersSchema 的 holding_registers 分支多一個 byteOrder?: ByteOrder，沒給就用 registerConfig 的預設

// useClientZustand
readGroups: ReadGroups // 進 partialize 和 PersistedClientZustandSchema
setReadGroups(next: ReadGroups): Promise<boolean> // 先等 window.api.setReadGroups，再寫 store

// useDataZustand
groupStatuses: Record<string, ReadGroupStatus>
groupRows: Record<string, RegisterData[]>
connectionHealth: ConnectionHealth
```

行為：

- `_read` 依 `coils`、`discrete_inputs`、`input_registers`、`holding_registers` 的順序，逐一讀 `AppState.readGroups` 裡的每個群組，隱藏的也讀。每個群組讀完立刻送 `read_group_result`。
- register 群組用自己的 `byteOrder` 解碼（`convertRegisterData` 的 `order` 參數傳 `byteOrderFlags(group.byteOrder)`）。
- 失敗分類：error 帶數字型的 `modbusCode` 是 `exception`，`exceptionCode` 就是它；modbus-serial 的 `TransactionTimedOutError` 是 `timeout`；其餘是 `error`。
- `consecutiveFailures` 成功時歸零，失敗時加 1。`lastSuccessAt` 只在成功時更新。群組的 `address`、`length` 或類型改變，或群組被刪掉時，main 丟掉它的狀態。
- `health.lastResponseAt` 在任何 request 收到回應時更新，exception 也算，讀取、寫入、掃描都算。`reconnectAttempt` 讀 `_consecutiveReconnects`。兩者一變就送 `connection_health`。
- 群組讀取失敗不呼叫 `_emitMessage`。
- 每讀完一個群組檢查 `connectState` 和 poll generation，其中一個變了就停止這一輪，剩下的群組不送結果。
- 寫入成功送出之後，重讀同類型中跟寫入範圍重疊的群組。
- Polling 中可以寫入。`_requireClient('write')` 現在在 polling 時拒絕寫入，因為兩筆 request 同時在線上會在 RTU 撞同一個 transaction key。改成：polling 中的寫入排在目前這一筆群組 request 之後、下一筆之前送出，寫完接著重讀重疊的群組，再回到這一輪剩下的群組。掃描和手動 Read 進行中的寫入照舊拒絕。
- Renderer：`init` 把 `readGroups` 送給 main；`data.zustand` 收 `read_group_result` 寫進 `groupStatuses` 和 `groupRows`。為了讓舊表格在 Task 5 之前還能畫，`registerData` 暫時由 `groupRows` 推導：目前類型的可見群組依序串接，`outcome` 不是 `'ok'` 的群組不貢獻任何列。這段在 Task 5 刪除，註解要寫明。
- `readConfiguration` 從 main、store、`ClientConfiguration`、`RegisterConfig.tsx`、`RegisterGrid.tsx`、`pointTableHandlers.ts` 全部移除。`groupIndexColumn` 不再掛上。`engineeringValue` 的 `addressGroups` 參數改成接該列所屬群組的 `[address, length]`。
- `applyClientConfig` 套用 `config.readGroups ?? current.readGroups`。

- [ ] **Step 1: 寫 `modbusClient.test.ts` 的失敗測試**（沿用檔案裡現有的假 `ModbusRTU`）：
  - 三個群組，第二個丟 `modbusCode: 2`：送出三個 `read_group_result`，outcome 依序是 `ok`、`exception`（`exceptionCode: 2`）、`ok`；第二個的 `rows` 是空陣列；`client.state.connectState` 仍是 `'connected'`；`backend_message` 一則都沒送。
  - 一個群組丟 `TransactionTimedOutError`：outcome 是 `timeout`，`rows` 是空陣列，`health.lastResponseAt` 沒有變。丟 exception 的那個會更新 `lastResponseAt`。
  - 同一個群組連續失敗三次後成功：`consecutiveFailures` 依序是 1、2、3、0，`lastSuccessAt` 只有最後一次有值。
  - 兩個 holding 群組讀同一個位址、byte order 分別是 `ABCD` 和 `CDAB`：兩份 `rows` 的 `words.float` 不同，各自符合自己的排序。
  - 等價性：`groupsFromToolbarRange({type:'coils', address:65500, length:2000, ...})` 的結果設進 state 後 `read()`，假 client 只收到一次 `readCoils(65500, 36)`。holding `{address:0, length:2000}` 只收到一次 `readHoldingRegisters(0, 125)`。
  - Review Focus 1：第一個群組的 request 懸著時呼叫 `appState.setReadGroups(...)`，resolve 之後 `read()` 回 `{ read: false, reason: 'superseded' }`，沒有送出 `read_group_result`。
  - Review Focus 3：四種類型都空時 `read()` 回 `{ read: false, reason: 'no_groups' }`，假 client 沒有收到任何讀取，`state.reading` 是 `false`，送出一則 warning 的 `backend_message`。`startPolling()` 在同樣情況下不進入 polling。
  - Review Focus 4：三個群組，第一個讀完後把 connect state 設成斷線：只送出一個 `read_group_result`，另外兩個群組的 `groupStatuses` 沒有變。
  - Review Focus 5：五個群組都懸著，polling 中呼叫 `stopPolling()` 後 resolve 第一個：假 client 總共只收到一次讀取。
  - 寫 coil 位址 5，群組有 `[0,10]`、`[5,1]`、`[20,5]`：寫入後只重讀前兩個。
  - Polling 中、第二個群組的讀取懸著時呼叫 `write`：寫入的 request 在該讀取 resolve 之後才送出，而且早於第三個群組的讀取；`write` 回 `{ written: true }`，沒有送出 `Cannot write during a poll`。掃描中呼叫 `write` 仍然回 `{ written: false, reason: 'busy' }`。
  - `write` 帶 `byteOrder: 'DCBA'` 寫 int32：送出的 word 符合 `createRegisters(dataType, value, byteOrderFlags('DCBA'))`。
- [ ] **Step 2:** 跑 `yarn vitest run src/main/modules/__tests__/modbusClient.test.ts`，預期新測試失敗。
- [ ] **Step 3:** 實作 main 這一側：`state.ts`、`ipc.ts`、`types/ipc.ts`、`modbusClient.ts`。
- [ ] **Step 4:** 跑同一個指令，預期通過。把 `state.test.ts`、`ipc.test.ts` 改成新的 state 介面並通過。
- [ ] **Step 5: 寫 renderer 的失敗測試**：`client.zustand.test.ts` 斷言 `init` 呼叫 `window.api.setReadGroups`，`setReadGroups` 被 main 拒絕時 store 不變；新增 `data.zustand` 測試斷言 `read_group_result` 的 outcome 是 `timeout` 時，`groupRows[groupId]` 是空陣列且推導出的 `registerData` 不含該群組的列，即使前一輪該群組是 `ok`。
- [ ] **Step 6:** 實作 renderer 的最小接線和 `readConfiguration` 的移除，更新受影響的既有測試（`readWhenMainCan.test.ts`、`registerMappingToMain.test.ts`、`RegisterConfig.test.tsx`、`pointTableUndo.test.ts`、`pointTableCommands.test.ts`、MCP 的 `tools.test.ts` 和 `fakeContext.ts`）。斷言的是已移除行為的測試直接刪除，不改寫成空殼。
- [ ] **Step 7:** 跑 `yarn lint && yarn typecheck && yarn test`，預期全部通過，包含 `conformance.test.ts`。
- [ ] **Step 8:** Commit：`feat: read every group on its own and report each group's status`

---

### Task 3: Client store 的群組操作、undo、移除工具列範圍

**模型：** Opus

**Files:**

- Modify: `src/shared/types/client.ts`（`RegisterConfigSchema` 移除 `address`、`length`）、`src/shared/default.ts`、`src/shared/migrations/client/zustand.ts`、`src/main/state.ts`
- Modify: `src/renderer/src/context/client.zustand.ts`、`client.zustand.types.ts`、`clientUndo.ts`、`undo.zustand.types.ts`、`undo.zustand.helpers.ts`、`projectFile.ts`、`clientConfigFile.ts`、`commands/pointTableHandlers.ts`、`commands/configFileCommandHandlers.ts`、`src/shared/types/rendererCommand.ts`
- Modify: `components/client/RegisterConfig/RegisterConfig.tsx`（只留 `TypeSelect`）、`WriteModal/WriteModal.tsx`（FC15 的範圍改讀所屬群組，完整重做在 Task 7）
- Test: `src/renderer/src/context/__tests__/readGroupActions.test.ts`，並更新 `clientUndo.test.ts`、`configFileActions.test.ts`、`projectFileActions.test.ts`、`persistedAddressValidity.test.ts`

**Interfaces:**

- Consumes: Task 2 的 `setReadGroups`、`readGroups`。
- Produces（都在 `useClientZustand`，都回 `Promise<boolean>`，`false` 代表 main 沒收）:

```ts
addReadGroup(type: RegisterType, draft: { name: string; address: number; length: number; byteOrder?: ByteOrder }): Promise<boolean>
updateReadGroup(type: RegisterType, id: string, changes: Partial<Omit<ReadGroup, 'id'>>): Promise<boolean>
removeReadGroup(type: RegisterType, id: string): Promise<boolean>
setReadGroupHidden(type: RegisterType, id: string, hidden: boolean): Promise<boolean>
hideFailedReadGroups(type: RegisterType): Promise<boolean>
showAllReadGroups(type: RegisterType): Promise<boolean>
replaceReadGroups(type: RegisterType, groups: ReadGroup[], mode: 'replace' | 'append'): Promise<boolean>
autoGroupFromMapping(type: RegisterType, mode: 'replace' | 'append'): Promise<boolean>
// valid.length、setAddress、setLength 移除。setByteOrder 留著，意義是新群組的預設 byte order，不再觸發重讀。
// ClientUndoStep 多一種 { kind: 'readGroups'; value: ReadGroups }；'address' 和 'length' 兩種 field step 移除。
// ClientConfiguration 多 readGroups。
// ClientConfigSnapshotSchema 多 readGroups。
```

- `addReadGroup` 的 `name` 是空字串時用 `readGroupName(...)`。register 類型沒給 `byteOrder` 時用 `byteOrderOf(registerConfig)`。
- 每個操作成功後，被改到或被刪掉的群組在 `useDataZustand` 的 `groupStatuses` 和 `groupRows` 裡的項目一併清掉。改名和切換 `hidden` 不清。
- `client_apply_point_table` 的 renderer handler 改成：套用 mapping 之後，對有點位的每種類型呼叫 `autoGroupFromMapping(type, 'replace')`，整件事是一個 undo step。

- [ ] **Step 1: 寫 `readGroupActions.test.ts` 的失敗測試**：
  - `addReadGroup('coils', {name:'', address:5, length:2})` 之後，群組名稱是 `'Coils 5–6'`、沒有 `byteOrder`；`window.api.setReadGroups` 收到的就是 store 最後的值。
  - `addReadGroup('holding_registers', ...)` 沒給 `byteOrder`、預設是 `CDAB` 時，群組的 `byteOrder` 是 `'CDAB'`。
  - `window.api.setReadGroups` 回 `undefined` 時，八個操作都回 `false` 且 `readGroups` 不變。
  - `updateReadGroup` 改 `length` 後該群組的 `groupStatuses`、`groupRows` 被清掉；只改 `name` 時不清。
  - `hideFailedReadGroups` 只把 outcome 是 `exception`、`timeout`、`error` 的群組設成 `hidden`；`showAllReadGroups` 全部取消。
  - `autoGroupFromMapping('holding_registers', 'append')` 把新群組接在既有群組後面；`'replace'` 取代。
  - 每個操作各產生一個 undo step，`undoClient()` 之後 `readGroups` 和送給 main 的值都回到操作前。
  - 載入一個帶 `readGroups` 的 config 檔之後 undo，回到載入前的群組。
- [ ] **Step 2:** 跑 `yarn vitest run src/renderer/src/context/__tests__/readGroupActions.test.ts`，預期失敗。
- [ ] **Step 3:** 實作上面的操作、undo step、config 和 project 的匯入匯出、point table handler。
- [ ] **Step 4:** 從 `RegisterConfigSchema`、`defaultRegisterConfig`、`AppState.updateRegisterConfig`、undo 的 field 清單移除 `address` 和 `length`；`migrateClientState` 的 v4→v5 步驟在產生群組之後刪掉這兩個欄位；刪掉 `RegisterConfig.tsx` 的 `Address`、`Length`、`ReadConfiguration` 和 `isReadLengthGiven`。
- [ ] **Step 5:** 跑 `yarn lint && yarn typecheck && yarn test`，預期全部通過。
- [ ] **Step 6:** Commit：`feat: edit read groups from the client store and drop the toolbar range`

---

### Task 4: 版面：連線指示、Type 分頁、群組清單、群組編輯框

**模型：** Opus

**Files:**

- Create: `components/client/ConnectionIndicator/ConnectionIndicator.tsx`、`components/client/TypeTabs/TypeTabs.tsx`、`components/client/ReadGroupList/ReadGroupList.tsx`、`ReadGroupRow.tsx`、`ReadGroupDialog.tsx`、`readGroupDialog.zustand.ts`、`AutoGroupDialog.tsx`，以及各自的 `__tests__/`
- Modify: `containers/Client.tsx`、`context/layout.zustand.ts`、`layout.zustand.types.ts`、`MenuButton/MenuConnectionOptions.tsx`、`e2e/fixtures/helpers.ts`
- Delete: `components/client/RegisterConfig/`、`RegisterGridToolbar/ToggleEndianButton.tsx`
- Test: `e2e/specs/01-main/45-read-groups.spec.ts`

**Interfaces:**

- Consumes: Task 3 的群組操作；Task 2 的 `groupStatuses`、`connectionHealth`；Task 1 的 `tallyReadGroups`、`connectionIndicatorState`、`readGroupName`、`readGroupProblem`。
- Produces:
  - `useLayoutZustand` 加 persist（storage key `layout.zustand`），存 `groupListCollapsed: boolean`、`staleAfterSeconds: number`（預設 10），以及 Task 5 會加的欄位。`appType`、`hideHomeButton`、`version` 不存。
  - `useLayoutZustand` 的 `scrollToGroupId: string | undefined` 和 `requestScrollToGroup(id)`，Task 5 的表格會讀它。
  - testid：`connection-indicator`（帶 `data-state` 屬性，值是 `ConnectionIndicatorState`）、`type-tab-<type>`、`type-tab-<type>-ok`、`-exception`、`-timeout`、`-unread`（文字是群組數）、`group-list`、`group-list-toggle`、`group-row-<index>`（帶 `data-outcome`，值是 `ok`、`exception`、`timeout`、`error` 或 `unread`）、`group-hide-<index>`、`group-edit-<index>`、`group-delete-<index>`、`group-status-<index>`、`group-add-btn`、`group-hide-failed-btn`、`group-show-all-btn`、`group-auto-btn`、`group-auto-replace-btn`、`group-auto-append-btn`、`group-name-input`、`group-address-input`、`group-length-input`、`group-byte-order-select`、`group-error`、`group-submit-btn`、`group-cancel-btn`、`stale-after-input`。`<index>` 是群組在目前類型清單裡的順序，從 0 起算。
  - e2e helper：`selectRegisterType(p, name)` 改成點分頁；新增 `addReadGroup(p, {address, length, name?, byteOrder?})`、`setOnlyReadGroup(p, address, length)`；`readRegisters(p, address, length)` 改成呼叫 `setOnlyReadGroup` 再按 Read。`setReadConfiguration`、`setClientEndianness` 兩個 helper 刪除。

行為照規格的「上方工具列」「Type 分頁」「群組清單」「群組編輯框」「Byte order」五節。補充：

- 連線指示每秒更新一次顯示的秒數，計時器只在 `connected` 或 `stale` 時跑。
- 編輯框的位址輸入照 `addressBase` 顯示和解析，底下註明 `0-based` 或 `1-based`。`readGroupProblem` 有回傳時顯示在 `group-error`，送出鈕 disabled。
- Byte order 選項旁的 hex 是 float32 1.0 在該排序下的四個 byte，用 `createRegisters('float', 1, byteOrderFlags(order))` 算，不寫死。
- 掃描進行中，群組清單和分頁跟現有工具列一樣不可操作。

- [ ] **Step 1: 寫 component 的失敗測試**：
  - `ReadGroupDialog`：新增模式預填 `'Coils 0–9'` 之類的名稱，改長度時名稱跟著變，手動改過名稱後不再跟著變，名稱清空送出時用自動名稱，編輯模式不動既有名稱；長度 126 的 holding 群組顯示錯誤且送出鈕 disabled；coil 類型不顯示 `group-byte-order-select`。
  - `TypeTabs`：兩個 exception 加一個 timeout 的類型同時顯示兩個標示；全部 ok 顯示 ok 標示；有 unread 且沒有失敗時顯示 unread 標示；沒有群組時四個標示都不存在；隱藏的群組照算。
  - `ConnectionIndicator`：protocol 是 `ModbusRtu` 時不渲染；`data-state` 跟著 `connectionIndicatorState` 的回傳值。
  - `ReadGroupRow`：點擊隱藏的群組會先呼叫 `setReadGroupHidden(type, id, false)` 再呼叫 `requestScrollToGroup(id)`。
- [ ] **Step 2:** 跑 `yarn vitest run src/renderer/src/components/client`，預期新測試失敗。
- [ ] **Step 3:** 實作 components、layout store 的 persist、`Client.tsx` 的新版面，刪掉舊的 `RegisterConfig/` 和 `ToggleEndianButton.tsx`。
- [ ] **Step 4:** 跑 `yarn lint && yarn typecheck && yarn test`，預期通過。
- [ ] **Step 5: 更新 `e2e/fixtures/helpers.ts`，寫 `45-read-groups.spec.ts`**：新增三個群組並看到三列；編輯第二個的長度；刪除第三個；隱藏第一個後 `group-show-all-btn` 出現；切到另一個分頁清單是空的且顯示空狀態的兩個按鈕；連上 ModKit 自己的 server 並 Read 之後，`group-row-0` 的 `data-outcome` 是 `ok`、`type-tab-holding_registers-ok` 的文字是群組數、`connection-indicator` 的 `data-state` 是 `connected`；重開 app 後群組還在。
- [ ] **Step 6:** 跑 `yarn electron-vite build && yarn playwright test e2e/specs/01-main/45-read-groups.spec.ts`，預期通過。
- [ ] **Step 7:** Commit：`feat: add the connection indicator, type tabs and the read group list`

---

### Task 5: 分組表格和 View 選單

**模型：** Opus

**Files:**

- Create: `RegisterGrid/gridRows.ts`、`RegisterGrid/GroupHeaderRow.tsx`、`RegisterGridToolbar/ViewMenu/ViewMenu.tsx`、`RegisterGrid/__tests__/gridRows.test.ts`
- Modify: `RegisterGrid/RegisterGrid.tsx`、`BitMapRow.tsx`、`columns/*.tsx`（`RegisterData` 改成 `GridPointRow`）、`columns/hex.tsx`、`RegisterGridToolbar/RegisterGridToolbar.tsx`、`MenuButton/MenuButton.tsx`、`AddressBaseInput.tsx` 的使用處、`context/layout.zustand.ts`、`context/data.zustand.ts`（刪掉暫時的 `registerData` 推導）、`e2e/fixtures/helpers.ts`
- Delete: `RegisterGridToolbar/RawButton.tsx`、`MenuButton/MenuRegisterOptions.tsx`、`columns/groupIndex.tsx`、`columns/groupEnd.tsx`
- Test: `e2e/specs/01-main/46-read-group-failures.spec.ts`、`47-view-menu.spec.ts`

**Interfaces:**

- Consumes: Task 2 到 4 的 store 欄位；Task 4 的 `scrollToGroupId`。
- Produces:

```ts
// gridRows.ts
export interface GridHeaderRow { kind: 'header'; id: string; groupId: string } // id 是 `header:${groupId}`
export interface GridPointRow {
  kind: 'point'
  id: string // `${groupId}:${address}`
  groupId: string
  address: number
  byteOrder: ByteOrder | undefined
  data: RegisterData | undefined // 群組不是 'ok' 或還沒讀過時是 undefined
}
export type GridRow = GridHeaderRow | GridPointRow
export const buildGridRows: (input: {
  type: RegisterType
  groups: readonly ReadGroup[]
  statuses: Record<string, ReadGroupStatus | undefined>
  rowsByGroup: Record<string, RegisterData[] | undefined>
  mapping: RegisterMapObject
  mappedPointsOnly: boolean
}) => GridRow[]

// useLayoutZustand（persist）
clientColumns: Record<RegisterType, Record<string, boolean>>
setClientColumn(type: RegisterType, column: string, visible: boolean): void
mappedPointsOnly: boolean
```

- testid：`view-menu-btn`、`view-address-base-0`、`view-address-base-1`、`view-default-byte-order-select`、`view-column-<column>`、`view-advanced-mode`、`view-64bit`、`view-raw-values`、`view-mapped-only`、`group-header-<index>`（帶 `data-outcome`）、`group-header-status-<index>`。
- `<column>` 的值：`dataType`、`scalingFactor`、`interpolation`、`hex`、`binary`、`comment`、`write`、`control`。
- e2e helper：`cellLocator(p, address, field, groupIndex = 0)` 改用 `[data-id$=":${address}"]` 在指定群組裡找列，`cell`、`expectCell`、`expectCellContains`、`scrollToRow` 跟著改；`setAdvancedMode`、`setClientRawMode` 改走 View 選單。

行為照規格的「表格」「View 選單」兩節。補充：

- 標題列用 `slots.row` 渲染，跟 `BitMapRow` 現在的做法一樣，不引進 row grouping。
- `data` 是 `undefined` 的列，`Value`、`Bit`、`Hex`、`Binary` 和所有解碼欄都是空白，`Data type`、`Scaling`、`Comment`、`Write`、`Control` 照常。
- 表格的位址欄標題是 `Address (0-based)` 或 `Address (1-based)`。
- `mappedPointsOnly` 打開時：register 類型只留有 data type 的位址，多 word 的值只占起始位址那一列；bit 類型只留有 Comment 的位址。標題列永遠保留。
- `scrollToGroupId` 一變，表格捲到 `header:${id}` 那一列，然後清掉它。
- `ScanRegisters` 開始掃描時仍然自動開啟 `advancedMode`。

- [ ] **Step 1: 寫 `gridRows.test.ts` 的失敗測試**：
  - 兩個可見群組，第一個 `ok`、第二個 `timeout` 而且 `rowsByGroup` 裡還留著上一輪的資料：第二個群組的每一列 `data` 都是 `undefined`。
  - `exception`、`error`、沒有狀態這三種情況同樣得到 `data: undefined`。
  - 隱藏的群組不產生任何列。
  - 兩個群組都包含位址 5：輸出裡有兩列位址 5，`id` 不同，各自帶自己群組的 `data` 和 `byteOrder`。
  - 列的順序是清單順序，每個群組的標題列在它的點之前。
  - `mappedPointsOnly`：holding 群組 `[0,10]`、mapping 只有位址 2 是 `float`，輸出是一個標題列加位址 2 一列；coil 群組只留有 comment 的位址。
- [ ] **Step 2:** 跑 `yarn vitest run src/renderer/src/components/client/ClientGrids/RegisterGrid/__tests__/gridRows.test.ts`，預期失敗。
- [ ] **Step 3:** 實作 `gridRows.ts`，再把 `RegisterGrid.tsx` 和 `columns/` 改成讀 `GridRow`，實作 `GroupHeaderRow`、View 選單、欄位的 persist，刪掉 `data.zustand` 裡 Task 2 留下的暫時推導。
- [ ] **Step 4:** 更新 `columns/__tests__/`、`WriteModal/__tests__/` 等受影響的測試，跑 `yarn lint && yarn typecheck && yarn test`，預期通過。
- [ ] **Step 5: 寫 `46-read-group-failures.spec.ts`**，用 server 的 fault rules（`e2e/specs/01-main/42-mcp-fault-injection.spec.ts` 和 `43-fault-rules-editor.spec.ts` 是範例）：holding 三個群組，對第一個的範圍下 `exception` code 2，對第二個下 `no_response`，第三個正常。先 Read 一次全部成功並記下第一個群組某一格的值，再套上 fault rules 後 Read：
  - 第一個標題列 `data-outcome` 是 `exception`，狀態文字含 `2`；第二個是 `timeout`；第三個是 `ok`。
  - 第一、二個群組的 `Value` 格是空字串，第三個群組的值還在。這就是反目標「失敗的群組還在顯示數值」的斷言。
  - `connection-indicator` 的 `data-state` 仍是 `connected`，連線按鈕仍是已連線的狀態。
  - `type-tab-holding_registers-exception` 和 `-timeout` 的文字都是 `1`。
  - `group-hide-failed-btn` 之後表格只剩第三個群組。
- [ ] **Step 6: 寫 `47-view-menu.spec.ts`**：切 address base 後表格標題和群組清單的範圍都變；取消勾選 `hex` 後欄位消失，重開 app 後仍然不在，而且 Coils 分頁的欄位設定不受影響；`view-mapped-only` 打開後未設定 data type 的列消失；Coils 分頁沒有 `view-default-byte-order-select`、`view-advanced-mode`、`view-raw-values`。
- [ ] **Step 7:** 跑 `yarn electron-vite build && yarn playwright test e2e/specs/01-main/45-read-groups.spec.ts e2e/specs/01-main/46-read-group-failures.spec.ts e2e/specs/01-main/47-view-menu.spec.ts`，預期通過。
- [ ] **Step 8:** Commit：`feat: draw the grid by read group and gather the display settings in a view menu`

---

### Task 6: 掃描群組

**模型：** Opus

**Files:**

- Modify: `context/data.zustand.ts`、`data.zustand.types.ts`、`RegisterGrid/gridRows.ts`、`GroupHeaderRow.tsx`、`ReadGroupList/ReadGroupList.tsx`、`ScanRegisters/ScanRegisters.tsx`、`ClearButton.tsx`
- Test: `context/__tests__/scanGroup.test.ts`、`gridRows.test.ts`、`e2e/specs/01-main/48-scan-group.spec.ts`，並更新 `11-scan-registers.spec.ts`

**Interfaces:**

- Consumes: Task 5 的 `buildGridRows`；Task 3 的 `replaceReadGroups`；Task 1 的 `groupsFromAddresses`。
- Produces:

```ts
export interface ScanGroup {
  type: RegisterType
  range: [number, number] // 掃描的起訖位址
  scannedAt: number
  rows: RegisterData[]
}
// useDataZustand
scanGroups: Record<RegisterType, ScanGroup | undefined>
clearScanGroup(type: RegisterType): void
// buildGridRows 的 input 多 scanGroup?: ScanGroup；它的列排在最前面，
// 標題列 id 是 'header:scan'，點的 id 是 `scan:${address}`。
// useClientZustand
convertScanGroup(type: RegisterType): Promise<boolean> // groupsFromAddresses 之後 replaceReadGroups(type, groups, 'append')，成功就清掉掃描群組
```

- testid：`scan-group-row`、`scan-group-header`、`scan-group-convert-btn`、`scan-group-clear-btn`。
- 掃描群組用 `theme.palette.info` 的顏色，不用 warning。
- 掃描群組不進 `readGroups`，所以 main 不會輪詢它，它也不進 config 檔。
- 開始一次新的掃描時，該類型的舊掃描群組被取代。掃描中 `register_data` 的列照現有的 100 ms 批次寫進 `scanGroups[type].rows`。

- [ ] **Step 1: 寫失敗測試**：`scanGroup.test.ts` 斷言掃描中收到的 `register_data` 進 `scanGroups[type].rows` 而不是任何群組；第二次掃描取代第一次；`convertScanGroup` 對位址 `[0,1,2,10,11]` 產生的群組等於 `groupsFromAddresses` 的結果並清掉掃描群組；`window.api.setReadGroups` 被拒絕時掃描群組留著。`gridRows.test.ts` 加一條：有 `scanGroup` 時它的列在所有一般群組之前。
- [ ] **Step 2:** 跑 `yarn vitest run src/renderer/src/context/__tests__/scanGroup.test.ts`，預期失敗。
- [ ] **Step 3:** 實作。
- [ ] **Step 4:** 跑 `yarn lint && yarn typecheck && yarn test`，預期通過。
- [ ] **Step 5:** 寫 `48-scan-group.spec.ts`（掃描後 `scan-group-row` 在清單最上方、顯示範圍和找到的點數；polling 時 transaction log 沒有掃描範圍的 request；`scan-group-convert-btn` 之後掃描群組消失、一般群組出現；`scan-group-clear-btn` 清掉），並把 `11-scan-registers.spec.ts` 改成新的 UI。
- [ ] **Step 6:** 跑 `yarn electron-vite build && yarn playwright test e2e/specs/01-main/11-scan-registers.spec.ts e2e/specs/01-main/48-scan-group.spec.ts`，預期通過。
- [ ] **Step 7:** Commit：`feat: hold scan results in a scan group that can become read groups`

---

### Task 7: 寫入控制

**模型：** Opus

**Files:**

- Create: `columns/control.tsx`、`components/client/WriteCoilsDialog/WriteCoilsDialog.tsx`、`writeCoilsDialog.zustand.ts`、`__tests__/`
- Modify: `columns/write.tsx`、`columns/index.tsx`、`WriteModal/WriteModal.tsx`、`writeModal.zustand.ts`、`GroupHeaderRow.tsx`、`ReadGroupRow.tsx`、`context/data.zustand.ts`、`e2e/fixtures/helpers.ts`
- Test: `WriteCoilsDialog/__tests__/`、`WriteModal/__tests__/`、`e2e/specs/01-main/49-group-write-control.spec.ts`，並更新 `09-write-operations.spec.ts`

**Interfaces:**

- Consumes: Task 2 的 `window.api.write` 回傳 `WriteOutcome | undefined` 和 `byteOrder` 參數；Task 5 的 `GridPointRow`。
- Produces:

```ts
// useDataZustand
writeResults: Record<string, { ok: boolean; message: string; at: number } | undefined> // key 是 groupId
setWriteResult(groupId: string, result: { ok: boolean; message: string }): void
dismissWriteResult(groupId: string): void
```

- testid：`coil-on-<address>`、`coil-off-<address>`（各帶 `data-active`）、`coil-confirm-btn`、`coil-cancel-btn`、`group-write-multiple-<index>`（清單列）、`group-header-write-multiple-<index>`（標題列）、`write-coils-from-input`、`write-coils-to-input`、`write-coils-cell-<address>`（帶 `data-value`，值是 `1`、`0` 或 `?`）、`write-coils-all-on-btn`、`write-coils-all-off-btn`、`write-coils-reset-btn`、`write-coils-truncated`、`write-coils-submit-btn`、`write-register-byte-order`、`write-register-hex`、`group-write-result-<index>`、`group-write-result-dismiss-<index>`。同一個位址在兩個群組出現時，`coil-on-<address>` 會有兩個，e2e 用 `.nth()` 或在群組範圍內找。

行為照規格的「寫入控制」一節。補充：

- 寫入欄和 `Control` 欄只在未連線時 disabled。Polling 中可以寫（main 這一側在 Task 2 已經放行），所以 `columns/write.tsx` 現有的 `z.clientState.polling` 條件要拿掉。
- `ON / OFF` 的三態：該列 `data` 是 `undefined` 時兩顆都是中性，`data.bit` 是 true 時 `ON` 的 `data-active` 是 `true`。
- 確認框確認後送 FC5（`single: true`）。
- FC15 視窗的範圍限定在群組內。群組長度超過 `MAX_WRITE_BITS` 時，預設範圍是前 `MAX_WRITE_BITS` 點並顯示 `write-coils-truncated`。群組沒有成功讀取紀錄時每格是 `?`，範圍內還有 `?` 時送出鈕 disabled。`Reset` 回到開啟視窗時的值。
- Holding 的寫入視窗用該列的 `byteOrder`，`write-register-hex` 顯示 `createRegisters(dataType, value, byteOrderFlags(byteOrder))` 的結果，送出時把 `byteOrder` 帶進 `window.api.write`。
- 寫入結果寫進 `writeResults[groupId]`，顯示在標題列最後面，10 秒後自動清掉，也可以按關閉鈕清掉。它不改變 `groupStatuses`。

- [ ] **Step 1: 寫失敗測試**：
  - `WriteCoilsDialog`：長度 2000 的群組開啟時範圍是 `MAX_WRITE_BITS` 點且提示可見；沒有讀取紀錄時每格 `data-value` 是 `?` 且送出鈕 disabled，按 `write-coils-all-off-btn` 後可送出；送出的 `window.api.write` 參數是 `{type:'coils', address: 起點, value: [...], single: false}`；`Reset` 回到初始值。
  - `control` 欄：`data` 是 `undefined` 時兩顆的 `data-active` 都是 `false`；確認後 `window.api.write` 收到 `single: true` 和單一元素的陣列；取消時沒有呼叫。
  - `WriteModal`：byte order 是 `CDAB` 的列寫 float 1.0，`write-register-hex` 顯示 `0000 3F80`，`window.api.write` 收到 `byteOrder: 'CDAB'`。
  - `window.api.write` 回 `{written: true, error: 'x'}` 時 `writeResults[groupId].ok` 是 `false`；10 秒後該項被清掉（用 fake timers）。
- [ ] **Step 2:** 跑 `yarn vitest run src/renderer/src/components/client`，預期新測試失敗。
- [ ] **Step 3:** 實作。
- [ ] **Step 4:** 跑 `yarn lint && yarn typecheck && yarn test`，預期通過。
- [ ] **Step 5:** 寫 `49-group-write-control.spec.ts`（polling 中按 `coil-on-5`、確認，server 端該 coil 變 1，client 該列的 `Bit` 在不按 Read 的情況下變 1；對讀取失敗的群組（用 fault rule 只擋 read 方向）仍然能寫入，server 端收到；FC15 視窗寫四個 coil；同一個 holding 位址在 `ABCD` 和 `CDAB` 兩個群組裡，從 `CDAB` 那一列寫 float，server 收到的 word 順序是 `CDAB`），並把 `09-write-operations.spec.ts` 和 helper `writeRegister`、`writeCoil`、`writeCoilsFc15` 改成新的 UI。
- [ ] **Step 6:** 跑 `yarn electron-vite build && yarn playwright test e2e/specs/01-main/09-write-operations.spec.ts e2e/specs/01-main/49-group-write-control.spec.ts`，預期通過。
- [ ] **Step 7:** Commit：`feat: write coils and holding registers from a read group`

---

### Task 8: MCP 工具

**模型：** Sonnet

**Files:**

- Create: `src/main/modules/mcp/tools/readGroups.ts`
- Modify: `src/main/modules/mcp/tools/client.ts`、`configFiles.ts`、`registry.ts`、`resources.ts`、`prompts.ts`、`src/shared/types/rendererCommand.ts`、`src/renderer/src/commands/rendererCommandHandlers.ts`、`pointTableHandlers.ts`、`docs/mcp.md`
- Test: `src/main/modules/mcp/__tests__/readGroupTools.test.ts`、`tools.test.ts`、`pointTableTools.test.ts`、`src/__tests__/mcpConfigTools.test.ts`、`e2e/specs/01-main/50-mcp-read-groups.spec.ts`，並更新 `37` 到 `40` 的 MCP spec

**Interfaces:**

- Consumes: Task 2 的 `client.read`、`client.groupStatuses`、`appState.readGroups`；Task 3 的群組操作（透過 renderer command）。
- Produces（MCP 工具）:
  - `client_list_read_groups`：唯讀，回每種類型的群組，每個群組附 `status`（沒讀過時是 `null`）。
  - `client_add_read_group`：`{ registerType, address, length, name?, byteOrder?, notation? }`。
  - `client_update_read_group`：`{ id, name?, address?, length?, byteOrder?, hidden? }`。
  - `client_remove_read_group`：`{ id }`。
  - 三個寫入工具走 renderer command（新增 `client_add_read_group`、`client_update_read_group`、`client_remove_read_group` 三個 command 名稱），所以 store、undo、persist 都跟 UI 操作一致；它們受 `allowWrites` 管制的方式跟 `client_set_connection` 相同。
  - `client_get_config` 多 `readGroups`。
  - `client_read_points` 多一個選填輸入 `registerType`（預設是 client 目前選的類型），讀全部群組，回該類型的 `groups: [{ id, name, address, length, byteOrder, status, rows }]`；`readConfiguration` 欄位移除；該類型每個群組都失敗時 `isError: true`。
  - `client_apply_point_table` 的說明文字改成描述群組；回傳多 `readGroups`。

- [ ] **Step 1: 寫 `readGroupTools.test.ts` 的失敗測試**：`client_list_read_groups` 對一個 ok、一個 timeout、一個沒讀過的群組回對應的 `status`；`client_add_read_group` 對長度 126 的 holding 群組回 tool error 且沒有送出 renderer command；`allowWrites` 關閉時三個寫入工具被拒絕；`client_read_points` 在一個群組失敗、一個成功時 `isError` 不是 true，失敗的群組 `rows` 是空陣列。
- [ ] **Step 2:** 跑 `yarn vitest run src/main/modules/mcp`，預期新測試失敗。
- [ ] **Step 3:** 實作工具、renderer command 和 handler，更新 `docs/mcp.md`、`resources.ts`、`prompts.ts` 裡提到 read configuration、read window、register type/address/length 的段落。
- [ ] **Step 4:** 跑 `yarn lint && yarn typecheck && yarn test`，預期通過。
- [ ] **Step 5:** 寫 `50-mcp-read-groups.spec.ts`（透過 MCP 新增群組後 UI 的清單出現它；`client_read_points` 回的群組狀態跟 UI 一致；`client_apply_point_table` 之後清單的群組等於「依點位自動分組」的結果），並更新 `37` 到 `40` 的 MCP spec。
- [ ] **Step 6:** 跑 `yarn electron-vite build && yarn playwright test e2e/specs/01-main/3[6-9]-*.spec.ts e2e/specs/01-main/4[0-2]-*.spec.ts e2e/specs/01-main/50-mcp-read-groups.spec.ts`，預期通過。
- [ ] **Step 7:** Commit：`feat: expose read groups through the mcp tools`

---

### Task 9: e2e 收尾、migration 的端到端測試、文件

**模型：** Sonnet

**Files:**

- Modify: `e2e/specs/01-main/` 和 `02-standalone/` 裡仍然失敗的 spec、`e2e/specs/03-presentation/01-feature-tour.spec.ts`、`e2e/fixtures/helpers.ts`、`e2e/fixtures/config-files/`、`docs/manual/README.md`
- Create: `e2e/specs/01-main/51-read-group-migration.spec.ts`、`e2e/fixtures/config-files/client-v3-toolbar-range.json`
- Delete: `e2e/specs/01-main/29-read-on-read-configuration.spec.ts`（它斷言的功能已移除），`15-client-toolbar.spec.ts` 依新 UI 重寫

**Interfaces:**

- Consumes: 前面所有 Task 的 testid 和 helper。
- Produces: `yarn verify` 通過。

- [ ] **Step 1:** 跑 `yarn test:e2e`，把失敗的 spec 檔名列出來。
- [ ] **Step 2:** 逐檔修。只改選擇器和操作步驟，不改斷言的意義。一個 spec 斷言的是已移除的行為（read configuration 開關、工具列的位址和長度、`ToggleEndianButton`）時，改成斷言取代它的行為；沒有對應行為的才刪，刪除的清單寫進 commit 訊息。
- [ ] **Step 3: 寫 `51-read-group-migration.spec.ts`**：載入 `client-v3-toolbar-range.json`（版本 3，`registerConfig` 是 `{type:'holding_registers', address:100, length:20}`，`littleEndian: true`），斷言 Holding Registers 有一個群組、範圍 `100–119`、byte order 標籤是 `CDAB`，其他三個分頁沒有群組；連上 server 按 Read，transaction log 最新一筆是 FC3、位址 100、而且這一次 Read 只產生一筆 transaction；存檔後的 JSON `version` 是 4 且有 `readGroups`。
- [ ] **Step 4:** 更新 `03-presentation` 的場景到能跑完，跑 `yarn presentation` 重新產生截圖，更新 `docs/manual/README.md` 裡描述 read configuration、位址和長度欄位、endian 按鈕的段落。
- [ ] **Step 5:** 跑 `yarn verify`，預期通過。把最後一行輸出貼進回報。
- [ ] **Step 6:** Commit：`test: move the e2e suite onto read groups`

---

## 規格對照

| 規格章節                              | Task                                                |
| ------------------------------------- | --------------------------------------------------- |
| 目標 1、群組編輯框                    | 1、3、4                                             |
| 目標 2、輪詢                          | 2、4、5                                             |
| 目標 3、上方工具列的連線指示          | 1、2、4                                             |
| 目標 4、反目標 1                      | 2（`rows` 為空）、5（`data: undefined`、`46` spec） |
| 目標 5、View 選單                     | 5                                                   |
| 目標 6、Config 與 migration、反目標 3 | 1、2（等價性測試）、9（`51` spec）                  |
| 反目標 2                              | 2、5（`46` spec）                                   |
| Type 分頁                             | 4                                                   |
| 群組清單                              | 4、7（Write multiple 入口）                         |
| 表格                                  | 5                                                   |
| 圖示                                  | 4、5、6、7                                          |
| 掃描暫存器的結果                      | 6                                                   |
| 寫入控制                              | 2、7                                                |
| Byte order                            | 1、2、4、7                                          |
| 交給實作者決定：MCP 工具              | 8                                                   |
| 交給實作者決定：e2e 重寫              | 4 到 9                                              |
