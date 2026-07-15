# Claude Usage Widget 🦫

วิดเจ็ตลอยหน้าจอ (frameless / โปร่งใส / ลอยบนสุด) แสดงการใช้งาน Claude แบบเรียลไทม์
พร้อมคาปิบาร่า pixel-art ใส่หูฟังโยกอยู่บนหัวการ์ด

แสดง 3 อย่าง:
- **Context window** — context ของแชท Claude Code ที่ active ล่าสุด (อ่านจาก transcript ในเครื่อง)
- **Current session** — โควตาเซสชัน 5 ชั่วโมง
- **Weekly limits, all models** — โควตารายสัปดาห์รวมทุกโมเดล

---

## ความต้องการของเครื่อง

| ต้องมี | ใช้ทำอะไร |
|---|---|
| **Windows** | ตัว launcher (`.vbs`) และ auto-start เป็นของ Windows |
| **Node.js** (LTS) | รัน `claude-usage.js` ดึงข้อมูล usage — โหลดที่ https://nodejs.org/ |
| **Claude Code + ล็อกอินแล้ว** | เป็นแหล่งข้อมูล (อ่าน `~/.claude/`) — ถ้ายังไม่ล็อกอิน widget เปิดได้แต่ข้อมูลจะว่าง |

> ข้อมูลทั้งหมดอ่านจาก `~/.claude/` ของเครื่องที่รัน — เป็นของ user บนเครื่องนั้นเสมอ
> ไม่มีการส่งข้อมูลออกไปที่อื่น (`claude-usage.js` ยิงเฉพาะ endpoint ทางการของ Anthropic)

---

## ติดตั้ง (วิธีที่ง่ายที่สุด)

1. ก็อปโฟลเดอร์นี้ไปวางไว้ที่ไหนก็ได้ (ไม่ต้องเอา `node_modules` ไปด้วยก็ได้ — ประหยัดพื้นที่)
2. **ดับเบิลคลิก `setup.cmd`**
3. จบ — widget เปิดขึ้นมา และจะเปิดเองทุกครั้งที่เปิดเครื่อง

`setup.cmd` จะ: เช็ค Node.js → `npm install` → ตั้ง auto-start ตอนบูต → เปิด widget ให้
รันซ้ำได้ตลอดโดยไม่พัง (เผื่อซ่อม dependencies หรือเปิด auto-start ใหม่)

### ติดตั้งแบบ manual (ถ้าไม่อยากใช้ setup.cmd)

```powershell
cd path\to\claude-usage-widget
npm install
npm start          # หรือดับเบิลคลิก start-widget.vbs
```

---

## การใช้งานประจำวัน

**เปิด:** ดับเบิลคลิก `start-widget.vbs` (ไม่มีหน้าต่าง console โผล่)
เปิดซ้ำไม่ขึ้นซ้อน — มันจะดึงตัวเดิมขึ้นมาแทน

**ปิด:** คลิกขวาที่ tray icon (ส้มๆ ถาดล่างขวา ข้างนาฬิกา) → **Exit** หรือกด `×` บนการ์ด

**ลากย้าย:** ลากที่ตัวการ์ดได้เลย — ตำแหน่งจะถูกจำไว้ครั้งหน้า

**ปุ่มบนการ์ด (มุมขวาล่าง):**
- 🔄 refresh — ดึงข้อมูลสดทันที
- 🖥️ lock — ล็อกให้อยู่จอปัจจุบัน (มีผลเมื่อมีหลายจอ)
- `×` (มุมขวาบน) — ปิดโปรแกรม

**Tray icon:**
- คลิกซ้าย = ซ่อน/แสดง สลับ
- คลิกขวา = Show / Hide / Refresh / Exit

ข้อมูลรีเฟรชอัตโนมัติทุก **5 นาที** (หรือกดปุ่ม refresh เอง)

---

## ปรับแต่ง

### ขนาดคาปิบาร่า
เปิด `widget.html` แก้ค่าเดียว — `CAPY_SCALE` (อยู่ในแท็ก `<script>`):
```js
const CAPY_SCALE = 0.34;   // 1 = เต็มเฟรม 192×208px, 0.34 ≈ 65×71px
```
ค่าเดียวนี้คุมทั้งขนาดตัว + ระยะ sprite + การขยายหน้าต่างให้พอดี

