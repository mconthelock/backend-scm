# แผนลำดับขั้นตอนการพัฒนาและขึ้นระบบ (Implementation Plan & Office Cutover Runbook)

แผนนี้จัดทำขึ้นเพื่อให้สามารถพัฒนาและทดสอบครบทุก Flow บนเครื่อง **Home Test (`HOST="HOME"` : MySQL + MySQL)** และนำไปรันซ้ำบนระบบ **Office (`HOST="AMEC"` : SQL Server + Oracle)** ได้อย่างแม่นยำโดยไม่ตกหล่น

> [!IMPORTANT]
> **หลักการสำคัญสำหรับการทำงาน 2 Environment (`HOME` vs `AMEC`)**
> 1. **แยกไฟล์ SQL Migration ตาม Dialect ทุกครั้ง** (ไม่แก้ DB ด้วยมือแบบไม่มีสคริปต์) เพื่อให้ตอนเข้า Office สามารถรันไฟล์ SQL ตามลำดับได้ทันที:
>    - `backend-scm/sql/migrations/mysql/` (สำหรับทดสอบที่บ้าน)
>    - `backend-scm/sql/migrations/mssql/` (สำหรับ SQL Server ที่ Office)
>    - `api/sql/migrations/mysql/` (สำหรับทดสอบที่บ้าน)
>    - `api/sql/migrations/oracle/` (สำหรับ Oracle ที่ Office)
> 2. **เขียน TypeORM Query แบบ Dialect-Safe เท่านั้น**:
>    - หลีกเลี่ยง Raw SQL ที่มีฟังก์ชันเฉพาะ DB (`NOW()`, `GETDATE()`, `SYSDATE`, `LIMIT`, `TOP`) — ให้ส่ง `new Date()` จาก Node.js และใช้ TypeORM QueryBuilder (`take`/`skip`) แทน
>    - ใช้ชื่อคอลัมน์ตัวพิมพ์ใหญ่ทั้งหมด (`UPPER_CASE`) เพื่อให้ตรงกับ Oracle และ SQL Server

---

## Phase 1: เตรียม Database Migrations & Master Data (ทั้ง 2 ฝั่ง)

### 1.1 ฝั่ง `backend-scm` (MySQL Test & SQL Server Office)
สร้างไฟล์ Migration แบบ Idempotent (รันซ้ำได้ปลอดภัย) ทั้ง 2 dialect:
- [ ] `001_alter_orders_approval_columns.sql`
  - เพิ่มคอลัมน์ใน `ORDERS`: `PARENT_ORD_ID`, `WF_NFRMNO`, `WF_VORGNO`, `WF_CYEAR`, `WF_CYEAR2`, `WF_NRUNNO`, `APPROVED_AT`, `APPROVED_BY`
  - เพิ่ม Index `IDX_ORDERS_WF_KEY` และ `IDX_ORDERS_PARENT`
- [ ] `002_create_po_approval_rules.sql`
  - สร้างตาราง `PO_APPROVAL_RULES` (`RULE_ID`, `ORD_TYPE`, `VND_TYPE`, `MIN_AMOUNT`, `MAX_AMOUNT`, `REQUIRE_APPROVAL`, `PRIORITY`, `DESCRIPTION`, `IS_ACTIVE`, `UPDATED_AT`)
  - Seed ข้อมูล Rule เริ่มต้นที่แปลงมาจาก Stored Procedure `ORDERS_CREATE_APPROVE` (เก็บรายการ `ORD_TYPE` ทั้งหมดของ Office ไว้ในไฟล์ seed แยกต่างหาก)
- [ ] `003_create_po_sync_outbox_and_events.sql`
  - สร้างตาราง `PO_SYNC_OUTBOX` (ขาออก SQL Server → Oracle)
  - สร้างตาราง `PO_APPROVAL_EVENTS` (Idempotency Log ขาเข้า Oracle → SQL Server)
- [ ] `004_update_orders_export_as400_view.sql` *(สำหรับ Office SQL Server)*
  - อัปเดต View `ORDERS_EXPORT_AS400` ให้ใช้ `ORDERS.APPROVED_AT` เป็นเงื่อนไขเวลา `APPV` แทนคอลัมน์/ตารางอนุมัติเดิม

