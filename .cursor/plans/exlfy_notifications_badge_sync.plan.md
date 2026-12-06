---
name: Notification badge sync
overview: The shell keeps one cheap read while a snapshot is fresh. Persisted notifications stay a live indexed count, including expiry during the day. Command Center collectors run only after a source-family watermark changes or valid_until passes, once per user via a database claim that works across Vercel isolates. Not approved to implement.
todos:
  - id: snapshot-contract
    content: "Add valid_until, generation, family epochs, and a refresh lease. None of these columns exist today."
    status: pending
  - id: family-watermarks
    content: "Bump only the source family the business write can change. Do not bump one organization epoch for every reader."
    status: pending
  - id: intra-day-window
    content: "Set valid_until to the earliest intra-day boundary, not only local midnight."
    status: pending
  - id: single-flight
    content: "Claim the snapshot row in Postgres so parallel Vercel isolates do not run collectors twice."
    status: pending
  - id: degraded-and-backoff
    content: "Keep the last successful Command Center count on failure, keep persisted rows visible, and back off retries."
    status: pending
  - id: acceptance-tests
    content: "Cover time during the day, other users, one collect under parallel reads, late writes, and a failed watermark."
    status: pending
isProject: true
---

# סנכרון מונה ההתראות

חלופה 2. אין קריאה ל-`collectAllSources` מהמעטפת כשהשורה טרייה, ואין קיצור של 90 השניות.

הנוסחה `snapshot + created_after - cleared_after` יוצאת. היא לא רואה פריט Command Center, ולא פקיעה של `expires_at` בלי `read_at` / `resolved_at` / `dismissed_at`.

המונה הוא שני חלקים שנקראים בשאילתה אחת:

- **שמורות.** `COUNT` חי של שורות `notifications` של הנמען, עם `expires_at is null or expires_at > now()`. זו השאילתה שכבר קיימת ב-`readShellAttentionFigures` בשם `persisted_unread`. יצירה, קריאה, סגירה ופקיעה באמצע היום נראות בקריאה הבאה, בלי collectors.
- **Command Center.** `cc_count` שמור. הוא תקף רק אם `now() < valid_until` ו-`family_epochs` של השורה תואם את ה-watermarks של המשפחות שהמשתמש רשאי לאסוף.

חפיפה: `actionableReplacesPersistedNotification` מוריד שורה שמורה כשפריט Command Center מציג את אותה ישות (`billing_overdue` מול `overdue_ar`, וכל התאמת `href` + `entityId`). לא שומרים מספר `replaced_persisted_count`. אחרי קריאה, סגירה או פקיעה המספר הזה היה נשאר גבוה בעוד ה-`COUNT` החי יורד, והחיסור היה נותן מונה נמוך מדי.

במקום זה נשמר `replaced_keys`: רשימת המפתחות (`type`, `entity_type`, `entity_id`) שהמיזוג האחרון שהצליח החליף. השאילתה הזולה סופרת שורות שמורות שעדיין לא נקראו, לא נסגרו ולא פגו, ומחסירה רק שורה שהמפתח שלה עדיין ברשימה. שורה שנקראה, נסגרה או פגה לא נמצאת ב-`COUNT`, ולכן לא מחוסרת פעם שנייה. הרשימה נבנית מחדש רק ברענון מלא. אם פריט Command Center נעלם והמפתח עדיין ברשימה, השורה השמורה שהייתה מוחלפת עלולה להיעלם מהמונה עד הרענון. לכן הרענון שכותב `replaced_keys` הוא אותו רענון שכותב `cc_count`, ורק כשהחכירה וה-`generation` תואמים.

## valid_until באמצע היום

חצות באזור הזמן של הארגון הוא רק אחד הגבולות. `valid_until` הוא המוקדם מביניהם:

