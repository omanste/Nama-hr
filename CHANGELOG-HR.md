# HR portal — changelog | سجل تحديثات بوابة الموارد البشرية

Every change to the HR portal, newest day first, in plain English · Arabic. The HR portal reads this file on every deploy
and shows it under «HR system updates · تحديثات نظام الموارد البشرية»: each entry gets the environment it reached
(dev / test / production) and when. Admin can reword or hide an entry in the portal.

How to write an entry (one per change, under the day it was made):

    ## 2026-11-22
    - [Area · Type] English title | العنوان بالعربية
      One or two plain sentences in English | جملة أو جملتان بالعربية
      key: short-unique-key · commit: abc1234 · dev: 2026-11-22 19:13 · production: 2026-11-25 10:00

- Area: Profiles, Attendance, Shifts, Verification, Permissions, Leave, Calendar, Reports, Backup, General.
  Anything else (Sales, Rental, Reception, Maintenance, Properties, …) is not shown in the HR portal.
- Type: New feature, Improvement or Fix.
- The last line is optional. Leave out the environment dates for a new change: the server records the date and
  version of the deploy that brings it. When a change goes to production, its production date is recorded the same way.
- No code words: write what staff, HR or managers can now do.

The history before this page existed (26 October – 22 November 2026) was filled in from the project history; its dates
are the dates of each change on dev.

## 2026-12-14
- [Profiles · New feature] Recruitment and employment contracts without paper | التوظيف وعقود العمل بدون ورق
  HR records candidates (the civil ID or passport is read automatically), schedules interviews and the panel scores each candidate blind; HR proposes and the CEO approves; the bilingual contract is filled from the approved template and Settings › Companies, signed by the candidate (link and code), the CEO and the Chairman, stamped and locked with a QR that anyone can verify; the candidate then becomes an employee with the activation link, and the MoL contract is linked later | تسجّل الموارد البشرية المرشحين (تُقرأ البطاقة أو الجواز تلقائياً)، وتحدد المقابلات ويقيّم أعضاء اللجنة كلٌّ على حدة دون رؤية تقييم الآخرين؛ تقترح الموارد البشرية التعيين ويوافق الرئيس التنفيذي؛ يُعبّأ العقد ثنائي اللغة من القالب المعتمد ومن إعدادات الشركات، ويوقّعه المرشح (رابط ورمز) ثم الرئيس التنفيذي ثم رئيس مجلس الإدارة، ويُختم ويُقفل برمز QR يمكن لأي أحد التحقق منه؛ ثم يصبح المرشح موظفاً برابط التفعيل، ويُربط عقد الوزارة لاحقاً
  key: recruitment-contracts
- [Profiles · Improvement] One list of companies for contracts and the Document tracker | قائمة شركات واحدة للعقود ومتابعة الوثائق
  Settings › Companies now shows every company in Document tracker › Companies: a company added or renamed in either place shows in both, and a company archived in the Document tracker can no longer be chosen for a new contract (signed contracts keep it). Admin opens the contract details from the Document tracker with one button | تعرض «الإعدادات › الشركات» الآن كل شركة في «متابعة الوثائق › الشركات»: الشركة المضافة أو المعاد تسميتها في أيّ من المكانين تظهر في كليهما، والشركة المؤرشفة في متابعة الوثائق لا يمكن اختيارها لعقد جديد (وتبقى العقود الموقّعة كما هي). ويفتح مدير النظام تفاصيل العقود من متابعة الوثائق بزر واحد
  key: companies-one-list
- [General · Improvement] WhatsApp templates by purpose | قوالب واتساب حسب الغرض
  Settings › WhatsApp now has its own approved template, in Arabic and English with its exact language code, for the onboarding link, the contract to review and sign (its link button carries the signing link) and the signing code (with a copy-code button). Admin sets what each variable holds and sends a test for each; if a template isn't ready yet the message still goes with the general template, which stays for all other notifications | أصبح في «الإعدادات › واتساب» قالب معتمد خاص، بالعربية والإنجليزية وبرمز لغته الدقيق، لكلٍّ من رابط التهيئة، والعقد للمراجعة والتوقيع (زر الرابط يحمل رابط التوقيع)، ورمز التوقيع (بزر نسخ الرمز). يحدد مسؤول النظام ما يوضع في كل متغير ويرسل تجربة لكل منها؛ وإن لم يكن القالب جاهزاً بعد تُرسل الرسالة بالقالب العام، الذي يبقى لباقي الإشعارات
  key: wa-templates-by-purpose
- [General · Fix] WhatsApp through iOmniHub works with the same account as the CRM | واتساب عبر iOmniHub يعمل بنفس حساب نظام CRM
  The portal now connects to iOmniHub the same way as the CRM: Settings › WhatsApp takes the tenant ID and the API key (both kept encrypted, only their last characters shown), the WABA id and the sender number filled by “Load WABA from iOmni”, and the approved templates are chosen by name and language. Before, the portal used iOmniHub's other address with the key only, so iOmniHub refused it | أصبحت البوابة تتصل بـ iOmniHub بنفس طريقة نظام CRM: تأخذ «الإعدادات › واتساب» معرّف المستأجر ومفتاح API (يُحفظان مشفّرين ولا تظهر إلا آخر أحرفهما)، ورقم WABA ورقم المرسل يُملآن بزر «تحميل WABA من iOmni»، وتُختار القوالب المعتمدة بالاسم واللغة. سابقاً كانت البوابة تستخدم عنواناً آخر لـ iOmniHub بالمفتاح وحده فكان يرفضه
  key: wa-iomnihub-customer-api
- [General · Fix] Settings: the tabs stay in place | الإعدادات: شريط الأقسام ثابت
  On the Settings page the title and the tabs bar now stay fixed at the top and only the content under them scrolls, so nothing slides behind the tabs — on phone, iPad and computer, in light and dark mode | في صفحة الإعدادات أصبح العنوان وشريط الأقسام ثابتين في الأعلى، ويتحرك المحتوى تحتهما فقط، فلا يمر شيء خلف الشريط — على الجوال والآيباد والكمبيوتر، في الوضعين الفاتح والداكن
  key: settings-fixed-tabs
- [General · Fix] Departments: the Save / Cancel bar is part of the box | الأقسام: شريط الحفظ والإلغاء جزء من المربع
  The “Save changes (n)” and “Cancel” bar no longer floats over the departments table: it sits at the bottom of the Departments box, under the table, in Settings and on the Departments page. Saving works as before — one save for all changes, all or nothing | لم يعد شريط «حفظ التغييرات (العدد)» و«إلغاء» يطفو فوق جدول الأقسام: أصبح في أسفل مربع الأقسام تحت الجدول، في الإعدادات وفي صفحة الأقسام. ويعمل الحفظ كما كان — حفظ واحد لكل التغييرات، إما كلها أو لا شيء
  key: dept-savebar-in-box
- [Profiles · Improvement] Staff: one button to add an employee | الموظفون: زر واحد لإضافة موظف
  The “Add employee” button is removed from the top of the Staff page because it repeated “＋ New employee” in New employees, which opens the same page; that page still has “Full form (no activation link)” for adding an existing employee directly. The Excel and PDF buttons stay | أُزيل زر «إضافة موظف» من أعلى صفحة الموظفين لأنه يكرر «＋ موظف جديد» في «الموظفون الجدد» ويفتح الصفحة نفسها؛ وتبقى في تلك الصفحة «النموذج الكامل (بدون رابط تفعيل)» لإضافة موظف حالي مباشرة. ويبقى زرا Excel وPDF
  key: staff-one-add-button
- [General · Improvement] Recruitment forms: required fields marked, and a missed one is named | نماذج التوظيف: الحقول الإلزامية معلّمة، والحقل المنسي يُسمّى
  Every required field in the recruitment forms (vacancy, candidate, interview, assessment, contract, application) shows a red * from the start, with a note at the top. If one is missed, the message names it (e.g. “Choose the job”) and marks it red instead of “Invalid value”; an empty list says so and links to where it is added | يظهر بجانب كل حقل إلزامي في نماذج التوظيف (الوظيفة الشاغرة، المرشح، المقابلة، التقييم، العقد، التقديم) علامة * حمراء من البداية مع ملاحظة في أعلى النموذج. وإذا نُسي حقل تُسمّيه الرسالة (مثل «اختر الوظيفة») ويُعلَّم بالأحمر بدلاً من «قيمة غير صالحة»؛ والقائمة الفارغة تقول ذلك مع رابط لمكان الإضافة
  key: rec-required-fields
- [General · New feature] Interview places in Settings › Recruitment | أماكن المقابلات في الإعدادات › التوظيف
  HR keeps a list of fixed interview places in Arabic and English (add, edit, disable, one default). The interview form chooses from the list, or “Other place” to type one; the Teams / Zoom / Meet link stays a separate field | تحتفظ الموارد البشرية بقائمة أماكن ثابتة للمقابلات بالعربية والإنجليزية (إضافة، تعديل، تعطيل، ومكان افتراضي واحد). ويُختار المكان من القائمة في نموذج المقابلة، أو «مكان آخر» لكتابته؛ ويبقى رابط Teams أو Zoom أو Meet حقلاً منفصلاً
  key: rec-interview-places
- [General · New feature] Job vacancies | الوظائف الشاغرة
  A new “Vacancies” tab in Recruitment: the title from the job titles list, department, number needed, description and qualifications in Arabic and English (auto-translated, HR confirms), closing date and status (draft, open, closed). Candidates are linked to an open vacancy and each vacancy shows its applicants by stage; it closes by itself when the number is hired or the date passes, and HR can reopen it | تبويب جديد «الوظائف الشاغرة» في التوظيف: المسمى من قائمة المسميات الوظيفية، القسم، العدد المطلوب، الوصف والمؤهلات بالعربية والإنجليزية (ترجمة تلقائية تؤكدها الموارد البشرية)، تاريخ الإغلاق والحالة (مسودة، مفتوحة، مغلقة). يُربط المرشحون بوظيفة مفتوحة، وتعرض كل وظيفة متقدّميها حسب المرحلة؛ وتُغلق تلقائياً عند توظيف العدد أو انتهاء التاريخ، ويمكن إعادة فتحها
  key: rec-vacancies
- [General · New feature] A public application link and QR code for each open vacancy | رابط تقديم عام ورمز QR لكل وظيفة مفتوحة
  Applicants open the link or scan the QR code and apply themselves: name, mobile, e-mail, CV, civil ID or passport (read automatically, they check it), the vacancy's questions and the privacy notice. They get a reference number; the application arrives as “New — online application” from “Public link” and HR is notified. Protected by reCAPTCHA (keys in Settings), limits and duplicate checks; the link shows “Applications closed” once the vacancy closes | يفتح المتقدّم الرابط أو يمسح رمز QR ويقدّم بنفسه: الاسم، الهاتف، البريد، السيرة الذاتية، البطاقة المدنية أو الجواز (تُقرأ تلقائياً ويراجعها)، أسئلة الوظيفة وإشعار الخصوصية. يحصل على رقم مرجعي، ويصل الطلب بحالة «جديد — تقديم إلكتروني» من «الرابط العام» مع إشعار للموارد البشرية. محمي بـ reCAPTCHA (المفاتيح في الإعدادات) وبحدود للمحاولات وفحص للتكرار؛ ويعرض الرابط «انتهى التقديم» عند إغلاق الوظيفة
  key: rec-public-apply
- [General · Fix] Interview invitations in the candidate's language, with the place and its map | دعوات المقابلات بلغة المرشح مع المكان وخريطته
  The interview type is now required (head office or a listed place, online, or another place) and shows only the fields it needs, so an invitation never goes without a place or a link. The candidate gets the invitation in their own language only, with the date written out and the place with its Google Maps link (or the meeting link), through its own WhatsApp template or by e-mail, never the general notification or a portal link. A reminder goes to the candidate and the panel the day before, not for a cancelled interview; a moved interview sends a new invitation | أصبح نوع المقابلة إلزامياً (المكتب الرئيسي أو مكان من القائمة، أو عن بُعد، أو مكان آخر) ولا تظهر إلا حقوله، فلا تُرسل دعوة بلا مكان أو رابط. تصل الدعوة للمرشح بلغته فقط، بالتاريخ مكتوباً والمكان مع رابط خرائط Google (أو رابط الاجتماع)، بقالب واتساب خاص بها أو بالبريد، ولا تُرسل أبداً بالإشعار العام أو برابط البوابة. ويصل تذكير للمرشح واللجنة قبل المقابلة بيوم، ولا يُرسل للمقابلة الملغاة، وتغيير الموعد يرسل دعوة جديدة
  key: rec-interview-invite
- [General · Improvement] Change an interview's time or place; cancellation and rejection messages in the candidate's language | تغيير موعد المقابلة أو مكانها، ورسائل الإلغاء والاعتذار بلغة المرشح
  HR can change a scheduled interview's time, place or panel from its card: the panel is told and the candidate gets a new invitation. When an interview is cancelled, HR can tell the candidate. The cancellation and the polite rejection now go in the candidate's language only, through their own WhatsApp templates or by e-mail, never the general notification | يمكن للموارد البشرية تغيير موعد المقابلة أو مكانها أو لجنتها من بطاقتها، فيصل إشعار للجنة ودعوة جديدة للمرشح. وعند إلغاء المقابلة يمكن إبلاغ المرشح. رسالتا الإلغاء والاعتذار تصلان الآن بلغة المرشح فقط، بقالبَي واتساب خاصين أو بالبريد، ولا تُرسلان أبداً بالإشعار العام
  key: rec-interview-move-cancel
- [Leave · New feature] Business trip request | طلب رحلة عمل
  One request for a trip of several days inside or outside Oman: dates, country and city, departure and return days, purpose and attachments. It goes to the direct manager then HR, and the CEO too for a trip outside Oman. Its days count as work with no leave taken and no check-in needed; check-ins during it are accepted automatically with their location, and the day and overnight allowances are worked out for Accounts. The trip can be shortened, extended (through the same approvals) or cancelled before it starts | طلب واحد لرحلة من عدة أيام داخل عُمان أو خارجها: التواريخ والدولة والمدينة ويوما السفر والعودة والغرض والمرفقات. يمرّ على المدير المباشر ثم الموارد البشرية، والرئيس التنفيذي أيضاً للرحلة خارج عُمان. أيامها تُحتسب عملاً بلا خصم إجازة ولا يلزم فيها تسجيل الحضور، وتُقبل التسجيلات خلالها تلقائياً مع موقعها، وتُحسب علاوة اليوم والمبيت للحسابات. يمكن تقصير الرحلة أو تمديدها (بالموافقات نفسها) أو إلغاؤها قبل بدايتها
  key: trip-request
- [Attendance · Improvement] "Business trip" in attendance and reports | «رحلة عمل» في الحضور والتقارير
  Approved trip days show as "Business trip" in attendance, the live status and the monthly report, and are not counted against compliance; rest days and holidays inside a trip count as worked days | أيام الرحلة المعتمدة تظهر «رحلة عمل» في الحضور والحالة الآنية والتقرير الشهري ولا تدخل في نسبة الالتزام، وأيام الراحة والعطل داخل الرحلة تُحتسب أيام عمل
  key: trip-attendance
- [Leave · New feature] Compensation decisions for trips and overtime | قرارات التعويض للرحلات والعمل الإضافي
  The employee states a preference (replacement leave, overtime pay or none) and each approver approves it as asked or chooses another compensation with the days, amount or reason. Replacement leave is added to the balance and expires after the set period; pay is proposed by HR and approved by the CEO (and the Chairman above the limit) before Accounts see it. The request shows what was asked for, each decision and the final result | يحدّد الموظف ما يفضّله (إجازة بديلة أو أجر عمل إضافي أو بلا تفضيل)، ويوافق كل معتمد عليه كما طُلب أو يختار تعويضاً آخر بالأيام أو المبلغ أو السبب. الإجازة البديلة تُضاف للرصيد وتنتهي بعد المدة المحددة، والأجر تقترحه الموارد البشرية ويعتمده الرئيس التنفيذي (ورئيس مجلس الإدارة فوق الحد) قبل أن يظهر للحسابات. ويعرض الطلب ما طُلب وكل قرار والنتيجة النهائية
  key: comp-decisions
- [Attendance · Improvement] Check-ins outside the sites grouped in Approvals | تجميع التسجيلات خارج المواقع في الموافقات
  One card per person per day with the check-in and check-out together, "Approve all", "Reject all" and buttons for each entry; HR can turn a person's pending outside check-ins for a period into one business trip request | بطاقة واحدة لكل شخص في اليوم تجمع الحضور والانصراف، مع «قبول الكل» و«رفض الكل» وأزرار لكل تسجيل، ويمكن للموارد البشرية تحويل تسجيلات الشخص المعلّقة في فترة إلى طلب رحلة عمل واحد
  key: approvals-grouped-checkins
- [General · New feature] Settings › Business trips & compensation | الإعدادات › رحلات العمل والتعويض
  Admin sets the approval chain, who decides each compensation type, the options and the default, replacement leave in days or hours and how long it stays valid, the pay limit, and check-in during a trip; HR can view them. Each change is logged old → new and applies to new requests only | يضبط المسؤول سلسلة الموافقات ومن يقرّر كل نوع تعويض والخيارات والخيار الافتراضي والإجازة البديلة بالأيام أو الساعات وصلاحيتها وحد الأجر وتسجيل الحضور أثناء الرحلة، وتطّلع عليها الموارد البشرية. كل تغيير يُسجّل (القديم ← الجديد) ويطبّق على الطلبات الجديدة فقط
  key: trip-settings
- [Profiles · New feature] Job titles as one fixed list | المسميات الوظيفية قائمة واحدة ثابتة
  Job titles are one list (title in Arabic and English, department, job description, active or archived), managed under Departments and Settings › Organisation and the same as Recruitment › Job descriptions; each change is logged old → new. The profile, New employee, vacancies, contracts and the organization chart choose the title from this list, filtered by the department with a search, and show it in each user's language. A title in use can't be deleted, only archived; archived titles stay on existing records | المسميات الوظيفية قائمة واحدة (المسمى بالعربية والإنجليزية والقسم والوصف الوظيفي، فعّال أو مؤرشف)، تُدار من «الأقسام» ومن الإعدادات › المؤسسة، وهي نفسها في التوظيف › الأوصاف الوظيفية، وكل تعديل يُسجّل (القديم ← الجديد). ملف الموظف و«موظف جديد» والشواغر والعقود والهيكل التنظيمي تختار المسمى من القائمة، مصفّاة حسب القسم مع بحث، ويظهر لكل مستخدم بلغته. المسمى المستخدم لا يُحذف بل يُؤرشف، ويبقى المؤرشف في الملفات الحالية
  key: job-titles-list
- [Profiles · New feature] Match job titles | مطابقة المسميات الوظيفية
  A screen lists every job title written as free text with its number of people; HR picks a title on the list or creates one for each, then applies them all at once after an automatic backup. The old text is kept in the history. The Excel import matches titles by name and sends any other to this screen | شاشة تعرض كل مسمى وظيفي مكتوب نصاً حراً وعدد أصحابه، فتختار الموارد البشرية لكل منها مسمى من القائمة أو تنشئ مسمى جديداً، ثم تطبّقها كلها مرة واحدة بعد نسخة احتياطية تلقائية، ويبقى النص القديم في السجل. ويطابق استيراد Excel المسميات بالاسم ويُرسل غيرها إلى هذه الشاشة
  key: job-titles-match
- [Profiles · New feature] Upload the approved job titles file | رفع ملف المسميات الوظيفية المعتمد
  HR uploads the job titles file management approved in Excel and first sees, row by row, what will be added or changed and what is skipped and why; rows with a management note wait until HR confirms them. On “Apply” a full backup is made, the approved titles are added or updated, and each person gets their new title and department, with the old text kept in the history | ترفع الموارد البشرية ملف Excel للمسميات الذي اعتمدته الإدارة، فترى أولاً سطراً بسطر ما سيُضاف أو يُعدَّل وما سيُتخطّى ولماذا، والأسطر التي عليها ملاحظة من الإدارة تنتظر تأكيد الموارد البشرية. عند «تطبيق» تُؤخذ نسخة احتياطية كاملة، وتُضاف المسميات المعتمدة أو تُعدَّل، ويأخذ كل موظف مسماه وقسمه الجديد ويبقى النص القديم في السجل
  key: job-titles-approved-file
