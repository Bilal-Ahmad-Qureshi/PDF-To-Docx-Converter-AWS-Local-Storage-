const express = require("express");
const cors = require("cors");
const multer = require("multer");
const path = require("path");
const fs = require("fs");
const jwt = require("jsonwebtoken");
const bcrypt = require("bcryptjs");
const nodemailer = require("nodemailer");
const { PDFDocument } = require("pdf-lib");
const {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  DeleteObjectCommand,
} = require("@aws-sdk/client-s3");
require("dotenv").config();

const pool = require("./database");

const app = express();
app.use(cors());
app.use(express.json({ limit: "100mb" }));
app.use("/uploads", express.static(path.join(__dirname, "uploads")));

// Local uploads directory & subdirectories setup
const uploadDir = path.join(__dirname, "uploads");
const localInputsDir = path.join(uploadDir, "inputs");
const localOutputsDir = path.join(uploadDir, "outputs");

if (!fs.existsSync(uploadDir)) fs.mkdirSync(uploadDir, { recursive: true });
if (!fs.existsSync(localInputsDir))
  fs.mkdirSync(localInputsDir, { recursive: true });
if (!fs.existsSync(localOutputsDir))
  fs.mkdirSync(localOutputsDir, { recursive: true });

let currentStorageType = (process.env.STORAGE_TYPE || "s3").trim();
const awsRegion = (process.env.AWS_REGION || "eu-north-1").trim();
const awsBucketName = (process.env.AWS_BUCKET_NAME || "").trim();

// Multer in-memory storage (streams directly to S3 or writes locally)
const storage = multer.memoryStorage();
const upload = multer({ storage });

// AWS S3 Client v3
const s3Client = new S3Client({
  region: awsRegion,
  credentials: {
    accessKeyId: (process.env.AWS_ACCESS_KEY_ID || "").trim(),
    secretAccessKey: (process.env.AWS_SECRET_ACCESS_KEY || "").trim(),
  },
});

// Auth Middleware
const authenticateToken = (req, res, next) => {
  const authHeader = req.headers["authorization"];
  const token = authHeader && authHeader.split(" ")[1];
  if (!token) return res.status(401).json({ error: "Access token required" });

  jwt.verify(
    token,
    (process.env.JWT_SECRET || "supersecretjwtkey123").trim(),
    (err, user) => {
      if (err)
        return res.status(403).json({ error: "Invalid or expired token" });
      req.user = user;
      next();
    },
  );
};

// Helper: Convert stream to Buffer (for reading back from S3)
async function streamToBuffer(stream) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    stream.on("data", (chunk) => chunks.push(chunk));
    stream.on("error", reject);
    stream.on("end", () => resolve(Buffer.concat(chunks)));
  });
}

// Helper: Save File (Handles inputs/ and outputs/ for S3 vs Local)
async function saveFile(fileBuffer, fileName, storageType) {
  if (storageType === "s3") {
    if (!awsBucketName || !process.env.AWS_ACCESS_KEY_ID) {
      throw new Error("AWS Credentials not configured in .env.");
    }
    const command = new PutObjectCommand({
      Bucket: awsBucketName,
      Key: fileName,
      Body: fileBuffer,
      ContentType: "application/pdf",
    });

    await s3Client.send(command);
    return `https://${awsBucketName}.s3.${awsRegion}.amazonaws.com/${fileName}`;
  } else {
    const filePath = path.join(uploadDir, fileName);
    const dir = path.dirname(filePath);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(filePath, fileBuffer);
    return `http://localhost:${process.env.PORT || 5000}/uploads/${fileName}`;
  }
}

// Helper: Get File Buffer (whether in S3 or local)
async function getFileBuffer(fileName, storageType) {
  if (storageType === "s3") {
    const command = new GetObjectCommand({
      Bucket: awsBucketName,
      Key: fileName,
    });
    const s3Response = await s3Client.send(command);
    return await streamToBuffer(s3Response.Body);
  } else {
    const filePath = path.join(uploadDir, fileName);
    if (!fs.existsSync(filePath)) {
      throw new Error("Local file not found on path: " + filePath);
    }
    return fs.readFileSync(filePath);
  }
}