### ความเร็วการโยกของคาปิบาร่า
ใน `widget.html` (CSS `.capy`) — สองค่านี้ต้องเป็นสัดส่วน 1 : 9 เสมอ:
```css
animation: capy-col 0.8s steps(8) infinite,    /* คอลัมน์ */
           capy-row 7.2s steps(9) infinite;    /* แถว (= col × 9) */
```
เช่น อยากเร็วขึ้น (12fps): `0.667s` / `6s`
sprite ทำด้วย CSS `steps()` ล้วน ไม่มี JS/timer จึงแทบไม่กิน CPU

### รอบรีเฟรช
ใน `widget.html`:
```js
const REFRESH_MS = 5 * 60 * 1000;   // 5 นาที
```

### ปิด auto-start ตอนบูต
กด `Win + R` พิมพ์ `shell:startup` แล้ว Enter → ลบไฟล์ `Claude Usage Widget.lnk`

### ตำแหน่งหน้าต่างที่จำไว้
เก็บที่ `%APPDATA%\claude-usage-widget\window-state.json` — ลบไฟล์นี้เพื่อรีเซ็ตกลับมุมขวาบน

---

## ย้ายไปเครื่องอื่น

โค้ดเขียนแบบ portable (ไม่มี path ตายตัวของ user) — แค่:

1. ก็อปโฟลเดอร์ไป (ข้าม `node_modules` ได้)
2. ดับเบิลคลิก `setup.cmd` บนเครื่องใหม่

> **ห้ามก็อป `node_modules` ข้าม OS** (เช่น Windows → Mac) — ต้อง `npm install` ใหม่
> เพราะ Electron binary ผูกกับ OS/สถาปัตยกรรม
>
> Mac/Linux: ใช้ `npm start` แทน `.vbs` (launcher เป็นของ Windows เท่านั้น)

---

## แก้ปัญหา

| อาการ | สาเหตุ / วิธีแก้ |
|---|---|
| จุดสถานะ **แดง** "หา token ไม่เจอ" | ยังไม่ได้ล็อกอิน Claude Code บนเครื่องนี้ → เปิด `claude` สักครั้ง |
| จุดสถานะ **เหลือง** (ข้อมูลเก่า) | ต่อ API ไม่ได้ชั่วคราว (เน็ต/rate limit) — เดี๋ยวรีเฟรชรอบหน้าจะหาย |
| แถว **Context** ขึ้น "ไม่มีแชทที่กำลังทำงาน" | ยังไม่เคยใช้ Claude Code บนเครื่องนี้ หรือไม่มีไฟล์ transcript ใน `~/.claude/projects/` |
| ดับเบิลคลิก `.vbs` แล้วเงียบ | ยังไม่ได้ `npm install` → รัน `setup.cmd` |
| `setup.cmd` บอกไม่เจอ Node | ติดตั้ง Node.js LTS จาก https://nodejs.org/ แล้วรันใหม่ |

---

## ไฟล์ในโฟลเดอร์

| ไฟล์ | หน้าที่ |
|---|---|
| `widget.html` | หน้าตา UI + คาปิบาร่า (แก้ `CAPY_SCALE` / รอบรีเฟรชที่นี่) |
| `main.js` | Electron: หน้าต่าง frameless/โปร่งใส, จำตำแหน่ง, tray, lock จอ |
| `preload.js` | สะพาน `window.claudeUsageAPI` (getUsage / close / lockDisplay) |
| `claude-usage.js` | ดึง usage session/weekly ผ่าน OAuth ของ Claude Code |
| `context-usage.js` | อ่าน transcript คำนวณ context window ของแชทล่าสุด |
| `capybeats.png` | sprite sheet คาปิบาร่า 8×9 = 72 เฟรม |
| `start-widget.vbs` | เปิด widget แบบไม่มี console |
| `setup.cmd` / `setup.ps1` | ติดตั้ง/ตั้งค่าบนเครื่องใหม่ครั้งเดียว |
| `package.json` | ประกาศ dependency (electron) + script `start` |
