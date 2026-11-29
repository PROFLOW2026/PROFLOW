# 0221 — חסום

הקבצים כאן **הוכנו בלבד**. הם **אינם** ביומן Drizzle (`meta/_journal.json`) ו**אסור להחילם**.

| קובץ | תפקיד |
|------|--------|
| `0221_takeoff_library_unique_cutover.sql` | מחיקת האינדקס הישן `takeoff_planner_symbol_library_uq` אחרי חלון dual-write |
| `0221_takeoff_library_unique_cutover.reverse.sql` | שחזור האינדקס הישן רק אם אין כפילויות |

אין SQL עסקי, אין Push, אין Deploy, ואין אישור Owner להחיל 0221.

תנאי הפעלה עתידיים (כולם נדרשים) כתובים בכותרת הקובץ וב־`../reports/FUTURE-SAFE-UPLOAD-ORDER.md`.
