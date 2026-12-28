# Attendance In Offline Zone

[![CI](https://github.com/vaidippatel64-rgb/Attendance-In-Offline-Zone/actions/workflows/ci.yml/badge.svg)](https://github.com/vaidippatel64-rgb/Attendance-In-Offline-Zone/actions/workflows/ci.yml)
![Node.js >=20](https://img.shields.io/badge/node-%3E%3D20-339933?logo=node.js&logoColor=white)
[![License: ISC](https://img.shields.io/badge/license-ISC-blue.svg)](LICENSE)

Zero-internet local Wi-Fi classroom attendance portal with handwritten touch signatures, 3-digit blackboard code anti-proxy verification, browser-based customization, and instant Signed PDF & Excel CSV exports.

Built for offline classrooms, basements, labs, and exam halls where mobile data is unavailable. Only **one host device** (laptop, PC, Docker container, or Android phone running Termux) runs the server; students simply join the local Wi-Fi or hotspot and scan the QR code in any browser—no app install and no internet required.

## Demo Screenshots

> Captured using purely synthetic demo data (`Greenfield Institute of Technology`, fictional roster & signatures).

| Student Portal (`/`) | Teacher / CR Control Panel (`/teacher`) |
| --- | --- |
| ![Student Portal showing selected student, 3-digit blackboard code, and drawn signature](docs/screenshots/student-portal.png) | ![Teacher Dashboard showing active session, blackboard code, LAN QR code, progress bar, and marked students table](docs/screenshots/teacher-dashboard.png) |

## Architecture & Anti-Proxy Flow

```mermaid
flowchart TD
    subgraph Host["Host Device (No Internet Needed)"]
        Server["Express 5 LAN Server (0.0.0.0:4040)"]
        Store["AttendanceStore (Atomic JSON Queue)"]
        PDF["PDFKit / CSV Exporter"]
    end

    Teacher["Teacher / CR Browser (/teacher)"]
    Student["Student Browser (/) via QR / LAN IP"]

    Teacher -->|"POST /api/teacher/login (scrypt PIN + 5-fail/60s lockout)"| Server
    Teacher -->|"Start session, rotate 3-digit code, manage roster & branding"| Server
    Server -->|"Auto-filtered LAN URL + QR Code (skips cellular/VPN)"| Teacher

    Student -->|"GET /api/info & GET /api/roster"| Server
    Student -->|"POST /api/attendance/submit"| Gate1

    subgraph AntiProxy["5-Stage Anti-Proxy Validation"]
        Gate1["1. Active open session? (400 if closed)"]
        Gate2["2. Exact 3-digit Blackboard Code? (403 if wrong)"]
        Gate3["3. Student exists in roster? (404 if unknown)"]
        Gate4["4. Student & deviceId not already marked? (409 duplicate/proxy)"]
        Gate5["5. Valid PNG signature <= 350 KB? (400 if invalid)"]
        Gate1 --> Gate2 --> Gate3 --> Gate4 --> Gate5
    end

    Gate5 -->|"201 Created"| Store
    Server <--> Store
    Store --> PDF
    PDF -->|"Signed A4 PDF / UTF-8 BOM CSV"| Teacher
```

## Quick Start

### 1. Local (Laptop / PC)

Requires **Node.js `>= 20.0.0`**.

```bash
npm install
npm start
```

- **Student Portal:** `http://localhost:4040`
- **Teacher / CR Panel:** `http://localhost:4040/teacher` (default PIN on first run: `1234` — change it immediately in **Settings & PIN**)
- **LAN Access:** Students on the same Wi-Fi/hotspot open the LAN URL printed in the terminal or scan the enlarged QR code from `/teacher`.

#### Environment Variables

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `4040` | HTTP server port (`0.0.0.0` bind). |
| `DATA_DIR` | `./data` | Directory storing `roster.json`, `sessions.json`, and `settings.json`. |
| `TEACHER_PIN` | `1234` | Initial PIN hashed on first run when `settings.json` has no PIN hash yet. |

### 2. Docker

Runs as non-root user `node` on `node:22-alpine` with a persistent `/app/data` volume and built-in `/api/health` healthcheck.

```bash
docker build -t attendance-offline-zone .

docker run -d \
  --name attendance-portal \
  -p 4040:4040 \
  -e TEACHER_PIN=your-private-pin \
  -v attendance_data:/app/data \
  attendance-offline-zone
```

> **Note:** For students on the classroom Wi-Fi to reach the container, connect via the host machine's LAN IP (`http://<host-lan-ip>:4040`) or run with `--network host` on Linux so the QR generator advertises the host Wi-Fi interface directly.

### 3. Android Phone via Termux (Single Host — Zero Student App Install)

Only the **single host Android phone** installs Termux and Node.js. Classmates do **not** install anything—they connect to the mini router or hotspot and scan the QR link in their normal mobile browser.

1. While connected to the internet once, install **Termux** on the host phone and run:
   ```bash
   pkg update && pkg install nodejs
   ```
2. Connect the host phone and classmates to your offline mini router or hotspot (no internet required).
3. Copy this project folder onto the host phone, `cd` into it, and start the server:
   ```bash
   npm install
   npm start
   ```
4. Open the printed LAN URL with `/teacher` on the host phone to customize branding, manage the roster, start/close attendance, enlarge the QR code, and download the **Signed PDF** or **Excel CSV**.

## Customize for Any College or Classroom (No File Editing)

All runtime state is stored in `DATA_DIR` (`data/` by default, gitignored so rosters, sessions, and PIN hashes stay private). Safe placeholder defaults are created automatically on first startup.

Open `/teacher` → **Settings & PIN** to configure:

- **Portal Title** (browser tab title & PDF footer)
- **Institution / College Name** (student header & PDF title)
- **Department / Branch / Batch**
- **Default Building / Room Name**
- **Quick Subject Buttons** (comma-separated, up to 12)
- **Teacher / CR PIN** (4 to 12 characters)

Under **Class Roster**, paste comma-, tab-, or pipe-separated rows (optional header row auto-skipped):

```text
EnrollmentNumber, RollNumber, Student Name
CS2026001, 001, Aarav Sharma
CS2026002, 002, Diya Patel
```

## Attendance Sheet Columns

- **Header:** Subject Name, Date, Room / Faculty, Present / Total (`Full Register` or `Present Only`)
- **Table Columns:** Enrollment Number | Roll No. | Name | Sign

## API Reference

Protected Teacher/CR routes require authentication via the `x-teacher-pin` request header (or `?pin=<PIN>` query parameter for direct download links).

| Method | Endpoint | Auth | Description |
| --- | --- | --- | --- |
| `GET` | `/api/health` | Public | Health check returning `{ ok: true, uptimeSec }`. |
| `GET` | `/api/info` | Public | Public branding settings, total roster count, LAN URLs, QR data URL, and active session summary. |
| `GET` | `/api/roster` | Public | Current class roster list for student autocomplete. |
| `POST` | `/api/attendance/submit` | Public | Submit student attendance (`enrollmentNo`/`rollNo`, 3-digit `boardCode`, PNG `signatureDataUrl`, `deviceId`). |
| `POST` | `/api/teacher/login` | Public | Verify Teacher PIN with 5-attempt / 60s per-IP lockout. |
| `POST` | `/api/teacher/pin` | Teacher PIN | Rotate Teacher PIN (4–12 characters, re-hashed with `scrypt`). |
| `POST` | `/api/teacher/settings` | Teacher PIN | Update portal title, institution, department, building/room, and quick subjects. |
| `GET` | `/api/teacher/state` | Teacher PIN | Full dashboard payload: active session, history, roster, settings, LAN URLs, and QR data URL. |
| `GET` | `/api/teacher/session/:id` | Teacher PIN | Fetch a single session record including marked entries. |
| `POST` | `/api/teacher/session/start` | Teacher PIN | Start a new session (auto-closes any previously open session). |
| `POST` | `/api/teacher/session/code` | Teacher PIN | Rotate to a random easy 3-digit code or apply a custom 3-digit `customCode`. |
| `POST` | `/api/teacher/session/close` | Teacher PIN | Close an active attendance session. |
| `POST` | `/api/teacher/attendance/manual` | Teacher PIN | Manual/dead-phone attendance fallback (optional signature). |
| `DELETE` | `/api/teacher/attendance/:sessionId/:enrollmentNo` | Teacher PIN | Remove a marked entry from a session. |
| `POST` | `/api/teacher/roster/import` | Teacher PIN | Validate and replace the class roster from CSV/TSV/pipe text. |
| `GET` | `/api/teacher/export/pdf/:sessionId?mode=all\|present` | Teacher PIN | Stream A4 PDF register with embedded handwritten PNG signatures and page numbering. |
| `GET` | `/api/teacher/export/csv/:sessionId?mode=all\|present` | Teacher PIN | Download Excel-ready UTF-8 (with BOM) CSV export. |

## Security & Engineering Highlights

- **Salted `scrypt` PIN Hashing:** PINs are derived with per-hash random 16-byte salts via `crypto.scryptSync` and verified using `crypto.timingSafeEqual`. Legacy plaintext `teacherPin` entries in `settings.json` are automatically migrated to `teacherPinHash` and stripped on startup.
- **Brute-Force Lockout:** `POST /api/teacher/login` locks out an IP for 60 seconds (`429`) after 5 consecutive wrong attempts.
- **Multi-Layer Anti-Proxy Controls:** Requires an open session, exact 3-digit blackboard code, valid roster membership, unique student per session, unique client `deviceId` per session, and validated PNG signatures (`<= 350 KB`).
- **Hardened HTTP Headers:** Disables `X-Powered-By` and sets `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, and `Cross-Origin-Opener-Policy: same-origin`.
- **Safe Persistence & Graceful Shutdown:** Serializes writes through an atomic temp-file-and-rename queue (`_writeChain`) with `flush()` awaited on `SIGINT` and `SIGTERM`.
- **Smart LAN Interface Filtering:** Scores Wi-Fi/Ethernet interfaces above virtual adapters and excludes cellular (`rmnet`, `ccmni`, `pdp`, `wwan`) and VPN (`tun`, `tap`) interfaces when generating student QR codes.
- **Zero-CDN Offline Stack:** No external fonts, scripts, or API calls are needed at runtime.
- **Testable Factory Design:** `createApp({ store, dataDir, port })` enables clean isolated tests without touching live data.
- **Container Hardening:** `node:22-alpine` image runs as non-root `node` with a dedicated `/app/data` volume and `/api/health` Docker healthcheck.

## Testing

All tests use Node's built-in `node:test` runner with zero extra dev dependencies. Every test creates an isolated temporary directory in `os.tmpdir()` and cleans it up automatically—never reading or modifying `data/`.

```bash
npm test
```

Syntax check (matches GitHub Actions CI across Node 20 and Node 22):

```bash
node --check server.js
node --check src/store.js
node --check src/pdf.js
node --check public/student.js
node --check public/teacher.js
node --check public/signature.js
```

## Author

**Vaidip Patel**  
First-Year Electrical Engineering Student, LD College of Engineering

- **GitHub:** [@vaidippatel64-rgb](https://github.com/vaidippatel64-rgb)
- **Email:** `355692067+vaidippatel64-rgb@users.noreply.github.com`

## License

[ISC](LICENSE) © 2026 `vaidippatel64-rgb`
