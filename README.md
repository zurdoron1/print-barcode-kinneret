# print barcode kinneret

Cloud App לאלמה. הוא מוריד סט של פריטים פיזיים לקובץ XML, בלי עבודת `Export Physical Items Labels` ובלי מסך ניהול הייצוא.

הקובץ נטען אחר כך בתוכנת המדבקות.

## שימוש בתוך אלמה

1. פותחים את אייקון Cloud Apps בראש אלמה.
2. פותחים את **print barcode kinneret**.
3. בוחרים סט של ברקודים שיש בו פריטים. הרשימה מסודרת מהתאריך המאוחר למוקדם.
4. לוחצים **הורדת XML**. אחרי ההורדה נפתחת תוכנת המדבקות, ושם טוענים את הקובץ שירד.

המשתמש צריך לראות סטים של פריטים פיזיים ולקרוא פריטים. בדרך כלל אלה התפקידים של עבודה עם סטים ומלאי פיזי.

## הרצה מקומית מול אלמה

Cloud Apps צריכות להיות מופעלות במוסד. ההרצה המקומית עובדת רק במחשב שמריץ את השרת, ורק מול כתובת האלמה של המוסד.

```bash
npm install
```

מעתיקים את `config.example.json` אל `config.json`, ומחליפים את כתובת האלמה בכתובת המלאה, כולל `/institution/קוד_המוסד`.

```bash
npm start
```

אלמה נפתחת בדפדפן. אחרי ההתחברות, האפליקציה המקומית מופיעה ברשימת ה־Cloud Apps.

## פרסום לשימוש קבוע

המאגר הציבורי של התוסף: https://github.com/zurdoron1/print-barcode-kinneret

1. מעלים למאגר את קבצי התיקייה הזו, בלי `node_modules`, בלי `build`, ובלי `config.json`.
2. יוצרים Release. גרסת בדיקה מקבלת סיומת `-beta`, למשל `v1.0.3-beta`, והגרסה הקודמת נשארת פעילה עד שמפרסמים גרסה רגילה.
3. ב־[Developer Network](https://developers.exlibrisgroup.com/account/) פותחים My Apps ויוצרים Cloud App. בשדה App homepage שמים את כתובת המאגר.
4. ממתינים לבדיקה של Ex Libris. אחרי האישור התוסף מופיע בחלון Cloud Apps באלמה.

התוסף מיועד לספריית המכללה האקדמית כנרת. ב־`manifest.json` המזהה הוא `zurdoron1/print-barcode-kinneret`, והשדה `relevantForInst` מגביל אותו לקוד המוסד `972ICC_JVC`.

## בדיקה

בניית התוסף:

```bash
npm install
npm run build
```
