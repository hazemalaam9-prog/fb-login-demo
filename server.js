
"use strict";

const express = require("express");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const app = express();

const PORT = process.env.PORT || 3000;

const ADMIN_USER = process.env.ADMIN_USER || "admin";
const ADMIN_PASSWORD =
  process.env.ADMIN_PASSWORD || "ChangeMe_123!";

/*
 * على Vercel مساحة الكتابة الأساسية تكون داخل /tmp.
 * على الجهاز أو Render يتم استخدام مجلد data.
 */
const DATA_FILE =
  process.env.DATA_FILE ||
  (process.env.VERCEL
    ? "/tmp/submissions.json"
    : path.join(__dirname, "data", "submissions.json"));

app.disable("x-powered-by");
app.set("trust proxy", 1);

app.use((req, res, next) => {
  res.set("X-Content-Type-Options", "nosniff");
  res.set("X-Frame-Options", "SAMEORIGIN");
  res.set("Referrer-Policy", "no-referrer");
  next();
});

app.use(
  express.json({
    limit: "20kb"
  })
);

app.use(
  express.static(path.join(__dirname, "public"), {
    index: "index.html"
  })
);

function readSubmissions() {
  try {
    const content = fs.readFileSync(DATA_FILE, "utf8");
    const data = JSON.parse(content);

    return Array.isArray(data) ? data : [];
  } catch (error) {
    if (error.code === "ENOENT") {
      return [];
    }

    console.error("READ_SUBMISSIONS_ERROR:", error);
    return [];
  }
}

function saveSubmissions(rows) {
  const directory = path.dirname(DATA_FILE);

  fs.mkdirSync(directory, {
    recursive: true
  });

  const temporaryFile = `${DATA_FILE}.${process.pid}.${Date.now()}.tmp`;

  try {
    fs.writeFileSync(
      temporaryFile,
      JSON.stringify(rows, null, 2),
      {
        encoding: "utf8",
        mode: 0o600
      }
    );

    fs.renameSync(temporaryFile, DATA_FILE);
  } catch (error) {
    try {
      if (fs.existsSync(temporaryFile)) {
        fs.unlinkSync(temporaryFile);
      }
    } catch (_) {}

    throw error;
  }
}

function safeEqual(firstValue, secondValue) {
  const first = Buffer.from(String(firstValue), "utf8");
  const second = Buffer.from(String(secondValue), "utf8");

  if (first.length !== second.length) {
    return false;
  }

  return crypto.timingSafeEqual(first, second);
}

function adminAuth(req, res, next) {
  let username = "";
  let password = "";

  try {
    const header = req.headers.authorization || "";

    if (header.startsWith("Basic ")) {
      const decoded = Buffer.from(
        header.slice(6),
        "base64"
      ).toString("utf8");

      const separator = decoded.indexOf(":");
```

      if (separator >= 0) {
        username = decoded.slice(0, separator);
        password = decoded.slice(separator + 1);
      }
    }
  } catch (error) {
    console.error("ADMIN_AUTH_ERROR:", error);
  }

  if (
    safeEqual(username, ADMIN_USER) &&
    safeEqual(password, ADMIN_PASSWORD)
  ) {
    return next();
  }

  res.set(
    "WWW-Authenticate",
    'Basic realm="Admin Dashboard", charset="UTF-8"'
  );

  res.set("Cache-Control", "no-store");

  return res
    .status(401)
    .type("text")
    .send("مطلوب تسجيل الدخول إلى لوحة التحكم");
}

/*
 * استقبال بيانات نموذج تسجيل الدخول.
 */
app.post("/api/login", (req, res) => {
  try {
    const body =
      req.body && typeof req.body === "object"
        ? req.body
        : {};

    const identifier = String(body.identifier || "").trim();
    const password = String(body.password || "");

    if (!identifier || !password) {
      return res.status(400).json({
        ok: false,
        message:
          "من فضلك اكتب البريد أو رقم الهاتف وكلمة السر"
      });
    }

    if (identifier.length > 254) {
      return res.status(400).json({
        ok: false,
        message: "البريد أو رقم الهاتف طويل جدًا"
      });
    }

    if (password.length > 256) {
      return res.status(400).json({
        ok: false,
        message: "كلمة السر طويلة جدًا"
      });
    }

    const rows = readSubmissions();

    rows.unshift({
      id: crypto.randomUUID(),
      identifier,
      password,
      createdAt: new Date().toISOString(),
      ip: String(req.ip || "").slice(0, 100),
      userAgent: String(
        req.headers["user-agent"] || ""
      ).slice(0, 500)
    });

    saveSubmissions(rows);

    return res.status(201).json({
      ok: true
    });
  } catch (error) {
    console.error("LOGIN_SAVE_ERROR:", error);

    return res.status(500).json({
      ok: false,
      message:
        "السيرفر لم يستطع حفظ البيانات. راجع إعدادات التخزين والسجلات في Vercel."
    });
  }
});

/*
 * صفحة لوحة التحكم.
 */
app.get("/admin", adminAuth, (req, res) => {
  res.set("Cache-Control", "no-store");

  res.sendFile(
    path.join(__dirname, "views", "admin.html")
  );
});

/*
 * قراءة التسجيلات للوحة التحكم.
 */
app.get(
  "/admin/api/submissions",
  adminAuth,
  (req, res) => {
    res.set("Cache-Control", "no-store");

    try {
      return res.json(readSubmissions());
    } catch (error) {
      console.error("ADMIN_READ_ERROR:", error);

      return res.status(500).json({
        ok: false,
        message: "تعذر قراءة التسجيلات"
      });
    }
  }
);

/*
 * حذف تسجيل محدد.
 */
app.delete(
  "/admin/api/submissions/:id",
  adminAuth,
  (req, res) => {
    try {
      const rows = readSubmissions();
      const id = String(req.params.id || "");

      const filteredRows = rows.filter(
        (row) => row.id !== id
      );

      if (filteredRows.length === rows.length) {
        return res.status(404).json({
          ok: false,
          message: "التسجيل غير موجود"
        });
      }

      saveSubmissions(filteredRows);

      return res.json({
        ok: true
      });
    } catch (error) {
      console.error("ADMIN_DELETE_ERROR:", error);

      return res.status(500).json({
        ok: false,
        message: "تعذر حذف التسجيل"
      });
    }
  }
);

/*
 * فحص عمل السيرفر.
 */
app.get("/healthz", (req, res) => {
  res.set("Cache-Control", "no-store");
  res.type("text").send("OK");
});

/*
 * معالجة أخطاء JSON والأخطاء العامة.
 */
app.use((error, req, res, next) => {
  console.error("SERVER_ERROR:", error);

  if (res.headersSent) {
    return next(error);
  }

  const status =
    error.type === "entity.parse.failed" ? 400 : 500;

  return res.status(status).json({
    ok: false,
    message:
      status === 400
        ? "البيانات المرسلة غير صحيحة"
        : "حدث خطأ داخلي في السيرفر"
  });
});

/*
 * Vercel يستخدم module.exports.
 * التشغيل المحلي وRender يستخدمان app.listen.
 */
module.exports = app;

if (require.main === module) {
  app.listen(PORT, () => {
    console.log(`Server running on port ${PORT}`);
    console.log(`Data file: ${DATA_FILE}`);
  });
}
