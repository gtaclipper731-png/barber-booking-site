# Barber Booking Site

A small, self-hosted booking website for a one-chair barber. Customers pick a service and a time;
the barber manages everything from a phone-friendly admin dashboard.

## Features
- **Booking page** – services with prices and durations, live available time slots, opening hours.
- **Admin dashboard** (`/admin`) – see and manage bookings, edit services, hours, business details
  and payment info. Installable on a phone as an app (PWA).
- **Alerts** – optional email (Brevo) and SMS (ClickSend) notifications for new bookings.
- **Secure login** – salted password hashes, hashed session tokens, one-time setup code.
- **Free hosting friendly** – runs on Render's free plan, with Supabase storage so data survives restarts.
- **No framework** – plain Node.js server and vanilla HTML/CSS/JS.

## Run it locally
```bash
npm install
node server.js
```
Then open http://localhost:3000 for the booking page and http://localhost:3000/admin for the dashboard.
(The first visit to `/admin` asks you to create the admin password.)

## Configuration (environment variables)
| Variable | Purpose |
|---|---|
| `SUPABASE_URL`, `SUPABASE_SECRET_KEY` | Store bookings and settings in Supabase instead of a local file |
| `SETUP_CODE` | Secret word required to create the first admin password on a public server |
| `BREVO_API_KEY`, `EMAIL_FROM` | Email alerts |
| `CLICKSEND_USERNAME`, `CLICKSEND_API_KEY` | SMS alerts |

Keys are only ever read from the environment – never commit them.

## Deploy
See [DEPLOY.md](DEPLOY.md) for a step-by-step guide to hosting it free on Render + Supabase.

## License
MIT
