# รัน E2E บนเครื่อง

กติกาและรายการเส้นทางอยู่ใน [spec 12 ข้อ 7](../specs/12-testing.md) ไฟล์นี้บอกวิธีใช้

## ติดตั้งเบราว์เซอร์
ทำครั้งเดียว และทำซ้ำเมื่อ Playwright เปลี่ยนรุ่น `make e2e` ไม่ดาวน์โหลดเอง ถ้าไม่มีจะหยุดและบอกคำสั่งนี้

```bash
pnpm --dir apps/web run e2e:install
```

พื้นที่ที่ใช้จริงบน Mac (Apple silicon, Playwright 1.66.1) ราว 520 MB

| ส่วน | ขนาด |
|---|---|
| Chromium headless shell 1260 | 211 MB |
| WebKit 2413 | 306 MB |
| ffmpeg 1013 | 3 MB |

## รัน
ต้องเปิด Docker ไว้ ใช้พอร์ตว่างที่สุ่มมา จึงไม่ชนกับ 3000, 8000 และ 5432

```bash
make e2e
```

ส่งตัวเลือกของ Playwright ได้ เช่น เฉพาะ Trade Check บนคอม

```bash
make e2e E2E="check --project desktop"
```

- ใช้โฟลเดอร์ `.next` ร่วมกับ `pnpm build` อย่ารันพร้อมกันใน checkout เดียวกัน
- จบหรือกด Ctrl+C แล้ว API, เว็บ และฐานชั่วคราวปิดและลบเอง
- เทสต์ที่ล้มเก็บ trace กับภาพไว้ใน `apps/web/test-results/e2e/` ซึ่ง git ไม่เก็บ เปิดด้วย `pnpm --dir apps/web exec playwright show-trace <ไฟล์ trace.zip>`

## ลบเบราว์เซอร์
ดูก่อนว่ามีอะไร โปรเจกต์อื่นที่ใช้ Playwright เก็บไว้ที่เดียวกัน

```bash
ls ~/Library/Caches/ms-playwright
```

ลบเฉพาะรุ่นของโปรเจกต์นี้

```bash
rm -r ~/Library/Caches/ms-playwright/chromium_headless_shell-1260 ~/Library/Caches/ms-playwright/webkit-2413
```