1. חצות הבא. זה הגבול של collectors שמשווים תאריך ל-`ctx.today`: חוב באיחור, חשבונית ספק, נוכחות פתוחה מאתמול, חסר דיווח היום, תכנון, ציות, אחזקה, סגירת חודש, אבני דרך לחיוב, הוצאות ושכר לפי תאריך, משימות באיחור או להיום, פרויקט עומד, אחריות, ופריטי DG שמשווים תאריך.
2. `MIN(expires_at)` של התראות הנמען שעדיין נספרות. העמודה קיימת (`notifications.expires_at timestamptz`). תזכורת משימה שמושתקת עד שעה מסוימת נופלת כאן, לא בחצות.
3. `MIN(snoozed_until)` של `command_center_item_states` בארגון כש-`state = 'snoozed'` והזמן עדיין בעתיד. `snoozeUntil` קובע 12:00 UTC, לא חצות. הפריט חוזר באמצע היום. המינימום הארגוני חל על כל קורא של אותה משפחה. קורא שלא רואה את הפריט עלול לחשב פעם אחת באותו רגע. קורא שכן רואה אותו לא מחכה לחצות.
4. לפריטי `recurring_task_generated`: החלון הוא 24 שעות מ-`Date.now()`, לא תאריך. הרענון שכבר קרא את `created_at` שומר את `created_at + 24h` המוקדם ביותר. שורה חדשה נוצרת רק בכתיבה, ולכן אין לה גבול זמן נפרד.
5. כל collector שמשווה חותמת זמן, לא תאריך, מחזיר את הגבול הבא שלו. הרענון לוקח את המינימום. collector שמשווה רק תאריך לא ממציא גבול באמצע היום.

הקריאה הזולה לא מחשבת את זה מחדש. היא משווה `now()` לערך השמור.

## בלי הרצה כפולה ב-Vercel

אין זיכרון משותף בין isolates. מפה בתוך התהליך לא מונעת שתי בקשות על שני instances. `pg_advisory_lock` ברמת הסשן לא בטוח על ה-pooler של Supabase, כי המנעול נשאר על חיבור מהמאגר. `pg_try_advisory_xact_lock` משתחרר בסוף הטרנזקציה, וה-collectors לא יכולים להישאר בטרנזקציה אחת ארוכה (`25P02`).

המנעול הוא עדכון השורה עצמה:

`UPDATE` על המפתח `(organization_id, user_id)` קובע `refresh_owner` ו-`refresh_until = now() + חכירה` רק אם `refresh_until` ריק או שעבר, והשורה לא טרייה. מי שמקבל שורה הוא המחשב היחיד. השאר לא קוראים ל-`collectAllSources`. הם נשארים עם `cc_count` האחרון שהצליח, וה-`COUNT` השמור ממשיך להתעדכן.

חכירה שפגה משחררת instance שנפל. אין ב-`vercel.json` `maxDuration` ייעודי, ולכן אורך החכירה נקבע במימוש כך שיסתיים אם הפונקציה נקטעת, והשורה לא נשארת תפוסה. דדופ בתוך isolate אחד מותר רק כקיצור. הוא לא המנגנון.

כתיבה מתקבלת רק אם `generation` שנקרא בתחילת החישוב עדיין תואם, ו-`family_epochs` לא זזו. חישוב ישן שמסתיים אחרי חישוב חדש לא כותב.

## אילו פעולות פוסלות

אין epoch ארגוני אחד. הוא היה פוסל כל קורא בכל תגובה, דיווח נוכחות או תשלום, והניווט הבא של כולם היה מריץ את כל ה-collectors גם כשהקבוצה שהם רואים לא יכולה להשתנות.

טבלה חדשה `notification_badge_source_watermarks`: מפתח `(organization_id, source_family)`, עמודה `epoch`. השורה של המשתמש שומרת את ה-epoch שחושב לכל משפחה שהוא רשאי לאסוף. היא לא טרייה רק אם משפחה כזו עלתה. משתמש בלי ההרשאה של המשפחה לא נפסל.

הפעולות שמעלות משפחה, ורק אותן:

