# EXLFY MASTER — סגירת תקלות המוצר מהבדיקות החיות

תאריך: 2026-11-30. MASTER יחיד. אין תוכנית חדשה. אין FAST PATH. אין SQL עסקי. אין 0221. אין Push. אין Deploy. Worker הייצור `8765` לא הוחלף. Docker של פרויקטים אחרים לא נגע.

ראיות: `docs/audits/evidence/exlfy-master-product-fixes-2026-11-30/`

בדיקות שכבר עברו ב־remainder הקודם **לא הופעלו מחדש** (ייבוא ספרייה עצמאי, persist/assign, 360/isolation/permissions, timing split, storage dedup, רישום 7 הקבצים המקוריים, 15 libraryHits / 0 libraryHits).

---

## סביבה מבודדת

| רכיב | בשימוש | לא נגע |
|---|---|---|
| Next | `127.0.0.1:3100`, dist `.next-exlfy-isolated-real`, `next dev --webpack` | ייצור |
| Postgres | W5 `projectflow_exlfy_w5` | Production DB |
| StoragePort | Kong `127.0.0.1:55421` bucket `documents` | כונן זמני / `TAKEOFF_FORCE_EPHEMERAL` |
| Auth | stub `55321` | — |
| Worker מבודד | `exlfy-takeoff-worker-isolated` **8766** | Production Worker **8765** image `653d4c05` |

`TAKEOFF_PERSISTENT_STORAGE_PORT=1`. `TAKEOFF_FORCE_EPHEMERAL` ו־`TAKEOFF_EPHEMERAL_DIR` הוסרו מה־harness.

---

## 1. חסימת אישור 0220 — geometryHash מול שימוש בספרייה

**שורש:** `app.takeoff_approvals_insert_guard()` מ־0220 דרש `library_snapshot` לכל זיהוי עם `classifiedBy='library'` **או** `geometryHash` לא ריק. כמעט כל זיהוי DWG נושא geometryHash (זהות גיאומטרית), גם בניתוח בלי משרד (`libraryHits=0`).

**תיקון:** מיגרציה **0222** חדשה ונפרדת. 0220 לא שוכתבה. 0221 לא ביומן ולא הוחלה.

קובץ: `drizzle/migrations/0222_takeoff_approval_library_use.sql`  
יומן: idx **217**, tag `0222_takeoff_approval_library_use` (אחרי 0220 idx 216). 0221 **אינה** ב־`_journal.json`.

הטריגר דורש רשומת snapshot רק כאשר הזיהוי **השתמש בספרייה בפועל**:

- `classifiedBy = 'library'`, או
- `identitySource = 'library'`, או
- `libraryEntryId` לא ריק

`geometryHash` לבדו אינו שימוש בספרייה. זיהוי בלי ספרייה אינו חייב בשורת snapshot. זיהוי שהשתמש בספרייה חייב בשורה ובגרסה בפועל. `restore_complete` נשאר true. הטריגר לא עקוף.

**תיקון ממוקד לפני אישור Production (אותו קובץ 0222, לא 0223):** כאשר יש `libraryEntryId` מפורש, ההתאמה היא לפי `lib.id` בלבד. `geometryHash` / `signature` הם נפילה לאחור רק בלי מזהה מפורש. שורת snapshot מתאימה חייבת `version` מספרי. צד האפליקציה (`librarySnapshotRowMatchesDetection`) מיושר לאותו כלל; `approveAnalysisUseCase` שומר `version` + `library_version_fingerprint`.

צד האפליקציה שומר snapshot של השורות **ששימשו** ומטביע `libraryEntryId` (`detectionUsedOfficeLibrary`, `stampLibraryEntryIds`).

```
SQL / MIGRATION PREPARED = YES
FILE = drizzle/migrations/0222_takeoff_approval_library_use.sql
PURPOSE = הפרדת geometryHash משימוש בספרייה בשמירת אישור restore_complete
DATA MUTATION = NO (CREATE OR REPLACE FUNCTION בלבד)
SCHEMA MUTATION = YES (פונקציית guard בלבד; אין שינוי טבלאות)
RISK = MEDIUM — משנה תנאי אישור; restore לא הוחלש
READY FOR OWNER REVIEW = YES
APPLIED ON ISOLATED W5 = YES (אישור Owner מקומי)
APPLIED ON PRODUCTION = NO
```

בדיקות: `tests/unit/migrations/migration-0222-takeoff-approval-library-use.test.ts`, `tests/unit/electrical-takeoff/domain/library-approval-snapshot.test.ts`.

קריאה בלבד על ניתוחים קיימים ב־W5: כתבי כמויות מאושרים ישנים נשארו נגישים (ייצוא `2d673775-…` 200).

---

## 2. שער אישור בכלים חיצוניים — שרת, לא UI

`POST /api/tools/external/sessions/:id/review` אוכף `canApproveManuallyAfterReview` בצד השרת (סיווג, חריגים, סקירת תוכנית, שורת כמות, הרשאת `canTakeoff`). פנייה ישירה ל־API אינה עוקפת.

הוכחה חיה Path A session `eea66273-8791-4d5e-a7ca-95ac1047dc33`:

| שלב | תוצאה |
|---|---|
| POST /review לפני שלמות | **409** `incomplete` / `takeoff.errors.approval_blocked_plan_review` |
| POST /edits אצווה 421 ops | **200**, revision 1101→1522 |
| GET Excel טיוטה | **200**, 10852 B, גיליון `סטטוס טיוטה`, כותרת `טיוטה — לא מאומת` |
| POST /review אחרי שלמות | **200** `reviewedAt=2026-11-30T00:02:54.811Z` |
| GET Excel/PDF מאושר | **200**, בלי סימון טיוטה בתוך הקובץ |

