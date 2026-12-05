# משחק גלישת רוח וטריוויה - עמית ענבר

Windsurfing & Trivia Browser Game — Amit Inbar

משחק דפדפן בעברית (RTL). קובץ `index.html` עצמאי + פונקציית שרת קטנה לטבלת שיאים.

A Hebrew (RTL) browser game: a self-contained `index.html` plus a tiny serverless function for the leaderboard.

## איך להריץ / How to run

- המשחק עצמו: פתחו את `index.html` בדפדפן (בלי שרת, טבלת השיאים תציג "לא ניתן לטעון").
- Game only: open `index.html` in a browser (without the server the leaderboard just shows an error message).
- עם טבלת שיאים: `vercel dev` (צריך `BLOB_READ_WRITE_TOKEN`), או פשוט האתר ב-Vercel.
- Full app: deployed on Vercel (`vercel dev` needs `BLOB_READ_WRITE_TOKEN`).

## טבלת שיאים / Leaderboard

- בסוף כל משחק: הניקוד, שדה שם (נשמר בדפדפן לפעם הבאה) וכפתור "שמור בטבלת השיאים". בעמוד הפתיחה יש כפתור "🏆 טבלת שיאים".
- `GET /api/leaderboard` → 20 הראשונים. `POST /api/leaderboard {name, score}` → שמירה (נשמר הניקוד הטוב ביותר לכל שם).
- אחסון קבוע בשרת: קובץ JSON פרטי ב-**Vercel Blob** (`BLOB_READ_WRITE_TOKEN` מוגדר ע"י Vercel).
- בטיחות לילדים: שם 1–16 תווים (עברית/אנגלית/ספרות/רווחים), סינון קללות בצד שרת, ניקוד שלם 0–2500, הגבלת קצב, והצגה ב-`textContent` בלבד. נשמר רק השם והניקוד.
- ניהול: `DELETE /api/leaderboard` עם כותרת `x-admin-token` (משתנה סביבה `ADMIN_TOKEN` ב-Vercel) ו-`{"name":"..."}` או `{"all":true}`.

English: end-of-game save form (name remembered in localStorage), top-20 public board, stored server-side in a private Vercel Blob JSON file, best score per name, server-side name/profanity/score validation and best-effort rate limiting. Moderation via `DELETE` with the `ADMIN_TOKEN` env var.

## מסכי מגע / Touch & mobile

- מחוות (בלי כפתורים על המסך): גרירת אצבע ימינה/שמאלה = תנועה, הקשה או החלקה למעלה = קפיצה, אצבע שנייה שמקישה = קפיצה. המקלדת ממשיכה לעבוד במחשב.
- הבמה (800×500) מותאמת אוטומטית לכל מסך (אנכי/אופקי), ביחס קבוע; במסכי מגע גם מוגדלת. בטלפון במצב אנכי מוצגת הצעה לסובב לרוחב.
- Gestures instead of buttons: drag = move left/right, tap or swipe up = jump, a second finger tap also jumps. Keyboard still works on desktop. The 800×500 stage is scaled to fit any viewport; targets are kept ≥44px on the physical screen; the stage is shifted so the on-screen keyboard never covers the name field.
- בדיקות מובייל: `test/mobile/` (ראו README שם).

בדיקות / Tests: `npm test`

## אירוח / Hosting

האתר מאוחסן ב-Vercel: https://surf-trivia-game.vercel.app

Hosted on Vercel.