| משפחה | collectors | פעולות שמעלות |
|---|---|---|
| `finance_ar` | `overdue_ar`, `cash_flow_risk`, `credit_void_issue`, `month_close_incomplete`, טיוטות ומדרגות ותאריכי retention של תוכנית חיוב | סטטוס חיוב, סליקת גבייה, זיכוי או ביטול, סגירת חודש, שינוי תוכנית חיוב |
| `finance_ap` | `vendor_bill_due`, `vendor_bill_approaching`, `unallocated_vendor_bill` | יצירה, עדכון, תשלום או שיוך של חשבונית ספק |
| `attendance` | `attendance_open`, `missing_attendance_today`, `timesheet_missing`, `unallocated_employee_cost`, `monthly_workforce_report_ready` | כניסה ויציאה, סטטוס יום, הגשת גיליון או אישור, שיוך עלות עבודה |
| `expenses` | ששת מקורות ההוצאה | יצירה, עדכון, שיוך, סיווג או תשלום הוצאה |
| `payroll` | ארבעת מקורות השכר | שינוי סטטוס של ריצת שכר |
| `projects_budget` | `project_over_budget`, `forecast_warning` | תקציב, תחזית, או עלות מוכרת שמשנה אותם |
| `approvals` | `open_approval` | פתיחה או החלטה של אישור |
| `planning` | `overdue_planning` | תאריך או סטטוס של פריט תכנון |
| `compliance` | `expiring_compliance` | תאריך של מסמך ציות |
| `maintenance` | `overdue_maintenance` | לוח אחזקה |
| `boq` | מדידה ממתינה, התקדמות לחיוב, פער מול חוזה | מדידה, התקדמות, או סכום חוזה |
| `ocr` | `ocr_needs_review`, `ocr_failed` | תוצאת עבודת OCR. ה-cron של 05:00 מעלה רק אם עבודה השתנתה |
| `field` | `punch_open`, `safety_open`, `inspection_open` | סטטוס של ליקוי, בטיחות או ביקורת |
| `closeout` | `closeout_blockers`, `warranty_expiring` | רשומת סגירה או אחריות |
| `automations` | `automation_followup`, `recurring_draft_issue` | ריצת אוטומציה או `next_run` של טיוטה |
| `communications` | `communication_failed` | סטטוס שליחה |
| `storage` | `storage_attention` | מצב קובץ |
| `statutory` | `statutory_attention` | מצב מסמך סטטוטורי |
| `tasks` | תשעת ה-collectors ב-`collectUwmTaskSources` | יצירה, סטטוס, מועד, שיוך, חסימה, אישור, אבן דרך, פעילות פרויקט, או יצירה חוזרת. תגובה שרק קוראת ל-`emitNotification` לא נכללת |
| `dg` | תשעת `DG_SOURCE_TYPES` | כתיבה במודולים של תביעות, תיאום, ליקויים, RFI, ציות, סאבמיטל, או זכאות לתשלום |
| `item_state` | אותו מקור שהמצב שלו השתנה | handle, dismiss, snooze ב-`update-item-state`. השורה היא ברמת הארגון, בלי `user_id`, ולכן המשפחה עולה לכל מי שרשאי לראות אותה |

`emitNotification`, סימון נקרא, וסגירה לא מריצים collectors ולא מעלים משפחה. הם נראים ב-`COUNT` השמור. `refreshActorAttentionBadge` מפסיק להיות הנתיב, כי הוא כותב רק את המבצע ומריץ איסוף מלא.

העלאת watermark היא `UPDATE` אחד לפי המפתח, באותה טרנזקציה של הפעולה העסקית, כולל מחיקה. מחיקה לא משאירה `updated_at` חדש על השורה שנמחקה, ולכן השוואת `max(updated_at)` לא רואה אותה ולא משמשת לתיקון.

אם ה-`UPDATE` נכשל, savepoint סוגר אותו והפעולה העסקית ממשיכה. באותה בקשה, אחרי ה-commit, יש שני ניסיונות נוספים של אותו `UPDATE`. אין המתנה ל-06:00. ה-worker היומי נשאר גיבוי אחרון, לא חלון הסנכרון.

אם שני הניסיונות נכשלים, נכתב `dirty_at` על שורת המשפחה. הקריאה הזולה רואה `dirty_at` חדש מ-`family_epochs` ומתייחסת לשורה כלא טרייה, ואז ה-single-flight מחשב. אם גם `dirty_at` נכשל, אין אות במסד. חלק ה-Command Center נשאר ישן עד העלאה מוצלחת הבאה או עד `valid_until`. חלק ההתראות השמורות נשאר `COUNT` חי. אין סריקת טבלאות מקור על המעטפת כדי לנחש מחיקה.

## הרשאה אחת, שלושה תפקידים

אין סתירה בין הרשאת הפעולה, הרשאת ה-collector ו-RLS. כל אחת עונה על שאלה אחרת:

