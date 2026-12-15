# คู่มือการ Deploy ระบบแจ้งซ่อม-ทันที ด้วย Vercel + Supabase (Free Tier)

คู่มือนี้ครอบคลุมขั้นตอนการนำโปรเจค **ระบบแจ้งซ่อม-ทันที (Helpdesk Web App v3.0)** ขึ้นใช้งานจริงแบบ **ฟรี 100%** โดยใช้:

| ส่วนประกอบ | บริการ (Free Tier) | หน้าที่ |
| :--- | :--- | :--- |
| **Web App (Frontend / PWA)** | **Vercel Hobby (Free)** | โฮสต์เว็บแอป Vite, HTTPS อัตโนมัติ, Auto-Deploy จาก GitHub `main` |
| **Database / Auth / Storage / Realtime** | **Supabase Free Tier** | ฐานข้อมูล PostgreSQL, ล็อกอิน Google/Email OTP, เก็บรูปแบบ Private + Signed URLs, อัปเดตสถานะ Realtime |
| **24/7 SLA Cron & Keep-Alive** | **GitHub Actions (Free)** | ตรวจสอบ SLA ทุก 15 นาที, ปิดใบงานอัตโนมัติ และกระตุ้น Supabase เพื่อไม่ให้ติด Auto-Pause (7 วัน) |

---

## สิ่งที่ต้องเตรียมก่อนเริ่ม

1. บัญชี **GitHub** (สำหรับเก็บโค้ดและรัน GitHub Actions)
2. บัญชี **Supabase** — สมัครฟรีได้ที่ https://supabase.com
3. บัญชี **Vercel** — สมัครฟรีด้วยบัญชี GitHub ได้ที่ https://vercel.com
4. *(ทางเลือก)* หากต้องการ Deploy ระบบแจ้งเตือน LINE / Telegram / Email และ SLA Cron ควรมี **Node.js 18+** บนเครื่องเพื่อเรียกใช้ `npx supabase`

---

## ขั้นตอนที่ 1: สร้างและตั้งค่าฐานข้อมูลบน Supabase (Free Tier)

### 1.1 สร้างโปรเจคใหม่
1. เข้าสู่ https://supabase.com/dashboard แล้วกด **New project**
2. ตั้งชื่อโปรเจค (เช่น `helpdesk-webapp`) และตั้ง **Database Password** (จดเก็บไว้)
3. เลือก **Region** เป็น **`Southeast Asia (Singapore)`** เพื่อความเร็วที่ดีที่สุดในประเทศไทย
4. เลือกแพ็กเกจ **Free** แล้วกด **Create new project** (รอประมาณ 1–2 นาที)

### 1.2 รัน SQL Migration เพื่อสร้างตาราง, สิทธิ์ RLS และระบบแจ้งซ่อมบุคคลทั่วไป
ไปที่เมนูด้านซ้าย **SQL Editor → New query** แล้วรันไฟล์ SQL ทั้ง 2 ไฟล์ **ตามลำดับ**:

1. **ไฟล์ที่ 1:** คัดลอกเนื้อหาทั้งหมดจาก `supabase/migrations/001_init_helpdesk.sql` มาวางแล้วกด **Run**
   - สร้าง 7 ตารางหลัก (`users`, `master_data`, `tickets`, `log_history`, `ticket_comments`, `system_config`, `error_logs`), ตาราง `account_link_codes`, `ticket_sequences`
   - เปิดใช้ Row Level Security (RLS), สร้าง Private Storage bucket ชื่อ `ticket-images`, เปิด Realtime บนตาราง `tickets` และใส่ข้อมูลตั้งต้น
2. **ไฟล์ที่ 2:** เปิด Query ใหม่ คัดลอกเนื้อหาทั้งหมดจาก `supabase/migrations/002_public_ticket_submission.sql` มาวางแล้วกด **Run**
   - เพิ่มบัญชีระบบ `USR-GUEST` และฟังก์ชัน `create_public_ticket_with_sla`
   - อนุญาตให้บุคคลทั่วไป (ไม่ต้อง Login) อ่านรายชื่อหมวดหมู่/แผนก/สถานที่, อัปโหลดรูปก่อนซ่อม และส่งใบแจ้งซ่อมได้โดยยังคงความปลอดภัยของข้อมูลใบงานอื่นไว้