### 1.2 ฝั่ง `api` / Webform (MySQL Test & Oracle Office)
สร้างไฟล์ Migration ทั้ง 2 dialect:
- [ ] `001_register_purpo_formmst.sql`
  - ลงทะเบียน Form Master (`PUR-PO`) ใน `FORMMST` และสายอนุมัติใน `FLOWMST` / `PAPPFLOW`
- [ ] `002_create_purpo_form.sql`
  - สร้างตาราง `PURPO_FORM` (Composite PK: `NFRMNO, VORGNO, CYEAR, CYEAR2, NRUNNO` + `ORD_ID`, `ORD_PONO`, `ORD_DOCREV`, `ORD_REVISION`, `ORD_TYPE`, `VENDORCODE`, `VENDOR_NAME`, `ORD_AMOUNT`, `ORD_CURRENCY`, `BUYER_EMPNO`, `IS_REVISE`, `REMARK`)
- [ ] `003_create_purpo_sync_outbox.sql`
  - สร้างตาราง `PURPO_SYNC_OUTBOX` (`EVENT_ID`, Form Key, `ORD_ID`, `EVENT_TYPE`, `PAYLOAD_JSON`, `STATUS`, `RETRY_COUNT`, `LAST_ERROR`, `CREATED_AT`, `SYNCED_AT`)

---

## Phase 2: พัฒนา `backend-scm` (NestJS — SQL Server / MySQL)

