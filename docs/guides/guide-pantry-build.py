import re, sys, html as H
# The pantry guide (staff ordering, the office boy's screen). Same look as the phone guide.
# usage: python3 guide-pantry-build.py <out-dir>  (after guide-mobile-build.py) → <out-dir>/guide-pantry.html
S = sys.argv[1]
src = open(f"{S}/guide-mobile.html").read()
css = src[src.index("<style>")+7 : src.index("</style>")]
logo = re.search(r'src="(data:image/png;base64,[^"]+)"', src).group(1)
css += """
.part{display:flex;align-items:center;gap:10px;margin:10px 0 2px;font:700 22px/1.3 var(--f-display);color:var(--ink)}
.part::after{content:"";flex:1;height:2px;background:var(--gold);opacity:.6;border-radius:2px}
.part small{font:500 14px/1 var(--f-body);color:var(--muted)}
.toc .sep{flex:none;align-self:center;width:2px;height:24px;background:var(--line);margin-inline:2px}
section ul{margin:0;padding-inline-start:20px;display:flex;flex-direction:column;gap:4px}
section li::marker{color:var(--gold-ink)}
header>div:first-child>span{white-space:normal!important;text-align:center;line-height:1.3!important}
"""
ARROW = '<span aria-hidden="true">←</span>'
def chips(*xs, arrow=False, rtl=True):
    sep = (f'<span aria-hidden="true">{"←" if rtl else "→"}</span>') if arrow else ""
    return "<div>" + sep.join(f"<span>{x}</span>" for x in xs) + "</div>"