| שאלה | מי | מה מותר |
|---|---|---|
| מי מעלה watermark | מי שכבר עבר את בדיקת הפעולה העסקית שמשנה את המשפחה | `UPDATE` אחד על שורת המשפחה באותה בקשה. לא `notifications.read`. לא כתיבה לשורת snapshot של משתמש אחר |
| מי נספר במשפחה | הנמען, לפי ההרשאה שה-collector כבר בודק היום | רק אם `permission_fingerprint` שלו כולל את ההרשאה הזו |
| מי קורא את השורה | הנמען עצמו | RLS הקיים: `user_id` שלו, חבר ארגון, `notifications.read` או חשבון עובד פעיל |

העלאת `finance_ar` מותרת למי שהפעולה העסקית כבר הרשתה לו לשנות חיוב או גבייה, גם בלי `billing.read` לקריאת ההתראה. קריאת המשפחה אצל הנמען נשארת `billing.read`, כמו ה-collector. אותו כלל בשאר המשפחות: הכתיבה הולכת אחרי הרשאת השינוי, הקריאה אחרי הרשאת ה-collector. `SELECT` על טבלת ה-watermark נשאר לחבר הארגון, כדי שהמעטפת תשווה epochs. אין `DELETE` ל-`authenticated`. `service_role` נשאר ל-worker.

שינוי הרשאה לא מעלה watermark. הנתונים לא השתנו. השורה שומרת `permission_fingerprint`. המעטפת כבר טוענת את ההרשאות. טביעה שונה אומרת שהשורה לא טרייה, וה-single-flight רץ פעם אחת. זה מכסה הענקה ושלילה. מי שמשנה הרשאה לא כותב את שורת המשתמש האחר.

## הפעמון והחכירה

פתיחה ראשונה, כשהשורה טרייה, לא רצה collectors. הרשימה המלאה נקראת מהשורה: שורות `notifications` החיות, ו־`cc_items` שנכתב באיסוף המוצלח האחרון. זה אותו מיזוג שממנו נכתבו `cc_count` ו־`replaced_keys`, ולכן המונה והרשימה שווים בלי חישוב חדש. `cc_items` הוא רק מה שהפאנל מציג, לא תוצאת גלם של כל collector.

ארבעה מצבים, וכל אחד מהם נבדק בנפרד:

- **חסר.** אין שורת snapshot, או `valid_until` ריק, או ש־`cc_items` מעולם לא נכתב על ידי איסוף שהצליח (ברירת המחדל `[]` של העמודה, בלי `valid_until`). אין רשימה על המסך. מוצגת טעינה, ורץ איסוף אחד.
- **ריק.** איסוף מלא שהצליח כתב `cc_items = []` יחד עם `valid_until`, את ה־epochs ואת טביעת ההרשאה. זו תוצאה תקינה וטרייה: אין פריטי Command Center. היא לא סיבה לאיסוף חוזר כל עוד השורה לא מיושנת.
- **מיושן.** היה איסוף מלא, אבל `now() >= valid_until`, או ש־epoch של משפחה שהמשתמש רשאי לאסוף עלה, או שטביעת ההרשאה לא תואמת את ההרשאות שנקראו עכשיו. הרשימה הישנה לא מוצגת כנוכחית. איסוף אחד דרך החכירה.
- **חלקי.** `collectionDegraded` או סטטוס `partial`. לא נכתב `cc_count`, הרשימה המלאה הקודמת לא מוחלפת באורך החלקי, והשורה לא נחשבת טרייה.

זיכרון הלשונית הוא רק קיצור אחרי קריאה שכבר קרתה. המפתח שלו הוא `organizationId` ו־`userId` יחד. אין שיתוף בין משתמשים, ואין שיתוף בין ארגונים של אותו משתמש. החלפת משתמש, התנתקות או מעבר ארגון מוחקים אותו לפני הצגה. הוא לא נשמר ב־service worker ולא באחסון מקומי.

אם השורה לא טרייה, הפעמון נכנס לאותו claim. אם חכירה פעילה שייכת לבקשה אחרת, אין איסוף שני. עד שהבעלים כותב, נשארת הרשימה הקודמת רק אם המפתח והטביעה לא השתנו. אחרי שינוי הרשאה אין רשימה קודמת על המסך.

כתיבה מהפעמון מותרת רק אם `refresh_owner` הוא הבעלים של הריצה הזו ו־`generation` עדיין הערך שנקרא בתחילתה. איסוף חלקי משחרר את החכירה ולא כותב `cc_count` ולא `replaced_keys`. הלקוח לא מאמץ מספר כשהסטטוס `partial`.