- [Profiles · Improvement] Contract annexes in Arabic and English | ملاحق العقد بالعربي والإنجليزي
  In the employment contract, the shared column of Annex 1 (job description and indicators) and Annex 3 (commissions) now shows each entry in Arabic with the English under it, instead of English only. The QR codes at the foot of each page are slightly smaller so a page no longer spills onto an almost empty one | في عقد العمل، العمود المشترك في الملحق الأول (الوصف الوظيفي والمؤشرات) والملحق الثالث (العمولات) يعرض الآن كل بيان بالعربية وتحته الإنجليزية بدلاً من الإنجليزية فقط. وصُغّرت رموز QR في أسفل الصفحات قليلاً حتى لا تنتقل سطور إلى صفحة شبه فارغة
  key: contract-annex-both-languages
- [Profiles · Improvement] Contracts in the portal's font, with the company's contact details in the right order | العقود بخط البوابة وبيانات الشركة بالترتيب الصحيح
  Employment contracts are now printed in the same font as the HR portal (Noto Kufi Arabic) for both Arabic and English. In the company details line (C.R., phone, e-mail, website from Settings › Companies), numbers and addresses keep their order in Arabic | تُطبع عقود العمل الآن بخط بوابة الموارد البشرية نفسه (Noto Kufi Arabic) للعربي والإنجليزي، وفي سطر بيانات الشركة (السجل التجاري والهاتف والبريد والموقع من الإعدادات ← الشركات) تبقى الأرقام والعناوين بترتيبها الصحيح في العربي
  key: contract-font-letterhead
- [Profiles · Improvement] One company stamp, on the management signature page | ختم واحد للشركة في صفحة توقيع الإدارة
  A signed employment contract now carries the company stamp once, under the CEO's signature on the management signature page, instead of also in the first three annexes. HR can still choose a number of annexes to stamp in Recruitment settings | يحمل عقد العمل الموقّع الآن ختم الشركة مرة واحدة تحت توقيع الرئيس التنفيذي في صفحة توقيع الإدارة، بدلاً من تكراره في أول ثلاثة ملاحق. ويمكن للموارد البشرية تحديد عدد ملاحق للختم من إعدادات التوظيف عند الحاجة
  key: contract-stamp-once

## 2026-12-12
- [Profiles · New feature] New employees without paper: activation link and "Complete your profile" | موظف جديد بدون ورق: رابط تفعيل و«أكمل ملفك»
  HR enters only the basics and sends a one-time activation link by WhatsApp or email (or iOmniHub when set up); the employee chooses their own password, fills in their profile with their ID, passport, photo and contacts read automatically, and HR approves it or returns it with a note. No password is ever shown, with reminders and lists for expired links and incomplete profiles | تُدخل الموارد البشرية الأساسيات فقط وترسل رابط تفعيل لمرة واحدة بواتساب أو بالبريد (أو iOmniHub إن كان مضبوطاً)؛ يختار الموظف كلمة مروره ويكمل ملفه بقراءة البطاقة والجواز تلقائياً مع صورته وبيانات الاتصال، ثم تعتمده الموارد البشرية أو تعيده بملاحظة. لا تظهر كلمة مرور لأحد، مع تذكيرات وقوائم للروابط المنتهية والملفات غير المكتملة
  key: paperless-onboarding

## 2026-12-11
- [Profiles · New feature] Document tracker for the PRO: every expiring document of staff, their families and the companies on one page | متابعة الوثائق لمسؤول العلاقات العامة: كل وثيقة تنتهي للموظفين وعائلاتهم والشركات في صفحة واحدة
  HR ticks «PRO (Public Relations Officer)» on any employee's profile; that person keeps their role and department and sees the document tracker and company documents only (no leave, attendance or pay), as HR and Admin do. Company documents: Admin and the PRO add, edit and renew them, the CEO and the Chairman can only view and download them, and HR does not see them; every view and download is recorded in the audit log. The page lists civil IDs, passports and visas, family members' visas, residence cards and passports (with their code, e.g. NAMA-105-F1, and the sponsoring employee) and company documents, with days left in colour, boxes for expired / 30 / 60 / 90 days, filters, a search by name, code or number, the renewal status (not started → in renewal → renewed with the new document, the old copy archived) and Excel / PDF in Arabic or English. Company documents (Nama, Opal and others Admin adds) keep their history. The PRO and HR (Admin and the PRO for company documents) are reminded 90, 60 and 30 days before, on the day and weekly until renewed (WhatsApp too when set up); the employee is told about their own and their family's documents; Home shows «Documents expiring within 30 days». | تعيّن الموارد البشرية «مسؤول العلاقات العامة (PRO)» من ملف أي موظف؛ يبقى على دوره وقسمه ويرى «متابعة الوثائق» ووثائق الشركات فقط (لا إجازات ولا حضور ولا رواتب)، مثل الموارد البشرية ومدير النظام. وثائق الشركات يضيفها ويعدّلها ويجدّدها مدير النظام ومسؤول العلاقات العامة، ويطّلع عليها الرئيس التنفيذي ورئيس مجلس الإدارة وينزّلانها فقط، ولا تراها الموارد البشرية، ويُسجَّل كل فتح أو تنزيل في سجل التدقيق. تعرض الصفحة البطاقات المدنية والجوازات والتأشيرات، وتأشيرات أفراد العائلات وبطاقات إقامتهم وجوازاتهم (برمز الفرد مثل NAMA-105-F1 والموظف الكفيل) ووثائق الشركات، مع الأيام المتبقية بالألوان، ومربعات المنتهية وخلال 30 / 60 / 90 يوماً، والتصفية، والبحث بالاسم أو الرمز أو الرقم، وحالة التجديد (لم يبدأ ← قيد التجديد ← تم التجديد برفع الوثيقة الجديدة مع أرشفة القديمة)، وتصدير Excel / PDF بالعربية أو الإنجليزية. وثائق الشركات (نماء وأوبال وغيرهما) تحفظ سجلها. يُنبَّه مسؤول العلاقات العامة والموارد البشرية (ومدير النظام ومسؤول العلاقات العامة لوثائق الشركات) قبل 90 و60 و30 يوماً ويوم الانتهاء ثم أسبوعياً حتى التجديد (وعلى واتساب إذا كان مفعّلاً)، ويُبلَّغ الموظف عن وثائقه ووثائق عائلته، وفي الرئيسية مربع «وثائق تنتهي خلال 30 يوماً».
  key: pro-document-tracker
- [Shifts · New feature] New shift «Fully flexible»: no start time, the day is judged on the hours only | وردية جديدة «دوام مرن كامل»: بلا وقت بداية، ويُحكم على اليوم بالساعات فقط
  People on the new «Fully flexible» shift can arrive at any time and are never late or «left early»: the day needs 9 hours of presence (8 work hours and a one-hour break, set by the System Admin; Ramadan hours in Ramadan), counted from check-in to check-out plus approved permission time, and fewer shows as «Short hours» with the missing minutes. Their expected check-out is their check-in plus 9 hours; a check-in outside the 06:00–22:00 window is flagged for the manager and HR, and no lateness reminders are sent. Reports, the monthly sheet, the dashboard tiles and the PDF and Excel files show short hours and the month's total instead of late and early, and a day counts as compliant when its hours are complete. Only HR and the System Admin can give or remove this shift on a profile, from the next day | يستطيع من على وردية «دوام مرن كامل» الجديدة الحضور في أي وقت ولا يُحسب عليه تأخير ولا «خروج مبكر»: المطلوب 9 ساعات حضور في اليوم (8 ساعات عمل وساعة استراحة يحددها مسؤول النظام، وساعات رمضان في رمضان)، تُحسب من الحضور إلى الانصراف مع وقت الإذن المعتمد، وما يقل عنها يظهر «ساعات ناقصة» بالدقائق. وقت انصرافه المتوقع هو وقت حضوره مضافاً إليه 9 ساعات؛ والحضور خارج النافذة 06:00–22:00 يُعلَّم ويُبلَّغ به المدير والموارد البشرية، ولا تُرسل له تذكيرات التأخير. وتعرض التقارير والكشف الشهري ومربعات لوحة المتابعة وملفات PDF وExcel الساعات الناقصة ومجموعها في الشهر بدلاً من التأخير والخروج المبكر، ويُحسب اليوم ملتزماً عندما تكتمل ساعاته. ولا يمنح هذه الوردية أو يزيلها من ملف الموظف إلا الموارد البشرية ومسؤول النظام، وتسري من اليوم التالي
  key: shift-8-fully-flexible
- [General · Improvement] Departments: one Save for the whole page, and the System Admin can delete a department | الأقسام: حفظ واحد للصفحة كلها، ويمكن لمدير النظام حذف قسم
  Changes on the Departments page now wait until one «Save changes» at the bottom: changed rows are highlighted, new rows marked «New», deleted rows struck through with Undo, and everything is saved together or nothing is, with each row's problem shown beside it; leaving the page with unsaved changes asks first. Only the System Admin can delete a department: it is refused while the department still has staff, an org-chart position, a Manager or head, or an office setting pointing to it; a department never used is deleted, one used before is archived (hidden from lists, its name kept in old records), and the confirmation says which | أصبحت تعديلات صفحة الأقسام تنتظر زر «حفظ التغييرات» الواحد في أسفلها: الصفوف المعدّلة ملوّنة، والجديدة عليها «جديد»، والمحذوفة مشطوبة مع «تراجع»، ويُحفظ كل شيء معاً أو لا يُحفظ شيء، مع إظهار مشكلة كل صف بجانبه؛ ويُطلب التأكيد عند مغادرة الصفحة قبل الحفظ. ولا يحذف القسم إلا مدير النظام: يُرفض الحذف ما دام في القسم موظفون أو منصب في الهيكل أو مدير أو رئيس قسم أو إعداد مكتب يشير إليه؛ والقسم الذي لم يُستخدم أبداً يُحذف، والذي استُخدم من قبل يُؤرشف (يختفي من القوائم ويبقى اسمه في السجلات القديمة)، وتوضّح نافذة التأكيد أيهما سيحدث
  key: departments-one-save-delete
- [Profiles · New feature] Each family member has their own code linked to the employee, and a family tree | لكل فرد من العائلة رمز خاص مرتبط بالموظف، وشجرة للعائلة
  Family members now have a code made of the employee's staff ID and their own number, such as NAMA-105-F1, shown first on the Family tab, the Family visas list, the Excel and PDF files and the alerts; the list has its own «Sponsoring employee» column, and searching for a code or part of it finds the family member. The Family tab starts with a family tree: the employee, then a card for each member with their relationship, photo and nearest expiry in green, amber or red. Family members keep an identity file only and are never treated as employees; HR also gets a review list of staff records that may really be family members, with nothing moved or deleted | أصبح لكل فرد من العائلة رمز يتكوّن من رقم الموظف ورقم الفرد، مثل NAMA-105-F1، يظهر أولاً في تبويب «العائلة» وقائمة «تأشيرات العائلات» وملفي Excel وPDF والتنبيهات؛ وفي القائمة عمود مستقل «الموظف الكفيل»، والبحث بالرمز أو جزء منه يجد فرد العائلة. ويبدأ تبويب «العائلة» بشجرة العائلة: الموظف ثم بطاقة لكل فرد بصلة القرابة والصورة وأقرب تاريخ انتهاء بالأخضر أو الأصفر أو الأحمر. يبقى لفرد العائلة ملف هوية فقط ولا يُعامل كموظف أبداً؛ وتحصل الموارد البشرية أيضاً على قائمة للمراجعة بسجلات موظفين قد تكون لأفراد عائلة، دون نقل أو حذف أي شيء
  key: family-member-codes-tree
- [Backup · Fix] Backblaze test explains a wrong key and says what to check | اختبار Backblaze يوضّح المفتاح الخاطئ وما يجب التحقق منه
  Saving a Backblaze destination now refuses the Master Application Key's keyID (Backblaze doesn't accept it) or the two keys swapped, and says which to use. A failed test shows the step it stopped at and what to check, uploads also work on buckets with Object Lock, and a test file left by a failed test is removed | عند حفظ وجهة Backblaze يُرفض keyID الخاص بـ Master Application Key (لا يقبله Backblaze) أو تبديل المفتاحين، مع توضيح المطلوب. ويعرض الاختبار الفاشل الخطوة التي توقف عندها وما يجب التحقق منه، ويعمل الرفع أيضاً مع الحاويات التي فيها Object Lock، ويُحذف الملف التجريبي إذا فشل الاختبار
  key: offsite-b2-key-check
- [Backup · New feature] Scheduled backups to Backblaze, S3, SFTP, Google Drive and OneDrive | نسخ احتياطية مجدولة إلى Backblaze وS3 وSFTP وGoogle Drive وOneDrive
  In Settings › Backup, Admin adds where to send backups and sets schedules: what to back up (the full backup, the HR backup with or without check-in photos, or both), where, daily, weekly or monthly at a set time, and how many copies to keep there. Keys are never shown again, each destination can be tested, and Admin is told when a scheduled backup fails | في الإعدادات › النسخ الاحتياطي، يضيف مدير النظام وجهات إرسال النسخ ويحدد الجداول: ماذا يُنسخ (النسخة الكاملة، أو نسخة الموارد البشرية مع صور الحضور أو بدونها، أو الاثنتان)، وإلى أين، ويومياً أو أسبوعياً أو شهرياً في وقت محدد، وكم نسخة تبقى هناك. لا تظهر المفاتيح بعد حفظها، ويمكن اختبار كل وجهة، ويصل تنبيه لمدير النظام عند فشل نسخة مجدولة
  key: offsite-scheduled-backups
- [Backup · Improvement] Off-site backup forms line up neatly | ترتيب حقول نماذج النسخ الاحتياطي الخارجي
  The boxes in a row now start at the same height, related fields sit together (the key ID next to its key), and each storage type shows its own short example | أصبحت الحقول في الصف الواحد على المستوى نفسه، والحقول المتصلة متجاورة (معرّف المفتاح بجانب المفتاح)، ولكل نوع تخزين مثال قصير خاص به
  key: offsite-form-alignment

## 2026-12-09
- [Calendar · Improvement] A day's events show under the calendar again | أحداث اليوم تظهر أسفل التقويم من جديد
  On a computer and an iPad, tapping a day shows its occasions and staff under the month, across the full width in columns, and the page scrolls to them; on a phone they still slide up from the bottom | على الكمبيوتر والآيباد، الضغط على اليوم يعرض مناسباته وموظفيه أسفل الشهر بعرض الصفحة في أعمدة، وتنتقل الصفحة إليها؛ وعلى الهاتف تظهر كما كانت من الأسفل
  key: calendar-day-under-month
- [Attendance · Improvement] The online check-in log shows the same table for all staff as for one person | سجل الحضور الإلكتروني يعرض الجدول نفسه لكل الموظفين كما لموظف واحد
  With "All" chosen, the log is the one-line table instead of cards: names and departments stay in full, and a very long location ends with "…" (the full text shows when you point at it). Cards appear only where the table can't fit, such as on an iPad | عند اختيار «الكل» يظهر السجل جدولاً بسطر واحد لكل يوم بدلاً من البطاقات: الأسماء والأقسام كاملة، والموقع الطويل جداً ينتهي بـ«…» (يظهر النص كاملاً عند الإشارة إليه). البطاقات تظهر فقط حيث لا يتسع الجدول، كما في الآيباد
  key: checkin-log-all-staff-table
- [General · Improvement] The portal moves to the new version by itself | البوابة تنتقل إلى النسخة الجديدة تلقائياً
  A page left open on a phone, iPad or computer no longer keeps running an old version after an update: it reloads once when you move to another page (landing on the page you tapped), or when you come back to the app after a while if nothing was being typed — no need to close and reopen it | الصفحة المفتوحة على الجوال أو الآيباد أو الكمبيوتر لم تعد تبقى على نسخة قديمة بعد التحديث: تُعيد التحميل مرة واحدة عند الانتقال إلى صفحة أخرى (وتفتح الصفحة التي ضغطت عليها)، أو عند الرجوع إلى البوابة بعد مدة إن لم يكن هناك ما يُكتب — دون الحاجة إلى إغلاقها وفتحها
  key: auto-reload-new-version
- [Attendance · Improvement] The online check-in log shows every line in full | سجل الحضور الإلكتروني يعرض كل سطر كاملاً
  The name, the department and the column headings stay on one line and are no longer cut; the date sits at the start of its cell (right in Arabic, left in English). Where the table can't fit, such as on an iPad, each day shows as a card instead | الاسم والقسم وعناوين الأعمدة على سطر واحد ولا تُقطع، والتاريخ في بداية خانته (يمين بالعربية ويسار بالإنجليزية). وحيث لا يتسع الجدول، كما في الآيباد، يظهر كل يوم في بطاقة
  key: checkin-log-full-lines
- [Leave · Improvement] Leave balances show in whole days everywhere | رصيد الإجازة يظهر بالأيام الكاملة في كل مكان
  A balance such as 44.41 days now shows as 44 days (rounded down) on the home page, the profile, leave requests and approvals, the Staff list, the Leave balances report and its Excel / PDF, and in notices; the part day still counts and is earned as before. The monthly earning rate (about 2.5 days) and days above the 60-day limit keep their decimals | رصيد مثل 44.41 يوماً يظهر الآن 44 يوماً (مقرّباً للأقل) في الرئيسية والملف الشخصي وطلبات الإجازة والموافقات وقائمة الموظفين وتقرير أرصدة الإجازات وملفيه Excel وPDF وفي الإشعارات؛ والكسر يبقى محسوباً ويُستحق كما كان. معدل الاستحقاق الشهري (نحو 2.5 يوم) والأيام الزائدة على حد 60 يوماً تبقى بالكسور
  key: leave-balance-whole-days-everywhere
- [Attendance · Improvement] Approved permissions count as working time | الاستئذان المعتمد يُحسب وقت عمل
  A late arrival, early leave or personal break the manager approved is no longer counted as late or leaving early: the day shows "Late — with permission" or "Left early — with permission", compliance isn't reduced, and the approved minutes are added to the hours worked (up to the shift's hours). Arriving after the approved time or leaving before it still counts the extra minutes only. The attendance report and the monthly PDF and Excel show the approved permission hours, within and over the monthly allowance | التأخير أو الخروج المبكر أو الاستراحة الشخصية التي وافق عليها المدير لم تعد تُحسب تأخيراً أو خروجاً مبكراً: يظهر اليوم «متأخر بإذن» أو «خروج مبكر بإذن»، ولا تنقص نسبة الالتزام، وتُضاف الدقائق المعتمدة إلى ساعات العمل (حتى ساعات الدوام). والوصول بعد الوقت المعتمد أو الخروج قبله تُحسب منه الدقائق الزائدة فقط. ويعرض تقرير الحضور وملفا PDF وExcel الشهريان ساعات الاستئذان المعتمدة ضمن الحد الشهري وفوقه
  key: permissions-working-time
- [Permissions · New feature] A monthly permission allowance | الحد الشهري للاستئذان
  Each person has a monthly allowance (4 hours by default, all permission types together, starting again on the 1st) and one permission can be at most 2 hours (longer: ask for leave); HR and Admin can change both. Within the allowance a permission is classified "Within monthly allowance" by itself (paid, nothing deducted). Above it the extra stays approved and goes to HR's list with the suggestion "From annual leave"; HR confirms or chooses unpaid or special paid, and nothing is deducted until HR confirms. The request form and the manager's approval show "Used this month: 2:30 of 4:00 — remaining 1:30" and warn when a request goes over. The permissions report adds within, over and remaining this month. HR applies the rule to a month after a preview (a backup is taken first); earlier months stay as they were unless HR applies them too | لكل موظف حد شهري (4 ساعات افتراضياً لكل أنواع الاستئذان معاً، ويبدأ من الصفر في أول الشهر)، والاستئذان الواحد لا يزيد عن ساعتين (للأطول تُطلب إجازة)، ويمكن للموارد البشرية ومدير النظام تغييرهما. ضمن الحد يُصنَّف الاستئذان تلقائياً «ضمن الحد الشهري» (مدفوع ولا خصم). وما زاد يبقى معتمداً ويُحال إلى قائمة الموارد البشرية مع المقترح «من الإجازة السنوية»، فتؤكده أو تختار بدون أجر أو إذن خاص مدفوع، ولا يُخصم شيء قبل تأكيدها. ويعرض نموذج الطلب وشاشة موافقة المدير «المستخدم هذا الشهر: 2:30 من 4:00 — المتبقي 1:30» مع تنبيه إذا تجاوز الطلب الحد. ويضيف تقرير الاستئذانات «ضمن الحد» و«فوق الحد» و«المتبقي هذا الشهر». تطبّق الموارد البشرية القاعدة على الشهر بعد معاينة (مع نسخة احتياطية أولاً)، والأشهر السابقة تبقى كما هي إلا إذا طبّقتها
  key: permission-monthly-allowance

