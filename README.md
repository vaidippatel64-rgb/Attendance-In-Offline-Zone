# Anexee Building Offline Attendance Portal (LDCE B.Tech Electrical)

Zero-internet local Wi-Fi attendance system with handwritten touch signatures, 4-digit blackboard code anti-proxy verification, and instant Signed PDF & Excel CSV exports.

## Quick Start (Test on Your Windows PC)

```bash
npm install
npm start
```

- Student Portal: `http://localhost:4040`
- Teacher / CR Panel: `http://localhost:4040/teacher` (Default PIN: `1234`)
- On the same Wi-Fi, phones can open the LAN IP printed in the terminal (or scan the QR code shown in `/teacher`).

## Running on Your Main Phone + Mini Router (Inside Bag in Anexee Building)

1. Connect **your main phone** (plus classmates) to your mini router's Wi-Fi (`Anexee-Attendance`, no internet needed).
2. On your Android phone, install **Termux** (once, outside Anexee Building where there is internet) and run:
   ```bash
   pkg update && pkg install nodejs
   ```
3. Copy this project folder to the phone, `cd` into it, and run:
   ```bash
   npm install
   node server.js
   ```
4. Keep the old phone inside your bag plugged into the power bank.
5. Open the printed LAN IP `/teacher` on **your main phone** to start/close attendance and download the **Signed PDF** or **CSV**.

## Attendance Sheet Columns

- Header: **Subject Name**, **Date**, **Room / Faculty**, **Present / Total**
- Table Columns: **Enrollment Number** | **Roll No.** | **Name** | **Sign**
