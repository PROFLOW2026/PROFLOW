# EXLFY — אימות סופי לפני שחרור

Date: 2026-12-01  
HEAD: `53a115b8a5b785afa84af2e78618d0066d984c16`  
Isolated Next 3100 and Worker 8766 left running. Production Worker 8765 not replaced. No Push, Deploy, SQL.

---

## 1. השוואת זהויות — counts PASS, instance rematch of requested pair NOT RUN

הזוג המבוקש הוא שתי ריצות **אחרי** תיקוני זהות ושיוך:

| ריצה | זיהויים | אורכים | מקור |
|---|---:|---:|---|
| אחרי זהות/שיוך, עם XREF (baseline שנשמר) | 1717 | 388 | `3643-host-only-identities.json` → `withXrefBaseline` |
| אחרי זהות/שיוך, host-only | 1717 | 388 | אותו קובץ + `3643-raw-host-only.json` |

`postFixCountEqual: true`. אין אובדן במפקד.

אורכים ברמת זהות (לא עותקי תצוגה):

- `docs/audits/exlfy-3643-linear-proof.json`: לפני כיווץ עותקים 716 שורות, **388 ידיות ייחודיות**; אחרי כיווץ **388**; host-only **388**. `lostSegments: 0`. `onlyHost` של חתימות ייחודיות בריצת המנוע החדש מול עותקי IEC היה 0 בגל הקודם.

`sheetKey` לא נדרש לזהות: השוואה בלי sheetKey על **הדאמפ הגולמי היחיד של with-XREF** עדיין נותנת 1117 משותפים, כי הקובץ הזה הוא **תמונת Production הישנה** (`3643-raw-with-xref.json`: 1713/716, בלי `sourceHandle`, IEC גונב שיוך). זו לא הריצה המבוקשת. בלי sheetKey ה-x/y של עותקי נייר IEC עדיין שונים — אין כאן «אותו INSERT, גיליון אחר».

**Instance rematch של 1717 מול 1717:** לא הורץ. אין דאמפ Worker גולמי של ריצת המנוע החדש עם עיבוד XREF ב-1717/388 — נשמרו רק מונים. המנוע הנוכחי ב-8766 כבר לא מעבד XREF, ולא נפתח מחדש.

אין כפיית מספרים: 1717/388 הוא מפקד שנשמר, לא הוכחת מופע-למופע על שני דאמפים גולמיים של אותו מנוע.

---

## 2. אימות חזותי

Playwright ממוקד (לא כל מסך הכלים): `exlfy-boq-visual-xref.spec.ts` — **1 passed (13.8s)**. סשן `7e5096cd-…`.

| בדיקה | תוצאה |
|---|---|
| vtk באינדקס המקומי עם נתיב DWG | **כן** — `15.06.26/vtk-103_…`, `02.06.26/vtk-100_…` (`vtkListed: 2`) |
| תוכנית + אדריכלות על F0 | **כן** — `ui-boq-xref-desktop.png` |
| שכבת XREF נפרדת ב-WASM (`data-background`, מתג) | **לא** — `planBackground: none`, אין `takeoff-background-toggle`. WASM לא דיווח אובייקטי XREF |
| מיקוד אביזר על הרקע | ראייה קיימת `ui-boq-focus.png` (טבעת כתומה על Model). הריצה הממוקדת הזו לא תפסה `takeoff-focus-point` |
| מובייל current, סרגל + מציג | **כן** — `ui-boq-mobile-toolbar.png` (ייצוא, גיליונות, כלי שרטוט, ניווט תחתון) + `ui-boq-mobile-plan.png` (תוכנית F0 + בקרה). `overflowXMobile: false` |
| PDF 36 / 12.5 / קומה 2 | **כן** — pypdf על `dwg-e2e.pdf`: `36 יח' נקודה לטלפון חוץ קומה 2`, `12.5 מ"א פס צבירה קומה 2`. Excel זהה |

מסקנת XREF: הרקע **נראה** על המציג והקבצים נשארים בצד הלקוח. לא הוכח שזה שכבת vtk נפרדת מול גיאומטריה אדריכלית שכבר ב-host. אין פיתוח נוסף.

---

## 3. Production build

`powershell -File scripts/deploy/linux-prebuilt.ps1 -LocalBuild -Wait`

