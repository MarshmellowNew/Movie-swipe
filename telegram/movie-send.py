"""Отправляет в Telegram список того, что сегодня выходит, из movie-reminders.json."""
import datetime, json, os, sys, urllib.parse, urllib.request

TZ = datetime.timezone(datetime.timedelta(hours=int(os.environ.get("UTC_OFFSET", "3"))))
today = datetime.datetime.now(TZ).date().isoformat()
with open("movie-reminders.json", encoding="utf-8") as f:
    items = json.load(f)["items"]
text = "\n".join(i["text"] for i in items if i["date"] == today)
if items and today >= max(i["date"] for i in items):
    text += "\n\nВсе даты прошли: выгрузите новый movie-reminders.json из приложения."
if not text.strip():
    print("Сегодня выходов нет")
    sys.exit()
body = urllib.parse.urlencode({"chat_id": os.environ["CHAT_ID"], "text": ("MovieSwipe, сегодня выходит:\n" + text)[:4000]}).encode()
try:
    urllib.request.urlopen(f"https://api.telegram.org/bot{os.environ['TELEGRAM_TOKEN']}/sendMessage", body, timeout=30)
except Exception as e:  # токен не должен попасть в журнал
    sys.exit(f"Не отправлено: {type(e).__name__}. Проверьте токен и CHAT_ID.")
print("Отправлено")
