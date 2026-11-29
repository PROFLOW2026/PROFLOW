# GT verification pack — index (2026-11-29)

**סטטוס:** Wave 6 **לא** סגור — גיליונות אלה להצעת מנוע + מילוי «כמות אמת» בלבד.  
**Native professional DXF:** נשאר **OPEN** — אין קובץ DXF מקצועי מאומת בחבילה זו.

עותקים **זהים** (SHA-256) ב־`docs/audits/gt-verification/` וב־`docs/audits/stage-close-2026-11-29/gt/`.

## קבצי Excel (פתיחה ישירה)

| קובץ | פרויקט | גודל (בתים) | הצעת מנוע (Wave 5) |
|------|--------|-------------:|---------------------|
| [GT-VERIFY-3096.xlsx](./GT-VERIFY-3096.xlsx) | 3096 | 9,171 | `docs/audits/baseline-3096-cold.json` |
| [GT-VERIFY-3643.xlsx](./GT-VERIFY-3643.xlsx) | 3643 | 11,967 | `docs/audits/baseline-3643-repo.json` |
| [GT-VERIFY-7155.xlsx](./GT-VERIFY-7155.xlsx) | 7155 (תאורה ג) | 12,556 | `docs/audits/baseline-corpus-7155_light_g.json` |
| [GT-VERIFY-3031.xlsx](./GT-VERIFY-3031.xlsx) | 3031 (בן שמן) | 225,708 | `docs/audits/baseline-corpus-dwg_3031_{d123,d124,gnd,m,pit,sw}.json` |
| [GT-VERIFY-1545.xlsx](./GT-VERIFY-1545.xlsx) | 1545 (ברנדייס 6) | 9,587 | `docs/audits/baseline-corpus-dwg_1545_all01.json` (+ סיכום `baseline-1545.json`) |

הוראות מילוי (כולל שורות «אביזר שהמנוע לא זיהה»): [HOW-TO-VERIFY.md](./HOW-TO-VERIFY.md)

---

## תוכניות מקור לפתיחה לצד Excel

נתיבים מ־Wave 5 / מלאי GT — **פתח DWG או PDF אלה**, לא את האקסל, לספירה.

### 3096

| תפקיד | נתיב |
|--------|------|
| DWG בעותק עבודה (repo) | `c:\Users\ERAN YOSEF\Desktop\final projects\FINAL-WEB\projectflow\tmp-3096-el\3096-EL.dwg` |
| DWG מקור (Downloads) | `C:\Users\ERAN YOSEF\Downloads\3096-EL - 12.04.26\3096-EL.dwg` |

### 3643

| תפקיד | נתיב |
|--------|------|
| DWG בעותק עבודה (repo) | `c:\Users\ERAN YOSEF\Desktop\final projects\FINAL-WEB\projectflow\tmp-3096-el\3643-EL - Standard\3643-EL.dwg` |
| DWG מקור (Downloads, Wave 5 eval) | `C:\Users\ERAN YOSEF\Downloads\3643-EL - Standard\3643-EL.dwg` |
| PDF אופציונלי (F1) | `C:\Users\ERAN YOSEF\Downloads\Exponet_Files_20-07-2026 (1)\3643-EL-F1.pdf` |

### 7155 — גיליון «תאורה ג» (תואם ל־xlsx)

| תפקיד | נתיב |
|--------|------|
| DWG (Wave 5 eval) | `C:\Users\ERAN YOSEF\Downloads\FW__בניין_הנדסה_אזרחית_+_מאיץ_+_חקר_היין_-_תוכניות_חשמל___מנ_מ_+_מפרטים_+_כמויות_ומחירי_יעד\חשמל חקר היין\חשמל\7155-A1 - Standard\7155-A1.dwg` |
| PDF תאורה ג (אותה תיקייה) | `…\7155-A1 - Standard\7155-A1-תאורה ג.pdf` |
| PDF מקרא (זיווג מנוע) | `…\7155-A1 - Standard\7155-A1-מקרא.pdf` |

(קידומת `…` = אותו שורש `FW__בניין_הנדסה…\חשמל חקר היין\חשמל\`)

### 1545

| תפקיד | נתיב |
|--------|------|
| DWG מקור (OneDrive) | `C:\Users\ERAN YOSEF\OneDrive\ProjectFlow\פרויקטים\PRJ-00001 - ברנדייס 6 תל אביב\05 - תוכניות\1545-all-01 - Bitzua\1545-all-01.dwg` |

מדידת Wave 5: `docs/audits/baseline-1545.json` (1397 detections, 0 linear, lossy).

### 3031 — שש תוכניות corpus

תיקייה: `C:\Users\ERAN YOSEF\Downloads\בדיקה\`

| מפתח corpus | קובץ DWG |
|-------------|----------|
| `d123` | `3031-DIROT 123.dwg` |
| `d124` | `3031-DIROT 124.dwg` |
| `gnd` | `3031-GND.dwg` |
| `m` | `3031-M.dwg` |
| `pit` | `3031-PIT.dwg` |
| `sw` | `3031-SW.dwg` |

---

## עזרי תצוגה (לא Ground Truth)

תיקייה: [drawing-aids/](./drawing-aids/) — תצוגות מהירות ליד האקסל; **אין להעתיק מהן כמויות**.

| קובץ | פרויקט | מקור |
|------|--------|------|
| [preview-7155-lightg-p1.jpg](./drawing-aids/preview-7155-lightg-p1.jpg) | 7155 | `public/takeoff-fixtures/real7155/preview-lightg-p1.jpg` |
| [preview-7155-light-g.png](./drawing-aids/preview-7155-light-g.png) | 7155 | `public/takeoff-fixtures/preview-light-g.png` |
| [preview-3643-legend-montage.png](./drawing-aids/preview-3643-legend-montage.png) | 3643 | מחקר phase2 (מקרא) |
| [preview-3643-plan.png](./drawing-aids/preview-3643-plan.png) | 3643 | מחקר phase2 |

מסכי dev (פינים / mock, לא ספירה): `/he/dev/electrical-takeoff?fixture=real7155` · `/he/dev/electrical-takeoff/dwg-3643`

---

## מסמכי הקשר

- מלאי שרטוטים: `docs/audits/EXLFY_EXISTING_DRAWINGS_GT_INVENTORY_2026-11-29.md`
- Wave 5 baselines: `docs/audits/WAVE5_BASELINE_MEASUREMENT_2026-11-29.md`
- DXF native: `docs/audits/EXLFY_NATIVE_DXF_PATH_2026-11-29.md` (**OPEN**)