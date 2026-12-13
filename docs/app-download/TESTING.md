# App download: how to test

Last updated: 2026-12-12. Covers the UI only (steps 1-4, the system, are not built yet; their tests are at the bottom, marked PENDING).
Mark each line with the date and result when you run it.

## Setup
- Run the web app: `npm run dev`, open it in a normal browser (NOT the Android/desktop app).
- Preview states without a backend: in the browser console run
  `localStorage.setItem('sweet-appdl-demo','ready')` (or `'loading'`), then reload. Remove with `localStorage.removeItem('sweet-appdl-demo')`.
  This only works in a dev build, never in a production build.
- Android-browser view on PC: Chrome DevTools > device toolbar > pick an Android phone (changes the user agent), then reload.
- iPhone view: same, pick an iPhone.

## A. Settings card ("Get the Android app", above Logout)
| # | Do | Expect |
|---|---|---|
| A1 | Desktop browser, no demo key, open Settings | Card shows "The Android app isn't published yet." and "Open this page on your Android phone" + **Copy page address** |
| A2 | Click **Copy page address** | Button turns to "Address copied" with a green tick for ~2 s; pasting gives the site address |
| A3 | Android user agent, no demo key | Greyed button "Not available yet" (cannot be clicked), text says not published |
| A4 | Android user agent, key = `loading` | "Checking for the latest version…", greyed "Checking…" button |
| A5 | Android user agent, key = `ready` | "Version 1.0 · 13.6 MB", active **Download app** button |
| A6 | Click **Download app** (demo) | Hint appears: open the file, allow installs from this browser. (Demo link is `#demo`, no real file) |
| A7 | iPhone user agent | "Sweet for iPhone isn't available yet", no download button |
| A8 | Desktop user agent, key = `ready` | Still NO download link (Android only), only "open on your Android phone" + copy button |
| A9 | Switch themes: light, dark, Sweet, a custom one | Card colours follow the theme, text stays readable |
| A10 | Open Settings on a narrow (phone-width) window | Card fits, nothing cut off |

## B. Chat-list banner
| # | Do | Expect |
|---|---|---|
| B1 | Android user agent, key = `ready`, open chat list | One-line "Get the Sweet app · 13.6 MB" + Download + ✕ above the search box |
| B2 | Same but no key (not published) | NO banner |
| B3 | Desktop user agent, key = `ready` | NO banner |
| B4 | iPhone user agent, key = `ready` | NO banner |
| B5 | Click ✕, reload | Banner stays gone. (Reset: `localStorage.removeItem('sweet-appdl-banner-dismissed')`) |
| B6 | Long name / small screen | Text is cut with "…", buttons stay visible |

## C. Hidden inside the apps
| # | Do | Expect |
|---|---|---|
| C1 | Installed Android app (Capacitor) | No card in Settings, no banner |
| C2 | Desktop app (Tauri, `npm run desktop:dev`) | No card, no banner |

## D. Performance levels (Settings > Performance: Full / Reduced / Minimal)
| # | Do | Expect |
|---|---|---|
| D1 | Full, key = `loading` | "Checking…" text pulses |
| D2 | Reduced, Minimal, key = `loading` | No pulse, no animation anywhere in the card or banner |
| D3 | Minimal on a low-end phone | Settings opens and scrolls normally, no freeze |

## E. Offline / errors
| # | Do | Expect |
|---|---|---|
| E1 | Go offline (DevTools), open Settings | Card still renders, no crash, no endless "Checking…" |

## PENDING (when the system is built, steps 1-4)
- P1 Bucket `app-downloads` is publicly readable but **nobody can upload or delete from the app** (try with the anon key: must fail).
- P2 Bucket contains ONLY `sweet-<version>.apk` and `latest.json`. Uploading any other file type is refused.
- P3 Publish script refuses: a debug APK, an APK containing `.env` / keystore / `keystore.properties` / service key, any non-APK.
- P4 The APK lists clean: no `.env`, no keystore, no service-role key (anon key is fine).
- P5 `latest.json` version, size and SHA-256 match the uploaded file exactly.
- P6 On a real Android phone: Download app > file downloads > installs > opens > login works.
- P7 `latest.json` missing / malformed / unreachable: card says "not available yet", no crash.
- P8 Publishing a new version: card and banner show the new version without rebuilding the website.
- P9 Real-shaped data: a 14+ MB file downloads fully (compare the checksum after download).

## Results log
- 2026-12-12 P1 (partly): with the public key, upload, delete and list in `app-downloads` are all refused; read of a missing file gives "Object not found" (bucket exists, public). Done by the assistant with curl. Still open: P2 wrong-type/oversize refusal (needs service key), P3-P9.
(nothing run yet)
