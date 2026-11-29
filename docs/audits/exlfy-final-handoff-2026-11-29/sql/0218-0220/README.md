# מיגרציות סופיות 0218–0220

עותקים של הקבצים מ־`drizzle/migrations/`. שלושתן **רשומות ביומן** Drizzle. **לא הוחלו מכאן.**

| קובץ | תפקיד |
|------|--------|
| `0218_takeoff_design_offices.sql` | משרדי תכנון, provenance/verification, אינדקס זהות פעיל **בלי** מחיקת הייחודיות הישנה |
| `0219_takeoff_library_relations.sql` | היסטוריה, כינויים, overrides; strip אימות כולל `exclude` |
| `0220_takeoff_boq_templates.sql` | תבניות בגרסאות + snapshots לאישורים (`restore_complete`) |

החלה לפרודקשן דורשת אישור Owner נפרד אחרי סקירת SQL. ראו `reports/FUTURE-SAFE-UPLOAD-ORDER.md`.
