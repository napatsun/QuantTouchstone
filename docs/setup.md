# ติดตั้งและดูแลระบบ

สำหรับเจ้าของเครื่องและคนพัฒนา ถ้าแค่อยากลองเดโม อ่าน [README ภาษาไทย](../README.th.md) หรือ [English README](../README.md) ก็พอ

- [รันครั้งแรกและรันซ้ำ](#รันครั้งแรกและรันซ้ำ)
- [หยุดระบบ](#หยุดระบบ)
- [เข้าสู่ระบบเป็นเจ้าของ](#เข้าสู่ระบบเป็นเจ้าของ)
- [ข้อมูลจริง](#ข้อมูลจริง)
- [รันจาก CLI](#รันจาก-cli)
- [ทดสอบ](#ทดสอบ)
- [ถ่ายภาพใน README ใหม่](#ถ่ายภาพใน-readme-ใหม่)

## รันครั้งแรกและรันซ้ำ

ต้องมี [uv](https://docs.astral.sh/uv/), [Node.js 26](https://nodejs.org/) (เวอร์ชันใน `.node-version`), [pnpm](https://pnpm.io/installation), Docker ที่เปิดอยู่ และ `make` ส่วน Python นั้น uv ติดตั้งให้ ไม่ต้องมี key หรือบัญชีใดเลย พอร์ต 3000, 8000 และ 5432 ต้องว่าง

```bash
make dev
```

ครั้งแรกจะติดตั้งแพ็กเกจ สร้าง `.env` และสุ่ม secret สร้างตารางในฐานข้อมูล และโหลดข้อมูลเดโมให้เอง รันซ้ำแล้วไม่เขียนทับค่าเดิม และข้ามการโหลดถ้าเดโมครบแล้ว เมื่อพร้อมแล้วเปิดได้ที่

- เว็บ: http://127.0.0.1:3000
- API: http://127.0.0.1:8000/healthz

ถ้าขั้นใดล้มเหลว `make dev` จะหยุดพร้อมบอกสาเหตุและไม่เปิดเว็บ คำสั่งนี้เขียนเฉพาะฐานข้อมูลบนเครื่องนี้

สร้างข้อมูลเดโมใหม่เอง (ข้อมูลที่ไม่ใช่เดโมไม่เปลี่ยน):

```bash
uv run --env-file .env qts demo build --seed 42
```

## หยุดระบบ

กด `Ctrl+C` เพื่อหยุดเว็บและ API ส่วน Postgres ยังทำงานต่อ หยุดด้วยคำสั่งนี้ ข้อมูลยังอยู่

```bash
docker compose stop
```

## เข้าสู่ระบบเป็นเจ้าของ

ไม่ตั้งค่าส่วนนี้ก็ใช้โหมดเดโมได้ทั้งหมด ถ้าต้องการเข้าสู่ระบบ ใช้บัญชี GitHub ฟรีได้

**1. สร้าง OAuth App** ใน GitHub ไปที่รูปโปรไฟล์ → Settings → Developer settings → OAuth Apps → New OAuth App (หรือเปิด <https://github.com/settings/applications/new>) แล้วกรอก

| ช่อง | ค่า |
|---|---|
| Application name | ชื่ออะไรก็ได้ เช่น `QuantTouchstone local` |
| Homepage URL | `http://127.0.0.1:3000` |
| Application description | เว้นว่างได้ |
| Authorization callback URL | `http://127.0.0.1:3000/api/auth/callback/github` |
| Expire user access tokens (ถ้ามี) | ปล่อยตามค่าเริ่มต้น ระบบไม่เก็บ token ของ GitHub |
| Enable Device Flow | ไม่ติ๊ก |

กด Register application แล้วกด Generate a new client secret ค่านี้แสดงครั้งเดียว

**2. หาเลข GitHub ID** (ตัวเลข ไม่ใช่ชื่อผู้ใช้) แทน `YOUR_NAME` ด้วยชื่อผู้ใช้ แล้วดูค่า `"id"`

```bash
curl -s https://api.github.com/users/YOUR_NAME | grep '"id"'
```

**3. กรอกใน `.env`** ด้วยตัวเอง ห้ามส่งค่าเหล่านี้ให้ใคร รวมทั้งในแชทหรือ issue

| ตัวแปร | ค่า |
|---|---|
| `AUTH_GITHUB_ID` | Client ID จากหน้า OAuth App |
| `AUTH_GITHUB_SECRET` | Client secret ที่เพิ่งสร้าง |
| `OWNER_GITHUB_ID` | เลขจากขั้นที่ 2 |
| `WEB_ORIGIN` | `http://127.0.0.1:3000` (มีอยู่แล้วใน `.env.example` ห้ามมี `/` ท้าย) |

**4. ลอง** หยุดแล้วรัน `make dev` ใหม่ เปิด http://127.0.0.1:3000 กด "เข้าสู่ระบบ" ที่มุมขวาบนแล้วอนุญาต กด "บัญชี" ต้องเห็น "เข้าสู่ระบบแล้ว และ API ยอมรับสิทธิ์เจ้าของ" อยู่ได้ 7 วันจากตอนเข้าสู่ระบบ

**ถ้าไม่ได้**

| เห็นอะไร | แก้อย่างไร |
|---|---|
| "ยังเข้าสู่ระบบไม่ได้ เพราะยังไม่ได้ตั้งค่า GitHub" | มีตัวแปรในขั้นที่ 3 ที่ว่างอยู่ กรอกแล้วรัน `make dev` ใหม่ |
| หน้า GitHub บอกว่า `redirect_uri` ไม่ตรง (`redirect_uri is not associated with this application`) | แก้ Authorization callback URL ในหน้า OAuth App ให้ตรงกับขั้นที่ 1 ทุกตัวอักษร ใช้ `127.0.0.1` ไม่ใช่ `localhost` |
| "บัญชี GitHub นี้ไม่ใช่เจ้าของระบบ" | `OWNER_GITHUB_ID` ไม่ใช่เลขของบัญชีที่ใช้ ทำขั้นที่ 2 ใหม่ด้วยชื่อของบัญชีที่ล็อกอิน GitHub อยู่ |
| `OWNER_GITHUB_ID must be the number…` แล้วไม่เริ่ม | ใส่ชื่อผู้ใช้แทนเลข |
| "เข้าสู่ระบบไม่สำเร็จ" ทุกครั้ง | client secret ผิดหรือถูกลบ สร้างใหม่แล้วกรอกใน `.env` |
| "API ไม่ยอมรับสิทธิ์" | รัน `make dev` ใหม่ ให้เว็บกับ API อ่าน `.env` ชุดเดียวกัน |

ต้องการตัดทุก session ทันที เช่น สงสัยว่ามีคนได้ cookie ไป ให้ลบค่า `AUTH_SECRET` และ `API_JWT_SECRET` ใน `.env` แล้วรัน `make dev` ใหม่ ระบบจะสุ่มค่าใหม่ให้

## ข้อมูลจริง

### แหล่งที่ไม่ต้องใช้ key

ดึงข้อมูลจริงที่ไม่ต้องใช้ key (งบจาก SEC ต้องตั้ง `SEC_CONTACT_EMAIL` ใน `.env` อีเมลส่งไปที่ `sec.gov` เท่านั้น) รันซ้ำได้:

```bash
uv run --env-file .env qts ingest reference   # รายชื่อ S&P 500
uv run --env-file .env qts ingest sec         # งบ ครั้งแรกใช้เวลาหลายนาที
uv run --env-file .env qts ingest rates       # ดอกเบี้ย UST13W
uv run --env-file .env qts ingest fx          # USD/THB
```

### ราคาจาก Alpaca

ราคาจริงจาก Alpaca ใช้ได้เฉพาะบนเครื่องของเจ้าของ key (`RUN_MODE=local`) ตั้ง `ALPACA_API_KEY_ID` และ `ALPACA_API_SECRET_KEY` ใน `.env` แล้วรันตามลำดับนี้ รอบแรกดึงตั้งแต่ปี 2016 ใช้ที่ราว 200 MB:

```bash
uv run --env-file .env qts trial run          # ลองกับหุ้น 5 ตัวในฐานข้อมูลแยกก่อน
uv run --env-file .env qts trial drop         # ลบฐานข้อมูลทดลอง
uv run --env-file .env qts ingest prices      # หุ้น, ETF, ปันผล และ split
uv run --env-file .env qts ingest btc         # BTC/USD
uv run --env-file .env qts valuations         # market cap, P/E, P/B, beta และ yield
```

### อัปเดตหลังรอบแรก

หลังรอบแรก ใช้คำสั่งเดียวอัปเดตทุกแหล่ง และดูว่าข้อมูลถึงวันไหน:

```bash
uv run --env-file .env qts daily
uv run --env-file .env qts status
```

ให้ Mac รันเองทุกวันโดยไม่ต้องเปิด Terminal: [docs/runbooks/schedule.md](runbooks/schedule.md)

`qts weekly` รวม `qts ingest reference` กับ `qts ingest sec` ถ้ามีจำนวนหุ้นที่รออนุมัติ ดูวิธีใน [data/reference](../data/reference/README.md)

### ลบข้อมูล Alpaca

เลิกใช้ Alpaca แล้วต้องลบข้อมูลทั้งหมด **ลบแล้วกู้คืนไม่ได้** ดูก่อนว่าจะลบอะไรบ้างด้วย `--dry-run`:

```bash
uv run --env-file .env qts purge --source alpaca --dry-run
```

ผลที่พิมพ์มีแค่จำนวน ถ้าใส่ `--details` จะมี symbol และวันที่ **ห้ามส่งผลแบบนี้ให้ AI หรือเผยแพร่**

## รันจาก CLI

รัน backtest, audit และ Monte Carlo นอกเพดานของ API ได้จาก CLI (ดูตารางใน [spec 10 ข้อ 6](specs/10-alerts-jobs.md)) ใส่ `--demo` แล้วใช้ข้อมูลจำลองและไม่บันทึกอะไร:

```bash
uv run --env-file .env qts backtest run --demo --json '{"symbol": "DM01", "strategy": "sma_cross", "params": {"fast": 20, "slow": 100}}'
```

คำสั่งอื่นดูได้ด้วย `make help` และ `uv run qts --help`

## ทดสอบ

ตรวจรูปแบบโค้ด ชนิดข้อมูล และกฎการ import ด้วย `make lint` ส่วนเทสต์ทั้งหมดรันด้วย `make test`

`make test` ต้องเปิด Docker ไว้ เพราะจะเปิด Postgres ชั่วคราวแยกจากฐานข้อมูลที่ใช้พัฒนา แล้วลบเมื่อจบ ถ้ามี Postgres สำหรับทดสอบอยู่แล้วให้ตั้ง `TEST_DATABASE_URL` เทสต์จะสร้างและลบเฉพาะฐานข้อมูลชื่อ `qts_test_…` ของตัวเอง

เทสต์ในเบราว์เซอร์จริง (E2E) แยกจาก `make test` รันด้วย `make e2e` วิธีติดตั้งเบราว์เซอร์ก่อนครั้งแรกอยู่ที่ [runbooks/e2e.md](runbooks/e2e.md)

**Audit เชื่อได้แค่ไหน:** ผลทดสอบบนตลาดจำลองอยู่ที่ [calibration.md](calibration.md) รันซ้ำด้วย `uv run qts calibration run` ใช้เวลาหลายสิบนาที

CI ตรวจทุก PR ที่เข้า `main` และ `sprint*-staging` ด้วย `make lint`, เทสต์ชุดเดียวกับ `make test` แบ่งเป็นหลายงานที่รันพร้อมกัน (รวมทดสอบกับ Postgres จริง), E2E และ build เว็บ ส่วน workflow `fresh-clone` ลองรันเดโมตาม README บนเครื่องใหม่ (spec [12 ข้อ 8](specs/12-testing.md))

## ถ่ายภาพใน README ใหม่

มี 3 ภาพใน `docs/images`: `home.webp`, `audit.webp` และ `trade-check.webp` ต้องมาจากฐานชั่วคราวที่มีแต่ข้อมูลเดโม ห้ามถ่ายจากระบบที่ใช้อยู่ เพราะอาจติดข้อมูลจริงหรือชื่อบัญชี (spec [11 ข้อ 7](specs/11-security-legal.md))

1. build เว็บ แล้วเปิด shell ที่มี Postgres ชั่วคราว ออกจาก shell แล้วฐานนี้ถูกลบ

   ```bash
   NEXT_PUBLIC_API_URL=http://127.0.0.1:8100 pnpm --dir apps/web run build
   ```

   ```bash
   uv run python scripts/with_test_database.py bash
   ```

2. ใน shell นั้น ตั้งค่า โหลดเดโม แล้วเปิด API กับเว็บ ใช้พอร์ต 8100 และ 3100 จึงไม่ชนกับ `make dev`

   ```bash
   export DATABASE_URL="$TEST_DATABASE_URL" RUN_MODE=local WEB_ORIGIN=http://127.0.0.1:3100
   export NEXT_PUBLIC_API_URL=http://127.0.0.1:8100
   export API_JWT_SECRET="$(openssl rand -hex 32)" AUTH_SECRET="$(openssl rand -hex 32)"
   alembic -c db/alembic.ini upgrade head && qts demo build --seed 42
   uvicorn app.main:create_app --factory --host 127.0.0.1 --port 8100 &
   pnpm --dir apps/web exec next start --hostname 127.0.0.1 --port 3100
   ```

3. เปิด http://127.0.0.1:3100/en ในหน้าต่างส่วนตัวของ Chrome ไม่ล็อกอิน ธีมสว่าง เปิด DevTools → Toggle device toolbar ตั้งขนาดตามตารางและ DPR 1.5 แล้วใช้ Capture screenshot จะได้เฉพาะหน้าเว็บ ไม่มีแถบเบราว์เซอร์

   | ภาพ | ขนาด | ทำอะไรก่อนถ่าย |
   |---|---|---|
   | `home` | 1280 × 960 | กด "Compare with 1,000 random ones" แล้วรอให้นับจบ |
   | `audit` | 1280 × 1040 | สร้างกลุ่ม เลือก DM12 ใช้ SMA 20/100 ตามที่ตั้งมาให้ กด "Run and audit" ต้องได้ "Could be luck." ผ่าน 6 จาก 7 ด่าน และเห็นแถบ "Simulated data, not real prices" |
   | `trade-check` | 1280 × 900 | "Try the sample file" แล้ว "Check the trades" ต้องเห็นแถบ "Result of the sample file, not your trades" |

   ตัวเลขใต้ภาพ Audit ใน README ทั้งสองภาษาต้องตรงกับภาพ เทสต์คำนวณซ้ำจากข้อมูลเดโม:

   ```bash
   uv run python scripts/with_test_database.py pytest scripts/tests/test_docs.py -k audit_image
   ```

4. แปลงเป็น WebP และลบ metadata ไม่เกินภาพละ 300 KB ดูด้วยตาอีกครั้งก่อน commit ว่าไม่มีชื่อผู้ใช้หรือ path ในเครื่อง

   ```bash
   cwebp -q 88 -metadata none home.png -o docs/images/home.webp
   ```

5. กด `Ctrl+C` แล้วพิมพ์ `kill %1` และ `exit`
