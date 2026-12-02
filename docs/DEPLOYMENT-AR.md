# خطة النشر: Nexus ERP على الإنترنت مجانًا

الهدف: رابط عام يعمل فيه النظام كاملًا (واجهة + خادم + قاعدة بيانات) بدون أي تكلفة شهرية، باستخدام Render (للخادم والواجهة) وNeon (لقاعدة البيانات PostgreSQL).

> ملاحظة صدق مهمة قبل أن تبدأ: الخطط المجانية مناسبة للعرض والتجربة، لا لتشغيل شركة فعلية. خادم Render المجاني «ينام» بعد 15 دقيقة بدون زيارات، فأول طلب بعد النوم يستغرق 30-60 ثانية. قاعدة Neon المجانية تعطي 0.5 جيجا تخزين. هذا مكتوب بوضوح في أي عرض تقدمه عن المشروع.

## القطع الثلاث

1. **قاعدة البيانات — Neon** (PostgreSQL managed, خطة مجانية).
2. **الخادم — Render Web Service** (يشغّل NestJS من مجلد `backend/`).
3. **الواجهة — Render Static Site** (يبني `frontend/` بأمر Vite ويقدّم الملفات الثابتة).

## 1) قاعدة البيانات (Neon)

1. أنشئ حسابًا على neon.com (تسجيل بالبريد أو GitHub).
2. أنشئ مشروعًا جديدًا، واختر أقرب منطقة (فرانكفورت مناسبة لمصر).
3. انسخ رابط الاتصال (Connection string) بصيغة `postgresql://user:pass@host/db?sslmode=require`.

## 2) الخادم (Render Web Service)

1. أنشئ حسابًا على render.com وسجّل الدخول بـ GitHub حتى يرى المستودع.
2. New → Web Service → اختر مستودع `nexus-erp`.
3. الإعدادات:
   - **Root Directory:** `backend`
   - **Build Command:** `npm install && npx prisma generate && npm run build && npx prisma migrate deploy`
   - **Start Command:** `node dist/main.js`
   - **Plan:** Free
4. متغيرات البيئة (Environment):
   - `DATABASE_URL` = رابط Neon من الخطوة السابقة
   - `JWT_ACCESS_SECRET` = نص عشوائي طويل (32 حرفًا على الأقل)
   - `NODE_ENV` = `production`
   - `CORS_ORIGIN` = رابط الواجهة من الخطوة 3 (مثل `https://nexus-erp-web.onrender.com`)
   - `COOKIE_SAMESITE` = `none` (لأن الواجهة والخادم على نطاقين مختلفين؛ انظر قسم الكوكيز أدناه)
   - `MAIL_MODE` = `none` (يريح مقلد البريد فلا تُطبع الرموز في السجلات على النسخة العامة)
5. Deploy. رابط الخادم سيكون مثل `https://nexus-erp-api.onrender.com`. تحقق من `/docs` (وثائق Swagger) بعد التشغيل.

## 3) الواجهة (Render Static Site)

1. New → Static Site → نفس المستودع.
2. الإعدادات:
   - **Root Directory:** `frontend`
   - **Build Command:** `npm install && npm run build`
   - **Publish Directory:** `dist`
3. متغير البيئة:
   - `VITE_API_URL` = رابط الخادم من الخطوة 2 (مثل `https://nexus-erp-api.onrender.com`)
4. لأن التطبيق SPA (React Router)، أضف Rewrite Rule: من `/*` إلى `/index.html` حتى تعمل الروابط الداخلية عند التحديث.
5. Deploy. هذا هو الرابط الذي تشاركه.

## لماذا `COOKIE_SAMESITE=none`؟

كوكي تجديد الجلسة افتراضيًا `SameSite=Strict` وهذا هو الوضع الآمن عندما تكون الواجهة والخادم على نفس النطاق. لكن `onrender.com` مسجَّل في قائمة النطاقات العامة، فالمتصفح يعتبر `nexus-erp-web.onrender.com` و`nexus-erp-api.onrender.com` موقعين مختلفين تمامًا، ويرفض إرسال الكوكي مع `Strict`. الحل: `none` مع `Secure` (HTTPS إجباري على Render). الكود يدعم هذا بالفعل عبر متغير البيئة، والافتراضي للتطوير المحلي يبقى `Strict`.

## بعد النشر

1. سجّل شركة جديدة من صفحة التسجيل — هذا حساب المدير.
2. غيّر اللغة والمظهر من الشريط العلوي للتأكد أن كل شيء يعمل.
3. تذكّر: أول زيارة بعد فترة خمول بطيئة (إيقاظ الخادم المجاني).

## الترقية لاحقًا

- إزالة نوم الخادم: خطة Render المدفوعة (~7 دولار/شهر) أو خدمة keep-alive.
- نطاق خاص (مثل erp.yourname.com) يجعل الواجهة والخادم «نفس الموقع» فترجع إلى `SameSite=Strict`.