3. **ไฟล์ที่ 3:** เปิด Query ใหม่ คัดลอกเนื้อหาทั้งหมดจาก `supabase/migrations/003_admin_delete_tickets.sql` มาวางแล้วกด **Run**
   - เปิดสิทธิ์ RLS ให้เฉพาะ **Admin** สามารถกดลบใบแจ้งซ่อมสถานะ `Closed` (ปิดงานแล้ว) หรือ `Cancelled` (ยกเลิก) พร้อมลบรูปภาพประกอบออกจาก Storage bucket `ticket-images` ได้จากหน้าเว็บ

### 1.3 เปลี่ยนอีเมล Admin เริ่มต้นเป็นอีเมลจริงของคุณ
ใน **SQL Editor** ให้รันคำสั่งด้านล่าง โดยเปลี่ยน `your-admin@company.com` และชื่อให้เป็นข้อมูลจริงของคุณ:

```sql
UPDATE public.users
SET email = 'your-admin@company.com',
    full_name = 'ชื่อ-นามสกุล ผู้ดูแลระบบ'
WHERE user_id = 'USR-001';
```

> **สำคัญ:** ระบบจะอนุญาตให้เข้าสู่ระบบได้เฉพาะอีเมลที่มีรายชื่ออยู่ในตาราง `public.users` (และ `status = 'Active'`) เท่านั้น หลังเข้าใช้งานด้วยบัญชี Admin แล้ว คุณสามารถเพิ่มรายชื่อช่าง (Technician) และผู้ใช้งาน (User) เพิ่มเติมได้จากแท็บ **จัดการระบบ (Admin)** บนหน้าเว็บโดยตรง

### 1.4 คัดลอก API Keys เก็บไว้ใช้ใน Vercel
ไปที่ **Project Settings (ไอคอนฟันเฟือง) → API** แล้วคัดลอกค่า 2 อย่างนี้ไว้:
- **Project URL** → ใช้เป็น `VITE_SUPABASE_URL` (เช่น `https://abcdefghijklmno.supabase.co`)
- **Project API keys → `anon` `public`** → ใช้เป็น `VITE_SUPABASE_ANON_KEY`

> **ห้ามนำ `service_role` key ไปใส่ในฝั่ง Frontend หรือ Vercel Environment Variables เด็ดขาด**

---

## ขั้นตอนที่ 2: Deploy หน้าเว็บขึ้น Vercel (Free Tier)

โปรเจคนี้มีไฟล์ `vercel.json` ตั้งค่า SPA Rewrite และไม่แคช Service Worker (`/sw.js`) ไว้เรียบร้อยแล้ว

1. เข้าสู่ https://vercel.com/new และเลือก **Import Git Repository** ของโปรเจคนี้ (branch `main`)
2. ตรวจสอบ **Build and Output Settings** (Vercel จะตรวจจับ Vite ให้อัตโนมัติ):
   - **Framework Preset:** `Vite`
   - **Build Command:** `npm run build`
   - **Output Directory:** `dist`
3. เปิดส่วน **Environment Variables** แล้วเพิ่มตัวแปรทั้ง 3 ตัว:

| Name | Value ตัวอย่าง | หมายเหตุ |
| :--- | :--- | :--- |
| `VITE_SUPABASE_URL` | `https://xxxxx.supabase.co` | Project URL จาก Supabase |
| `VITE_SUPABASE_ANON_KEY` | `eyJhbGciOiJI...` | `anon public` key จาก Supabase |
| `VITE_APP_URL` | `https://your-project.vercel.app` | URL หลักของเว็บแอป (ใช้สร้างป้าย QR Code) |

4. กด **Deploy** และรอประมาณ 30–60 วินาที เมื่อสำเร็จจะได้ URL จริง เช่น `https://helpdesk-webapp.vercel.app`
5. หาก URL ที่ Vercel สร้างให้ไม่ตรงกับค่าที่กรอกไว้ใน `VITE_APP_URL` ให้เข้าไปแก้ที่ **Vercel Project → Settings → Environment Variables** แล้วกด **Deployments → Redeploy**

---

## ขั้นตอนที่ 3: ตั้งค่า Authentication บน Supabase

กลับไปที่ **Supabase Dashboard → Authentication**