## 2026-12-08
- [Profiles · Improvement] A profile's Requests tab: each detail on one line | تبويب «الطلبات» في الملف: كل خانة في سطر واحد
  In a profile's Requests tab, the dates / hours, submitted and decided by now sit side by side, each on a single line, with the reason on its own line under them (on a phone they stack). Time ranges such as 11:00–13:00 now read in the right order in Arabic everywhere | في تبويب «الطلبات» داخل ملف الموظف أصبحت خانات التاريخ / الساعات وتاريخ التقديم والقرار من بجانب بعضها، كل خانة في سطر واحد، والسبب في سطر مستقل تحتها (وعلى الهاتف تحت بعضها). وأصبحت فترات الوقت مثل 11:00–13:00 تظهر بالترتيب الصحيح بالعربية في كل الصفحات
  key: profile-requests-one-line
- [Calendar · Improvement] Staff on the calendar as a coloured icon and a count; the full list when a day is tapped | الموظفون في التقويم كأيقونة ملونة وعدد؛ والقائمة الكاملة عند الضغط على اليوم
  Holidays, occasions and birthdays look exactly as before. Under them each day shows small coloured icons with how many people — no names: ✈ leave, 🏠 remote work, ⏰ late arrival, ↩ permission, 🚗 external task (on a phone the 2 biggest and “+”). Tapping a day opens the occasions and then each group with the name, staff no., department, details, status, who approved and a link to the request — beside the calendar on a computer or iPad, from the bottom on a phone. Managers and HR also see “late without permission” for late check-ins with no request. Staff see their own, managers their team, HR everyone. “Approved only” is the default (pending shows with a dashed outline), and tapping a type in the new “Staff” colour key hides or shows it, remembered for each person | العطل والمناسبات وأعياد الميلاد تبقى كما هي تماماً. وتحتها يظهر في كل يوم أيقونات صغيرة ملونة مع عدد الموظفين — بدون أسماء: ✈ إجازة، 🏠 عمل عن بعد، ⏰ تأخير حضور، ↩ استئذان، 🚗 مهمة خارجية (وعلى الهاتف أكبر اثنتين و«+»). الضغط على اليوم يعرض المناسبات ثم كل مجموعة بالاسم والرقم الوظيفي والقسم والتفاصيل والحالة ومن وافق ورابط الطلب — بجانب التقويم على الحاسوب والآيباد، ومن الأسفل على الهاتف. ويرى المديرون والموارد البشرية أيضاً «تأخير بدون استئذان» لمن حضر متأخراً دون طلب. الموظف يرى نفسه، والمدير فريقه، والموارد البشرية الجميع. «المعتمدة فقط» هو الافتراضي (والمعلّقة بإطار متقطع)، والضغط على نوع في دليل الألوان الجديد «الموظفون» يخفيه أو يظهره ويُحفظ لكل مستخدم
  key: calendar-staff-badges
- [Permissions · New feature] New request: Remote work | طلب جديد: العمل عن بعد
  Staff can ask to work remotely for one or more whole days with a reason (up to 31 days, not over their leave). The direct manager's decision is final, and an approved day counts as a working day in attendance — not an absence — and shows as “Remote work” on Staff and the calendar | يستطيع الموظف طلب العمل عن بعد ليوم كامل أو أكثر مع ذكر السبب (حتى 31 يوماً، وليس في أيام إجازته). قرار المدير المباشر نهائي، واليوم المعتمد يُحسب يوم عمل في الحضور — لا غياباً — ويظهر «عمل عن بعد» في صفحة الموظفين وفي التقويم
  key: remote-work-request
- [Profiles · Improvement] The Family visas list fits the page | قائمة «تأشيرات العائلات» تظهر كاملة في الصفحة
  The list now shows in full without scrolling sideways: relationship and nationality sit under the family member's name, the visa number under the visa type, and the status with the days left in one column. The Excel and PDF files still have every column | أصبحت القائمة تظهر كاملة دون تمرير يميناً ويساراً: صلة القرابة والجنسية تحت اسم فرد العائلة، ورقم التأشيرة تحت نوعها، والحالة مع الأيام المتبقية في عمود واحد. ويبقى ملف Excel وPDF بكل الأعمدة
  key: family-visas-list-fits
- [Leave · New feature] Annual leave is earned day by day, up to 60 days | الإجازة السنوية تُستحق يوماً بيوم حتى 60 يوماً
  Once switched on, each person earns 30 days a year day by day from their join date (about 2.5 days a month; a mid-month joiner gets the part of the month), shown with 2 decimals. The balance stops at 60 days: anything earned above it waits in HR's balance review (forfeit, pay in cash or keep as an exception), with a warning at 55. Unpaid leave days earn nothing and earning stops on a leaver's last working day. A leave request uses the balance on its first day, in whole days. New "Leave balances" page for HR, Admin and Accounts with "balance as of" any date, Excel and PDF. The balance history stays visible only to the HR Manager and Admin | بعد التفعيل يستحق كل موظف 30 يوماً في السنة يوماً بيوم من تاريخ تعيينه (نحو 2.5 يوم شهرياً، ولمن عُيّن في منتصف الشهر جزء الشهر)، ويظهر الرصيد بخانتين عشريتين. يتوقف الرصيد عند 60 يوماً، وما يُستحق فوقها ينتظر قرار الموارد البشرية في «مراجعة الأرصدة» (إسقاط أو صرف نقدي أو احتفاظ استثناءً)، مع تنبيه عند 55. أيام الإجازة غير المدفوعة لا تُستحق عنها إجازة، ويتوقف الاستحقاق عند آخر يوم عمل لمن ترك العمل. طلب الإجازة يُحسب على الرصيد في يوم بدايتها بأيام كاملة. صفحة جديدة «أرصدة الإجازات» للموارد البشرية ومدير النظام والحسابات مع «الرصيد في» أي تاريخ وتصدير Excel وPDF. حركة الرصيد تبقى ظاهرة لمدير الموارد البشرية ومدير النظام فقط
  key: leave-daily-accrual
- [Leave · New feature] A checked switch from the yearly credit to daily accrual | تحويل مُراجَع من الرصيد السنوي إلى الاستحقاق اليومي
  A preview shows every person before anything changes: staff who joined this year are recalculated from their join date, earlier staff keep their balance and start earning at their next join anniversary, and anyone without a join date is listed. HR confirms (or corrects, with a reason) the earlier staff's balances; then Admin applies the switch in Settings › Leave. A backup is taken first, everything is logged, and the yearly credit stops | معاينة تعرض كل موظف قبل أي تغيير: من عُيّن هذا العام يُعاد حساب رصيده من تاريخ تعيينه، ومن عُيّن قبل ذلك يبقى رصيده ويبدأ استحقاقه في ذكرى تعيينه القادمة، ومن ليس له تاريخ تعيين يظهر في قائمة. تؤكد الموارد البشرية أرصدة القدامى (أو تصححها مع ذكر السبب)، ثم يطبّق مدير النظام التحويل من «الإعدادات › الإجازات». تُؤخذ نسخة احتياطية أولاً، ويُسجَّل كل شيء، ويتوقف الرصيد السنوي المقدَّم
  key: leave-accrual-switch
- [Profiles · Improvement] The Personal data card is easier to read | بطاقة «البيانات الشخصية» أوضح في القراءة
  On the profile the Personal data card now has three rows: the Arabic and English names with room for a full name on one line; then employee ID, gender, nationality, date of birth and age; then the civil ID, passport, visa and work-permit details with their expiry | في الملف أصبحت بطاقة «البيانات الشخصية» في ثلاثة صفوف: الاسم بالعربية والإنجليزية بمساحة تكفي الاسم كاملاً في سطر واحد؛ ثم الرقم الوظيفي والجنس والجنسية وتاريخ الميلاد والعمر؛ ثم بيانات البطاقة المدنية والجواز والتأشيرة وترخيص العمل مع تواريخ انتهائها
  key: profile-personal-card-layout
- [Profiles · Improvement] The Job card is easier to read | بطاقة «الوظيفة» أوضح في القراءة
  On the profile the Job card now has three rows: department, job title, status and join date; then the direct manager, manager and department head with room for full names on one line; then the shift across the card. On a phone the short facts sit two by two | في الملف أصبحت بطاقة «الوظيفة» في ثلاثة صفوف: القسم والمسمى الوظيفي والحالة وتاريخ التعيين؛ ثم المدير المباشر والمدير ورئيس القسم بمساحة تكفي الاسم كاملاً في سطر واحد؛ ثم الوردية بعرض البطاقة. وعلى الهاتف تظهر البيانات القصيرة كل اثنتين في صف
  key: profile-job-card-layout
- [General · Fix] User guides open again | دليل الاستخدام يفتح من جديد
  The Staff, Manager and HR guides stopped opening with an error after their latest notes were added; they open and download as PDF again | توقفت أدلة الموظف والمدير والموارد البشرية عن الفتح وظهر خطأ بعد إضافة ملاحظاتها الأخيرة؛ أصبحت تفتح وتُنزَّل PDF من جديد
  key: guides-open-fix
- [Shifts · New feature] Exempt from attendance | معفي من نظام الحضور والانصراف
  A new last Shift choice on the profile that only the HR Manager or Admin can set or remove: the person has no check-in button, no reminders, no "has not checked in" alert to the manager, no automatic closing of the day and no late, early, missing or absent days. Reports, the monthly PDF and Excel and "Where is everyone now" show "Exempt", counted apart and outside the compliance %; fingerprint punches are still kept and shown. It applies from today; going back to a shift applies from the next day, and the shift history keeps each change | خيار جديد في آخر قائمة «الفترة» في الملف لا يضبطه أو يلغيه إلا مدير الموارد البشرية أو مدير النظام: لا يظهر للموظف زر تسجيل الحضور، ولا تصله تذكيرات، ولا يُنبَّه مديره بعدم الحضور، ولا يُغلق يومه تلقائياً، ولا يُحسب عليه تأخير أو خروج مبكر أو نقص أو غياب. تظهر كلمة «معفي» في التقارير وملف PDF وExcel الشهري و«أين الجميع الآن» ويُعدّ منفصلاً خارج نسبة الالتزام، وتبقى بصمات الجهاز محفوظة وظاهرة. يسري من اليوم، والعودة إلى فترة تسري من اليوم التالي، ويحفظ سجل الفترات كل تغيير
  key: shift-exempt-attendance
- [Leave · New feature] The manager is reminded before a team member's leave starts | تذكير المدير قبل بداية إجازة أحد أفراد فريقه
  When leave is approved, the direct manager and the department head get a reminder 2 days before it starts (the number is in Settings): "<name> starts Annual leave on <date> for <N> days (until <date>)", in the app, by push, and by WhatsApp and e-mail when they are on. Approved later than that, it comes at once; a cancelled leave gets none and a postponed one is reminded for its new dates | عند الموافقة على إجازة يصل المدير المباشر ورئيس القسم تذكير قبل بدايتها بيومين (العدد في الإعدادات): «فلان سيبدأ إجازة سنوية يوم … لمدة … أيام (حتى …)» داخل النظام وبالإشعار، وبواتساب والبريد إن كانت مفعّلة. إذا وُوفق عليها متأخراً يصل التذكير فوراً؛ ولا تذكير لإجازة ملغاة، والمؤجلة يُذكَّر بها في موعدها الجديد
  key: leave-manager-reminder
- [Calendar · New feature] Team leave calendar for managers and department heads | تقويم إجازات الفريق للمدير ورئيس القسم
  Managers and department heads see all their team's leave (direct reports and their departments; HR and Admin see everyone) with name, type, dates, number of days and a status colour, an "On leave now" box at the top with the day each person is back, Month, Week and List views, filters by department, employee and leave type, and "Approved only / Include pending" (pending shown dashed). Tapping a leave opens the request. Staff see the calendar as before | يرى المدير ورئيس القسم كل إجازات فريقه (المرؤوسون المباشرون وأقسامه؛ والموارد البشرية ومدير النظام يرون الجميع) بالاسم والنوع والتواريخ وعدد الأيام ولون الحالة، مع مربع «في إجازة الآن» في الأعلى ويوم عودة كل شخص، وعرض شهر وأسبوع وقائمة، والتصفية حسب القسم والموظف ونوع الإجازة، و«المعتمدة فقط / مع الطلبات المعلّقة» (المعلّقة بإطار متقطع). الضغط على إجازة يفتح الطلب. ويرى الموظفون التقويم كما كان
  key: calendar-team-leave
- [Profiles · New feature] Family members and family visas | أفراد العائلة وتأشيرات العائلة
  Each profile has a Family tab: upload a family member's Royal Oman Police visa (PDF or photo) and the name, passport, visa number, dates, sponsor, photo and QR are read and shown beside the document to check, tick and save; a new visa for the same passport is kept as a renewal. The employee adds their own family (HR confirms or undoes it); only the employee, HR and Admin see it | لكل ملف تبويب «العائلة»: ارفع تأشيرة فرد العائلة من شرطة عُمان السلطانية (PDF أو صورة) فيُقرأ الاسم والجواز ورقم التأشيرة والتواريخ والكفيل والصورة ورمز QR وتظهر بجانب المستند للمراجعة والاختيار والحفظ؛ والتأشيرة الجديدة للجواز نفسه تُحفظ كتجديد. يضيف الموظف عائلته بنفسه (وتؤكد الموارد البشرية أو تتراجع)؛ ولا يراها إلا الموظف والموارد البشرية ومدير النظام
  key: family-visas
- [Profiles · New feature] Family visas list for HR, with reminders | قائمة تأشيرات العائلات للموارد البشرية مع التنبيهات
  HR sees every family visa with its use-by, visa, residence and passport dates and the days left in colour, with filters, search, Excel and PDF, and two boxes on Home. The employee and HR are reminded before a visa must be used, before a residence or visa expires (then weekly until renewed) and 6 months before a passport expires; HR is told about active family visas when an employee leaves | ترى الموارد البشرية كل تأشيرات العائلات بتواريخ الاستخدام وانتهاء التأشيرة والإقامة والجواز والأيام المتبقية بالألوان، مع التصفية والبحث وExcel وPDF، ومربعين في الرئيسية. ويُنبَّه الموظف والموارد البشرية قبل انتهاء مهلة استخدام التأشيرة وقبل انتهاء الإقامة أو التأشيرة (ثم أسبوعياً حتى التجديد) وقبل انتهاء الجواز بستة أشهر؛ وتُبلَّغ الموارد البشرية بتأشيرات العائلة السارية عند مغادرة الموظف
  key: family-visas-hr-list
- [Profiles · New feature] The Ministry of Labour worker-details file fills the personal data | ملف بيانات العامل من وزارة العمل يملأ البيانات الشخصية
  Upload the "Worker details" PDF from the ministry's portal on a profile: the name, civil number, passport, visa, arrival date, work permit and occupation are read as printed and shown next to the current values to tick and save; the work permit's expiry is reminded like a visa | ارفع ملف «بيانات العامل» من بوابة الوزارة في ملف الموظف: يُقرأ الاسم والرقم المدني والجواز والتأشيرة وتاريخ الوصول وترخيص العمل والمهنة كما هي مطبوعة، وتظهر بجانب القيم الحالية لاختيار ما يُحفظ؛ ويُذكَّر بانتهاء ترخيص العمل مثل التأشيرة
  key: profile-mol-worker-read
- [Profiles · Improvement] Personal, Contact and Job cards shown across the page | بطاقات البيانات الشخصية والتواصل والوظيفة بعرض الصفحة
  On the profile these three cards now span the full width with their details side by side, like Contract and Bank details | في الملف أصبحت هذه البطاقات الثلاث بعرض الصفحة وتفاصيلها جنباً إلى جنب، مثل العقد والبيانات البنكية
  key: profile-cards-full-width

## 2026-12-07
- [Leave · Improvement] Leave balances show whole days | أرصدة الإجازات تظهر بالأيام الكاملة
  A balance such as 44.41 days now shows as 44 days (rounded down) on the profile, the home page and requests; hours taken from annual leave still count | رصيد مثل 44.41 يوماً يظهر الآن 44 يوماً (مقرّباً للأقل) في الملف الشخصي والرئيسية والطلبات، وتبقى الساعات المأخوذة من الإجازة السنوية محسوبة
  key: leave-balance-whole-days
- [Profiles · Improvement] The emergency contact field is now called "Emergency contact name" | حقل جهة الاتصال للطوارئ أصبح «اسم جهة الاتصال في حالات الطوارئ»
  In the profile form, the field for the emergency contact's name has a clearer label | في نموذج الملف الشخصي أصبح عنوان حقل اسم جهة الاتصال في حالات الطوارئ أوضح
  key: profile-emergency-name-label
- [Profiles · Improvement] The profile's emergency contact section is now called "Emergency contact" in clearer Arabic | قسم «جهة الاتصال للطوارئ» في الملف الشخصي أصبح «جهة الاتصال في حالات الطوارئ»
  The section title on the profile page matches the form's wording | عنوان القسم في صفحة الملف الشخصي يطابق صياغة النموذج
  key: profile-emergency-section-title
- [Attendance · Fix] From the attendance report, a person's sheet opens for the report's period | من تقرير الحضور يُفتح كشف الموظف لفترة التقرير
  Clicking a name in the attendance report opens that person's sheet for the same period, so the compliance % and every figure match the report; "Show the whole month" switches to the month | الضغط على اسم الموظف في تقرير الحضور يفتح كشفه للفترة نفسها، فتتطابق نسبة الالتزام وكل الأرقام مع التقرير؛ و«عرض الشهر كاملاً» يعرض الشهر
  key: att-report-sheet-period
- [Attendance · Fix] The compliance % in the attendance report opens its reasons for the same period | نسبة الالتزام في تقرير الحضور تفتح أسبابها للفترة نفسها
  A person's % in the attendance report now opens the reasons for the report's own period, so the figures match; the person's sheet says its figures are for the month, which can differ from a week's report | نسبة الموظف في تقرير الحضور تفتح الآن الأسباب لفترة التقرير نفسها فتتطابق الأرقام، وكشف الموظف يوضح أن أرقامه للشهر وقد تختلف عن تقرير أسبوع
  key: att-report-why-period
- [Attendance · Improvement] "Why is my compliance?" opens from the compliance tile | «لماذا نسبة التزامي؟» تُفتح من مربع نسبة الالتزام
  The reasons now open on their own page when you tap the compliance tile, instead of above the table, with a button back to the attendance table; tapping a date opens the table at that day | الأسباب تُفتح الآن في صفحة مستقلة عند الضغط على مربع نسبة الالتزام بدلاً من ظهورها فوق الجدول، مع زر للرجوع إلى جدول الحضور؛ والضغط على تاريخ يفتح الجدول عند ذلك اليوم
  key: att-compliance-why-page

## 2026-12-06
- [Attendance · New feature] Why is my compliance rate low? | لماذا انخفضت نسبة التزامي؟
  Under the attendance numbers, a card lists the days not counted on time and why (late, left early, missing punch, absent, waiting for approval), how much each lowers the rate, a suggestion with the button for the right request, and next month's target; managers see it on their team's sheets | تحت أرقام الحضور بطاقة تبيّن الأيام التي لم تُحسب في الوقت وسببها (تأخير، خروج مبكر، بصمة ناقصة، غياب، بانتظار الموافقة) وكم يخفض كل سبب النسبة، مع اقتراح وزر للطلب المناسب، وهدف الشهر القادم؛ ويراها المدير في كشوف فريقه
  key: att-compliance-why
- [Attendance · Improvement] "Press Allow" before the phone asks for the location | «اضغط السماح» قبل أن يسأل الهاتف عن الموقع
  The first time someone checks in on a phone, the portal shows a simple screen before the phone's own question: "Your phone will ask for your location — press Allow", with a picture of the message and the Allow button marked in green. This prevents most cases of pressing "Don't Allow" by mistake, which can only be fixed in the phone's settings. People whose phone already allows location never see it. | عند أول تسجيل حضور على الهاتف، تعرض البوابة شاشة بسيطة قبل سؤال الهاتف نفسه: «هاتفك سيسألك عن موقعك — اضغط السماح»، مع صورة للرسالة وزر «السماح» مميّز بالأخضر. وهذا يمنع معظم حالات الضغط على «عدم السماح» بالخطأ، والتي لا تُصلح إلا من إعدادات الهاتف. ومن يسمح هاتفه بالموقع مسبقاً لا يراها.
  key: geo-ask-first