### 2.1 Entities & Status Enum
- [ ] อัปเดต [order-status.enum.ts](file:///Users/onthelock/my/php/src/backend-scm/src/orders/dto/order-status.enum.ts) เพิ่มสถานะ:
  - `DRAFT_APPROVAL = 0`, `PENDING_APPROVAL = 10`, `RETURNED = 11`, `REJECTED = 12`, `CANCELLED = 13`
- [ ] อัปเดต [orders.entity.ts](file:///Users/onthelock/my/php/src/backend-scm/src/entities/table/orders.entity.ts) เพิ่มคอลัมน์ `PARENT_ORD_ID`, `WF_*`, `APPROVED_AT`, `APPROVED_BY`
- [ ] สร้าง Entities ใหม่:
  - `src/entities/table/po-approval-rule.entity.ts` (`PO_APPROVAL_RULES`)
  - `src/entities/table/po-sync-outbox.entity.ts` (`PO_SYNC_OUTBOX`)
  - `src/entities/table/po-approval-event.entity.ts` (`PO_APPROVAL_EVENTS`)

### 2.2 Approval Rule Engine & CSV Import Routing
- [ ] สร้าง `PoApprovalRuleService` สำหรับเช็กเงื่อนไขจากตาราง `PO_APPROVAL_RULES` (เรียงตาม `PRIORITY ASC`, match `ORD_TYPE`, `VND_TYPE`, `MIN_AMOUNT`–`MAX_AMOUNT`)
- [ ] สร้าง/ปรับปรุง CSV Import Service:
  - ถ้า `REQUIRE_APPROVAL = 0` → ตั้ง `ORD_REVISION = 1`, `ORD_LATEST = 1`, `ORD_STATUS = 1 (ISSUED)`, `APPROVED_AT = now` + บันทึก `PO_AUDIT_LOGS`
  - ถ้า `REQUIRE_APPROVAL = 1` → ตั้ง `ORD_REVISION = 0`, `ORD_LATEST = 0`, `ORD_STATUS = 0 (DRAFT_APPROVAL)` + บันทึก `PO_SYNC_OUTBOX` (`CREATE_DRAFT_FORM`) แล้ว trigger ส่งไป `api` ทันที

### 2.3 Internal APIs (เชื่อมกับ `api` และ `form`)
- [ ] สร้าง `InternalApiKeyGuard` (ตรวจ Header `x-internal-api-key` สำหรับ service-to-service communication)
- [ ] `PATCH /api/v1/internal/orders/:ordId/draft`
  - อนุญาตแก้ไข Header/Line Items เฉพาะ PO สถานะ `0 (DRAFT_APPROVAL)`, `11 (RETURNED)`, `12 (REJECTED)`
  - คำนวณ `ORD_AMOUNT` ใหม่และคืนค่า Header Summary กลับไปอัปเดต `PURPO_FORM`
- [ ] `POST /api/v1/internal/orders/approval-callback`
  - ตรวจ Idempotency ใน `PO_APPROVAL_EVENTS` ด้วย `eventId`
  - กรณี `SUBMITTED` → ตั้ง `ORD_STATUS = 10 (PENDING_APPROVAL)`
  - กรณี `RETURNED` → ตั้ง `ORD_STATUS = 11 (RETURNED)`
  - กรณี `REJECTED` → ตั้ง `ORD_STATUS = 12 (REJECTED)`
  - กรณี `APPROVED` (ใน Transaction เดียวกัน):
    - ค้นหา PO เดิมที่มี `ORD_PONO` เดียวกันและ `ORD_LATEST = 1` → ถ้ามีให้ตั้ง `ORD_LATEST = 0`
    - ตั้ง PO ปัจจุบัน: `ORD_REVISION = prevRev + 1`, `ORD_LATEST = 1`, `ORD_STATUS = 1 (ISSUED)`, `APPROVED_AT = approvedAt`, `APPROVED_BY = actorEmpNo`
    - บันทึก `PO_AUDIT_LOGS` และแจ้งเตือน Supplier
- [ ] `POST /api/v1/orders/:ordId/revise` (Post-Approval Revise)
  - ตรวจสอบว่า PO นี้ Approved แล้ว (`ORD_STATUS >= 1`) และไม่มี Draft Revise ค้างอยู่ของ `ORD_PONO` เดียวกัน
  - Clone `ORDERS` + `ORDERS_DETAIL` เป็น `ORD_ID` ใหม่ (`ORD_DOCREV = max + 1`, `ORD_REVISION = currentRev`, `ORD_LATEST = 0`, `ORD_STATUS = 0`, `PARENT_ORD_ID = oldOrdId`)
  - ใส่ `PO_SYNC_OUTBOX` และเรียก `POST /purform/pur-po/draft` สร้าง Webform ใบใหม่ → คืน `formUrl` กลับไปให้ UI redirect
- [ ] เพิ่ม Outbox Retry Worker (`PoOutboxWorker`) รันทุก 1–2 นาที เพื่อส่งรายการ `PO_SYNC_OUTBOX` ที่ `STATUS = 'PENDING'` ซ้ำ (รองรับกรณี Oracle/API ล่มชั่วคราว)
- [ ] อัปเดต Query ฝั่ง Supplier (`findAll`, `search`, `getKpis`) ให้กรองเฉพาะ `ORD_LATEST = 1 AND ORD_REVISION >= 1`

---

## Phase 3: พัฒนา `api` (NestJS Webform API — Oracle / MySQL)

สร้างโมดูลใหม่ `src/webform/purform/pur-po/` ตามโครงสร้างเดียวกับ `pur-nvf`:
- [ ] Entities: `PURPO_FORM`, `PURPO_SYNC_OUTBOX` (ผูกกับ `mitsuConnection`)
- [ ] `POST /purform/pur-po/draft`
  - รองรับ Idempotency ด้วย `(ORD_ID, ORD_DOCREV)` (ป้องกันสร้างฟอร์มซ้ำ)
  - สร้าง `FORM` (`CST = '0'` Draft) + `FLOW` (Step แรกอยู่ที่ Buyer) + `PURPO_FORM` ใน Transaction `mitsuConnection`
  - คืน Form Key + URL `/form/purform/pur-po?no=...&orgNo=...&y=...&y2=...&runNo=...`
- [ ] `PATCH /purform/pur-po/submit`
  - อัปเดต `PURPO_FORM.ORD_AMOUNT` / `REMARK`
  - เดิน Flow จาก Draft (`CST = '0'`) หรือ Return (`STEP_RETURN`) ไปยัง Approver ถัดไป
  - บันทึก `PURPO_SYNC_OUTBOX` (`SUBMITTED`) + ยิง Callback กลับ `backend-scm`
- [ ] `GET /purform/pur-po/pending`
  - Query จาก `FORM` + `FLOW` + `PURPO_FORM` (รองรับทั้ง Approver ตัวจริงและผู้แทนสิทธิ์ `VREPNO`) สำหรับแสดงในหน้า Batch Approve
- [ ] `POST /purform/pur-po/batch-action`
  - รับ array ของ Form Keys + `action` (`APPROVE`, `RETURN`, `REJECT`) + `remark`
  - วนประมวลผล **แยก Transaction ต่อ 1 Form**:
    - เรียก `DoactionFlowService.doAction()`
    - ถ้าจบสายอนุมัติ (`CST = '2'`) หรือ `RETURN` / `REJECT` → Insert `PURPO_SYNC_OUTBOX` ใน Transaction เดียวกัน
    - หลัง Commit → ยิง Callback ไป `backend-scm` (`Fast Path`) ถ้าผ่านให้ mark `SYNCED`
  - คืนผลลัพธ์แยก `succeeded[]` และ `failed[]`
- [ ] `POST /purform/pur-po/recreate-from-rejected`
  - ตรวจสอบว่าฟอร์มเดิมอยู่ในสถานะ `REJECTED` (`CST = '3'`)
  - สร้าง Draft Form ใบใหม่ (`NRUNNO` ใหม่) ผูกกับ `ORD_ID` เดิม และส่งกลับให้ Buyer แก้ไข/Submit
- [ ] เพิ่ม Outbox Retry Worker (`PurpoOutboxWorker`) รันทุก 1–2 นาที ส่งรายการ `PURPO_SYNC_OUTBOX` ที่ค้างกลับ `backend-scm`

---

## Phase 4: พัฒนา `form` UI (`/form/purform/pur-po`)

สร้าง Controller และ Views ในโปรเจค `form`:
- [ ] `application/controllers/purform/PUR-PO/form.php`
  - `main()`: แสดงหน้า Draft/Return (Edit Mode) หรือหน้า View/Approve ตาม `getMode()` และ `checkReturn()`
  - `approveList()`: หน้า **Batch Approve** สำหรับ Approver (Manager / GM)
- [ ] Views:
  - `create.blade.php` / `edit.blade.php`: ดึง Line Items จาก `backend-scm` มาให้ Buyer แก้ไข Qty/Price/DueDate/Comment, แนบไฟล์, กด **Save Draft** หรือ **Submit**
  - `view.blade.php`: แสดงรายละเอียด PO + Flow ประวัติการอนุมัติ + ปุ่ม Approve/Return/Reject (สำหรับ Approver) + ปุ่ม **"แก้ไขและส่งขออนุมัติใหม่"** (กรณี Reject) + ปุ่ม **"Revise PO"** (กรณี Approved แล้ว)
  - `approve_list.blade.php`: ตารางรายการ PO ที่รออนุมัติ (Checkbox เลือกหลายใบ, ดูยอดรวม, กด Preview PO รายใบ, กด **Approve Selected**)

---

## Phase 5: แผนการทดสอบบน Home Test (MySQL) ก่อนนำเข้า Office

ต้องทดสอบครบทั้ง **8 Test Scenarios** และบันทึกผลให้ผ่าน 100%:

| # | Test Scenario | ผลลัพธ์ที่ต้องตรวจสอบ |
| :-: | :--- | :--- |
| 1 | **Auto-Release PO** (Rule `REQUIRE_APPROVAL = 0`) | `ORD_REVISION=1`, `ORD_LATEST=1`, `ORD_STATUS=1`, ไม่มี Webform, แสดงใน Supplier Portal ทันที |
| 2 | **Need Approval PO** (Rule `REQUIRE_APPROVAL = 1`) | `ORD_REVISION=0`, `ORD_LATEST=0`, `ORD_STATUS=0`, มี Draft Form บน Webform อัตโนมัติ, Supplier ยังไม่เห็น |
| 3 | **Draft Edit & Submit** | Buyer แก้ Qty/Price บนหน้าฟอร์ม → `ORDERS_DETAIL` & `PURPO_FORM.ORD_AMOUNT` อัปเดตตรงกัน → `ORD_STATUS=10` |
| 4 | **Return Flow** | Approver กด Return → `ORD_STATUS=11`, `ORD_REVISION` ยังเป็น `0` → Buyer แก้และ Re-submit บนฟอร์มใบเดิมได้ |
| 5 | **Reject & Recreate Flow** | Approver กด Reject → ฟอร์มเดิมปิดจบ (`CST=3`), `ORD_STATUS=12` → Buyer กดสร้างฟอร์มใหม่ผูก `ORD_ID` เดิม, `ORD_REVISION` ยังเป็น `0` |
| 6 | **Batch Approve (หลายใบพร้อมกัน)** | Approver ติ๊ก 3 ใบกด Approve → ทุกใบเปลี่ยนเป็น `ORD_REVISION=1`, `ORD_LATEST=1`, `ORD_STATUS=1`, `APPROVED_AT` ถูกบันทึก |
| 7 | **Post-Approval Revise** | Buyer กด Revise PO ที่ Approved แล้ว → Clone เป็น `ORD_ID` ใหม่ (`DOCREV=2`, `LATEST=0`) + ฟอร์มใหม่; ระหว่างรออนุมัติ Supplier ยังเห็น `Rev.1` → พอ Manager Approve → `Rev.1` เป็น `LATEST=0`, `Rev.2` เป็น `LATEST=1`, `ORD_REVISION=2` |
| 8 | **Resilience / Outbox Retry** | จำลองปิด `backend-scm` ตอน Approver กด Approve → Oracle บันทึกสำเร็จและค้าง `OUTBOX='PENDING'` → เปิด `backend-scm` กลับ → Worker ยิงซ้ำจน `SYNCED` โดยไม่เกิดข้อมูลซ้ำ (Idempotent) |

---

## Phase 6: Office Deployment & Cutover Runbook (SQL Server + Oracle)

ลำดับการทำงานเมื่อนำขึ้นระบบจริงที่ Office (`HOST="AMEC"`):

### ขั้นตอนที่ 1: เตรียม Environment & Backup
- [ ] Backup ตาราง `ORDERS`, `ORDERS_DETAIL` และ Stored Procedure `ORDERS_CREATE_APPROVE` บน SQL Server
- [ ] Export รายการเงื่อนไข `ORD_TYPE` จาก Stored Procedure `ORDERS_CREATE_APPROVE` ตัวจริงใน SQL Server มาใส่ในไฟล์ seed `PO_APPROVAL_RULES`
- [ ] ตั้งค่า `.env` ทั้ง `backend-scm`, `api`, และ `form`:
  - `INTERNAL_API_KEY` (ค่าเดียวกันทั้ง `backend-scm` และ `api`)
  - `WEBFORM_API_URL` (ใน `backend-scm`)
  - `SCM_API_URL` (ใน `api` และ `form`)

### ขั้นตอนที่ 2: รัน Database Migrations (ตามลำดับ)
1. **บน Oracle (`WEBFORM`)**:
   - รัน `api/sql/migrations/oracle/001_register_purpo_formmst.sql` (ลงทะเบียน `PUR-PO` ใน `FORMMST` & `FLOWMST`)
   - รัน `api/sql/migrations/oracle/002_create_purpo_form.sql`
   - รัน `api/sql/migrations/oracle/003_create_purpo_sync_outbox.sql`
2. **บน SQL Server (`AMECSCM`)**:
   - รัน `backend-scm/sql/migrations/mssql/001_alter_orders_approval_columns.sql`
   - รัน `backend-scm/sql/migrations/mssql/002_create_po_approval_rules.sql` + Seed rules จาก SP เดิม
   - รัน `backend-scm/sql/migrations/mssql/003_create_po_sync_outbox_and_events.sql`
   - ตรวจสอบและอัปเดต View `ORDERS_EXPORT_AS400` (`004_update_orders_export_as400_view.sql`)

### ขั้นตอนที่ 3: Deploy Services (ลำดับสำคัญ!)
1. Deploy **`api`** (NestJS Webform) ก่อน → ตรวจ Healthcheck + ทดสอบ `GET /purform/pur-po/pending`
2. Deploy **`backend-scm`** (NestJS) → ตรวจ Healthcheck + ทดสอบ Outbox Worker
3. Deploy **`form`** (`/form/purform/pur-po`) → ตรวจหน้า Edit/View/Batch Approve
4. สลับ Scheduled Job อ่าน CSV จาก `scm` เดิม (หรือแก้ให้ส่งเข้า endpoint Import ของ `backend-scm`)

### ขั้นตอนที่ 4: Smoke Test & Rollback Plan
- [ ] ทดสอบด้วยไฟล์ CSV ทดลอง 2 ใบ (Auto-Release 1 ใบ + Need Approval 1 ใบ) จนจบถึง `export_to_400`
- [ ] **แผน Rollback (หากพบปัญหา)**:
  - ปิด Scheduled Job ใหม่ และเปิด Job `scm` เดิม (`task/Orders::readcsv`) กลับทันที
  - คอลัมน์ใหม่ใน `ORDERS` เป็น `NULLABLE` ทั้งหมด และสถานะเดิม (`1`–`6`) ไม่ถูกเปลี่ยน จึงไม่กระทบการทำงานของระบบ `scm` เดิม
  - PO ที่ค้างใน `PURPO_SYNC_OUTBOX` สามารถตรวจสอบและ reconcile ย้อนหลังได้จากตาราง Outbox โดยไม่สูญหาย