| שדה | ערך |
|---|---|
| מצב | **BUILT** |
| Deploy | **לא הורץ** (`STAGE=build`) |
| `vercel build --prod` | exit 0 (~10 דק') |
| Output checks | `{ funcs: 6, transformArgs: 1031, problems: 0 }` |
| Windows `next build` | לא הורץ |

עץ העבודה נארז (לא HEAD בלבד), בלי `docs/audits/`, בלי `tmp-*`, בלי `.cursor/`. סקריפט הדפלוי עודכן רק בשורת הדילוג הזו כדי לא לארוז DWG של 3643 לתוך ה-artifact.

משתני Production: `NEXT_PUBLIC_APP_URL` הוא כתובת האתר; JWT `ref` של המפתח הציבורי תואם את ה-host של Supabase. הקובץ ב-`.deploy-linux/` לא נכנס ל-git.

---

## 4. בדיקות טרום שחרור (הורצו בפועל)

| בדיקה | תוצאה |
|---|---|
| `npx tsc --noEmit -p .` | PASS |
| eslint על הקבצים שנגעו | PASS |
| Vitest ממוקד | 4 files / **16 passed** |
| Pytest `test_boq_host_only_xref.py` | **2 passed** |
| Playwright visual XREF | **1 passed** |
| Playwright BOQ המלא | לא הורץ שוב (עבר אתמול) |
| אינטגרציה W5 | לא הורצה שוב (6/6 אתמול) |

---

## 5. שינויים ל-commit (מועמדים)

**כן — קוד המוצר + Worker + בדיקות התוכנית**

- כל 62 הקבצים במעקב מלבד שלושת החריגים למטה (takeoff domain/UI, dispatch host-only, worker engine, locales, unit tests שכבר במעקב, `playwright.config.ts`, `scripts/deploy/linux-prebuilt.ps1`)
- חדשים:  
  `src/modules/external-tools/domain/takeoff-host.ts`  
  `tests/unit/external-tools/takeoff-host.test.ts`  
  `tests/unit/electrical-takeoff/domain/host-only-boq.test.ts`  
  `tests/unit/electrical-takeoff/domain/sheet-assignment-approval.test.ts`  
  `takeoff-worker/tests/dwg/test_boq_host_only_xref.py`  
  `tests/e2e/authenticated/exlfy-boq-ui-acceptance.spec.ts`  
  `tests/e2e/authenticated/exlfy-boq-visual-xref.spec.ts`  
  `tests/integration/electrical-takeoff/exlfy-acceptance-regression-isolated.test.ts`  
  `docs/audits/exlfy-takeoff-reliability-master-acceptance-close-2026-12-01.md`  
  `docs/audits/exlfy-takeoff-reliability-release-verify-2026-12-01.md`  
  `docs/audits/exlfy-takeoff-reliability-master-host-only-2026-11-30.md`  
  ראיות תחת `docs/audits/evidence/exlfy-takeoff-reliability-2026-11-30/` (בלי DWG מקור)

**לא ל-commit**

- `tests/e2e/.world.json`, `tests/e2e/.audit-route-fixtures.json` (מזהי סביבת W5 מבודדת)
- מחיקת `docs/audits/xref-wasm-probe-2026-11-19.json`
- `.cursor/`, `.next-exlfy-isolated-real/`, `.deploy-linux/`, `tmp-3096-el/`
- design-lab, research, ביקורות ישנות, סקריפטי isolated חד-פעמיים, `takeoff-worker/Dockerfile.isolated-test` אלא אם Owner רוצה אותו לתיעוד
- `.env*`, מפתחות, `takeoff-prod.env`

---

## 6. מוכנות לעדכון מתואם

| רכיב | מצב |
|---|---|
| אפליקציה | Artifact Linux **BUILT** על עץ העבודה. דורש commit לפני Deploy |
| Worker מבודד 8766 | `isolated-test` עם המנוע החדש. לא Production |
| Worker Production 8765 | **לא הוחלף** — `53a115b8…` |

סדר אחרי אישור מפורש: commit → push (לא מפעיל Deploy) → `linux-prebuilt.ps1` בלי `-LocalBuild` על אותו commit → החלפת תג ה-Worker באותו SHA. לא בדוח הזה.

---

## 7. Rollback קיים

- Git / Production app: `53a115b8a5b785afa84af2e78618d0066d984c16` (`Ship EXLFY product fixes since d002d74f, including 0222 library-use approval.`)
- Worker Production: אותה תמונה `exlfy-takeoff-worker:prod` על 8765
- העץ המקומי וה-Worker המבודד לא נוגעים בנקודה הזו

---

## עצירה

ממתין לאישור שחרור מפורש. אין Push, אין Deploy, אין SQL, אין החלפת Worker Production.
