# Find Mafia — نسخة تجريبية

## تشغيل على جهازك
    node server.js
ثم افتح http://localhost:3000

## نشر اللعبة على موقع مجاني (Render) لتلعب مع أصدقائك
1. أنشئ حساباً مجانياً على https://github.com ثم مستودعاً جديداً (New repository)، واضغط "uploading an existing file" وارفع **محتويات** هذا المجلد (server.js, package.json, render.yaml, مجلد public).
2. أنشئ حساباً على https://render.com واربطه بحساب GitHub.
3. اضغط New + ثم Web Service واختر المستودع. الإعدادات تُقرأ من render.yaml، أو اكتبها يدوياً:
   - Runtime: Node
   - Build Command: (اتركه فارغاً)
   - Start Command: node server.js
   - Plan: Free
4. بعد دقيقتين يعطيك Render رابطاً مثل https://find-mafia-xxxx.onrender.com
5. افتح الرابط، أنشئ غرفة، وأرسل رابط الدعوة (زر "نسخ رابط الدعوة") لأصدقائك.

### ملاحظات على الخطة المجانية
- الموقع ينام بعد ~15 دقيقة بلا زوار، وأول فتح بعدها يحتاج ~50 ثانية. افتحوه قبل الجلسة بدقيقة.
- الغرف تُخزَّن في الذاكرة، فإعادة تشغيل السيرفر تحذف الغرف الجارية.

## بديل أسرع بلا حسابات (يعمل ما دام جهازك شغالاً)
    node server.js
وفي نافذة ثانية:
    cloudflared tunnel --url http://localhost:3000
وأرسل لأصدقائك الرابط الذي يظهر (https://....trycloudflare.com).