`BADGE_REFRESH_MS` נשאר 90 שניות. אין להעלות את התדירות. אין להוריד אותה לפני שה־watermark אמין, כי המרווח הזה הוא גבול הסנכרון למכשיר פתוח. לשונית נסתרת כבר לא שולחת את הקריאה. אחרי התנתקות אין polling.

ה־GET הכפולים שנמדדו אחרי פתיחת הפעמון אינם ה־collectors. הם הקישורים בלשוניות כוח האדם, בלי `prefetch={false}`. כל אחד מהם מרנדר דף מאומת. התיקון שלהם הוא בתוכנית הביצועים, לא בהרצת collectors.

## מי שמבצע פעולה בלי הרשאת קריאה להתראות

העלאת watermark נשענת על הרשאת הפעולה העסקית, לא על `notifications.read`. משתמש שגובה או מדווח נוכחות פוסל את הנמענים גם אם הוא עצמו לא קורא התראות. הוא לא כותב את שורת ה־snapshot של נמען אחר. RLS נשאר `user_id` של הקורא בלבד. הנמען רואה רק פריטים שההרשאות שלו מרשות, לפי `permission_fingerprint`.

## מה קיים במסד, ומה מיגרציה תוסיף

ב-`notification_attention_badge_snapshots` קיימים רק `organization_id`, `user_id`, `active_attention_count`, `updated_at`. המפתח הוא `(organization_id, user_id)`. יש אינדקס על `user_id`. אין `epoch`, אין `generation`, ואין `valid_until`.

RLS דלוק ו-`FORCE`. המדיניות `notification_attention_badge_snapshots_self` אחרי `0197` מאפשרת למשתמש את השורה שלו אם הוא חבר ארגון ויש לו `notifications.read` או חשבון עובד פעיל. `service_role` פתוח. ל-`authenticated` יש `SELECT`, `INSERT`, `UPDATE`, בלי `DELETE`. את זה קובעים `0172` ושוב `0213`.

המיגרציה הבאה אחרי `0222` תהיה תוספת בלבד. לא עורכים את `0172`. לא מריצים אותה בלי אישור נפרד, ואין קובץ SQL בשלב הזה.

עמודות על הטבלה הקיימת, כולן עם ברירת מחדל כדי שהקוד הנוכחי ימשיך לעבוד אם המיגרציה קודמת לו:

- `cc_count integer not null default 0`
- `persisted_at_compute integer not null default 0`
- `replaced_keys jsonb not null default '[]'`
- `permission_fingerprint text not null default ''`
- `family_epochs jsonb not null default '{}'`
- `generation bigint not null default 0`
- `valid_until timestamptz null`
- `refresh_owner uuid null`
- `refresh_until timestamptz null`
- `last_error_at timestamptz null`
- `consecutive_failures integer not null default 0`
- `next_retry_at timestamptz null`

`active_attention_count` ו-`updated_at` נשארים. אין אינדקס חדש על הטבלה: התפיסה והקריאה הן לפי המפתח הראשי.

טבלה חדשה `notification_badge_source_watermarks`:

- `organization_id`, `source_family`, `epoch bigint not null default 0`, `updated_at`, `dirty_at timestamptz null`
- מפתח ראשי `(organization_id, source_family)`
- אינדקס חלקי על `dirty_at` כשהוא לא null, ל-worker
- `cc_items jsonb not null default '[]'` על שורת ה-snapshot. `[]` עם `valid_until` ריק הוא המצב החסר. `[]` שנכתב באותה כתיבה שקבעה `valid_until` אחרי איסוף מלא הוא מצב ריק ותקין, לא איסוף חוזר
- RLS עם `FORCE`. `SELECT` לחבר הארגון. `INSERT`/`UPDATE` רק למי שהפעולה העסקית של המשפחה כבר הרשתה, לא לכל חבר ולא לפי `notifications.read`. בלי `DELETE` ל-`authenticated`. `ALL` ל-`service_role`

שורות קיימות נשארות. `valid_until` שלהן נשאר `null`, וזה אומר לא טרי. הקריאה הראשונה תופסת את החכירה ומחשבת לפני שהמספר הישן מוצג כנוכחי. קוראים מקבילים באותה חכירה לא מציגים את המספר הישן. הפעמון נשאר בלי מספר עד שהחישוב נכתב, והרשימה נפתחת.