### 3.1 ตั้งค่า URL Configuration (จำเป็น)
ไปที่ **Authentication → URL Configuration**:
- **Site URL:** ใส่ URL จาก Vercel เช่น `https://helpdesk-webapp.vercel.app`
- **Redirect URLs:** กด Add URL เพิ่มรายการต่อไปนี้:
  - `https://helpdesk-webapp.vercel.app/**`
  - `http://localhost:5173/**` *(กรณีต้องการทดสอบ Login บนเครื่องตัวเองด้วย)*

### 3.2 Email OTP / Magic Link
- เปิดใช้งานอยู่แล้วเป็นค่าเริ่มต้นภายใต้ **Authentication → Providers → Email**
- หมายเหตุสำหรับ Supabase Free Tier: ระบบส่งอีเมลในตัวมีโควต้าจำกัด (ประมาณ 2 อีเมล/ชั่วโมง) หากใช้งานจริงในองค์กรแนะนำให้ผูก **Custom SMTP** ฟรี เช่น **Resend** หรือ **Brevo** ที่ **Project Settings → Authentication → SMTP Settings**

### 3.3 Google Login (SSO) *(ทางเลือก)*
1. สร้าง OAuth 2.0 Client ID (Web application) ใน [Google Cloud Console](https://console.cloud.google.com/apis/credentials)
2. ใส่ **Authorized redirect URI** เป็น:
   ```text
   https://<YOUR_PROJECT_REF>.supabase.co/auth/v1/callback
   ```
3. นำ **Client ID** และ **Client Secret** ไปกรอกที่ **Supabase → Authentication → Providers → Google** แล้วเปิดใช้งาน (Enable)

### 3.4 LINE Login *(ทางเลือก — รองรับ Supabase Free Tier)*
ระบบใช้ Edge Function `supabase/functions/line-auth` เพื่อเชื่อม LINE Login v2.1 เข้ากับ Supabase Auth โดยตรง:

1. เข้าสู่ https://developers.line.biz/console/ แล้วสร้าง **LINE Login Channel** (App type: **Web app**)
2. ในแท็บ **LINE Login → Callback URL** ให้เพิ่ม:
   ```text
   https://helpdesk-webapp.vercel.app/auth/line/callback
   ```
   *(และเพิ่ม `http://localhost:5173/auth/line/callback` หากต้องการทดสอบบนเครื่อง)*
3. *(แนะนำ)* ในแท็บ **Basic settings → OpenID Connect → Email address permission** กดขอสิทธิ์อ่านอีเมล เพื่อให้ระบบจับคู่กับอีเมลในตาราง `public.users` และผูก `line_user_id` ให้อัตโนมัติ (หากไม่ได้เปิดสิทธิ์อีเมล ผู้ใช้สามารถล็อกอินด้วย Google/Email เพื่อผูกบัญชี LINE ในหน้าโปรไฟล์ก่อน 1 ครั้ง หรือให้ Admin ใส่ `LINE User ID` ให้ จากนั้นจะล็อกอินด้วย LINE ได้ทันที)
4. ตั้งค่า Secrets และ Deploy Edge Function `line-auth`:
   ```bash
   npx supabase secrets set \
     LINE_LOGIN_CHANNEL_ID="Channel ID จาก LINE Developers" \
     LINE_LOGIN_CHANNEL_SECRET="Channel Secret จาก LINE Developers"

   npx supabase functions deploy line-auth --no-verify-jwt
   ```
5. ใน LINE Developers Console อย่าลืมสลับสถานะ Channel จาก **Developing** เป็น **Published** เพื่อให้บุคคลอื่นใช้งานได้ด้วยครับ

---

## ขั้นตอนที่ 4: Deploy Supabase Edge Functions *(สำหรับแจ้งเตือน & SLA Cron)*

โปรเจคมี Edge Functions 4 ตัวอยู่ในโฟลเดอร์ `supabase/functions/`:
- `line-auth` — จัดการ LINE Login v2.1 และออก Supabase Auth Session
- `notify-dispatch` — ส่งแจ้งเตือนผ่าน Telegram, LINE Flex Message และ Email (Resend)
- `sla-cron` — ตรวจใบงานใกล้ครบ/เกิน SLA 24/7 และปิดงาน `Resolved` อัตโนมัติเมื่อครบกำหนด
- `messaging-webhook` — รับ Webhook จาก LINE OA / Telegram Bot เพื่อผูกบัญชีด้วยรหัส `LINK-XXXXXX`

### 4.1 ล็อกอินและเชื่อมต่อโปรเจคด้วย Supabase CLI
รันคำสั่งในโฟลเดอร์โปรเจค:

```bash
npx supabase login
npx supabase link --project-ref <YOUR_PROJECT_REF>
```
*(ดู `<YOUR_PROJECT_REF>` ได้จาก URL ของ Supabase Dashboard เช่น `https://supabase.com/dashboard/project/<YOUR_PROJECT_REF>`)*

### 4.2 ตั้งค่า Secrets สำหรับ Edge Functions
ตั้งค่าเฉพาะช่องทางที่ต้องการใช้งาน (อย่างน้อยแนะนำให้ตั้ง `APP_URL` และ `CRON_SECRET`):

```bash
npx supabase secrets set \
  APP_URL="https://helpdesk-webapp.vercel.app" \
  CRON_SECRET="ตั้งรหัสลับแบบสุ่มที่เดายาก" \
  TELEGRAM_BOT_TOKEN="ใส่หากใช้ Telegram" \
  TELEGRAM_GROUP_CHAT_ID="ใส่หากใช้ Telegram" \
  LINE_CHANNEL_ACCESS_TOKEN="ใส่หากใช้ LINE OA" \
  RESEND_API_KEY="ใส่หากใช้ Email Fallback" \
  RESEND_FROM_EMAIL="Helpdesk <noreply@yourdomain.com>"
```

### 4.3 Deploy Edge Functions ทั้ง 4 ตัว

```bash
npx supabase functions deploy line-auth --no-verify-jwt
npx supabase functions deploy notify-dispatch --no-verify-jwt
npx supabase functions deploy sla-cron --no-verify-jwt
npx supabase functions deploy messaging-webhook --no-verify-jwt
```

> **หมายเหตุ:**
> - `notify-dispatch` ใช้ `--no-verify-jwt` เพื่อให้การแจ้งซ่อมจากบุคคลทั่วไป (ไม่ต้อง Login) สามารถส่งแจ้งเตือนไปยังทีมช่างได้ทันที
> - `sla-cron` ป้องกันการเรียกจากภายนอกด้วย Header `x-cron-secret` ที่ตรวจกับ `CRON_SECRET`
> - หากใช้ **LINE OA / Telegram Webhook** ให้ตั้ง Webhook URL ไปที่:
>   `https://<YOUR_PROJECT_REF>.supabase.co/functions/v1/messaging-webhook`

---

## ขั้นตอนที่ 5: เปิดใช้งาน GitHub Actions (SLA 24/7 + ป้องกัน Supabase Free Tier หยุดทำงาน)

Supabase Free Tier จะพักโปรเจค (Auto-Pause) หากไม่มีการเข้าถึงฐานข้อมูลเกิน 7 วัน โปรเจคนี้มีไฟล์ `.github/workflows/sla-and-keepalive.yml` ที่รันทุก 15 นาทีเพื่อทำทั้ง **SLA Monitor 24/7** และ **Keep-Alive** อัตโนมัติ

1. ไปที่ GitHub Repository ของคุณ → **Settings → Secrets and variables → Actions**
2. กด **New repository secret** แล้วเพิ่ม 3 ค่านี้:

| Secret Name | ค่าที่ต้องใส่ |
| :--- | :--- |
| `SUPABASE_URL` | `https://<YOUR_PROJECT_REF>.supabase.co` |
| `SUPABASE_ANON_KEY` | `anon public` key จาก Supabase |
| `CRON_SECRET` | รหัสลับเดียวกับที่ตั้งในขั้นตอนที่ 4.2 |

3. ไปที่แท็บ **Actions → Helpdesk SLA 24/7 Monitor & Supabase Keep-Alive** แล้วกด **Run workflow** เพื่อทดสอบการทำงานครั้งแรก (หากสำเร็จจะขึ้นเครื่องหมายถูกสีเขียว)

---

## ขั้นตอนที่ 6: การทดสอบหลัง Deploy (Checklist)

- [ ] เปิด URL ของ Vercel แล้ว **ไม่มีแถบเหลือง Demo Mode** แสดงอยู่
- [ ] กด **+ แจ้งซ่อมใหม่ (ไม่ต้องเข้าสู่ระบบ)** ส่งใบแจ้งซ่อมทดสอบพร้อมแนบรูปภาพ → ได้รับเลขที่ใบงาน `TK-YYYYMM-XXXX`
- [ ] ทดสอบเข้าสู่ระบบด้วยอีเมล Admin ที่ตั้งไว้ในขั้นตอนที่ 1.3 (Google หรือ Email OTP)
- [ ] ตรวจสอบหน้ารายการใบแจ้งซ่อม: เห็นใบงานที่บุคคลทั่วไปแจ้งเข้ามา, แสดงสถานะ/ระดับความสำคัญภาษาไทย, สีกล่องและแอนิเมชั่นถูกต้อง และเปิดดูรูปภาพใน Modal ได้
- [ ] ทดสอบแท็บ **QR แจ้งซ่อมตามสถานที่**: URL ในป้าย QR ชี้ไปที่โดเมน Vercel จริง และสแกนจากมือถือเปิดเข้าฟอร์มแจ้งซ่อมพร้อมกรอกสถานที่ให้อัตโนมัติ
- [ ] ทดสอบเปิดบนโทรศัพท์มือถือ และลองติดตั้งเป็นแอปบนหน้าจอหลัก (Add to Home Screen / PWA)

---

## การพัฒนาและทดสอบบนเครื่องก่อน Push (Local Dev)

หากต้องการรันในเครื่องโดยเชื่อมกับ Supabase จริง:

1. คัดลอก `.env.example` เป็น `.env.local` (ไฟล์นี้ถูกตั้งไว้ใน `.gitignore` ไม่ถูก push ขึ้น GitHub)
2. ใส่ค่า `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` และ `VITE_APP_URL=http://localhost:5173`
3. รันคำสั่ง:
   ```bash
   npm install
   npm run dev
   ```
4. ทุกครั้งที่ `git push origin main` ขึ้น GitHub, Vercel จะ Build และ Deploy เวอร์ชันใหม่ให้อัตโนมัติทันที

---

## การแก้ไขปัญหาที่พบบ่อย (Troubleshooting)

| อาการที่พบ | สาเหตุและวิธีแก้ไข |
| :--- | :--- |
| เปิดเว็บแล้วยังขึ้น **โหมดทดลองใช้งาน (Demo Mode)** | ยังไม่ได้ตั้งค่า `VITE_SUPABASE_URL` / `VITE_SUPABASE_ANON_KEY` บน Vercel หรือเพิ่งเพิ่มทีหลังโดยยังไม่ได้กด **Redeploy** |
| Login แล้วขึ้น `FORBIDDEN: ไม่พบบัญชี ... ในตาราง Users` | อีเมลที่ใช้ล็อกอินยังไม่มีในตาราง `public.users` ให้เพิ่มผ่าน SQL Editor หรือผ่านหน้า Admin Console |
| บุคคลทั่วไปกดส่งใบแจ้งซ่อมไม่ได้ (`function create_public_ticket_with_sla does not exist`) | ยังไม่ได้รันไฟล์ `supabase/migrations/002_public_ticket_submission.sql` ใน Supabase SQL Editor |
| อัปโหลดรูปภาพในโหมดบุคคลทั่วไปไม่สำเร็จ | ตรวจสอบว่ารัน `002_public_ticket_submission.sql` ครบทั้งไฟล์แล้ว (มี policy `ticket_images_upload_anon_before`) |
| กด Google Login แล้วเด้งกลับไป `localhost` | แก้ไข `Site URL` และ `Redirect URLs` ใน **Supabase → Authentication → URL Configuration** ให้ตรงกับโดเมน Vercel |
| ไม่ได้รับอีเมล OTP | โควต้าอีเมลเริ่มต้นของ Supabase Free Tier เต็ม แนะนำให้ใช้ Google SSO หรือตั้งค่า Custom SMTP (เช่น Resend/Brevo) |

---

## ข้อจำกัดของ Free Tier ที่ควรทราบ

- **Supabase Free Tier:** ฐานข้อมูล 500 MB, พื้นที่เก็บไฟล์ 1 GB (ระบบย่อขนาดรูปอัตโนมัติก่อนอัปโหลดจึงเก็บได้หลายพันรูป), สูงสุด 50,000 Monthly Active Users, จำกัด 2 โปรเจคที่เปิดใช้งานพร้อมกัน
- **Vercel Hobby (Free):** Bandwidth 100 GB/เดือน, รองรับ Custom Domain + SSL ฟรี เหมาะสำหรับใช้งานทั่วไปและไม่เชิงพาณิชย์ขนาดใหญ่