AR = {
 "lang": "ar", "dir": "rtl", "badge": "دليل البانتري",
 "h1": "الطلب من البانتري",
 "sub": "كيف تطلب الشاي والقهوة وغيرها إلى مكتبك أو اجتماعك، وتتابع طلبك حتى يصل — وكيف يستلم عامل البانتري الطلبات.",
 "pills": ["لكل الموظفين", "لعامل البانتري", "من الهاتف أو الكمبيوتر"],
 "flow_t": "مسار الطلب",
 "flow": ["ترسل الطلب", "جديد", "تم الاستلام", "في الطريق", "✓ تم التوصيل"],
 "flow_p": "يصل طلبك فوراً إلى كل عمال البانتري، وأول من يضغط «استلمت» يأخذه. ترى كل خطوة مباشرة في «طلباتي من البانتري» ويصلك إشعار.",
 "notif_t": "من يصله أي إشعار",
 "notif": ["<b>أنت:</b> كل خطوة في طلبك (تم الاستلام، في الطريق، تم التوصيل)، و«غير متوفر» مع السبب.",
           "<b>كل عمال البانتري:</b> كل طلب جديد، مع رنين على شاشة «طلبات البانتري» بعد «تفعيل الصوت».",
           "<b>الموارد البشرية ومدير النظام:</b> ملخص يومي الساعة 18:00 إذا فعّله مدير النظام."],
 "notif_p": "فعّل الإشعارات من «المزيد» ← «الإشعارات» حتى تصلك على الهاتف.",
 "parts": [
  ("للموظفين", "S", [
   ("افتح القائمة", "اضغط «☕ اطلب من البانتري» أعلى أي صفحة (على الهاتف يظهر ☕ فقط). تظهر القائمة بالصور: شاي، قهوة، ماء، عصير، مشروبات أخرى، مهمة أخرى.",
     chips("☕ اطلب من البانتري", "القائمة", "طلباتي من البانتري"), "القائمة وصورها تضبطها الموارد البشرية."),
   ("اختر الصنف وخياراته", "اضغط الصنف، ثم اختر النوع (مثل قهوة عربية أو تركية)، والكمية بـ + و −، والسكر، والحليب إن أردت، واكتب ملاحظة، ثم «إضافة».",
     chips("بدون", "قليل", "عادي", "زيادة"), "يمكنك إضافة أكثر من صنف إلى الطلب نفسه؛ تظهر كلها تحت «طلبك»، واحذف أي صنف بـ ✕."),
   ("مكان التوصيل", "اختر «مكان التوصيل» من القائمة: الأقسام وقاعات الاجتماعات والاستقبال، بلغتك. يبدأ بآخر مكان طلبت إليه، وإلا بقسمك.",
     chips("المبيعات", "قاعة الاجتماعات", "الاستقبال", "مكان آخر…"), "إذا لم يكن المكان في القائمة اختر «مكان آخر…» واكتبه. القائمة تضبطها الموارد البشرية."),
   ("لاجتماع أو ضيوف", "ضع علامة على «لاجتماع / ضيوف» واكتب «عدد الأشخاص»، ليعرف عامل البانتري كم يُحضر.", None, None),
   ("أرسل وتابع", "اضغط «إرسال الطلب». يفتح «طلباتي من البانتري» ويتحدّث وحده:",
     chips("جديد", "تم الاستلام", "في الطريق", "تم التوصيل", arrow=True), "ترى بجانب كل خطوة وقتها، ومن استلم طلبك."),
   ("إلغاء الطلب", "تستطيع «إلغاء الطلب» ما دام «جديداً» فقط. بعد أن يستلمه عامل البانتري لا يمكن إلغاؤه.", None, None),
   ("قيّم الخدمة", "بعد «تم التوصيل» اختر من 1 إلى 5 نجوم في «قيّم الخدمة».", chips("★", "★★★", "★★★★★"), "التقييم يظهر للموارد البشرية في تقارير البانتري."),
   ("مهمة أخرى أو غير متوفر", "لغير المشروبات (مثل إحضار ورق للطابعة) اختر «مهمة أخرى» واكتب ما المطلوب. وإذا لم يتوفر صنف يضع عامل البانتري «غير متوفر» مع السبب، ويصلك إشعار.", None, None),
  ]),
  ("لعامل البانتري", "B", [
   ("يومك مثل كل الموظفين", "تبدأ من «الرئيسية» بزر «تسجيل حضور» و«تسجيل انصراف»، ولك «حضوري» والإجازات والاستئذان و«ملفي». مديرك المباشر مدير الموارد البشرية.",
     chips("تسجيل حضور", "تسجيل انصراف", "حضوري", "ملفي"), None),
   ("افتح طلبات البانتري", "من القائمة أو بطاقة «طلبات البانتري» في الرئيسية (تعرض الجديد وما معك). اضغط «🔔 تفعيل الصوت» كل مرة تفتح الشاشة، ليرنّ ويهتز كل طلب جديد.",
     chips("🔔 تفعيل الصوت", "الطلبات المفتوحة", "أُنجزت اليوم"), "الهاتف لا يُصدر صوتاً قبل لمسة على الشاشة، لذلك هذا الزر مطلوب."),
   ("الطلبات المفتوحة", "الأقدم أولاً. كل بطاقة: من طلب وقسمه، والمكان 📍، وعدد الأشخاص 👥، والأصناف بخياراتها. مدة الانتظار تصبح حمراء بعد 10 دقائق.", None, None),
   ("استلم ووصّل", "اضغط «استلمت» لتأخذ الطلب، ثم «في الطريق»، ثم «تم التوصيل». كل خطوة تصل للموظف مباشرة.",
     chips("✅ استلمت", "🚶 في الطريق", "☕ تم التوصيل", arrow=True), "أول من يضغط «استلمت» يأخذ الطلب، ويرى الباقون «استلمه …»."),
   ("غير متوفر", "إذا لم يتوفر الصنف اضغط «غير متوفر» واكتب السبب (مثل: لا يوجد عصير مانجو اليوم)؛ يصل السبب للموظف.", None, None),
   ("عملك", "تحت «أُنجزت اليوم» ما أنجزته اليوم. وفي «ملفي» بطاقة «عمل البانتري هذا الشهر»: الطلبات ومتوسط دقائق الاستلام والتوصيل والتقييم.", None, None),
  ]),
 ],
 "foot_t": "ينقص صنف أو مكان؟",
 "foot": "أصناف القائمة وصورها وأماكن التوصيل تضبطها الموارد البشرية ومدير النظام. اطلب منهم إضافة ما ينقص.",
 "toc": "الخطوات",
}
EN = {
 "lang": "en", "dir": "ltr", "badge": "Pantry guide",
 "h1": "Ordering from the pantry",
 "sub": "How to order tea, coffee and more to your desk or meeting and follow it until it arrives — and how the office boy takes the orders.",
 "pills": ["All staff", "Office boy", "Phone or computer"],
 "flow_t": "How an order moves",
 "flow": ["You send it", "New", "Accepted", "On the way", "✓ Delivered"],
 "flow_p": "Your order reaches every office boy at once, and the first to tap “Accept” takes it. You see each step live in “My pantry orders” and get a notification.",
 "notif_t": "Who gets which notification",
 "notif": ["<b>You:</b> each step of your order (Accepted, On the way, Delivered), and “Not available” with the reason.",
           "<b>Every office boy:</b> each new order, with a ring on the “Pantry orders” screen once “Turn on sound” is tapped.",
           "<b>HR and the system admin:</b> a daily summary at 18:00 if the system admin turned it on."],
 "notif_p": "Turn notifications on from “More” → “Notifications” so they reach your phone.",
 "parts": [
  ("For staff", "S", [
   ("Open the menu", "Tap “☕ Order from pantry” at the top of any page (on a phone it shows just ☕). The menu shows with pictures: Tea, Coffee, Water, Juice, Other drinks, Other task.",
     chips("☕ Order from pantry", "Menu", "My pantry orders", rtl=False), "HR keeps the menu and its pictures."),
   ("Choose the item and its options", "Tap the item, then choose the type (e.g. Arabic or Turkish coffee), the quantity with + and −, sugar, milk if you like, write a note, then “Add”.",
     chips("None", "Little", "Normal", "Extra", rtl=False), "You can add more than one item to the same order; they all show under “Your order”, and ✕ removes one."),
   ("Deliver to", "Choose “Deliver to” from the list — the departments, meeting rooms and reception, in your language. It starts at your last order's place, else your department.",
     chips("Sales", "Meeting room", "Reception", "Other place…", rtl=False), "If the place isn't listed, choose “Other place…” and write it. HR keeps the list."),
   ("For a meeting or guests", "Tick “For a meeting / guests” and enter the “Number of people”, so the office boy knows how many to bring.", None, None),
   ("Send and follow", "Tap “Send the order”. “My pantry orders” opens and updates by itself:",
     chips("New", "Accepted", "On the way", "Delivered", arrow=True, rtl=False), "Each step shows its time, and who took your order."),
   ("Cancel an order", "You can “Cancel order” only while it is still “New”. Once the office boy has accepted it, it can't be cancelled.", None, None),
   ("Rate the service", "After “Delivered”, choose 1 to 5 stars in “Rate the service”.", chips("★", "★★★", "★★★★★", rtl=False), "Ratings show to HR in the pantry reports."),
   ("Other task or not available", "For anything that isn't a drink (e.g. bring printer paper) choose “Other task” and write what you need. If an item isn't available, the office boy marks it “Not available” with the reason and you get a notification.", None, None),
  ]),
  ("For the office boy", "B", [
   ("Your day, like all staff", "You start on “Home” with “Check in” and “Check out”, and you have “My attendance”, leave, permissions and “My profile”. Your direct manager is the HR Manager.",
     chips("Check in", "Check out", "My attendance", "My profile", rtl=False), None),
   ("Open Pantry orders", "From the menu, or the “Pantry orders” card on Home (it shows what is new and what is with you). Tap “🔔 Turn on sound” each time you open the screen, so every new order rings and vibrates.",
     chips("🔔 Turn on sound", "Open orders", "Done today", rtl=False), "A phone plays no sound before a tap on the screen, so this button is needed."),
   ("Open orders", "Oldest first. Each card: who ordered and their department, the place 📍, the number of people 👥, and the items with their options. The waiting time turns red after 10 minutes.", None, None),
   ("Accept and deliver", "Tap “Accept” to take the order, then “On the way”, then “Delivered”. Each step reaches the person straight away.",
     chips("✅ Accept", "🚶 On the way", "☕ Delivered", arrow=True, rtl=False), "The first to tap “Accept” takes the order; the others see “Taken by …”."),
   ("Not available", "If an item isn't available, tap “Not available” and write why (e.g. no mango juice today); the reason is sent to the person.", None, None),
   ("Your work", "“Done today” lists what you handled today. “My profile” has a “Pantry work this month” card: orders, average minutes to accept and to deliver, and your rating.", None, None),
  ]),
 ],
 "foot_t": "Something missing?",
 "foot": "The menu items, their pictures and the delivery places are kept by HR and the system admin. Ask them to add what's missing.",
 "toc": "Steps",
}
def panel(L):
    rtl = L["dir"] == "rtl"; lg = L["lang"]
    pills = "".join(f"<span>{p}</span>" for p in L["pills"])
    btns = '<div class="lang" role="group" aria-label="Language"><button type="button" data-l="ar">عربي</button><button type="button" data-l="en">English</button></div>'
    head = (f'<header><div><img src="{logo}" alt="Nama"><span>{L["badge"]}</span></div>'
            f'<div><h1>{L["h1"]}</h1><p>{L["sub"]}</p></div><div>{pills}</div></header>')
    flow = (f'<section id="{lg}-0"><div><span>↹</span><h2>{L["flow_t"]}</h2></div>'
            + chips(*L["flow"], arrow=True, rtl=rtl) + f'<p>{L["flow_p"]}</p></section>')
    notif = (f'<section id="{lg}-n"><div><span>🔔</span><h2>{L["notif_t"]}</h2></div><ul>' + "".join(f"<li>{x}</li>" for x in L["notif"]) + f'</ul><p>{L["notif_p"]}</p></section>')
    body, toc, n = [flow, notif], [], 0
    for title, key, steps in L["parts"]:
        body.append(f'<h2 class="part" id="{lg}-{key}">{title}</h2>')
        if toc: toc.append('<span class="sep" aria-hidden="true"></span>')
        for (t, p, ch, extra) in steps:
            n += 1
            ex = "" if not extra else (extra if extra.startswith("<ul>") else f"<p>{extra}</p>")
            body.append(f'<section id="{lg}-{n}"><div><span>{n}</span><h2>{t}</h2></div><p>{p}</p>{ch or ""}{ex}</section>')
            toc.append(f'<a href="#{lg}-{n}" aria-label="{n}">{n}</a>')
    foot = (f'<footer><svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="#DCB96B" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><path d="M12 16v-4M12 8h.01"/></svg>'
            f'<div><b>{L["foot_t"]}</b><span>{L["foot"]}</span></div></footer>')
    return (f'<div class="panel" lang="{lg}" dir="{L["dir"]}" id="p-{lg}"{"" if rtl else " hidden"}>'
            f'<div class="top"><div class="wrap">{btns}{head}</div></div>'
            f'<div class="wrap"><nav class="toc" aria-label="{L["toc"]}">{"".join(toc)}</nav><main>{"".join(body)}</main>{foot}</div></div>')
js = src[src.index("<script>"):src.index("</script>")+9].replace("guide.lang", "pantryguide.lang")
out = f"""<title>دليل البانتري · نماء</title>
<meta name="claude:viewport-fit-sides" content="cover">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=IBM+Plex+Sans+Arabic:wght@400;500;600&amp;family=Readex+Pro:wght@500;600;700&amp;display=swap">
<style>{css}</style>
{panel(AR)}
{panel(EN)}
{js}
"""
open(f"{S}/guide-pantry.html", "w").write(out); print(len(out))