// Helper: Delete File from S3 or Local disk (Safe & Non-blocking)
async function deletePhysicalFile(fileName, storageType) {
  try {
    if (storageType === "s3") {
      if (awsBucketName && process.env.AWS_ACCESS_KEY_ID) {
        const command = new DeleteObjectCommand({
          Bucket: awsBucketName,
          Key: fileName,
        });
        await s3Client.send(command);
      }
    } else {
      const filePath = path.join(uploadDir, fileName);
      if (fs.existsSync(filePath)) {
        fs.unlinkSync(filePath);
      }
    }
  } catch (err) {
    console.warn(
      `[Safe Delete] Physical file already removed or missing: ${fileName}`,
    );
  }
}

// ------------------- API ROUTES ------------------- //

// 1. Storage Configuration Toggle
app.get("/api/config/storage", (req, res) =>
  res.json({ storageType: currentStorageType }),
);

app.post("/api/config/storage", (req, res) => {
  const { storageType } = req.body;
  if (["local", "s3"].includes(storageType)) {
    currentStorageType = storageType;
    return res.json({ success: true, storageType: currentStorageType });
  }
  res.status(400).json({ error: "Invalid storage type" });
});

// 2. Auth: Register
app.post("/api/auth/register", async (req, res) => {
  try {
    const { email, password } = req.body;
    if (!email || !password)
      return res.status(400).json({ message: "Email and password required" });

    const userCheck = await pool.query("SELECT * FROM users WHERE email = $1", [
      email,
    ]);
    if (userCheck.rows.length > 0) {
      return res.status(400).json({ message: "User already exists" });
    }

    const hashedPassword = await bcrypt.hash(password, 10);
    await pool.query("INSERT INTO users (email, password) VALUES ($1, $2)", [
      email,
      hashedPassword,
    ]);

    res.json({ message: "Registration successful! Please log in." });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// 3. Auth: Login
app.post("/api/auth/login", async (req, res) => {
  try {
    const { email, password } = req.body;
    const result = await pool.query("SELECT * FROM users WHERE email = $1", [
      email,
    ]);
    const user = result.rows[0];

    if (!user || !(await bcrypt.compare(password, user.password))) {
      return res.status(400).json({ message: "Invalid credentials" });
    }

    const token = jwt.sign(
      { id: user.id, email: user.email },
      (process.env.JWT_SECRET || "supersecretjwtkey123").trim(),
      { expiresIn: "24h" },
    );
    res.json({ token, email: user.email });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// 4. Fetch User Files
app.get("/api/files", authenticateToken, async (req, res) => {
  try {
    const result = await pool.query(
      'SELECT id, original_name AS "originalName", file_name AS "fileName", url, storage_type AS "storageType", created_at FROM files WHERE user_id = $1 ORDER BY created_at DESC',
      [req.user.id],
    );
    res.json(result.rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// 5. Delete File (Database + S3/Local clean up with Graceful Fallback)
app.delete("/api/files/:id", authenticateToken, async (req, res) => {
  try {
    const fileId = req.params.id;

    // Check if file belongs to logged in user
    const checkResult = await pool.query(
      "SELECT * FROM files WHERE id = $1 AND user_id = $2",
      [fileId, req.user.id],
    );

    if (checkResult.rows.length === 0) {
      return res
        .status(404)
        .json({ error: "File not found in database or unauthorized" });
    }

    const file = checkResult.rows[0];

    // Attempt physical cleanup (won't crash or block if already deleted from S3)
    await deletePhysicalFile(file.file_name, file.storage_type);

    // Always delete the database entry cleanly
    await pool.query("DELETE FROM files WHERE id = $1", [fileId]);

    res.json({
      success: true,
      message: `File "${file.original_name}" deleted successfully.`,
    });
  } catch (err) {
    console.error("Delete route error:", err);
    res
      .status(500)
      .json({ error: "Failed to delete document: " + err.message });
  }
});

// 6. Upload PDF (Stores directly inside inputs/ folder)
app.post(
  "/api/files/upload",
  authenticateToken,
  upload.single("pdf"),
  async (req, res) => {
    try {
      if (!req.file)
        return res.status(400).json({ error: "No PDF file uploaded" });

      const cleanBaseName = req.file.originalname.replace(/\s+/g, "_");
      const fileName = `inputs/${Date.now()}-${cleanBaseName}`;
      const fileUrl = await saveFile(
        req.file.buffer,
        fileName,
        currentStorageType,
      );

      const result = await pool.query(
        'INSERT INTO files (user_id, original_name, file_name, url, storage_type) VALUES ($1, $2, $3, $4, $5) RETURNING id, original_name AS "originalName", file_name AS "fileName", url, storage_type AS "storageType"',
        [
          req.user.id,
          req.file.originalname,
          fileName,
          fileUrl,
          currentStorageType,
        ],
      );

      res.json({ file: result.rows[0] });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  },
);

// 7. Save Multi-Page Annotated PDF (Stores directly inside outputs/ folder)
app.post("/api/files/save-annotated", authenticateToken, async (req, res) => {
  try {
    const { originalFileName, overlays } = req.body;

    const fileDbCheck = await pool.query(
      "SELECT storage_type FROM files WHERE file_name = $1 LIMIT 1",
      [originalFileName],
    );
    const sourceStorage =
      fileDbCheck.rows[0]?.storage_type || currentStorageType;

    // Fetch original base PDF bytes from inputs/
    const pdfBytes = await getFileBuffer(originalFileName, sourceStorage);
    const pdfDoc = await PDFDocument.load(pdfBytes);
    const pages = pdfDoc.getPages();

    for (const [pageIndexStr, overlayBase64] of Object.entries(overlays)) {
      const pageIndex = parseInt(pageIndexStr, 10);
      if (pageIndex < pages.length && overlayBase64) {
        const page = pages[pageIndex];
        const pngImageBytes = Buffer.from(
          overlayBase64.replace(/^data:image\/png;base64,/, ""),
          "base64",
        );
        const pngImage = await pdfDoc.embedPng(pngImageBytes);
        const { width, height } = page.getSize();

        page.drawImage(pngImage, {
          x: 0,
          y: 0,
          width,
          height,
        });
      }
    }

    const modifiedPdfBytes = await pdfDoc.save();

    // Strip inputs/ or outputs/ prefix to avoid nested directories
    const cleanOriginalName = path.basename(originalFileName);
    const newFileName = `outputs/edited-${Date.now()}-${cleanOriginalName}`;
    const fileUrl = await saveFile(
      Buffer.from(modifiedPdfBytes),
      newFileName,
      currentStorageType,
    );

    const originalTitle = `Annotated - ${cleanOriginalName}`;
    const result = await pool.query(
      'INSERT INTO files (user_id, original_name, file_name, url, storage_type) VALUES ($1, $2, $3, $4, $5) RETURNING id, original_name AS "originalName", file_name AS "fileName", url, storage_type AS "storageType"',
      [req.user.id, originalTitle, newFileName, fileUrl, currentStorageType],
    );

    res.json({ file: result.rows[0] });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// 8. Send Email Attachment (Reads from outputs/ or inputs/)
app.post("/api/files/send-email", authenticateToken, async (req, res) => {
  try {
    const { recipientEmail, fileName } = req.body;

    const fileDbCheck = await pool.query(
      "SELECT storage_type FROM files WHERE file_name = $1 LIMIT 1",
      [fileName],
    );
    const fileStorage = fileDbCheck.rows[0]?.storage_type || currentStorageType;

    const fileBuffer = await getFileBuffer(fileName, fileStorage);

    if (!process.env.EMAIL_USER || !process.env.EMAIL_PASS) {
      return res
        .status(400)
        .json({ error: "EMAIL_USER and EMAIL_PASS missing in .env" });
    }

    const transporter = nodemailer.createTransport({
      service: "gmail",
      auth: {
        user: (process.env.EMAIL_USER || "").trim(),
        pass: (process.env.EMAIL_PASS || "").trim(),
      },
    });

    const cleanAttachmentName = path.basename(fileName);

    await transporter.sendMail({
      from: process.env.EMAIL_USER,
      to: recipientEmail,
      subject: "Your Annotated PDF Document",
      text: "Find attached your requested PDF file with all saved edits.",
      attachments: [{ filename: cleanAttachmentName, content: fileBuffer }],
    });

    res.json({ message: "Email sent successfully with attachment!" });
  } catch (err) {
    res.status(500).json({ error: "Email failed: " + err.message });
  }
});

const PORT = process.env.PORT || 5000;
app.listen(PORT, () =>
  console.log(`🚀 S3-Integrated Backend Server running on port ${PORT}`),
);