---

## 3. עריכה מרוכזת בכלים חיצוניים

`POST /edits` מקבל `{ expectedRevision, ops: TakeoffEdit[] }`. `editMany` שומר אצווה אחת (`onConflictDoNothing` לפי seq — אין דריסה ב־replay). ה־UI שולח POST אחד, לא 1,095.

הוכחה: 421 ops בבקשה אחת. אין אישור אוטומטי ואין סיווג מקצועי שגוי כדי להאיץ.

---

## 4. ממשק בחירת קבצים וניתוח חדש

**שורשים (לא Playwright):**

1. React `onChange` המואצל **לא קיבל** `change` אחרי השמת FileList ב־DataTransfer. ה־input היה ב־DOM; `chain.ok=true` עם 2 קבצים; הרשימה והעלאה לא התחילו.
2. כפתור «ניתוח חדש» היה לחיץ ב־SSR לפני hydration — הלחיצה נבלעה.
3. `insertAnalysis` עם `undefined` על שדות nullable → `UNDEFINED_VALUE` (תוקן: השמטת מפתחות undefined, `officeId: null`).
4. סגירת האשף באותו מחוון פתיחה (X עם aria-label «סגירה») ו־remount בלי שחזור סינכרוני.

**תיקון:** מאזין `change` מקורי (`bindFileInputChange`); `useClientReady`; דיאלוג ב־`sessionStorage` דרך `useSyncExternalStore`; שמירת רשימה אופטימית מהקבצים שנבחרו; לא מוחקים אותה אם האיסוף ריק.

הוכחת UI נפרדת (Playwright מול `3100`, ניתוח Worker מבוטל ב־route):

| בדיקה | תוצאה |
|---|---|
| תיקייה `webkitdirectory` + change אמיתי + רשימת `3643-EL.dwg` + POST `/sessions` | **PASS** |
| ZIP קלט נפרד (לא `webkitdirectory`, לא `accept=.zip` על התיקייה) | **PASS** |
| קובץ בודד + רשימה + «פותחים סשן זמני» | **PASS** |
| אשף: מצב רגיל / משרד, קובץ ממתין, התחלת ניתוח, סגירה, פתיחת כתב מאושר, ייצוא | **PASS** |

צילומים: `ui-folder-pick.png`, `ui-single-file.png`, `ui-wizard-office-regular.png`, `ui-export-actions.png`.

---

## 5. אחסון כתב כמויות רגיל — StoragePort אמיתי

לא הוצג `TAKEOFF_FORCE_EPHEMERAL` כהוכחה. המסלול: `TAKEOFF_PERSISTENT_STORAGE_PORT=1` + StoragePort. מפתח דטרמיניסטי `${orgId}/takeoff-source/${fileId}/source.bin` (לא `buildKey` עם UUID אקראי — זה שבר reopen).

| שלב | תוצאה |
|---|---|
| ניתוח `8e0428bd-…` persistenceMode | **persistent** |
| begin + PUT finalize file `335cbe2e-…` | **200** `done:true` 2 003 534 B |
| GET source | **200** 2 003 534 B `image/vnd.dwg` |
| כתב מאושר ישן `2d673775-…` xlsx | **200** 10363 B |
| ephemeralForced | **false** |

מדיניות האחסון הקיימת נשמרה: בלי חשבון ענן אישי כאשר StoragePort הארגוני זמין.

---

## 6. בדיקות סיום — אישור אמיתי בכל שלושת המסלולים

לא הסתפקו בייצוא טיוטה. לא חזרו על 1,095 פעולות ידניות ולא על ניתוח תוכניות מחדש.

### Path A — כלים חיצוניים

Session `eea66273-8791-4d5e-a7ca-95ac1047dc33`. 409 incomplete → אצווה → אישור אמיתי `reviewedAt=2026-11-30T00:02:54.811Z` → Excel/PDF מאושרים בלי סימון טיוטה (`path-a-approved.xlsx` 10089 B, `path-a-approved.pdf` 9085 B).

### Path B — ספריית יועץ

ניתוח `0046e766-5a96-4200-bcc2-91d52916c729`. שער שלמות ok. **15 libraryHits**. `approvedAt=2026-11-30T00:03:44.009Z`. xlsx 113620 B, pdf 11328 B, בלי סימון טיוטה.

### Path C — בלי משרד

ניתוח `19178f75-b57f-41fe-b1e1-efeeeb2fa6c6`. **0 libraryHits**. `officeId` null. `approvedAt=2026-11-30T00:04:19.350Z`. xlsx 113483 B, pdf 11344 B, בלי סימון טיוטה. 0222 איפשר אישור בלי שורת library_snapshot מזויפת.

כתבים ישנים נשארו נגישים. יכולת האישור הקיימת לא נפגעה אחרי 0222.

---

## בדיקות ממוקדות (לא CI מלא)

- `npx tsc --noEmit -p .` — נקי
- eslint על הקבצים שנגעו — נקי
- vitest: library-approval-snapshot, 0222, dispatch (שער + אצווה) — עברו קודם; לא הורצו מחדש אחרי UI
- Playwright focused UI — 4/4 PASS אחרי התיקון

---

## מגבלות שכובדו

אין Push. אין Deploy. אין SQL לייצור. אין 0221. אין FAST PATH. אין החלפת Worker בייצור. אין שינוי Docker של פרויקטים אחרים. אין מחיקת נתונים. אין החלשת בקרות מקצועיות. אין אישור אוטומטי.

מיגרציה 0222 **מוכנה לסקירת Owner**. החלה מקומית ב־W5 בלבד. **אין אישור להחלה ב־Production** עד הוראה מפורשת נפרדת אחרי הסקירה.