אם קוד חדש יעלה לפני המיגרציה, הוא בודק שהעמודות קיימות וחוזר לקריאה הנוכחית. עמודה חסרה לא מפילה את המעטפת.

אין אינדקס חדש על `notifications` במיגרציה הזו. ה-`MIN(expires_at)` רץ בנתיב הרענון, לא בכל ניווט.

## זמן סנכרון מרבי, וכשל מתמשך

מכשיר פתוח, חלק שמור: לכל היותר מרווח ה-polling הקיים, `BADGE_REFRESH_MS` של 90 שניות, או מיד בחזרה ללשונית. בלי collector.

מכשיר פתוח, חלק Command Center אחרי watermark: לכל היותר 90 שניות עד הקריאה הבאה, ועוד איסוף אחד של מי שתפס את החכירה. שאר הבקשות באותו חלון לא מתחילות איסוף שני. מכשיר ברקע מתעדכן ב-`visibilitychange`, בלי להמתין 90 שניות נוספות אם ה-poll פוספס.

פתיחת הרשימה והמונה קוראים לאותה פונקציה. כשהשורה טרייה אין איסוף, והמספר הוא `COUNT` חי פחות מפתחות שעדיין ברשימה, ועוד `cc_count`. הרשימה היא השורות החיות ועוד `cc_items`, אחרי אותה החסרה. כשיש איסוף, התשובה והכתיבה יוצאות מאותו מיזוג. תוצאה חלקית לא מחליפה את המונה באורך הרשימה החלקית.

פתיחת הרשימה כשהשורה לא טרייה מריצה את המיזוג. אם האיסוף לא `collectionDegraded`, היא כותבת את השורה, כולל `cc_items`, ובסיום הבקשה המונה והרשימה שווים.

אין כאן משך איסוף במילישניות. הוא לא נמדד.

כשל איסוף לא מחליף את `cc_count`. `last_error_at` מתעדכן, ו-`next_retry_at` הוא 30 שניות ואז מכפיל עד 15 דקות. בתוך ההמתנה הניווט נשאר שאילתה אחת. ה-`COUNT` השמור ממשיך, ולכן התראה שמורה חדשה לא נעלמת. פתיחת הרשימה מציגה את השורות השמורות ואת הפריטים שה-collectors שהצליחו החזירו, ולא כותבת מספר חלקי. ה-worker היומי מנסה שוב משתמשים עם `last_error_at`. הצלחה מאפסת את הכשל, קובעת `valid_until`, והקריאה הבאה תואמת את הרשימה. כשל שנמשך לא מאפס את המונה ולא מרוקן את הרשימה.

כשל watermark הוא החריג. שני הניסיונות שאחרי ה-commit רצים באותה בקשה. אם `dirty_at` נכתב, שאר המכשירים רואים שורה לא טרייה בקריאה הבאה, לכל היותר אחרי 90 שניות או מיד בחזרה ללשונית. אם גם `dirty_at` נכשל, שום דבר על הכשל לא נשמר. הלקוח לא יודע שהכתיבה נכשלה, ואין לטעון שהוא יודע. חלק ה-Command Center נשאר כפי שנכתב באיסוף האחרון שהצליח, עד `valid_until` ולא מעבר לו. זה חלון אי-העדכניות המרבי: גם פסילה שלא נרשמה במסד לא משאירה שורה טרייה אחרי `valid_until`. אין המתנה ל-06:00, ומחיקה לא מזוהה דרך `max(updated_at)`.

## collectionDegraded

היום הרשימה לא שומרת snapshot כשהאיסוף חלקי, אבל `NotificationBell` עדיין עושה `setInbox` ומחליף את המספר.

- לא כותבים `cc_count` מתוצאה חלקית.
- הלקוח לא מחליף את המספר כשהסטטוס `partial`.
- הרשימה מציגה כל פריט שנאסף ואת המצב החלקי.
- רק איסוף מלא שהצליח מחליף `cc_count`, `family_epochs` ו-`valid_until`.

## מקורות

כל Command Center יוצא מ-`collectAllSources`. הרשימה המלאה נשארת זו שבתוכנית הקודמת: מ-`collectOverdueAr` עד `collectDgSources`, תשעת מקורות המשימות, ותשעת `DG_SOURCE_TYPES`.

התראות שמורות הן `listNotifications` דרך `emitNotification`. הן לא collector.

