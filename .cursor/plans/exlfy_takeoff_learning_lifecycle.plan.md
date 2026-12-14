---
name: EXLFY takeoff learning lifecycle
overview: Make an existing analysis learn from one plan to the next by binding a real consultant, then using the current explicit save and verify path. No hash-only matching, no auto-confirm, and no automatic library write.
todos:
  - id: assign-real-office
    content: "Add an explicit action that attaches a real design office to an existing analysis and stores its slug as plannerKey, without rewriting detections, edits, jobs, or quantities."
    status: completed
  - id: create-binds-office
    content: "Make creating an analysis with a chosen or new consultant persist that office. Keep a one-off analysis without a library only when that choice is explicit."
    status: completed
  - id: explicit-future-verify
    content: "Keep save-to-library default off. After a real consultant exists, an explicit second confirmation verifies the row for future plans and does not approve the current plan."
    status: completed
  - id: candidate-review-list
    content: "After the owner assigns the consultant, show the recovered 3643 groups as a review list. Write a row only for a group he selects, as unverified, and never write the three conflicting signatures."
    status: completed
  - id: regression-gates
    content: "Prove the isolated lifecycle, hash mismatch, legend conflict, unknown-office refusal, other-consultant isolation, and unchanged 3643 quantities before closing."
    status: completed
isProject: true
---

# שלב יישום ראשון — למידה מתוכנית לתוכנית

התוכנית הרב־מקצועית `.cursor/plans/exlfy_multi_trade_takeoff_master.plan.md` לא משתנה. אין להפעיל `0221` ואין ליצור משרד מלאכותי לכל מקצוע.

## מה השלב פותר

היום אי אפשר ללמוד כי כל ניתוח שמור עם `plannerKey=unknown`, המשרד היחיד הוא ה־slug `unknown`, ואין פעולה שמשייכת יועץ אמיתי לניתוח קיים. הודעה על המסך לא יוצרת שורת ספרייה.

השלב משתמש בנתיב שכבר קיים: `saveToLibrary` כותב שורה לא מאומתת, `verifyLibraryEntries` מאמת רק משרד אמיתי וסוג קטלוגי, ו־`symbolLibraryForWorker` שולח ל־Worker רק שורה מאומתת עם `geometryHash`.

## כלולים

1. שיוך משרד אמיתי לניתוח קיים. מתעדכנים רק `office_id` ו־`planner_key`. זיהויים, עריכות, jobs וכמויות נשארים.
2. יצירת ניתוח חדש עם יועץ שנבחר או נוצר נשמרת עם ה־slug של המשרד. ניתוח חד־פעמי בלי ספרייה נשאר אפשרי רק כבחירה מפורשת, והוא לא ברירת המחדל שנראית כמו בחירת משרד.
3. תיבת «שמור לספרייה» נשארת כבויה. אחרי שיש יועץ אמיתי, אישור מפורש שני — «הידע הזה ישמש בתוכניות הבאות» — קורא לאימות הקיים. אישור המופע ואישור המסמך לא מאמתים ספרייה ולא פותחים auto-confirm.
4. אחרי השיוך, רשימת 34 הקבוצות הנקיות מ־3643 מוצגת לאימות. נכתבת רק קבוצה שהבעלים בחר, בסטטוס לא מאומת. שלוש החתימות עם מחלוקת לא נכתבות.

## לא כלולים

- התאמה לפי `geometryHash` בלי שם בלוק, aliases, או דמיון גיאומטרי.
- שינוי `computeBoq`, חוזה ה־Worker, או בניית Worker.
- כתיבה אוטומטית של 2,007 העריכות.
- שיוך אוטומטי של תשעת הניתוחים. הבעלים בוחר את היועץ.
- מיזוג מסלול ה־PDF של 2133 או שחזור E-1 בלי hash.

## בדיקות

- `tests/integration/electrical-takeoff/planner-library-reuse.test.ts` — שמירה, אי־שליחה לפני אימות, שליחה אחרי אימות, ויועץ אחר ריק.
- `takeoff-worker/tests/dwg/test_library.py` — התאמה לפי signature ו־hash, וחסימה ב־hash שונה.
- `takeoff-worker/tests/pipeline/test_classify.py::test_library_does_not_override_current_legend_conflict`.
- בדיקה חדשה: שיוך משרד לא משנה מספר זיהויים ומספר עריכות.
- בדיקה חדשה: slug `unknown` עדיין נדחה באימות.
- `isAutoConfirmWriteEnabled` נשאר כבוי ב־production.

## תנאי הצלחה

- ניתוח חדש עם שם יועץ אמיתי נשמר עם ה־slug הזה, לא `unknown`.
- סיווג עם שמירה מפורשת יוצר שורה לא מאומתת, והיא לא נשלחת ל־Worker.
- אחרי האישור השני, הניתוח הבא של אותו יועץ שולח את השורה ומקבל `classifiedBy=library` רק כשגם השם וגם ה־hash תואמים.
- יועץ אחר לא מקבל את השורה.
- hash שונה או מקרא סותר לא מסווגים.
- אישור התוכנית הנוכחית עדיין חובה.
- כמויות 3643 לא זזות.
