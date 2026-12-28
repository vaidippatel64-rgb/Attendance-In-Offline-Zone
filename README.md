# Attendance In Offline Zone

Zero-internet local Wi-Fi attendance portal with handwritten touch signatures, 3-digit blackboard code anti-proxy verification, browser-based customization, and instant Signed PDF & Excel CSV exports.

## Quick Start (Laptop / PC)

```bash
npm install
npm start
```

- Student Portal: `http://localhost:4040`
- Teacher / CR Panel: `http://localhost:4040/teacher` (Default PIN: `1234` — change it in **Settings & PIN**)
- On the same Wi-Fi, students can open the LAN IP printed in the terminal or scan the QR code shown in `/teacher`.

## Running on an Android Phone + Mini Router (No Internet Needed)

Only the **single host phone** (or laptop) needs Termux and Node.js. Classmates do **not** need to install anything—they simply connect to the Wi-Fi and open the QR link in their normal browser.

1. On the host Android phone, install **Termux** (once, while connected to the internet) and run:
   ```bash
   pkg update && pkg install nodejs
   ```
2. Connect the host phone and students to your mini router or hotspot (no internet required).
3. Copy this project folder to the host phone, `cd` into it, and run:
   ```bash
   npm install
   node server.js
   ```
4. Open the printed LAN IP `/teacher` on your phone to customize branding, manage the class roster, start/close attendance, and download the **Signed PDF** or **CSV**.

## Customize for Any College or Classroom (No File Editing)

All settings are saved automatically in `data/settings.json` (gitignored so personal rosters, sessions, and PINs stay private). On first launch, open `/teacher` → **Settings & PIN** to edit:

- **Portal Title** (browser tab title & PDF footer)
- **Institution / College Name** (student header & PDF title)
- **Department / Branch / Batch**
- **Default Building / Room Name**
- **Quick Subject Buttons** (comma-separated, up to 12)
- **Teacher / CR PIN**

Import your student list under the **Class Roster** tab (`EnrollmentNumber, RollNumber, Student Name`). If `data/` does not exist yet, safe placeholder defaults are generated automatically on startup.

## Attendance Sheet Columns

- Header: **Subject Name**, **Date**, **Room / Faculty**, **Present / Total**
- Table Columns: **Enrollment Number** | **Roll No.** | **Name** | **Sign**