- [Attendance · Improvement] Clear steps when the phone refuses its location | خطوات واضحة عندما يرفض الهاتف مشاركة الموقع
  When someone taps "Check in" and their phone refuses to share its location, a window now shows how to turn it on for their own device (iPhone or iPad with Safari or the portal on the Home Screen, iPhone with Chrome, Android, Windows or Mac), with the other devices under "Other devices" and a "Try again" button. Before, a short red line only said "browser settings". | عند الضغط على «تسجيل حضور» ورفض الهاتف مشاركة الموقع، تظهر الآن نافذة بخطوات تشغيله لجهاز الموظف نفسه (iPhone أو iPad مع Safari أو البوابة على الشاشة الرئيسية، أو iPhone مع Chrome، أو Android، أو Windows، أو Mac)، مع باقي الأجهزة تحت «الأجهزة الأخرى» وزر «حاول مجدداً». وكان يظهر سابقاً سطر أحمر قصير يقول «إعدادات المتصفح» فقط.
  key: geo-help-steps

## 2026-12-03
- [General · Fix] Each scrollbar sits beside the area it moves | كل شريط تمرير بجانب الجزء الذي يحرّكه
  On a computer, the side menu and the page now scroll separately, each with its scrollbar on the outer edge of its own area: in Arabic the menu's scrollbar is at the far right of the screen and the page's at the far left; in English the other way round. The mouse wheel moves only the area under it, the menu stays in place while the page scrolls, and reaching the end of one never moves the other. Switching the language moves the scrollbars at once. Phones are unchanged. | على الكمبيوتر أصبحت القائمة الجانبية والصفحة تتمرران كلٌّ على حدة، ولكلٍّ شريط تمرير على الحافة الخارجية لجزئه: بالعربية شريط القائمة في أقصى يمين الشاشة وشريط الصفحة في أقصى يسارها، وبالإنجليزية العكس. وعجلة الفأرة تحرّك الجزء الذي تحتها فقط، وتبقى القائمة ثابتة أثناء تمرير الصفحة، والوصول إلى نهاية أحدهما لا يحرّك الآخر. وعند تغيير اللغة تنتقل الأشرطة فورًا. والهاتف كما هو.
  key: scrollbars-own-side
- [Reports · Improvement] Hospitality order list: one line per order, with times and duration | قائمة طلبات الضيافة: سطر واحد لكل طلب مع الأوقات والمدة
  In Hospitality reports, the list of orders now shows one line per order, grouped by day with the number of orders and the average time: ordered at, delivered at, how many minutes it took (green up to 10, orange up to 15, red above, and a live count for orders not yet delivered), the employee's first and family name, the items as small icons, the place, who delivered it and the status. Tapping an order shows its details: sugar, milk, notes and the time of each step. On phones each order is a small card, and the list can be saved to Excel or PDF with the same columns. HR and Admin set the "very late" time in the speed targets. | في «تقارير الضيافة» أصبحت قائمة الطلبات سطراً واحداً لكل طلب، مجمّعة حسب اليوم مع عدد الطلبات ومتوسط المدة: وقت الطلب، ووقت التوصيل، وكم دقيقة استغرق (أخضر حتى 10، برتقالي حتى 15، أحمر بعدها، وعدّ مباشر للطلب الذي لم يُوصَّل بعد)، واسم الموظف الأول والعائلة، والأصناف بأيقونات صغيرة، والمكان، ومن وصّله، والحالة. والضغط على الطلب يعرض تفاصيله: السكر والحليب والملاحظات ووقت كل مرحلة. وعلى الهاتف يظهر كل طلب بطاقة صغيرة، ويمكن حفظ القائمة Excel أو PDF بالأعمدة نفسها. وتحدد الموارد البشرية والمسؤول وقت «متأخر جدًا» من أهداف السرعة.
  key: pantry-order-list-oneline
- [General · Fix] Hospitality orders open straight away | صفحة «طلبات الضيافة» تفتح فورًا
  The Hospitality orders page opened empty and only showed the orders after several seconds (about 8 for HR and Admin, 5 for the hospitality staff). It now shows the open orders, the office boys and today's done orders as soon as it opens, then keeps updating as before. | كانت صفحة «طلبات الضيافة» تفتح فارغة ولا تظهر الطلبات إلا بعد عدة ثوانٍ (نحو 8 للموارد البشرية والمسؤول، و5 لموظفي الضيافة). الآن تظهر الطلبات المفتوحة وموظفو الضيافة وما أُنجز اليوم فور فتح الصفحة، ثم تستمر في التحديث كما كانت.
  key: pantry-page-instant
- [General · Fix] User accounts checked against HR › Employees | مطابقة حسابات المستخدمين مع «الموظفون»
  Users and roles has a "Check against HR" button for the system admin. An account shows the name and staff number of the HR › Employees profile it is linked to, so the check lists the accounts linked to a profile that has left or to a second record of the same person (these will be corrected), and lists only, without changing them, accounts with no profile or no clear match and logins that differ from the staff number. After reviewing the list (also as a PDF), "Apply" takes a full HR backup, then links only those accounts to the person's current profile, so their name and number match HR. Roles, permissions, passwords, logins and everything else stay as they are; every change is logged. | في «المستخدمون والصلاحيات» زر «مطابقة مع الموظفين» لمسؤول النظام. يعرض الحساب اسم ورقم ملف الموظف المرتبط به في «الموظفون»، فتعرض المطابقة الحسابات المرتبطة بملف موظف غادر أو بسجل ثانٍ للشخص نفسه (وهذه ستُصحَّح)، وتعرض للعلم فقط دون تغيير الحسابات بلا ملف أو بلا تطابق واضح، وأسماء الدخول التي تختلف عن الرقم الوظيفي. وبعد مراجعة القائمة (وكذلك PDF) يأخذ «تطبيق» نسخة احتياطية كاملة ثم يربط هذه الحسابات فقط بالملف الحالي للشخص، فيطابق اسمها ورقمها «الموظفون». وتبقى الأدوار والصلاحيات وكلمات المرور وأسماء الدخول وكل شيء آخر كما هي، ويُسجَّل كل تغيير.
  key: users-hr-check
