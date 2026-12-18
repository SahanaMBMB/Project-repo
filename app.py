from flask import Flask, render_template, request, redirect
from textblob import TextBlob
import sqlite3
import datetime

app = Flask(__name__)

# ---------------- DATABASE FUNCTION ---------------- #
def init_db():
    conn = sqlite3.connect("database.db")
    c = conn.cursor()

    # Create table if not exists
    c.execute("""
        CREATE TABLE IF NOT EXISTS complaints(
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            text TEXT,
            category TEXT,
            priority TEXT,
            status TEXT,
            timestamp TEXT,
            expected_date TEXT,
            stage TEXT,
            location TEXT
        )
    """)

    # Ensure location column exists even if DB was old
    try:
        c.execute("ALTER TABLE complaints ADD COLUMN location TEXT")
    except:
        pass  # Column already exists

    conn.commit()
    conn.close()


init_db()


# ---------------- PRIORITY FUNCTION ---------------- #
def get_priority(text):
    sentiment = TextBlob(text).sentiment.polarity
    if sentiment < -0.3:
        return "High"
    elif sentiment < 0:
        return "Medium"
    else:
        return "Low"


# ---------------- CATEGORY FUNCTION ---------------- #
def get_category(text):
    text = text.lower()
    if "road" in text or "street" in text:
        return "Road Issue"
    if "water" in text:
        return "Water Issue"
    if "garbage" in text or "waste" in text:
        return "Garbage Issue"
    if "electric" in text or "light" in text:
        return "Electricity Issue"
    return "General"


# ---------------- ROUTES ---------------- #
@app.route("/")
def home():
    return render_template("index.html")


@app.route("/submit", methods=["POST"])
def submit():
    complaint = request.form["complaint"]
    location = request.form["location"]

    expected_date = (datetime.datetime.now() + datetime.timedelta(days=3)).strftime("%Y-%m-%d")
    category = get_category(complaint)
    priority = get_priority(complaint)

    conn = sqlite3.connect("database.db")
    c = conn.cursor()

    c.execute("""
        INSERT INTO complaints(text, category, priority, status, timestamp, expected_date, stage, location)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    """, (complaint, category, priority, "Pending",
          str(datetime.datetime.now()), expected_date, "Received", location))

    conn.commit()
    conn.close()

    return "Complaint Submitted Successfully!"


@app.route("/admin")
def admin():
    conn = sqlite3.connect("database.db")
    c = conn.cursor()
    c.execute("SELECT * FROM complaints")
    data = c.fetchall()
    conn.close()

    return render_template("admin.html", complaints=data)


@app.route('/admin_search', methods=['GET'])
def admin_search():
    search = request.args.get('search', '')
    status_filter = request.args.get('status', '')

    conn = sqlite3.connect('database.db')
    c = conn.cursor()

    query = "SELECT * FROM complaints WHERE 1=1"
    params = []

    if search:
        query += " AND (text LIKE ? OR category LIKE ? OR location LIKE ?)"
        params.append(f'%{search}%')
        params.append(f'%{search}%')
        params.append(f'%{search}%')

    if status_filter and status_filter != "All":
        query += " AND status = ?"
        params.append(status_filter)

    query += " ORDER BY id DESC"
    c.execute(query, params)

    data = c.fetchall()
    conn.close()

    return render_template('admin.html', complaints=data, search=search, status_filter=status_filter)


@app.route("/track", methods=["GET", "POST"])
def track():
    if request.method == "POST":
        complaint_id = request.form["id"]

        conn = sqlite3.connect("database.db")
        c = conn.cursor()
        c.execute("SELECT * FROM complaints WHERE id=?", (complaint_id,))
        data = c.fetchone()
        conn.close()

        return render_template("track.html", data=data)

    return render_template("track.html", data=None)


@app.route("/update_status", methods=["POST"])
def update_status():
    cid = request.form["id"]
    stage = request.form["stage"]

    # Auto-update status
    if stage == "Resolved":
        status = "Resolved"
    elif stage == "Pending":
        status = "Pending"
    else:
        status = "In Progress"

    conn = sqlite3.connect("database.db")
    c = conn.cursor()
    c.execute("UPDATE complaints SET stage=?, status=? WHERE id=?", (stage, status, cid))
    conn.commit()
    conn.close()

    return redirect("/admin")


@app.route("/delete/<int:id>", methods=["POST"])
def delete_complaint(id):
    conn = sqlite3.connect("database.db")
    cur = conn.cursor()
    cur.execute("DELETE FROM complaints WHERE id = ?", (id,))
    conn.commit()
    conn.close()
    return redirect("/admin")


@app.route("/admin_login", methods=["GET", "POST"])
def admin_login():
    if request.method == "POST":
        user = request.form["username"]
        pwd = request.form["password"]

        if user == "admin" and pwd == "admin123":
            return redirect("/admin")
        else:
            return render_template("admin_login.html", error="Invalid Credentials")

    return render_template("admin_login.html")


if __name__ == "__main__":
    app.run(debug=True)