פורטל הקבלן לא משתמש בטבלה הזו. `loadPortalShellData` קורא ל-`unreadCount` של `listExternalNotifications`, שסופר שורות של ה-principal לפי המענקים הנוכחיים, כולל פקיעת מענק. אין לו את פיצול המונה והרשימה. לא מכניסים אותו ל-snapshot, כדי לא לשים collectors על מעטפת הפורטל.

## קבצים

- `src/modules/notifications/application/attention-badge.ts`
- `src/modules/notifications/data/attention-badge-snapshot.repository.ts`
- `src/modules/notifications/application/actionable-inbox.ts`
- `src/modules/notifications/ui/notification-bell.tsx`
- `src/modules/command-center/application/update-item-state.ts`
- `src/modules/billing/application/settle-collection-alerts.ts`
- נקודת watermark אחת לכל משפחה, ליד הפעולה העסקית, בלי לגעת בחישוב הכסף או הנוכחות
- המיגרציה המתוארת למעלה. לא מכינים קובץ ולא מריצים

## בדיקות קבלה

1. `expires_at` בשעה 15:00 מוריד את החלק השמור בקריאה הבאה, בלי collector ובלי לחכות לחצות.
2. `snoozed_until` ב-12:00 UTC מחזיר פריט Command Center בקריאה הראשונה אחרי הרגע, פעם אחת.
3. פריט «היום» מתחלף בחצות הארגון, לא לפני כן.
4. שתי בקשות מקבילות על snapshot לא טרי מריצות `collectAllSources` פעם אחת.
5. חישוב שהתחיל קודם ונגמר אחר כך לא דורס `generation` חדש יותר.
6. תגובת משימה לא מעלה watermark ולא מריצה collectors. תשלום מעלה רק `finance_ar` או `finance_ap`. דיווח נוכחות מעלה רק `attendance`.
7. כשל ה-`UPDATE` של ה-watermark לא מבטל תשלום ולא מבטל מחיקה. שני ניסיונות באותה בקשה, ואז `dirty_at`, בלי להמתין ל-06:00.
8. `collectionDegraded` לא מוריד את `cc_count`, והרשימה לא ריקה.
9. מעבר עמוד כשהשורה טרייה לא קורא ל-`collectAllSources`.
10. מכשיר שני רואה את אותו watermark לכל היותר אחרי 90 שניות, או מיד בחזרה ללשונית.

11. פתיחה ראשונה על שורה טרייה מחזירה את `cc_items` בלי `collectAllSources`, והמונה שווה לאורך הרשימה אחרי ההחסרה.
12. אחרי שלילת הרשאה, החלפת משתמש או מעבר ארגון לא מוצגת הרשימה הקודמת.
13. כשל `dirty_at` לא מציג את חלק ה-Command Center כמעודכן. החלק השמור נשאר `COUNT` חי.
14. פול על משתמש קיים עם אימייל תואם לא כותב ל־`profiles`. משתמש בלי שורה, או אימייל שהשתנה, עדיין נכתב.
15. שתי לשוניות גלויות באותו דפדפן, אותו משתמש ואותו ארגון, שולחות `POST` אחד כל 90 שניות. סגירה או הסתרה של הלשונית השולחת מעבירה את אותו מרווח ללשונית גלויה באותו הקשר. לשונית של ארגון אחר לא מקבלת את המספר. מכשיר שני נשאר עם הפול שלו.
16. `cc_items = []` אחרי איסוף מלא עם `valid_until` לא מפעיל איסוף נוסף. `[]` בלי `valid_until` הוא snapshot חסר ומפעיל איסוף אחד.
17. snapshot מיושן לא מוצג כנוכחי. snapshot חלקי לא נכתב כ־`cc_count` ולא נחשב טרי.
18. פול על משתמש קיים עם אימייל תואם לא כותב ל־`profiles`, וקריאת החברות והעדפת הארגון נשארת.
19. פסילת watermark שלא נכתבה למסד לא מדווחת ללקוח. השורה לא נשארת טרייה אחרי `valid_until`.

## עלות הקריאה כל 90 שניות

נמדד אחרי שלב הביצועים, בלי שינוי במנגנון. לשונית גלויה אחת שלחה `POST /he-IL` בסטטוס 200, 371 בתים בכל פעם: 3,046 מילישניות, אחר כך 1,422, 582 ו־472. המרווח בין שתי הראשונות היה 90.0 שניות. המסמך לא נטען מחדש והסכומים לא חושבו שוב. לשונית גלויה שנייה שלחה `POST` משלה, גם הוא 371 בתים, 91.5 שניות אחרי שנפתחה.