- [General · New feature] Hospitality reports › Response & speed | تقارير الضيافة ← سرعة الاستجابة والتوصيل
  A new section in Hospitality › Reports. Response time is from the order to "Accepted", delivery time from the order to "Delivered". For the chosen period: average response and delivery time, % accepted within 2 minutes, % delivered within 10 minutes, the slowest response and the slowest delivery. Each hospitality staff member: orders handled, average response and delivery, % on time and rating, fastest first. Charts by day and by hour of the day show the busy times. An order not accepted within 5 minutes is flagged and the hospitality staff and HR are told once (the system admin's switch, on by default). Admin and HR change the targets (2, 10 and 5 minutes). Export to PDF (with the preview) and Excel. | قسم جديد في الضيافة ← التقارير. وقت الاستجابة من الطلب حتى «تم الاستلام»، ووقت التوصيل من الطلب حتى «تم التوصيل». وللفترة المختارة: متوسط وقت الاستجابة والتوصيل، ونسبة ما استُلم خلال دقيقتين، ونسبة ما وُصّل خلال 10 دقائق، وأبطأ استجابة وأبطأ توصيل. ولكل موظف ضيافة: الطلبات التي استلمها، ومتوسط الاستجابة والتوصيل، ونسبة الالتزام بالوقت والتقييم، والأسرع أولاً. ورسوم حسب اليوم وحسب ساعة اليوم تُظهر أوقات الضغط. والطلب الذي لم يُستلم خلال 5 دقائق يُميَّز ويُبلَّغ موظفو الضيافة والموارد البشرية مرة واحدة (مفتاح لمسؤول النظام، مفعّل افتراضياً). ويغيّر مسؤول النظام والموارد البشرية الأهداف (2 و10 و5 دقائق). وتصدير PDF (مع المعاينة) وExcel.
  key: pantry-speed
- [Attendance · New feature] Forgotten check-in / check-out: reminders, closing the day, and an attendance correction | نسيان الحضور أو الانصراف: التذكير وإغلاق اليوم وتصحيح الحضور
  Someone who hasn't checked in after their shift starts gets a reminder every 30 minutes (up to 4), then their direct manager is told "<name> has not checked in today"; no reminders on approved leave or a work task, and they stop at the check-in. Still checked in 10 minutes after the check-out time: a reminder every 30 minutes (up to 2). Leaving the work site while checked in: "You left the site — check out now?". The system admin turns each on or off and sets the minutes and the most reminders in Settings › Attendance (every change is logged). At 23:59 a day still open is closed and marked "Missing check-out": its hours don't count and it is flagged. The next morning Home shows a banner to send an "Attendance correction" (date, the missing check-in or check-out, the real time, the reason, optional proof), up to 7 days back. The direct manager's approval is final: the time is applied, the day recalculated and shown "Corrected — approved by <manager>"; rejected, it stays a missing punch. HR can correct any day directly with a reason, logged old → new. The monthly report, a person's month and My attendance show missing punches (⚠️ at 3 or more) and corrections approved, rejected and waiting. | من لم يسجّل حضوره بعد بداية دوامه يصله تذكير كل 30 دقيقة (حتى 4 مرات)، ثم يُبلَّغ مديره المباشر «<الاسم> لم يسجّل حضوره اليوم»؛ ولا تذكير في إجازة أو مهمة معتمدة، ويتوقف عند تسجيل الحضور. ومن بقي مسجّلاً بعد وقت الانصراف بـ 10 دقائق يصله تذكير كل 30 دقيقة (حتى مرتين). ومن غادر موقع العمل وهو مسجّل: «غادرت الموقع — سجّل الانصراف الآن؟». ويشغّل مسؤول النظام كل تذكير أو يوقفه ويحدد الدقائق وأقصى عدد من الإعدادات ← الحضور والدوام (ويُسجَّل كل تغيير). وفي 23:59 يُغلق اليوم المفتوح ويُعلَّم «انصراف غير مسجّل» فلا تُحتسب ساعاته ويُميَّز. وصباح اليوم التالي يظهر في «الرئيسية» تنبيه لإرسال «تصحيح حضور» (التاريخ، الحضور أو الانصراف الناقص، الوقت الحقيقي، السبب، إثبات اختياري) حتى 7 أيام إلى الوراء. وموافقة المدير المباشر نهائية: يُطبَّق الوقت ويُعاد احتساب اليوم ويظهر «صُحّح — وافق <المدير>»؛ وإن رُفض يبقى بصمة ناقصة. وتستطيع الموارد البشرية تصحيح أي يوم مباشرة مع السبب، ويُسجَّل القديم ← الجديد. ويعرض التقرير الشهري وكشف الموظف و«حضوري» البصمات الناقصة (⚠️ عند 3 أو أكثر) والتصحيحات المعتمدة والمرفوضة والمنتظرة.
  key: forgotten-punch
- [General · Improvement] The audit log: system admin only, and easy to read | سجل التغييرات: لمسؤول النظام فقط وواضح القراءة
  Only the system admin sees the audit log: the menu item is gone for HR, managers and staff, and opening it directly or exporting it is refused; what everyone does is still logged. Each line now reads: Date & time · Done by · Action in plain words (in your language) · Section · Record (a name, never a code) · Details as "Field: old → new", one per line, with the reason. Codes and record numbers are folded under "Technical details". Filters: period, done by, action, section, staff member and search; export to Excel or PDF (with a preview). | سجل التغييرات يراه مسؤول النظام فقط: اختفى من القائمة للموارد البشرية والمديرين والموظفين، ويُرفض فتحه برابط مباشر أو تصديره؛ ويستمر تسجيل كل ما يقوم به الجميع. وأصبح كل سطر: التاريخ والوقت · من قام به · الإجراء بكلمات واضحة (بلغتك) · القسم · السجل (اسم لا رمز) · التفاصيل بصيغة «الحقل: القديم ← الجديد» سطراً لكل حقل مع السبب. وتُطوى الرموز وأرقام السجلات تحت «تفاصيل تقنية». والتصفية بالفترة ومن قام به والإجراء والقسم والموظف والبحث، والتصدير إلى Excel أو PDF (مع معاينة).
  key: audit-admin-clear

## 2026-12-02
- [General · Improvement] "Back" returns to exactly where you were, everywhere | «رجوع» يعيدك إلى حيث كنت تماماً في كل الصفحات
  Every detail page (a staff profile, a request, a person's attendance, a Staff Voice message, a guide, the forms) has "← Back" at the top. Back — this button, the browser's Back or a phone's swipe — returns to the same view you came from: the same tab and section, filters, period or month, search, sort and page, and the same scroll position, with the row you opened briefly highlighted. It works through several steps (Attendance → a profile → a request → Back → Back). Opened from a direct link, Back goes to that section's list. Pop-ups and the PDF preview close with Back or Esc and you stay on the page. The lists keep their filters in the address, so a view can also be bookmarked or shared. | لكل صفحة تفاصيل (ملف موظف، طلب، حضور موظف، رسالة صوت الموظف، دليل، النماذج) زر «رجوع» في الأعلى. والرجوع — بهذا الزر أو بزر المتصفح أو بالسحب على الهاتف — يعيدك إلى الصفحة نفسها التي جئت منها: نفس التبويب والقسم والتصفية والفترة أو الشهر والبحث والترتيب ورقم الصفحة، ونفس موضع التمرير، مع إبراز السطر الذي فتحته لحظات. ويعمل عبر عدة خطوات (الحضور ← ملف ← طلب ← رجوع ← رجوع). وإذا فُتحت الصفحة من رابط مباشر يذهب «رجوع» إلى قائمة القسم. والنوافذ المنبثقة ومعاينة PDF تُغلق بالرجوع أو Esc وتبقى في الصفحة. وتحفظ القوائم التصفية في العنوان، فيمكن حفظ العرض أو مشاركته.
  key: back-exact
- [General · Improvement] A clearer Notifications page that stays up to date | صفحة إشعارات أوضح ومحدّثة دائماً
  The Notifications page shows only your own notifications, grouped by day (Today, Yesterday, This week, Earlier), 20 at a time with "Show more", with filter chips and counts: All, Unread, Needs your action, Requests, Attendance, Profile, Other. A "waiting for your approval" notice closes by itself ("Done") once the request is decided, cancelled or moved to someone else, and a new hospitality order closes once someone takes it. Tap a notification: it is marked read and its page opens. Read notifications are removed after 30 days, unread after 90. The bell catches up as soon as you come back to the app, and the pop-up and WhatsApp settings are folded at the bottom of the page. | صفحة الإشعارات تعرض إشعاراتك وحدك، مجمّعة حسب اليوم (اليوم، أمس، هذا الأسبوع، أقدم)، 20 في كل مرة مع «عرض المزيد»، وأزرار تصفية بأعدادها: الكل، غير مقروء، بانتظار إجراء منك، الطلبات، الحضور، ملفي، أخرى. وإشعار «طلب بانتظار موافقتك» يُغلق تلقائياً («تم») بعد البتّ في الطلب أو إلغائه أو تحويله لغيرك، وطلبية الضيافة الجديدة تُغلق عندما يستلمها أحد. اضغط الإشعار ليصبح مقروءاً وتُفتح صفحته. تُحذف المقروءة بعد 30 يوماً وغير المقروءة بعد 90 يوماً. ويتحدّث الجرس فور العودة إلى البوابة، وإعدادات التنبيهات وواتساب مطوية أسفل الصفحة.
  key: notifications-page

## 2026-12-01
- [General · Improvement] Pantry is now called Hospitality · الضيافة | البانتري أصبح اسمه «الضيافة»
  Everywhere in the HR portal, in the reader's language: the top-bar button "☕ Order hospitality", the menu and page titles "Hospitality", "Hospitality reports", the role "Hospitality staff", the notifications and the daily summary, the PDF and Excel titles and file names, and the user guides (the Hospitality guide). The department named Pantry is renamed Hospitality. Existing orders, the menu, accounts and permissions are unchanged. | في كل بوابة الموارد البشرية، بلغة المستخدم: زر الشريط العلوي «☕ اطلب ضيافة»، وعناوين القائمة والصفحات «الضيافة» و«تقارير الضيافة»، والدور «موظف الضيافة»، والإشعارات والملخص اليومي، وعناوين PDF وExcel وأسماء ملفاتها، وأدلة الاستخدام (دليل الضيافة). وأصبح اسم قسم البانتري «الضيافة». وتبقى الطلبات السابقة والقائمة والحسابات والصلاحيات كما هي.
  key: pantry-to-hospitality
- [General · Improvement] Language button in the top bar, light / dark in My profile, top bar clear of the iPhone camera | زر اللغة في الشريط العلوي، والفاتح / الداكن في ملفي، والشريط بعيد عن كاميرا الآيفون
  The top bar has a language button on every screen («EN» / «ع» on a phone). Light or dark is chosen in "My profile" › "Appearance": Automatic (as the device), Light or Dark, kept on that device. On an iPhone the bar's green now reaches above the icons, so they sit clear of the status bar and the camera. | أصبح في الشريط العلوي زر للغة على كل الشاشات («EN» / «ع» على الهاتف). ويُختار الفاتح أو الداكن من «ملفي» › «المظهر»: تلقائي (حسب الجهاز) أو فاتح أو داكن، ويُحفظ على الجهاز. وعلى الآيفون يمتد اللون الأخضر فوق الأيقونات، فتبتعد عن شريط الحالة والكاميرا.
  key: lang-btn-appearance
- [General · Fix] A clear top bar on phones | شريط علوي واضح على الهاتف
  On a phone the top bar no longer squeezes: the Nama logo and the bell always show in full, each button is a clear tap target, and the bar sits clear of the iPhone's status bar. The dark / light mode and English / العربية buttons are now at the top of «More» on phones (tablets and computers keep them in the top bar). | لم يعد الشريط العلوي على الهاتف مضغوطاً: يظهر شعار نماء والجرس كاملين دائماً، وكل زر واضح وسهل اللمس، ويبتعد الشريط عن شريط حالة الآيفون. وانتقل زرا الوضع الداكن / الفاتح وEnglish / العربية إلى أعلى «المزيد» على الهاتف (ويبقيان في الشريط العلوي على الآيباد والكمبيوتر).
  key: phone-top-bar
- [Profiles · New feature] "Organization chart" tab on the staff profile | تبويب «الهيكل التنظيمي» في ملف الموظف
  HR, Admin and management now see a third tab on every staff profile, next to "Profile" and "Requests": the person's place on the organization chart — their managers up to the Chairman, their department, anyone they also report to (dotted), and who reports to them — with "Open in the organization chart" to see their box on the full chart. Staff who only view the chart through Admin's switch don't get the tab. | أصبح للموارد البشرية والمسؤول والإدارة تبويب ثالث في كل ملف موظف بجانب «الملف» و«الطلبات»: مكان الموظف في الهيكل التنظيمي — مدراؤه حتى رئيس مجلس الإدارة، وقسمه، ومن يتبعه أيضاً (خط منقط)، ومن يتبعونه — مع «فتح في الهيكل التنظيمي» لرؤية صندوقه في الهيكل الكامل. ولا يظهر التبويب للموظفين الذين يرون الهيكل عبر مفتاح المسؤول فقط.
  key: profile-org-tab
- [General · Improvement] No more notifications about user guide updates | لا إشعارات بعد الآن عن تحديث أدلة الاستخدام
  When a user guide is updated, nobody is notified any more — no pop-up and nothing in the Notifications list — and the guide-update notices already there have been removed. Each guide still shows its version, last update and "What's new". | عند تحديث دليل الاستخدام لا يصل أي إشعار بعد الآن — لا تنبيه على الشاشة ولا شيء في قائمة الإشعارات — وحُذفت إشعارات تحديث الأدلة السابقة. ويبقى في كل دليل إصداره وآخر تحديث و«الجديد».
  key: no-guide-notices
- [General · Improvement] Organization chart: Chairman, CEO, then departments; move any box; a dotted second manager | الهيكل التنظيمي: الرئيس ثم الرئيس التنفيذي ثم الأقسام، ونقل أي صندوق، وخط منقط للمدير الثاني
  The chart now starts with the Chairman, the CEO under him, then the departments: each department is a box with its manager (and head) under it, then its staff; anyone or any department can report straight to the Chairman. Each person has one main manager (solid line — approvals follow it) and may have a second one (dotted line, chart only), set under Edit → "Also reports to"; a legend explains the lines. Admin and HR drag any box — staff, managers, the CEO, the Chairman, an advisor or a whole department — onto a person or a department; everyone under it moves too and only a loop is refused. Each move asks to confirm, is saved at once and logged, and can be undone right away. Click a department to rename it, "+ Department" to add one, and a person to edit their name, job title, department and managers. Ishaq Al-Shiryani is shown as an advisor box under the Chairman and the CEO only, no longer inside HR. The PDF always prints the full chart with the legend, for the whole company or one department. Management views only. | يبدأ الهيكل الآن برئيس مجلس الإدارة، ثم الرئيس التنفيذي تحته، ثم الأقسام: كل قسم صندوق تحته مديره (ورئيسه) ثم موظفوه، ويمكن لأي شخص أو قسم أن يتبع رئيس المجلس مباشرة. لكل موظف مدير مباشر واحد (خط متصل — تتبعه الموافقات) ويمكن إضافة مدير ثانٍ (خط منقط للهيكل فقط) من «تعديل» ← «يتبع أيضاً»، مع دليل يشرح الخطوط. تسحب الموارد البشرية والمسؤول أي صندوق — موظفاً أو مديراً أو الرئيس التنفيذي أو رئيس المجلس أو مستشاراً أو قسماً كاملاً — إلى شخص أو قسم، فينتقل معه كل من تحته، ويُمنع فقط ما يجعل الهيكل حلقة. كل نقل يُطلب تأكيده ثم يُحفظ فوراً ويُسجَّل، ويمكن التراجع عنه مباشرة. اضغط اسم القسم لتغييره، و«＋ قسم» لإضافة قسم، وصندوق الشخص لتعديل اسمه ومسماه الوظيفي وقسمه ومديريه. ويظهر إسحاق الشرياني مستشاراً تحت رئيس المجلس والرئيس التنفيذي فقط، لا داخل الموارد البشرية. ويطبع PDF الهيكل كاملاً دائماً مع الدليل، للشركة كلها أو لقسم واحد. والإدارة للعرض فقط.
  key: org-chart-flex
- [General · Fix] Organization chart colours in full screen follow light / dark mode | ألوان الهيكل التنظيمي في ملء الشاشة تتبع الوضع الفاتح أو الداكن
  In full screen the chart, its cards, search results, highlights, lines, legend and controls now use the current theme's colours — light in light mode, dark in dark mode — and switching updates at once. | في ملء الشاشة أصبح الهيكل وصناديقه ونتائج البحث والإبراز والخطوط والدليل والأزرار تتبع ألوان الوضع الحالي — فاتح في الوضع الفاتح وداكن في الوضع الداكن — ويتغيّر فوراً عند التبديل.
  key: org-chart-theme
- [General · Fix] Organization chart: a department above its manager | الهيكل التنظيمي: القسم فوق مديره
  A department whose Manager it sits under is now drawn on top with the manager under it (for example Information Technology above Hassan Al Riyami), even when the manager's own profile is in no department or another one; a manager of several departments still shows them all under him. | القسم الذي يتبع مديره يظهر الآن في الأعلى ومديره تحته (مثل تقنية المعلومات فوق حسن الريامي)، حتى لو لم يكن ملف المدير في القسم نفسه؛ ويبقى المدير المسؤول عن عدة أقسام وتحته كل أقسامه.
  key: org-chart-dept-above
- [General · Improvement] Organization chart: place departments and managers anywhere | الهيكل التنظيمي: وضع الأقسام والمدراء في أي مكان
  Admin and HR can drop any box on empty space to place it anywhere on the chart; everyone under it moves with it and the tree line follows. Who reports to whom doesn't change. It is saved at once, kept for everyone and in the PDF, can be undone, and "Reset positions" puts every box back in its place. | تستطيع الموارد البشرية والمسؤول إفلات أي صندوق في مساحة فارغة ليبقى حيث وُضع في الهيكل، وينتقل معه كل من تحته ويتبعه خط الهيكل، دون تغيير من يتبع من. ويُحفظ فوراً ويظهر للجميع وفي PDF، ويمكن التراجع عنه، و«إعادة الترتيب التلقائي» تُرجع كل الصناديق إلى أماكنها.
  key: org-chart-free-place
- [General · Improvement] Organization chart: drag on a phone and iPad | الهيكل التنظيمي: السحب على الهاتف والآيباد
  On a phone or iPad, press and hold a box for half a second, then drag it with your finger onto a person, a department or empty space — the same as with a mouse, with the confirm box and Undo. A quick swipe still scrolls the chart, two fingers zoom, a tap opens the details, and near the edge the chart scrolls along. | على الهاتف أو الآيباد اضغط مطوّلاً على أي صندوق نصف ثانية ثم اسحبه بإصبعك إلى شخص أو قسم أو مساحة فارغة — كما بالفأرة، مع رسالة التأكيد والتراجع. ويبقى السحب السريع لتحريك الهيكل، وإصبعان للتكبير، واللمسة لفتح التفاصيل، ويتحرك الهيكل تلقائياً عند الاقتراب من حافته.
  key: org-chart-touch-drag
- [General · New feature] Organization chart: Draft mode — plan changes before applying them | الهيكل التنظيمي: وضع المسودة — خطّط للتغييرات قبل تطبيقها
  A "Live / Draft" switch at the top of the chart. In a named draft (e.g. "Plan 2027") Admin, HR, the CEO and the Chairman can move people and departments, rename, add departments and set dotted lines freely while nothing changes in profiles, departments, managers or approvals; a banner shows "Draft — not applied" with the number of changes. Drafts save themselves, several can be kept, and each can be exported as a PDF marked Draft. "Review changes" lists every change (who, from → to) with its effect ("requests will go to …"), and any change can be unticked; "Apply" saves the ticked changes at once as one logged batch with Undo, and the others are notified ("… applied draft 'Plan 2027' — 6 changes"); "Discard" throws the draft away. | مفتاح «مباشر / مسودة» أعلى الهيكل. في مسودة باسم (مثل «خطة 2027») يستطيع المسؤول والموارد البشرية والرئيس التنفيذي ورئيس المجلس تحريك الموظفين والأقسام وتغيير الأسماء وإضافة أقسام وضبط الخطوط المنقطة بحرية، دون أي تغيير في الملفات أو الأقسام أو المدراء أو الموافقات، مع شريط «مسودة — لم تُطبّق» وعدد التغييرات. تُحفظ المسودات تلقائياً، ويمكن الاحتفاظ بعدة مسودات وتصدير كل منها PDF بعلامة مسودة. «مراجعة التغييرات» تعرض كل تغيير (من، من ← إلى) وأثره («طلبات … ستذهب إلى …») مع إمكانية استبعاد أي تغيير؛ و«تطبيق» يحفظ المحدد دفعة واحدة تُسجَّل مع التراجع ويُبلَّغ الآخرون («طبّق … المسودة «خطة 2027» — 6 تغييرات»)؛ و«تجاهل» يحذف المسودة.
  key: org-chart-drafts
- [General · Fix] Organization chart on a phone: the draft bar and tools fit the screen | الهيكل التنظيمي على الهاتف: شريط المسودة والأدوات تناسب الشاشة
  On a phone the draft bar (Review, Apply, Discard) sits at the top, the tools fit on one row with the less used ones under "More", and the how-to opens with one tap, so the chart is in view. In full screen the draft's name and number of changes show, with "Review changes". | على الهاتف يظهر شريط المسودة (مراجعة، تطبيق، تجاهل) في الأعلى، وتتسع الأدوات في سطر واحد والأقل استخداماً تحت «المزيد»، ويُفتح الشرح بلمسة، فيظهر الهيكل على الشاشة. وفي ملء الشاشة يظهر اسم المسودة وعدد تغييراتها مع «مراجعة التغييرات».
  key: org-chart-drafts-phone

## 2026-11-30
- [Leave · Improvement] The manager's decision is final; sick leave goes on to HR | قرار المدير نهائي؛ والإجازة المرضية تُحال للموارد البشرية
  Every staff request — leave, early leave and late arrival, personal breaks, outside tasks, extra time and fingerprint corrections — is decided by the direct manager (after the department head, if set), and that decision is final: the person is told at once, the leave balance is taken on approval, corrections and extra time count straight away. HR gets no notification and can't approve or reject these; they show in the requests log ("Approved by manager · name · time") and on the calendar, and HR may still tag a permission for payroll (optional). Sick leave is the exception: it can't be sent without its medical certificate; the manager approves, then HR verifies the certificate and gives the final approval, with a bell for HR and a "Sick leave to verify" list. The CEO's final word on the leave types ticked in Settings stays. Admin can correct a decision with a written reason (logged). | كل طلبات الموظفين — الإجازات والمغادرة المبكرة والتأخير والاستراحة الشخصية والمهام الخارجية والعمل بعد الدوام وتصحيح البصمة — يقررها المدير المباشر (بعد رئيس القسم إن وُجد)، وقراره نهائي: يُبلَّغ الموظف فوراً، ويُخصم الرصيد عند الموافقة، ويُحتسب التصحيح والعمل الإضافي مباشرة. لا يصل الموارد البشرية إشعار ولا تعتمد هذه الطلبات ولا ترفضها؛ وتظهر في سجل الطلبات («وافق المدير · الاسم · الوقت») وفي التقويم، ويمكنها تصنيف الاستئذان للرواتب (اختياري). والاستثناء الإجازة المرضية: لا تُرسل دون الشهادة الطبية؛ يوافق المدير ثم تتحقق الموارد البشرية من الشهادة وتعطي الموافقة النهائية، مع إشعار للموارد البشرية وقائمة «إجازات مرضية للتحقق». ويبقى القرار النهائي للرئيس التنفيذي في أنواع الإجازات المختارة في الإعدادات. ويستطيع مسؤول النظام تصحيح القرار بسبب مكتوب يُسجَّل.
  key: manager-final
- [Permissions · Improvement] Early leave is counted from the actual check-out | المغادرة المبكرة تُحتسب من وقت الانصراف الفعلي
  An approved early leave is permission to leave from that time ("Approved · leave from 15:00"); the person still checks out when they leave, and the check-out asks "You have approved early leave from 15:00 — check out now?". Leaving at or after the approved time counts only the real early time, with no penalty; leaving before it flags the extra minutes as unapproved early exit for the manager; staying until the normal check-out shows "Not used". The Permissions report and the day-by-day attendance show the planned time, the actual time and the minutes used. | المغادرة المبكرة المعتمدة إذن بالانصراف من ذلك الوقت («تمت الموافقة · الانصراف من 15:00»)، ويسجّل الموظف الانصراف عند خروجه فعلاً، ويسأله النظام «لديك استئذان معتمد للانصراف من 15:00 — تسجيل الانصراف الآن؟». الانصراف عند الوقت المعتمد أو بعده يُحتسب فيه الوقت المبكر الفعلي فقط دون أي خصم؛ والانصراف قبله تظهر فيه الدقائق الزائدة خروجاً مبكراً غير معتمد للمدير؛ ومن يبقى حتى نهاية دوامه يظهر «لم يُستخدم». ويعرض تقرير الاستئذانات والحضور اليومي الوقت المعتمد والفعلي والدقائق المستخدمة.
  key: early-leave-actual
- [General · Improvement] Organization chart: drag to move, mouse wheel and pinch to zoom | الهيكل التنظيمي: السحب للتحريك والعجلة والإصبعان للتكبير
  Drag on empty space to move the chart (hand cursor); dragging a person still moves them to another team. The mouse wheel zooms in and out around the pointer (25%–200%) without scrolling the page; − / + / 1:1 / Fit to screen sit in the chart's corner with the current zoom. On a phone, one finger moves the chart and two fingers pinch to zoom. The view stays while browsing until "Fit to screen"; the PDF export always prints the whole chart. | اسحب على مساحة فارغة لتحريك الهيكل (مؤشر اليد)، وسحب الموظف ما زال ينقله إلى فريق آخر. وعجلة الفأرة تكبّر وتصغّر حول المؤشر (25%–200%) دون تمرير الصفحة، وأزرار − / + / 1:1 / ملاءمة الشاشة في زاوية الهيكل مع نسبة التكبير. وعلى الهاتف إصبع للتحريك وإصبعان للتكبير. ويبقى العرض كما هو أثناء التصفح حتى «ملاءمة الشاشة»، والتصدير PDF يطبع الهيكل كاملاً.
  key: org-pan-zoom
- [Shifts · Improvement] Shift 10–5 and 10–6: the check-out follows the arrival | دوام 10–5 و10–6: الانصراف يتبع وقت الحضور
  Shift 10–5 is now 7 working hours and Shift 10–6 8 working hours, with no break. The check-out is the arrival plus those hours (in 10:20 → out 17:20 on 10–5, 18:20 on 10–6); an arrival before 10:00 counts as 10:00; arriving after 10:00 is recorded as late (from 10:00) while the check-out moves later so the full hours are still worked. Left early, after official hours, hours attended and compliance follow each person's own check-out time; the check-in message, the countdown, the reminder and the early-exit warning use it too. Admin edits each shift's start, work hours and break. Nobody's shift was changed, and past attendance keeps the shift it was recorded under. HR guide 1.6 and staff guide 1.4 updated. | أصبح دوام 10–5 سبع ساعات عمل ودوام 10–6 ثماني ساعات، دون استراحة. الانصراف = الحضور + تلك الساعات (حضور 10:20 ← انصراف 17:20 في 10–5، و18:20 في 10–6)؛ والحضور قبل 10:00 يُحتسب 10:00؛ والحضور بعد 10:00 يُسجَّل تأخيراً (من 10:00) ويتأخر الانصراف معه لتكتمل الساعات. والخروج المبكر وما بعد الدوام وساعات الحضور ونسبة الالتزام تتبع وقت انصراف كل موظف؛ وكذلك رسالة الحضور والعدّ التنازلي والتذكير وتنبيه الخروج المبكر. ويعدّل مسؤول النظام بداية كل وردية وساعات عملها واستراحتها. لم تتغير وردية أحد، ويبقى الحضور السابق على الوردية التي سُجّل بها. وحُدّث دليل الموارد البشرية 1.6 ودليل الموظف 1.4.
  key: shifts-10-slide
- [General · Improvement] The manager and HR guides explain the Department head | دليلا المدير والموارد البشرية يشرحان رئيس القسم
  Manager guide (1.3): a new step "If you are a Department head" — your team's requests come to you first and then go to the manager, the team view, your own requests and deputy, and when requests skip the head. HR guide (1.5): the staff list's "Reports to" line and Excel columns, and the Department head and Manager on the profile. Their readers get a "Your guide was updated" notification. | دليل المدير (1.3): خطوة جديدة «إذا كنت رئيس القسم» — تصلك طلبات فريقك أولاً ثم تُحال إلى المدير، ورؤية الفريق، وطلباتك أنت والنائب، ومتى تتجاوز الطلبات رئيس القسم. دليل الموارد البشرية (1.5): سطر «يتبع» وأعمدة Excel في قائمة الموظفين، ورئيس القسم والمدير في الملف. ويصل لقرّائهما إشعار «تم تحديث دليلك».
  key: guides-dept-head
- [General · New feature] Departments with a Manager and a Department head; Information Technology added | الأقسام بمدير ورئيس قسم؛ وإضافة قسم تقنية المعلومات
  Each department now has a Manager and a Department head (either can be empty), chosen from the staff list on the new Departments page (HR and Admin), on the organization chart or under Settings. Team requests go to the department head first, then the manager; with no head they go straight to the manager. The head gets the same team view as the manager (team attendance, requests to approve) unless HR turns it off for the department. Moving someone is changing the department on their profile. It shows on the staff list ("Reports to"), the staff profile, the organization chart and the Excel export; changes are logged and in the HR backup. New department: Information Technology, managed by Hassan Al Riyami, with no head yet and nobody moved in. Guides updated (HR 1.4, manager 1.2, staff 1.3). | لكل قسم الآن «المدير» و«رئيس القسم» (ويمكن ترك أي منهما فارغاً)، يُختاران من قائمة الموظفين في صفحة «الأقسام» الجديدة (للموارد البشرية والمسؤول) أو من الهيكل التنظيمي أو الإعدادات. تُرفع طلبات الفريق إلى رئيس القسم أولاً ثم إلى المدير؛ وإن لم يُحدد رئيس قسم تذهب مباشرة إلى المدير. ولرئيس القسم رؤية الفريق نفسها التي للمدير (حضور الفريق وطلبات الاعتماد) ما لم توقفها الموارد البشرية للقسم. ونقل الموظف يكون بتغيير «القسم» في ملفه. ويظهر ذلك في قائمة الموظفين («يتبع») وملف الموظف والهيكل التنظيمي وملف Excel، ويُسجَّل كل تغيير ويدخل في نسخ الموارد البشرية. قسم جديد: تقنية المعلومات، مديره حسن الريامي، دون رئيس قسم بعد ودون نقل أحد إليه. وحُدّثت الأدلة (الموارد البشرية 1.4، المدير 1.2، الموظف 1.3).
  key: departments-head
- [General · New feature] Notifications by WhatsApp, through Meta or iOmniHub | الإشعارات بالواتساب عبر ميتا أو iOmniHub
  Admin can send the portal's e-mail notifications (decisions, requests waiting, HR matters) by WhatsApp too, to each person's mobile in their portal language. In Settings › WhatsApp, choose Meta's WhatsApp Cloud API or iOmniHub — each with step-by-step setup, its own saved settings and the template text to create — and switch at any time; choose who receives them (all staff, or HR and managers only) and send a test to your own mobile. Each person can turn WhatsApp off for themselves under Notifications. Tokens and keys are stored encrypted and never shown again; a message that can't be sent never stops anything. The HR guide (1.3) and staff guide (1.2) explain it. | يمكن لمسؤول النظام إرسال إشعارات البريد في البوابة (القرارات، والطلبات التي تنتظر، وأمور الموارد البشرية) بالواتساب أيضاً إلى جوال كل موظف وبلغته في البوابة. من الإعدادات ← واتساب اختر واتساب Cloud API من ميتا أو iOmniHub — ولكل منهما خطوات إعداد مفصّلة وإعدادات محفوظة ونص القالب المطلوب إنشاؤه — وبدّل في أي وقت؛ واختر من يستلم (كل الموظفين، أو الموارد البشرية والمدراء فقط)، وأرسل تجربة إلى جوالك. ويمكن لكل موظف إيقاف الواتساب لنفسه من «الإشعارات». الرموز والمفاتيح تُحفظ مشفّرة ولا تظهر مرة أخرى، وتعذّر الإرسال لا يوقف أي إجراء. ويشرح ذلك دليل الموارد البشرية (1.3) ودليل الموظف (1.2).
  key: whatsapp-meta-iomnihub
- [Profiles · New feature] The ID reader can use AI: OpenRouter, OpenAI, Gemini or Claude | قارئ الهوية يمكنه استخدام الذكاء الاصطناعي: OpenRouter أو OpenAI أو Gemini أو Claude
  Admin chooses in Settings › AI & ID reader the AI that reads civil IDs, passports and visas, with step-by-step help to get each provider's key, the recommended models (recommended, cheapest, most accurate — always the newest in the account) and a test on a made-up sample card. The provider and model can be changed at any time without touching the server; the key is stored encrypted and never shown again. When AI is off or can't read a document, Nama's own server reads it as before; read values stay suggestions to confirm, and the reading window says what read them. The HR guide (version 1.2) explains it. | يختار مسؤول النظام من الإعدادات ← الذكاء الاصطناعي وقارئ الهوية من يقرأ البطاقات المدنية والجوازات والتأشيرات، مع خطوات مفصّلة للحصول على مفتاح كل مزوّد، والنماذج الموصى بها (موصى به، الأرخص، الأدق — دائماً أحدث إصدار في الحساب)، واختبار ببطاقة نموذجية لشخص غير حقيقي. يمكن تغيير المزوّد والنموذج في أي وقت دون تعديل الخادم، والمفتاح يُحفظ مشفّراً ولا يظهر مرة أخرى. عند إيقاف الذكاء الاصطناعي أو تعذّر القراءة يقرأ خادم نما المستند كما في السابق، وتبقى القيم اقتراحات للتأكيد، وتذكر نافذة القراءة من قرأها. ودليل الموارد البشرية (الإصدار 1.2) يشرح ذلك.
  key: ai-id-reader
- [General · Improvement] Settings in tabs | الإعدادات في تبويبات
  The long Settings page is now six tabs — Organization, Attendance, Holidays & lists, Pantry, AI & ID reader, Backup — each with a line saying what it holds. A card with unsaved changes is marked, and leaving the tab asks first; on a phone the tab bar slides sideways. | صفحة الإعدادات الطويلة أصبحت ستة تبويبات — المؤسسة، الحضور والدوام، العطل والقوائم، البانتري، الذكاء الاصطناعي وقارئ الهوية، النسخ الاحتياطي — لكل منها سطر يشرح ما فيه. البطاقة التي فيها تغييرات غير محفوظة تُميَّز، ويُسأل قبل مغادرة التبويب؛ وعلى الهاتف يُسحب شريط التبويبات جانباً.
  key: settings-tabs
- [Pantry · Improvement] The pantry guide explains «دليل الاستخدام» | دليل البانتري يشرح «دليل الاستخدام»
  A new step for the office boy in the pantry guide (version 1.1): his two guides (staff and pantry), search, language and PDF, and the update notification. Its readers get a “Your guide was updated” notification. | خطوة جديدة لعامل البانتري في دليل البانتري (الإصدار 1.1): دليلاه (الموظف والبانتري)، والبحث واللغة وPDF، وإشعار التحديث. ويصل لقرّائه إشعار «تم تحديث دليلك».
  key: pantry-guide-1-1
- [General · Improvement] The manager and HR guides explain «دليل الاستخدام» | دليلا المدير والموارد البشرية يشرحان «دليل الاستخدام»
  New steps (manager guide and HR guide, version 1.1): where the guides are, who sees which guide, search, language and PDF, and the update notifications; the HR guide's “HR system updates” step now shows its two tabs. Their readers get a “Your guide was updated” notification. | خطوات جديدة (دليل المدير المباشر ودليل الموارد البشرية، الإصدار 1.1): مكان الأدلة، ومن يرى أي دليل، والبحث واللغة وPDF، وإشعارات التحديث؛ وخطوة «تحديثات نظام الموارد البشرية» تذكر تبويبيها. ويصل لقرّائهما إشعار «تم تحديث دليلك».
  key: manager-hr-guides-1-1
- [General · Improvement] The staff guide explains «دليل الاستخدام» | دليل الموظف يشرح «دليل الاستخدام»
  A new step in the staff guide (version 1.1): where to find your guides, searching them, choosing Arabic or English, and downloading a PDF for phone or computer; staff get a “Your guide was updated” notification. | خطوة جديدة في دليل الموظف (الإصدار 1.1): مكان أدلتك، والبحث فيها، واختيار العربية أو الإنجليزية، وتنزيلها PDF للهاتف أو الكمبيوتر؛ ويصل الموظفين إشعار «تم تحديث دليلك».
  key: staff-guide-1-1

## 2026-11-29
- [General · Improvement] The guides tab is now called «دليل الاستخدام» in Arabic | تبويب الأدلة أصبح اسمه «دليل الاستخدام»
  The Arabic name of the user guides tab, its menu item and its notification is now «دليل الاستخدام»; English stays “User guides”. | أصبح الاسم العربي لتبويب الأدلة وعنصره في القائمة وإشعاره «دليل الاستخدام»؛ ويبقى بالإنجليزية “User guides”.
  key: user-guides-name
- [General · New feature] User guides in the portal, by role | دليل الاستخدام داخل البوابة حسب الدور
  “HR system updates” now has “User guides”, open to all staff: each person sees the guides for their role — the staff guide for everyone, the manager guide for managers, the pantry guide for the office boy; HR, the CEO, the Chairman and Admin see all four. Read online with search, in Arabic or English, and download a PDF for phone (one step a page) or computer (A4) from the preview. Each guide shows its version, last update and what's new; when a guide changes, its readers get a notification. HR and Admin keep the updates log in its own tab. | أصبح في «تحديثات نظام الموارد البشرية» قسم «دليل الاستخدام» لكل الموظفين: يرى كل موظف أدلة دوره — دليل الموظف للجميع، ودليل المدير للمدراء، ودليل البانتري لعامل البانتري؛ وترى الموارد البشرية والرئيس التنفيذي ورئيس مجلس الإدارة ومدير النظام الأدلة الأربعة. تُقرأ في البوابة مع البحث بالعربية أو الإنجليزية، وتُنزّل PDF للهاتف (خطوة في كل صفحة) أو للكمبيوتر (A4) من نافذة المعاينة. يظهر لكل دليل إصداره وآخر تحديث والجديد فيه، ويصل لقرّائه إشعار عند تحديثه. ويبقى سجل التحديثات للموارد البشرية ومدير النظام في تبويب خاص.
  key: user-guides
- [Pantry · Fix] The delivery places list always shows, in the reader's language | قائمة أماكن التوصيل تظهر دائماً وبلغة القارئ
  Until HR saves its own list, “Deliver to” offers the departments (in Arabic and English), a meeting room and reception, with “Other place…” last; it starts at the last place chosen, else the person's department, so it no longer stays in Arabic on the English screen. HR and Admin now also have “✏️ Edit places” in the order window, next to “Deliver to”; staff only choose. | حتى تحفظ الموارد البشرية قائمتها، يعرض «مكان التوصيل» الأقسام (بالعربية والإنجليزية) وقاعة الاجتماعات والاستقبال، وآخرها «مكان آخر…»؛ ويبدأ بآخر مكان اختاره الموظف وإلا بقسمه، فلم يعد يبقى بالعربية في الواجهة الإنجليزية. وأصبح للموارد البشرية ومدير النظام زر «✏️ تعديل الأماكن» في نافذة الطلب بجانب «مكان التوصيل»؛ والموظف يختار فقط.
  key: pantry-places-fix
- [Pantry · Improvement] Delivery places to choose from | أماكن توصيل للاختيار منها
  “Deliver to” is now a list: HR and Admin add the places (Arabic and English names), order and remove them at the top of the Pantry menu page; staff pick one when they order, or “Other place…” to write another. The next order starts at the last place, and the office boy sees the place in his language (a renamed place shows its new name). | أصبح «مكان التوصيل» قائمة: تضيف الموارد البشرية ومدير النظام الأماكن (بالعربية والإنجليزية) وترتّبها وتحذفها أعلى صفحة «قائمة البانتري»؛ ويختار الموظف منها عند الطلب، أو «مكان آخر…» ليكتب غيره. ويبدأ الطلب التالي بآخر مكان، ويرى عامل البانتري المكان بلغته (ويظهر الاسم الجديد إذا عُدّل).
  key: pantry-places
- [Pantry · Fix] The office boy has the same profile, attendance and pages as all staff | عامل البانتري له نفس الملف والحضور والصفحات مثل كل الموظفين
  The office boy now starts on Home like everyone else, with the check-in / check-out button (location, Face ID or photo, flags to his manager), his shift's check-out time and reminders, his leave balance and requests; his menu has My leave, Permissions, My attendance, Staff Voice, Calendar and My profile (documents included). Pantry orders is added as his work screen, in the menu and as a card on Home. A role changes only the work screens, never the profile or attendance. | أصبح عامل البانتري يبدأ من الرئيسية مثل الجميع، بزر تسجيل الحضور والانصراف (الموقع، ثم بصمة الوجه أو الصورة، والتنبيهات لمديره)، ووقت انصراف ورديته والتذكيرات، ورصيد إجازاته وطلباته؛ وقائمته فيها إجازاتي والاستئذانات وحضوري وصوت الموظف والتقويم وملفي (مع المستندات). وأُضيفت «طلبات البانتري» شاشةَ عمله في القائمة وبطاقةً في الرئيسية. الدور يغيّر شاشات العمل فقط، ولا يغيّر الملف أو الحضور.
  key: pantry-staff-same
- [Pantry · Improvement] Live pantry orders for HR, and the office boys under the HR Manager | طلبات البانتري المباشرة للموارد البشرية، وعمال البانتري تحت مدير الموارد البشرية
  HR and Admin have a new “Pantry orders” tab: the open orders live (who ordered, what, where, who took it, how long it has waited), the office boys (holding an order or free, delivered today), what was done today, and set-up notes such as an office boy with no account yet. NAMA-027 and NAMA-028 are now in a new “Pantry” department under the HR Manager, who is their direct manager; a staff account they already had now opens the office boy's screen with the same sign-in. | تبويب جديد «طلبات البانتري» للموارد البشرية والمسؤول: الطلبات المفتوحة مباشرة (من طلب، وماذا، وأين، ومن استلمه، ومدة الانتظار)، وعمال البانتري (معه طلب أو متاح، وكم وصّل اليوم)، وما أُنجز اليوم، وملاحظات الإعداد مثل عامل بانتري بلا حساب بعد. وأصبح NAMA-027 وNAMA-028 في قسم جديد «البانتري» تحت مدير الموارد البشرية وهو مديرهم المباشر؛ وحساب الموظف الموجود لأي منهما يفتح الآن شاشة عامل البانتري بنفس الدخول.
  key: pantry-live
- [Pantry · New feature] Order tea, coffee and more from the pantry | الطلب من البانتري: شاي وقهوة وغيرها
  A ☕ button at the top of every page opens the pantry menu with pictures: choose the item, its type, how many, sugar (none, little, normal, extra), milk and a note; the place is filled in from last time (or your department) and can be changed; tick “For a meeting / guests” with the number of people. Follow the order live (New → Accepted → On the way → Delivered), cancel it while it is still new, and rate it 1–5 stars after delivery. Admin and HR edit the menu, its pictures and types. | زر ☕ أعلى كل صفحة يفتح قائمة البانتري بالصور: اختر الصنف ونوعه والكمية والسكر (بدون، قليل، عادي، زيادة) والحليب وملاحظة؛ ويُعبّأ المكان من آخر طلب (أو من القسم) ويمكن تغييره، ومع «لاجتماعات / ضيوف» يُكتب عدد الأشخاص. تتابع الطلب مباشرة (جديد ← تم الاستلام ← في الطريق ← تم التوصيل)، وتلغيه ما دام جديداً، وتقيّمه من 1 إلى 5 نجوم بعد التوصيل. ويعدّل المسؤول والموارد البشرية القائمة وصورها وأنواعها.
  key: pantry-order
- [Pantry · New feature] Office boy role and his order screen | دور عامل البانتري وشاشة الطلبات
  New role “Office boy · عامل البانتري”: he keeps attendance, leave and permissions, and otherwise sees only the pantry orders and his profile. A new order rings (after he turns the sound on), vibrates and notifies every office boy; the first to tap Accept takes it and the others see who did. Big buttons On the way / Delivered, waiting time in red after 10 minutes, and “Not available” with a reason that is sent to the person. His handled orders, times and rating show in his HR file. | دور جديد «عامل البانتري»: يحتفظ بالحضور والإجازات والاستئذان، ولا يرى غير طلبات البانتري وملفه. الطلب الجديد يرنّ (بعد تفعيل الصوت) ويهتز ويصل إشعاراً لكل عمال البانتري؛ أول من يضغط «استلمت» يأخذه ويرى الباقون من أخذه. أزرار كبيرة «في الطريق» و«تم التوصيل»، ومدة الانتظار بالأحمر بعد 10 دقائق، و«غير متوفر» مع السبب ويصل للموظف. وتظهر طلباته وأوقاته وتقييمه في ملفه.
  key: pantry-role
- [Pantry · New feature] Pantry reports | تقارير البانتري
  For Admin, HR, the CEO and the Chairman: today, this week, this month or a chosen period; totals, by department, who orders most, by item, by office boy (handled, average minutes to accept and to deliver, rating), busiest hours and days, meetings and guests. Every box opens its list of orders; export to Excel and PDF. An optional daily summary at 18:00 goes to HR and Admin (switch in Settings). The pantry is included in the HR backup. | للمسؤول والموارد البشرية والرئيس التنفيذي ورئيس مجلس الإدارة: اليوم أو هذا الأسبوع أو هذا الشهر أو فترة محددة؛ المجاميع، وحسب القسم، وأكثر الموظفين طلباً، وحسب الصنف، وحسب عامل البانتري (الطلبات ومتوسط دقائق الاستلام والتوصيل والتقييم)، وأكثر الساعات والأيام، والاجتماعات والضيوف. كل مربع يفتح قائمة طلباته، مع تصدير Excel وPDF. وملخص يومي اختياري الساعة 18:00 للموارد البشرية والمسؤول (مفتاح في الإعدادات). والبانتري ضمن النسخة الاحتياطية.
  key: pantry-reports
- [Reports · New feature] Requests log: Awaiting action, By status and By employee | سجل الطلبات: بانتظار الإجراء، حسب الحالة، حسب الموظف
  The requests page is now organised. “Awaiting action” lists what needs your decision now, oldest first, with how long each has waited (orange after a day, red after two) and Approve / Reject / Return on each row. “By status” has tabs with counts (Pending, Approved, Rejected, Returned, All), filters for type, period, department, employee and a search, and 25 rows a page. “By employee” gives each person's totals; a tap opens their file at the new “Requests” tab with their full history and comments. Each view exports to Excel and PDF, and the chosen view is remembered. Managers see their team. | أصبحت صفحة الطلبات منظمة. «بانتظار الإجراء» تعرض ما ينتظر قرارك الآن من الأقدم، مع مدة الانتظار (برتقالي بعد يوم وأحمر بعد يومين) وأزرار موافقة / رفض / إعادة للتعديل في كل سطر. و«حسب الحالة» فيها تبويبات بالأعداد (بانتظار الموافقة، موافق عليه، مرفوض، مُعاد للتعديل، الكل) وتصفية بالنوع والفترة والقسم والموظف وبحث، و25 سطراً في الصفحة. و«حسب الموظف» تعرض مجاميع كل موظف، والضغط يفتح ملفه على تبويب «الطلبات» الجديد بسجله الكامل والتعليقات. ويُصدَّر كل عرض إلى Excel وPDF، ويُحفظ العرض المختار. ويرى المدير فريقه.
  key: requests-log
- [Leave · New feature] Return a request for changes | إعادة الطلب للتعديل
  Besides Approve and Reject, an approver can now Return a request with a note saying what to change. The employee is told, sees the note on the request, changes it and sends it again; it then waits for approval like a new one. | إضافة إلى الموافقة والرفض، يستطيع المعتمد الآن إعادة الطلب للتعديل مع ملاحظة بما يجب تغييره. يُبلَّغ الموظف ويرى الملاحظة على الطلب، فيعدّله ويعيد إرساله، ثم ينتظر الموافقة كطلب جديد.
  key: request-return
- [Reports · Fix] Attendance report: staff names stay in their own column | تقرير الحضور: أسماء الموظفين داخل عمودها
  In “By person” (and “By department”) the columns are now always sized to their content, also when the page opens with the font already loaded, so names no longer run over the Work days and Compliance columns. A very long name goes onto a second line inside its column, and on a laptop where the table can't fit, the per-person cards are laid out neatly. The Staff list and the online check-in log measure the same way. | في «حسب الموظف» و«حسب القسم» تُضبط الأعمدة دائماً حسب محتواها، حتى عند فتح الصفحة والخط محمّل مسبقاً، فلم تعد الأسماء تتداخل مع عمودي أيام العمل ونسبة الالتزام. والاسم الطويل جداً ينتقل إلى سطر ثانٍ داخل عموده، وعلى الحاسوب المحمول حين لا يتسع الجدول تظهر بطاقات الموظفين مرتبة. وقائمة الموظفين وسجل الحضور الإلكتروني تُقاس بالطريقة نفسها.
  key: att-report-names
- [General · Fix] Phone check of every page: everything fits the screen | فحص كل الصفحات على الهاتف: كل شيء يناسب الشاشة
  Every page and window was checked on phones (360 and 390 px wide) in Arabic and English for each login. Long names now wrap instead of being cut or shrunk, the map / photo / place icons and the filter buttons are big enough to tap, each filter list uses the full width, labels in two languages stay together, an e-mail shows on its own line, the settings lists show in full, and the Chairman's hint in Staff Voice shows in words. | فُحصت كل الصفحات والنوافذ على الهاتف (عرض 360 و390) بالعربية والإنجليزية لكل نوع دخول. الأسماء الطويلة تنتقل إلى سطر ثانٍ بدل أن تُقطع أو تصغر، وأيقونات الخريطة والصورة والموقع وأزرار التصفية أصبحت كافية للمس، وكل قائمة تصفية بعرض الشاشة، والعناوين باللغتين تبقى متماسكة، والبريد الإلكتروني في سطر مستقل، وقوائم الإعدادات تظهر كاملة، وتلميح رئيس مجلس الإدارة في «صوت الموظف» يظهر بالكلمات.
  key: phone-check-nov29
- [Profiles · Improvement] Languages from a list, as many as needed | اللغات من قائمة وبالعدد المطلوب
  On the profile each language is picked from a drop-down list and “+ Add a language” adds another (“Other…” to type one not on the list); it is saved in Arabic and English by itself, and languages written before are read into the list. | في ملف الموظف تُختار كل لغة من قائمة منسدلة و«+ إضافة لغة» تضيف لغة أخرى («أخرى…» لكتابة لغة غير موجودة)، وتُحفظ بالعربية والإنجليزية تلقائياً، واللغات المكتوبة سابقاً تُقرأ إلى القائمة.
  key: languages-list
- [Profiles · Improvement] Organization chart: changes are saved with “Save changes”, and a change log for Admin | الهيكل التنظيمي: الحفظ بزر «حفظ التغييرات» وسجل تغييرات لمسؤول النظام
  Moves and edits on the chart now stay a draft — nothing changes for anyone until HR or Admin presses “Save changes” (or “Discard changes” to drop them), and the draft is kept if they open another page in between. Admin sees a “Change log” on the chart: each save with who, when and every change from old to new. | النقل والتعديل في الهيكل يبقيان مسودة الآن، ولا يتغير شيء لأحد حتى تضغط الموارد البشرية أو مسؤول النظام «حفظ التغييرات» (أو «تجاهل التغييرات» لإلغائها)، وتبقى المسودة إذا فُتحت صفحة أخرى في الأثناء. ويرى مسؤول النظام «سجل التغييرات» في الهيكل: كل حفظ مع من قام به ومتى وكل تغيير من القديم إلى الجديد.
  key: org-chart-save-log
- [Profiles · Fix] ID card reading: a long English name on two lines | قراءة البطاقة: الاسم الإنجليزي الطويل على سطرين
  When a card prints the English name on two lines (the last name under the others), the whole name is now read, and the filler marks after the name on the card's coded lines are no longer read as extra letters (“K Lk Lklk”). | عندما تطبع البطاقة الاسم الإنجليزي على سطرين يُقرأ الاسم كاملاً الآن، ولم تعد علامات الحشو بعد الاسم في السطور المرمّزة تُقرأ كحروف زائدة.
  key: id-name-wrap
- [Profiles · Improvement] Organization chart: full screen and zoom | الهيكل التنظيمي: ملء الشاشة والتكبير والتصغير
  The chart now has zoom out, zoom in and “Fit to screen”, and a “Full screen” view that fills the window (Esc or “Exit” to return), for everyone who can see the chart. | أصبح للهيكل تكبير وتصغير و«ملاءمة الشاشة»، وعرض «ملء الشاشة» الذي يملأ النافذة (Esc أو «خروج» للعودة)، لكل من يرى الهيكل.
  key: org-chart-zoom
- [Backup · Improvement] HR backup includes the organization chart | النسخة الاحتياطية تشمل الهيكل التنظيمي
  The HR backup now keeps the organization chart: each department's manager and head, extra “reports to” people for shared roles, External / advisor entries and everyone's order on the chart, and a restore brings them back. | أصبحت النسخة الاحتياطية للموارد البشرية تحفظ الهيكل التنظيمي: مدير كل قسم ورئيسه، ومن يتبعهم الموظف أيضاً في الأدوار المشتركة، والجهات الخارجية والمستشارين، وترتيب كل شخص في الهيكل، وتعيدها عند الاسترجاع.
  key: org-chart-backup
- [Profiles · New feature] Organization chart | الهيكل التنظيمي
  A new “Organization chart” tab drawn from the staff profiles: Chairman and CEO at the top, managers, departments with their people, and External / advisor entries. Admin, HR and management see it; Admin and HR move people by dragging (or “Move to” on a phone), which updates the person's department and manager, with Undo, search and an A3 PDF. Every change is in the audit log. | تبويب جديد «الهيكل التنظيمي» مأخوذ من ملفات الموظفين: رئيس مجلس الإدارة والرئيس التنفيذي في الأعلى، ثم المدراء والأقسام وموظفوها، والجهات الخارجية والمستشارون. تراه الإدارة والموارد البشرية ومدير النظام؛ وتنقل الموارد البشرية ومدير النظام الموظفين بالسحب (أو «نقل إلى» على الهاتف) فيتحدّث قسم الموظف ومديره، مع التراجع والبحث وتصدير PDF بحجم A3. كل تغيير مسجّل في سجل النشاط.
  key: org-chart
- [General · New feature] Switch: staff can view the organization chart | خيار: السماح للموظفين بعرض الهيكل التنظيمي
  In Settings, Admin can let every staff member see the organization chart, view-only, with their own box highlighted. It is off by default, and turning it on or off is logged. | في الإعدادات يستطيع مدير النظام السماح لكل الموظفين بعرض الهيكل التنظيمي للعرض فقط مع إبراز صندوق الموظف نفسه. الخيار مغلق افتراضياً، وتفعيله أو إيقافه مسجّل.
  key: org-chart-staff-switch

## 2026-11-23
- [Profiles · Improvement] Staff tab: “Didn't check out” after the shift ends | تبويب الموظفين: «لم يسجّل الانصراف» بعد نهاية الدوام
  Someone who checked in and hasn't checked out by their expected check-out time now shows “Didn't check out” instead of “On duty”, unless they said they are still working. | من سجّل حضوره ولم يسجّل انصرافه حتى وقت الانصراف المتوقع يظهر «لم يسجّل الانصراف» بدل «في الدوام»، إلا إذا أبلغ أنه ما زال في العمل.
  key: staff-no-checkout
- [General · Fix] Phone layout: full names in the check-in log, tidier qualifications | عرض الهاتف: الأسماء كاملة في سجل الحضور وترتيب أفضل للمؤهلات
  On phones the online check-in log shows each name in full on its own line, the years since a degree stay together, and the course box uses the whole width. | على الهاتف يعرض سجل الحضور الإلكتروني كل اسم كاملاً في سطره، وتبقى سنوات المؤهل متصلة، وتأخذ خانة الدورة العرض كاملاً.
  key: phone-polish-nov23
- [Profiles · Fix] Staff tab: every current person has a live status | تبويب الموظفين: حالة حية لكل موظف حالي
  People with nothing recorded today now show “No record today” (with the date the fingerprint data reaches), weekends and holidays always read as such, and the CEO and Chairman show “Outside attendance” — instead of a plain “Active”. | من لا يوجد له تسجيل اليوم يظهر «لا يوجد تسجيل اليوم» (مع تاريخ آخر بيانات البصمة)، وأيام الراحة والعطل تظهر كذلك دائماً، والرئيس التنفيذي ورئيس مجلس الإدارة «خارج نظام الحضور» — بدلاً من «نشط».
  key: staff-now-every
- [Reports · Improvement] Attendance report: one line per row | تقرير الحضور: سطر واحد لكل صف
  By department and By person: the name on one line, each figure as “3 · 1:25” on one line, every row the same height; cards on small screens. | حسب القسم وحسب الموظف: الاسم في سطر واحد وكل رقم مثل «3 · 1:25» في سطر واحد وكل الصفوف بنفس الارتفاع، وبطاقات على الشاشات الصغيرة.
  key: att-report-one-line
- [Profiles · New feature] Staff tab: where each person is right now | تبويب الموظفين: أين الموظف الآن
  The status shows, from today's attendance, who is on duty (and since when), checked out, on a break, excused, on leave, on an external task, on a holiday or not in yet; tap a count to see who. | تعرض الحالة من حضور اليوم: في الدوام (ومنذ متى)، انصرف، في استراحة، مستأذن، في إجازة، في مهمة خارجية، في عطلة، أو لم يحضر بعد؛ واضغط على العدد لترى من هم.
  key: staff-now
- [Attendance · Improvement] Online check-in log: one line per person per day | سجل الحضور الإلكتروني: سطر واحد لكل موظف في اليوم
  Date, number, name on one line, department, check-in and check-out with small icons (🔐 📷 🗺️ ⚠️), hours and the place — all in one row; phones get a card per row. | التاريخ والرقم والاسم في سطر واحد والقسم والحضور والانصراف مع أيقونات صغيرة (🔐 📷 🗺️ ⚠️) والساعات والموقع — كلها في سطر واحد، وفي الهاتف بطاقة لكل سطر.
  key: checkin-log-one-line
- [Profiles · Improvement] Experience before Nama, at Nama and in total | الخبرة قبل نماء وفي نماء والإجمالي
  Staff enter their experience before Nama in years and months with their previous employers; the profile adds the time at Nama (from the join date) for the total. | يُدخل الموظف خبرته قبل نماء بالسنوات والأشهر مع جهات العمل السابقة، ويضيف الملف المدة في نماء (من تاريخ التعيين) ليظهر الإجمالي.
  key: prior-experience
- [Profiles · Improvement] Qualifications: certified levels from a list, a graduation date for each, languages as ticks, experience from the join date | المؤهلات: المستوى من قائمة معتمدة وتاريخ تخرج لكل مؤهل واللغات بالاختيار والخبرة من تاريخ التعيين
  Add a line for each specialization with its level and graduation date; tick Arabic and English (and type any other language); years of experience are worked out from the join date. | أضف سطراً لكل تخصص مع المستوى وتاريخ التخرج، واختر العربية والإنجليزية (واكتب أي لغة أخرى)، وتُحسب سنوات الخبرة من تاريخ التعيين.
  key: qual-lists-v2
- [Profiles · Improvement] Degrees and courses with their year, and how long ago | المؤهلات العلمية والدورات مع سنة التخرج ومدتها
  Each degree (diploma to PhD, with the specialization) and each course has its year; the profile lists them newest first with how many years ago. | لكل مؤهل علمي (من الدبلوم إلى الدكتوراه مع التخصص) ولكل دورة سنتها، ويعرضها الملف من الأحدث مع عدد السنوات منذ الحصول عليها.
  key: degree-years
- [Profiles · Improvement] Work e-mail and personal e-mail side by side in the contact details | البريد الإلكتروني للعمل والبريد الشخصي جنباً إلى جنب في بيانات التواصل
  HR sets the work e-mail from the Contact window next to the personal one; staff see it there but can't change it. | تضبط الموارد البشرية بريد العمل من نافذة التواصل بجانب البريد الشخصي، ويراه الموظف دون أن يغيّره.
  key: work-email-contact
- [Verification · Improvement] iPhone Face ID setup steps when the phone can't save the key | خطوات تجهيز الآيفون عند تعذّر حفظ مفتاح التحقق بالوجه
  When an iPhone can't register for Face ID check-in, the portal now shows the two iPhone settings to turn on, then “Try again”. | عند تعذّر تسجيل الآيفون للتحقق بالوجه تعرض البوابة الإعدادين المطلوب تفعيلهما في الآيفون ثم «حاول مرة أخرى».
  key: ios-passkey-setup
- [Attendance · New feature] Attendance by punch source: Online only, Fingerprint only or Combined | الحضور حسب المصدر: الإلكتروني فقط أو البصمة فقط أو مدمج
  Every punch records where it came from. The attendance report, a person's month, My attendance and the monthly PDF / Excel count only the chosen source; Combined shows 📱 online or 👆 fingerprint next to each time. | كل بصمة تحفظ مصدرها، ويحسب تقرير الحضور وكشف الموظف الشهري و«حضوري» وملف PDF / Excel الشهري المصدر المختار فقط، ويعرض «مدمج» 📱 إلكتروني أو 👆 بصمة بجانب كل وقت.
  key: punch-source
- [Reports · New feature] Online check-in log: export to Excel and PDF | سجل الحضور الإلكتروني: تصدير Excel وPDF
  The log can be filtered to flagged or unverified check-ins and downloaded with location, method, flag, manager decision and status. | يمكن تصفية السجل على التسجيلات المنبَّه عليها أو غير المتحقق منها، وتنزيله مع الموقع وطريقة التحقق والتنبيه وقرار المدير والحالة.
  key: checkin-log-export
- [Reports · Improvement] Every HR PDF opens in a preview first | كل ملفات PDF في الموارد البشرية تُعرض أولاً للمعاينة
  A pop-up shows the pages with zoom and a page counter; the report's options can be changed inside it, then Download or Print. | نافذة تعرض الصفحات مع التكبير وعدّاد الصفحات، ويمكن تغيير خيارات التقرير داخلها، ثم التنزيل أو الطباعة.
  key: pdf-preview
- [Attendance · Improvement] One neat line per day in the attendance sheet | سطر واحد مرتب لكل يوم في كشف الحضور
  Each day is a single aligned row: times with small icons for the place, photo, map and flags; the place shows on tap; phones get a card per day. The same layout is used in the monthly PDF and Excel. | كل يوم في سطر واحد متناسق: الأوقات مع أيقونات صغيرة للموقع والصورة والخريطة والتنبيهات، ويظهر الموقع عند الضغط، وفي الهاتف بطاقة لكل يوم، ونفس الترتيب في PDF وExcel الشهري.
  key: day-rows
- [Profiles · Improvement] Emergency contact relationship in one language | صلة قرابة جهة الطوارئ بلغة واحدة
  The list shows only the screen's language, the choice is saved once for both languages, and “Other family member” must say who it is. | تعرض القائمة لغة الواجهة فقط، ويُحفظ الاختيار مرة واحدة للغتين، ويجب كتابة من هو عند اختيار «فرد آخر من العائلة».
  key: relation-one-language

## 2026-11-22
- [Reports · New feature] HR system updates page | صفحة تحديثات نظام الموارد البشرية
  A new tab lists every change made to the HR portal between two dates, by area and type, with the environments and dates; HR and Admin can download it as PDF or Excel for management. | تبويب جديد يعرض كل تحديث على بوابة الموارد البشرية بين تاريخين حسب المجال والنوع مع البيئات والتواريخ، ويمكن للموارد البشرية والإدارة تنزيله PDF أو Excel للإدارة العليا.
  key: hr-updates-page
- [Profiles · Improvement] Staff list with export to Excel and PDF | قائمة الموظفين مع التصدير إلى Excel وPDF
  The Staff tab shows employee no., name, department, job title, date of employment, leave days left and status, with one name in the screen's language, filters, sorting and Excel / PDF downloads. | يعرض تبويب الموظفين الرقم الوظيفي والاسم والقسم والمسمى الوظيفي وتاريخ التعيين والرصيد المتبقي والحالة، باسم واحد بلغة الواجهة، مع التصفية والترتيب والتنزيل Excel وPDF.
  key: staff-list-export
- [Profiles · Improvement] Staff status: On leave set by itself, last working day kept | حالة الموظف: «في إجازة» تلقائياً وحفظ آخر يوم عمل
  “On leave” is set during approved leave and goes back to Active after it; Resigned and Terminated keep the last working day and can no longer sign in; every status change is logged. | تُضبط «في إجازة» أثناء الإجازة المعتمدة وتعود «نشط» بعدها، ويُحفظ آخر يوم عمل للمستقيل ومنتهي الخدمة ولا يمكنهما الدخول، وكل تغيير في الحالة مسجَّل.
  key: staff-status
- [Profiles · Improvement] Phone numbers with the country code; family-only emergency contact | أرقام الهواتف برمز الدولة؛ جهة الطوارئ من العائلة فقط
  Every phone field has the country with its flag and checks the length; numbers are saved in full. The emergency contact's relationship is chosen from a family list, and older records were converted once after a backup. | كل حقل هاتف فيه الدولة وعلمها ويتحقق من الطول وتُحفظ الأرقام كاملة. وتُختار صلة قرابة جهة الطوارئ من قائمة العائلة، وحُوِّلت السجلات القديمة مرة واحدة بعد نسخة احتياطية.
  key: 6e371eb · commit: 6e371eb · dev: 2026-11-22 21:28Z
- [Profiles · Fix] The new electronic ID copy reads the full English name | قراءة الاسم الإنجليزي كاملاً من نسخة البطاقة الإلكترونية الجديدة
  The 2026 electronic civil ID copy is recognised; a family name printed over two lines is read whole and never lengthened. | تُعرف نسخة البطاقة المدنية الإلكترونية لعام 2026، ويُقرأ اسم العائلة المطبوع على سطرين كاملاً دون زيادة.
  key: 9c6befe · commit: 9c6befe · dev: 2026-11-22 21:01Z
- [Shifts · New feature] Three shifts: Flexible, 10–5 and 10–6 | ثلاث مناوبات: مرنة و10–5 و10–6
  Everyone is on the Flexible shift; HR and Admin can move a person to 10–5 or 10–6 from the next day, and earlier days keep the shift they were worked under. | الجميع على المناوبة المرنة، ويمكن للموارد البشرية والإدارة نقل الموظف إلى 10–5 أو 10–6 من اليوم التالي، وتبقى الأيام السابقة على مناوبتها.
  key: 3d0641a-shifts · commit: 3d0641a · dev: 2026-11-22 20:52Z
- [Permissions · New feature] Personal break: approval, start and “Back to work” | الاستراحة الشخصية: الموافقة والبدء و«العودة للعمل»
  A personal break is asked for and approved first; the person starts it and taps “Back to work”, and time away without approval is flagged. | تُطلب الاستراحة الشخصية وتُعتمد أولاً، ثم يبدأها الموظف ويضغط «العودة للعمل»، ويُنبَّه على الغياب دون موافقة.
  key: 3d0641a-breaks · commit: 3d0641a · dev: 2026-11-22 20:52Z
- [Reports · New feature] Permissions report with PDF and Excel | تقرير الاستئذانات بصيغة PDF وExcel
  A compact table per person (early leave, late arrival, personal break, paid categories, awaiting HR), downloadable for management. | جدول مختصر لكل موظف (خروج مبكر، تأخير، استراحة شخصية، تصنيفات الأجر، بانتظار الموارد البشرية) قابل للتنزيل للإدارة.
  key: 3d0641a-report · commit: 3d0641a · dev: 2026-11-22 20:52Z
- [Backup · New feature] HR backup and restore | النسخ الاحتياطي والاستعادة للموارد البشرية
  Admin downloads a full HR backup or the settings alone, previews a file section by section before restoring, and restores without making duplicates; each backup is listed. | يُنزّل المسؤول نسخة كاملة أو الإعدادات فقط، ويعاين الملف قسماً قسماً قبل الاستعادة، ويستعيد دون تكرار، وتُسجَّل كل نسخة.
  key: 3240997 · commit: 3240997 · dev: 2026-11-22 20:25Z
- [Verification · Improvement] Check-in checks in order: location, Face ID, then photo | التحقق عند الحضور بالترتيب: الموقع ثم بصمة الوجه ثم الصورة
  Location is checked first, then Face ID; a photo is the fallback with two retries, otherwise the check-in is marked Unverified for review. | يُتحقق من الموقع أولاً ثم بصمة الوجه، والصورة بديل مع محاولتين، وإلا يُعلَّم الحضور «غير متحقق» للمراجعة.
  key: ecba87a · commit: ecba87a · dev: 2026-11-22 19:58Z
- [Profiles · Fix] Staff ID already used: the message names who has it | الرقم الوظيفي مستخدم: الرسالة تذكر صاحبه
  When a staff ID is taken, the message names the record that has it, with a link to open it. | عند استخدام الرقم الوظيفي تذكر الرسالة السجل الذي يحمله مع رابط لفتحه.
  key: d853929 · commit: d853929 · dev: 2026-11-22 19:43Z
- [Profiles · Improvement] Staff IDs in one format (NAMA-007) | الأرقام الوظيفية بصيغة واحدة (NAMA-007)
  Staff IDs are written NAMA- with three digits, new staff continue the sequence, and the same number can't be on two records. | تُكتب الأرقام الوظيفية NAMA- بثلاثة أرقام، ويستمر التسلسل للموظفين الجدد، ولا يتكرر الرقم في سجلين.
  key: 423a4fc · commit: 423a4fc · dev: 2026-11-22 19:36Z
- [Verification · New feature] Check-in verification controls | إعدادات التحقق عند الحضور
  Photo, Face ID and location checks can be switched on or off for the company and for one person; a failed check is flagged for review instead of refused. | يمكن تشغيل أو إيقاف التحقق بالصورة وبصمة الوجه والموقع للشركة أو لموظف واحد، والتحقق الفاشل يُنبَّه للمراجعة بدل الرفض.
  key: f82cad9 · commit: f82cad9 · dev: 2026-11-22 19:32Z
- [Attendance · New feature] Flexible hours and the monthly attendance report | ساعات العمل المرنة وتقرير الحضور الشهري
  Arrival between 08:30 and 09:15 with eight hours of work; a monthly PDF / Excel report, a compact By-person table, and each person's own attendance PDF. | الحضور بين 08:30 و09:15 مع ثماني ساعات عمل، وتقرير شهري PDF / Excel، وجدول مختصر حسب الموظف، وملف PDF لحضور كل موظف.
  key: 8ec3c77 · commit: 8ec3c77 · dev: 2026-11-22 19:13Z

## 2026-11-17
- [Verification · Fix] Face ID on iPhone opens at once and explains what to turn on | بصمة الوجه في الآيفون تفتح مباشرة وتوضح ما يجب تفعيله
  The Face ID prompt opens straight from the tap, and when the phone can't save the key it says which setting to turn on. | تفتح نافذة بصمة الوجه مباشرة عند الضغط، وعند تعذّر حفظ المفتاح توضح الإعداد المطلوب تفعيله.
  key: 4923ef2 · commit: 4923ef2 · dev: 2026-11-17 06:14Z

## 2026-11-16
- [Verification · New feature] Face ID / fingerprint at check-in | بصمة الوجه / الإصبع عند تسجيل الحضور
  Check-in asks for the phone's Face ID or fingerprint; HR can exempt a person. | يطلب تسجيل الحضور بصمة الوجه أو الإصبع في الهاتف، ويمكن للموارد البشرية إعفاء موظف.
  key: 5e9b8ab · commit: 5e9b8ab · dev: 2026-11-16 20:07Z
- [Profiles · Improvement] Passport reminders from six months before expiry | تذكير الجواز قبل انتهائه بستة أشهر
  key: a356fa5 · commit: a356fa5 · dev: 2026-11-16 19:14Z
- [General · Improvement] Notifications go only to the people responsible | الإشعارات تصل للمسؤولين فقط
  key: 21daf3d · commit: 21daf3d · dev: 2026-11-16 18:53Z

## 2026-11-10
- [Attendance · Fix] Check-in camera: no black picture, pop-ups close at once | كاميرا الحضور: لا صورة سوداء والنوافذ تُغلق مباشرة
  key: daef37b · commit: daef37b · dev: 2026-11-10 20:26Z

## 2026-11-09
- [Attendance · New feature] Check-in and check-out reminders | تذكير تسجيل الحضور والانصراف
  A reminder ten minutes after the shift starts or ends, set by Admin. | تذكير بعد عشر دقائق من بداية المناوبة أو نهايتها، يضبطه المسؤول.
  key: 78eb01b · commit: 78eb01b · dev: 2026-11-09 19:54Z

## 2026-11-08
- [Profiles · New feature] Report a mistake on any profile field | الإبلاغ عن خطأ في أي حقل من الملف
  Staff report a wrong value on their profile; Admin downloads one file of the reports and documents. | يبلّغ الموظف عن قيمة خاطئة في ملفه، ويُنزّل المسؤول ملفاً واحداً بالبلاغات والمستندات.
  key: 9886ac5 · commit: 9886ac5 · dev: 2026-11-08 09:02Z
- [Profiles · Fix] ID reader finishes an English family name cut short by the card | قارئ البطاقة يكمل اسم العائلة الإنجليزي المقطوع
  key: 13d5413 · commit: 13d5413 · dev: 2026-11-08 08:53Z

## 2026-11-05
- [Profiles · New feature] Read and update details from a document on file | قراءة وتحديث البيانات من مستند محفوظ
  “Read and update details” on a civil ID, passport or visa already on file, with feedback on each reading collected in one list. | زر «قراءة وتحديث البيانات» على البطاقة أو الجواز أو التأشيرة المحفوظة، مع جمع الملاحظات على كل قراءة في قائمة واحدة.
  key: 16535fb · commit: 16535fb · dev: 2026-11-05 16:49Z
- [Profiles · Fix] Arabic names read from PDF text, including family names with «عمان» | قراءة الأسماء العربية من نص PDF بما فيها أسماء العائلة التي فيها «عمان»
  key: 75f3cb4 · commit: 75f3cb4 · dev: 2026-11-05 16:28Z
- [Profiles · Improvement] Personal details from the civil ID only; check every profile against its documents | البيانات الشخصية من البطاقة المدنية فقط؛ ومطابقة كل ملف مع مستنداته
  key: 9dfc9e5 · commit: 9dfc9e5 · dev: 2026-11-05 16:02Z
- [Leave · New feature] HR assigns a direct manager who approves the person's requests | تعيين المدير المباشر الذي يعتمد طلبات الموظف
  key: a427dbc · commit: a427dbc · dev: 2026-11-05 13:12Z
- [Profiles · Improvement] Profile changes show the date and time and the document to compare | تحديثات الملف تعرض التاريخ والوقت والمستند للمقارنة
  key: b789a77 · commit: b789a77 · dev: 2026-11-05 10:40Z
- [Attendance · Improvement] HR's waiting list includes extra time after hours | قائمة انتظار الموارد البشرية تشمل الوقت الإضافي بعد الدوام
  key: ec58ec9 · commit: ec58ec9 · dev: 2026-11-05 08:44Z

## 2026-11-04
- [Leave · Improvement] Maternity leave for women only, paternity leave for men only | إجازة الأمومة للنساء فقط والأبوة للرجال فقط
  key: 13aa00e · commit: 13aa00e · dev: 2026-11-04 13:16Z
- [Leave · New feature] Umrah leave | إجازة العمرة
  From the annual balance, up to seven days once a year, with proof. | من الرصيد السنوي، حتى سبعة أيام مرة في السنة، مع الإثبات.
  key: 4dba741 · commit: 4dba741 · dev: 2026-11-04 09:58Z
- [Reports · New feature] Overtime pay report | تقرير أجر العمل الإضافي
  The overtime pay report, and time after official hours shown on the attendance sheet. | تقرير أجر العمل الإضافي، وعرض الوقت بعد الدوام الرسمي في كشف الحضور.
  key: 04b632e · commit: 04b632e · dev: 2026-11-04 07:54Z
- [Attendance · Fix] Online check-in from outside the office works on phones | تسجيل الحضور عن بُعد من خارج المكتب يعمل على الهواتف
  key: e41ed3c · commit: e41ed3c · dev: 2026-11-04 07:15Z

## 2026-11-03
- [General · Improvement] Ask to turn on notifications after sign-in | طلب تفعيل الإشعارات بعد الدخول
  key: bfb98da · commit: bfb98da · dev: 2026-11-03 03:46Z
- [Shifts · New feature] Shift 4: 10:00–18:00, assigned by HR / Admin | المناوبة 4: 10:00–18:00 بتعيين الموارد البشرية / المسؤول
  key: cf38548 · commit: cf38548 · dev: 2026-11-03 03:38Z
- [Calendar · Improvement] HR and Admin edit or remove the built-in national days | تعديل أو حذف المناسبات الوطنية المدمجة
  key: fabb1f8 · commit: fabb1f8 · dev: 2026-11-03 03:16Z
- [General · Improvement] Notifications page: the title first, then this device's setting | صفحة الإشعارات: العنوان أولاً ثم إعداد هذا الجهاز
  key: b65b724 · commit: b65b724 · dev: 2026-11-03 03:12Z

## 2026-11-02
- [Attendance · New feature] Forgotten check-outs, extra time after hours, pop-up notifications | الانصراف المنسي والوقت الإضافي بعد الدوام والإشعارات المنبثقة
  Staff are reminded of a forgotten check-out, can ask for extra time after hours, and get pop-up notifications on their phone; HR edits the calendar. | يُذكَّر الموظف بالانصراف المنسي، ويطلب وقتاً إضافياً بعد الدوام، وتصله إشعارات منبثقة على الهاتف، وتعدّل الموارد البشرية التقويم.
  key: be912a6 · commit: be912a6 · dev: 2026-11-02 21:37Z
- [Profiles · Fix] Expiry today asked first; emails typed on phones accepted | السؤال عن انتهاء اليوم أولاً؛ وقبول البريد المكتوب من الهاتف
  key: 12b009b · commit: 12b009b · dev: 2026-11-02 21:07Z

## 2026-11-01
- [General · Improvement] Faster on phones | أسرع على الهواتف
  The portal's files and small copies of photos are kept on the phone, and settings are read from memory. | تُحفظ ملفات البوابة ونسخ صغيرة من الصور على الهاتف، وتُقرأ الإعدادات من الذاكرة.
  key: 509d686 · commit: 509d686 · dev: 2026-11-01 21:02Z
- [Leave · New feature] Requests can go straight to the CEO, the Chairman or both | الطلبات مباشرة إلى الرئيس التنفيذي أو رئيس مجلس الإدارة أو كليهما
  key: d647fdf · commit: d647fdf · dev: 2026-11-01 20:22Z
- [Attendance · Fix] Today isn't judged before the shift ends | لا يُحكم على اليوم قبل نهاية المناوبة
  key: 0372157 · commit: 0372157 · dev: 2026-11-01 20:10Z
- [Reports · Improvement] Separate fingerprint and online attendance reports | تقارير منفصلة لحضور البصمة والحضور عن بُعد
  Separate reports and sheets for the fingerprint machine and online check-in, each keeping its own in / out label. | تقارير وكشوف منفصلة لجهاز البصمة والحضور عن بُعد، ولكل منها تسمية الدخول والخروج الخاصة به.
  key: 262a143 · commit: 262a143 · dev: 2026-11-01 20:02Z
- [Attendance · New feature] External tasks over several days with an automatic allowance | مهام خارجية لعدة أيام مع بدل تلقائي
  Multi-day external tasks, an automatic allowance, a monthly allowance report, and setting a balance to an exact number. | مهام خارجية لعدة أيام، وبدل تلقائي، وتقرير شهري للبدلات، وضبط الرصيد على رقم محدد.
  key: 5fc803a · commit: 5fc803a · dev: 2026-11-01 19:39Z
- [Attendance · Improvement] Online check-in log and a clearer “My attendance” | سجل الحضور عن بُعد و«حضوري» أوضح
  key: af053c3 · commit: af053c3 · dev: 2026-11-01 19:19Z
- [Leave · Improvement] Leave approval in two steps: the direct manager, then HR | اعتماد الإجازة على مرحلتين: المدير المباشر ثم الموارد البشرية
  key: 85bdfe4 · commit: 85bdfe4 · dev: 2026-11-01 13:47Z
- [General · Improvement] Phone bar shows Approvals with its count | شريط الهاتف يعرض الموافقات مع عددها
  key: 1892084 · commit: 1892084 · dev: 2026-11-01 13:35Z

## 2026-10-31
- [General · Improvement] Phone layout polish | تحسينات عرض الهاتف
  Two tiles per row on small phones, a shorter leave list, and check-in approval shown. | مربعان في كل صف على الهواتف الصغيرة، وقائمة إجازات أقصر، وعرض موافقة الحضور.
  key: cd2fd32 · commit: cd2fd32 · dev: 2026-10-31 21:19Z
- [Profiles · Improvement] Age worked out from the date of birth | حساب العمر من تاريخ الميلاد
  key: 4129b20 · commit: 4129b20 · dev: 2026-10-31 20:00Z
- [Profiles · Improvement] Admin edits every section of their own profile in place | المسؤول يعدّل كل أقسام ملفه مباشرة
  key: 1dee382 · commit: 1dee382 · dev: 2026-10-31 19:56Z
- [Profiles · Fix] Nationality for every country, read from the printed line | الجنسية لكل الدول وقراءتها من السطر المطبوع
  key: b220041 · commit: b220041 · dev: 2026-10-31 19:51Z
- [Profiles · Improvement] “Reading the document…” while an ID or passport is read | نافذة «جارٍ قراءة المستند…» أثناء قراءة البطاقة أو الجواز
  key: 4cbc6fd · commit: 4cbc6fd · dev: 2026-10-31 19:46Z
- [Profiles · Fix] The Arabic name reads through the card's security background | قراءة الاسم العربي رغم خلفية البطاقة الأمنية
  key: 556bae6 · commit: 556bae6 · dev: 2026-10-31 19:30Z
- [Attendance · New feature] Check-in outside the sites needs manager approval | الحضور خارج المواقع يحتاج موافقة المدير
  Outside the work sites a check-in waits for the manager; the sign-in location is kept; a site can be added from a Google Maps link. | الحضور خارج مواقع العمل ينتظر موافقة المدير، ويُحفظ موقع الدخول، ويمكن إضافة موقع من رابط خرائط جوجل.
  key: 9c9d900 · commit: 9c9d900 · dev: 2026-10-31 10:05Z
- [Attendance · New feature] Online check-in and check-out from the portal | تسجيل الحضور والانصراف عن بُعد من البوابة
  With location, a live photo, work sites and a 15-minute grace period. | مع الموقع وصورة مباشرة ومواقع العمل ومهلة 15 دقيقة.
  key: c0eaa31 · commit: c0eaa31 · dev: 2026-10-31 09:51Z

## 2026-10-30
- [Profiles · Fix] ID reader: phone-scanned PDFs read the printed name | قارئ البطاقة: قراءة الاسم المطبوع من ملفات PDF الممسوحة بالهاتف
  key: 424ae1f · commit: 424ae1f · dev: 2026-10-30 23:15Z
- [General · Improvement] Noto Kufi Arabic font across the portal | خط Noto Kufi Arabic في كل البوابة
  key: 5ae3561 · commit: 5ae3561 · dev: 2026-10-30 22:50Z
- [Profiles · New feature] Review an ID or passport reading before saving | مراجعة قراءة البطاقة أو الجواز قبل الحفظ
  Each value is shown before and after; anything the scanner misread can be unticked. | تُعرض كل قيمة قبل وبعد، ويمكن إلغاء ما أخطأ الماسح في قراءته.
  key: 989e984 · commit: 989e984 · dev: 2026-10-30 22:40Z
- [Profiles · Improvement] Profile photo opens full size, with Download | صورة الملف تفتح بالحجم الكامل مع التنزيل
  key: 17e16a9 · commit: 17e16a9 · dev: 2026-10-30 22:25Z
- [Profiles · Improvement] Contract card: join date, probation end, length of service, contract type and end | بطاقة العقد: تاريخ التعيين ونهاية التجربة ومدة الخدمة ونوع العقد ونهايته
  key: 24dae4c · commit: 24dae4c · dev: 2026-10-30 22:09Z
- [Profiles · Improvement] Profile updates: a Delete button next to Undo | تحديثات الملف: زر حذف بجانب التراجع
  key: 2e95e47 · commit: 2e95e47 · dev: 2026-10-30 22:12Z
- [Leave · Improvement] Emergency leave is no longer offered | إلغاء خيار الإجازة الطارئة
  key: 322391e · commit: 322391e · dev: 2026-10-30 22:04Z

## 2026-10-28
- [General · New feature] CEO, Chairman and Consultant roles | أدوار الرئيس التنفيذي ورئيس مجلس الإدارة والمستشار
  Top management with reporting lines and authority; a read-only Consultant role that ends with the contract; a Management department approved by the CEO; Employee Voice to the Chairman. | الإدارة العليا بخطوط التبعية والصلاحيات، ودور مستشار للاطلاع فقط ينتهي بانتهاء العقد، وقسم الإدارة يعتمده الرئيس التنفيذي، وصوت الموظف إلى رئيس مجلس الإدارة.
  key: 9bc6b0d · commit: 9bc6b0d · dev: 2026-10-28 21:37Z
- [Profiles · New feature] Renew an expired ID, passport or visa | تجديد البطاقة أو الجواز أو التأشيرة المنتهية
  The old copy is archived for HR and Admin. | تُؤرشف النسخة القديمة للموارد البشرية والمسؤول.
  key: 23d114a · commit: 23d114a · dev: 2026-10-28 20:45Z
- [Profiles · New feature] Staff list sorted by any column | ترتيب قائمة الموظفين حسب أي عمود
  key: d60f615 · commit: d60f615 · dev: 2026-10-28 20:29Z
- [Profiles · Improvement] ID card: full English name and the Arabic name from the front | البطاقة: الاسم الإنجليزي كاملاً والاسم العربي من الوجه الأمامي
  The name in the right order, the full English name when the card cuts it, the Arabic name even without a label or broken over lines; every profile can be updated from its ID and passport in one go. | الاسم بالترتيب الصحيح، والاسم الإنجليزي كاملاً عند قطعه، والاسم العربي حتى بلا عنوان أو على عدة أسطر، وتحديث كل الملفات من بطاقاتها وجوازاتها دفعة واحدة.
  key: 37e514c · commit: 633a5ef · dev: 2026-10-28 20:35Z
- [Profiles · Improvement] ID and passport uploads update the personal details at once | رفع البطاقة والجواز يحدّث البيانات الشخصية مباشرة
  key: eae5462 · commit: eae5462 · dev: 2026-10-28 19:55Z
- [Profiles · Improvement] Profile in English or Arabic: each field in its own language | الملف بالإنجليزية أو العربية: كل حقل بلغته
  key: edb1c60 · commit: edb1c60 · dev: 2026-10-28 19:46Z
- [Profiles · Improvement] Documents grouped by type; Resume and Course certificate added | المستندات مجمّعة حسب النوع؛ إضافة السيرة الذاتية وشهادة الدورة
  key: 9ac0a76 · commit: 9ac0a76 · dev: 2026-10-28 19:40Z
- [Attendance · New feature] External work task | مهمة عمل خارجية
  An external work task can be requested from the permission screens and the home page. | يمكن طلب مهمة عمل خارجية من شاشات الاستئذان والصفحة الرئيسية.
  key: e80fe32 · commit: e80fe32 · dev: 2026-10-28 13:00Z
- [General · Improvement] Phone layout: month on one row, Save / Cancel pinned in long forms | عرض الهاتف: الشهر في صف واحد وأزرار الحفظ والإلغاء ثابتة
  key: cc74146 · commit: cc74146 · dev: 2026-10-28 12:14Z
- [Calendar · New feature] National and religious occasions and official holidays | المناسبات الوطنية والدينية والعطل الرسمية
  Oman's national days every year, religious occasions, the expected official holidays for a year (Royal Decree 88/2022), and staff events, personal or shared. | الأيام الوطنية لعُمان كل سنة، والمناسبات الدينية، والعطل الرسمية المتوقعة لسنة (المرسوم السلطاني 88/2022)، ومناسبات الموظفين الشخصية أو المشتركة.
  key: b8b12aa · commit: dffda98 · dev: 2026-10-28 12:02Z
- [Profiles · New feature] Read passports, IDs and visas, including PDFs | قراءة الجوازات والبطاقات والتأشيرات بما فيها ملفات PDF
  Expiry dates and numbers are read from the document; a new ID or passport updates the profile and differences are asked about; “View” opens a document in a pop-up. | تُقرأ تواريخ الانتهاء والأرقام من المستند، وتحدّث البطاقة أو الجواز الجديد الملف ويُسأل عن الفروقات، وزر «عرض» يفتح المستند في نافذة.
  key: 7d05ece · commit: 5207192 · dev: 2026-10-28 10:54Z
- [Profiles · New feature] Staff keep their profile current; HR verifies each change | الموظف يحدّث ملفه والموارد البشرية تتحقق من كل تغيير
  With the permanent address (wilayat) and the current area in Muscat. | مع العنوان الدائم (الولاية) والمنطقة الحالية في مسقط.
  key: a3006e9 · commit: 172ea5b · dev: 2026-10-28 10:03Z
- [Backup · New feature] Full backup with documents, and restore | نسخة احتياطية كاملة مع المستندات والاستعادة
  key: 4241af9 · commit: 4241af9 · dev: 2026-10-28 09:24Z
- [Profiles · Improvement] “Change password” on my profile; My profile last in the menu | «تغيير كلمة المرور» في ملفي؛ وملفي آخر القائمة
  key: 8b2a47d · commit: 8b2a47d · dev: 2026-10-28 08:40Z

## 2026-10-27
- [Shifts · New feature] Special shift 3 (10:00–17:00), assigned by HR / Admin | المناوبة الخاصة 3 (10:00–17:00) بتعيين الموارد البشرية / المسؤول
  key: 6bd3f78 · commit: 6bd3f78 · dev: 2026-10-27 22:07Z
- [Shifts · New feature] Staff choose their own shift from their profile | الموظف يختار مناوبته من ملفه
  key: 779a660 · commit: 779a660 · dev: 2026-10-27 21:57Z
- [Attendance · New feature] Fingerprint upload, monthly sheet and reports | رفع بيانات البصمة والكشف الشهري والتقارير
  Following attendance policy 007/2026. | وفق سياسة الحضور 007/2026.
  key: 2705b53 · commit: 2705b53 · dev: 2026-10-27 21:18Z
- [Profiles · New feature] Reset a password from the staff profile | إعادة تعيين كلمة المرور من ملف الموظف
  Admin and HR can reset a password, or type the new one, from the top of the profile. | يمكن للمسؤول والموارد البشرية إعادة تعيين كلمة المرور أو كتابة الجديدة من أعلى الملف.
  key: 734ec01 · commit: dbfe955 · dev: 2026-10-27 10:50Z

## 2026-10-26
- [Calendar · New feature] Company calendar | تقويم الشركة
  A month grid with blocked days, occasions, holidays and birthdays, and the team's leave. | شبكة شهرية بالأيام المحظورة والمناسبات والعطل وأعياد الميلاد وإجازات الفريق.
  key: a5abb68 · commit: a5abb68 · dev: 2026-10-26 22:05Z
- [Profiles · New feature] Profiles in one language, with Arabic and English boxes | الملفات بلغة واحدة مع خانات عربية وإنجليزية
  key: 20c1bb6 · commit: 20c1bb6 · dev: 2026-10-26 22:17Z
- [Profiles · New feature] Disable, enable or delete a staff record; Manager role | تعطيل أو تفعيل أو حذف سجل موظف؛ ودور المدير
  key: a79f19d · commit: a79f19d · dev: 2026-10-26 21:50Z
- [General · New feature] Light / dark switch next to the language button | زر الوضع الفاتح / الداكن بجانب زر اللغة
  key: 0fb0a08 · commit: 0fb0a08 · dev: 2026-10-26 21:40Z
- [Leave · Improvement] My leave and permissions: summary, year / month filter and history | إجازاتي واستئذاناتي: الملخص والتصفية بالسنة والشهر والسجل
  key: 7e744bf · commit: fce68e9 · dev: 2026-10-26 21:23Z
- [General · New feature] Staff Voice | صوت الموظف
  Suggestions, questions, complaints and notes to management; Admin can hide or delete messages. | اقتراحات وأسئلة وشكاوى وملاحظات للإدارة، ويمكن للمسؤول إخفاء الرسائل أو حذفها.
  key: d84c596 · commit: d84c596 · dev: 2026-10-26 21:00Z
- [Permissions · New feature] Permission requests: early leave, late arrival, personal break | طلبات الاستئذان: خروج مبكر وتأخير واستراحة شخصية
  With a report, and staff update their own photo and contact details. | مع تقرير، ويحدّث الموظف صورته وبيانات التواصل.
  key: d2b5769 · commit: d2b5769 · dev: 2026-10-26 20:39Z
- [Profiles · New feature] Read ID cards and passports on our own server; expiry alerts | قراءة البطاقات والجوازات على خادمنا؛ وتنبيهات الانتهاء
  key: 9ef7618 · commit: 9ef7618 · dev: 2026-10-26 20:21Z
- [General · Fix] Fits every phone and tablet, iOS and Android | يناسب كل الهواتف والأجهزة اللوحية iOS وAndroid
  key: ae0fa7a · commit: ae0fa7a · dev: 2026-10-26 19:15Z
- [Profiles · New feature] Nationality list, document upload with ID scan, holiday calendar | قائمة الجنسيات ورفع المستندات مع قراءة البطاقة وتقويم العطل
  key: 0d8df20 · commit: 0d8df20 · dev: 2026-10-26 18:57Z
- [Leave · New feature] Approver cover and the team leave calendar | البديل عن المعتمد وتقويم إجازات الفريق
  Approvers name a deputy for their own leave; legal limits can't be bypassed. | يحدد المعتمد بديلاً أثناء إجازته، ولا يمكن تجاوز الحدود القانونية.
  key: 7b0b5d1 · commit: ea37e40 · dev: 2026-10-26 16:00Z
- [Leave · New feature] Leave follows the Oman Labour Law and Nama's policies | الإجازات وفق قانون العمل العُماني وسياسات نماء
  Royal Decree 53/2023; holidays not deducted, early-leave allowance and the holiday-work choice. | المرسوم السلطاني 53/2023؛ العطل لا تُخصم، وسماحية الخروج المبكر، وخيار العمل في العطل.
  key: 728161f · commit: b6474d3 · dev: 2026-10-26 15:24Z
- [Profiles · Improvement] Qualifications on profiles; import of the direct manager and departments | المؤهلات في الملفات؛ واستيراد المدير المباشر والأقسام
  key: 912af67 · commit: 912af67 · dev: 2026-10-26 12:32Z
- [Leave · New feature] Leave requests, approvals, balances and notifications | طلبات الإجازة والموافقات والأرصدة والإشعارات
  Staff ask for leave in the portal and their approver decides; yearly credits, document expiry alerts and backups run by themselves. | يطلب الموظف الإجازة من البوابة ويقرر المعتمد، وتُضاف الأرصدة السنوية وتنبيهات انتهاء المستندات والنسخ الاحتياطية تلقائياً.
  key: b2cbf0f · commit: fd75b56 · dev: 2026-10-26 11:43Z
- [Profiles · New feature] HR portal launched: sign-in, staff profiles and import | إطلاق بوابة الموارد البشرية: الدخول وملفات الموظفين والاستيراد
  Staff sign in; HR keeps profiles, departments and documents and imports the existing staff sheet. | يدخل الموظفون إلى البوابة، وتدير الموارد البشرية الملفات والأقسام والمستندات وتستورد ملف الموظفين الحالي.
  key: 3fe185d · commit: 3fe185d · dev: 2026-10-26 11:31Z
