# PDF Annotator App (PostgreSQL)

## Setup Steps

### 1. Create PostgreSQL Database
Log into your PostgreSQL CLI or pgAdmin and run:
```sql
CREATE DATABASE pdf_annotator_db;
```

### 2. Configure .env
Update `backend/.env` with your PostgreSQL username, password, and (if using email) your Gmail address and App Password.

### 3. Run Backend
```bash
cd backend
npm install
npm start
```
(The app will automatically run the SQL script to create the `users` and `files` tables on startup.)

### 4. Run Frontend
```bash
cd frontend
npm install
npm run dev
```

## What's new in this version
- Redesigned dashboard (dark theme, Tailwind CSS) with a proper Login / Register / Dashboard page structure and React Router.
- Vector-based annotation layer (Fabric.js): pen, line, rectangle, text, select/move, per-object delete, zoom, and page thumbnails.
- Toast notifications for every action - upload, save, email, delete, and storage switch all show a confirmation or error message.
- Delete button on each file in "Your Library" with a confirmation dialog before permanently removing a file (from the database and from local/S3 storage).