`getShellNotificationBadgeCountAction` קורא רק למונה. הוא לא קורא ל־`getHomeDashboard` ולא ל־`collectAllSources`, ולא עושה `revalidatePath`.

לפני גוף הפעולה יש שני מטמונים של 45 שניות: `loadCachedSessionDb` ו־`loadCachedOrgAuthz`. הפול הוא 90 שניות, ולכן שניהם פגים בכל קריאה. בפספוס, לפי הקוד:

1. טרנזקציית סשן. `ensureProfile` עושה `INSERT ... ON CONFLICT DO UPDATE` גם כשהמשתמש כבר קיים, ואז חברויות והעדפת הארגון.
2. טרנזקציית הרשאות: חברות, ארגון, וצירוף ההרשאות.
3. טרנזקציית המונה: העשרת ההקשר, בדיקת `notifications.read` בזיכרון, ושאילתת המונה.

זה ניתוח נתיב הקוד, לא ספירה מלוג של Postgres. ה־snapshot העתידי מקצר את שאילתת המונה. הוא לא מבטל את שתי הטרנזקציות שלפניה כשהמטמון פג.

### מה נכנס לתוכנית, בלי מיגרציה ובלי יישום

- אם שורת הפרופיל קיימת והאימייל תואם, הקריאה קוראת אותה ולא כותבת. כתיבה נשארת רק כשהשורה חסרה או שהאימייל השתנה. האימות וההרשאות נשארים.
- לא מאריכים את מטמון 45 השניות של ההרשאות. הארכה הייתה משאירה הרשאה מבוטלת בתוקף עד הפול הבא.
- לשוניות גלויות באותו דפדפן, ורק לאותו `userId` ואותו `organizationId`: לשונית אחת שולחת את ה־POST, והאחרות באותו הקשר מקבלות את המספר דרך `BroadcastChannel` ששמו כולל את שני המזהים. לשונית של משתמש אחר או של ארגון אחר לא מצטרפת ולא רואה את המספר. כשהשולחת מוסתרת או נסגרת היא משחררת את ההובלה. לשונית גלויה אחרת באותו משתמש ובאותו ארגון ממשיכה באותו מרווח של 90 שניות, לא במרווח קצר יותר. אם אין לשונית גלויה באותו הקשר, אין פול. מכשיר אחר נשאר על הפול שלו.
- כתיבת הפרופיל נשארת כשהשורה חסרה או שהאימייל השתנה. קריאה כשהשורה קיימת והאימייל תואם לא מוחקת את שאר סנכרון הפרופיל: חברות, העדפת ארגון, ואימות הסשן נשארים.
- לשונית גלויה בלי מגע ממשיכה לפול כל 90 שניות. לשונית נסתרת כבר לא שולחת. אין לעצור את הלשונית הגלויה, כי זה מאריך את גבול הסנכרון.
- אין מידע של לוח הבקרה לשימוש חוזר בבקשת המונה. זו בקשה נפרדת. אין לחשב בה סכומים.

## עלות

הקריאה הזולה היא שאילתה אחת: שורת ה-snapshot וה-`COUNT` החי. אין collectors על ניווט, ואין איסוף שני לאותו משתמש ולאותו מצב נתונים. 90 השניות נשארות. לשונית נסתרת לא שולחת. אין cron חדש, אין Realtime, ואין רענון של כל משתמשי הארגון.

היום, בלי השינוי, נמדדו שתי קריאות ל־`/he-IL` בזמן שהלוח היה פתוח ולא נגעתי בו: אחרי 92 שניות, 802ms, ואחרי 182 שניות, 1616ms. זה מרווח של 90 שניות. זה ה־poll הקיים, לא סערה של מסכים. המנגנון החדש לא אמור להריץ collectors בתוך הקריאה הזו כשהשורה טרייה.

ניסיון חוזר אחרי כשל איסוף מתחיל ב־30 שניות ומכפיל עד 15 דקות. כתיבת watermark היא `UPDATE` אחד במפתח. אם היא נכשלת, הפעולה העסקית לא מחכה.

## לא בתחום

אין יישום, אין קובץ SQL, ואין הרצת מיגרציה עד אישור נפרד.
