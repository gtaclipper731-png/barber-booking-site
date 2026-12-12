# Putting Toilet Barberz online for free (GitHub + Render + Supabase)

- **GitHub** holds the code.
- **Render** (free plan) runs the website at `https://toilet-barberz.onrender.com`.
- **Supabase** (free plan) keeps bookings, settings, logins and photos in a private storage
  bucket called `toilet-barberz`. The server creates the bucket by itself the first time it starts.

On the free plan the site sleeps after about 15 minutes with no visitors. The next visitor then
waits 30–60 seconds while it wakes up. Nothing is lost while it sleeps.

## 1. Put the code on GitHub
1. On github.com, click **+ → New repository**. Name it `toilet-barberz`, choose **Private**, and click **Create repository**.
2. Click **uploading an existing file**.
3. Open the `toilet-barberz-upload` folder on the Desktop, select **everything inside it**
   (including the `public` folder), and drag it onto the GitHub page.
4. Click **Commit changes**.

## 2. Create the site on Render
1. On render.com, click **New → Blueprint** and pick the `toilet-barberz` repository.
2. Render reads `render.yaml` and asks for three values:
   - `SUPABASE_URL`: the Project URL, e.g. `https://your-project-id.supabase.co`
   - `SUPABASE_SECRET_KEY`: from Supabase, **Project Settings → API Keys**, the **secret**
     (or `service_role`) key. Paste it yourself and never share it.
   - `SETUP_CODE`: a secret word you make up. You need it once, to create the admin password.
3. Click **Apply** / **Deploy**. After a few minutes the link appears at the top of the page.

If the name `toilet-barberz` is taken, Render adds a few letters to the link.

## 3. First login
1. Open `https://<your-link>/admin`, type the setup code, and choose the admin password.
2. Fill in the **Details**, **Pay** and **Hours** tabs: phone, PayID or bank details, and Stripe links.
3. On the barber's phone, open `/admin` and tap **Add to Home Screen** (iPhone) or **Install** (Android).

## Updating the site later
Upload the changed files to the GitHub repository again. Render redeploys automatically, and the
bookings and photos stay safe in Supabase.

## Optional: your own .com
Buy the name (about A$20 a year, for example from porkbun.com or Cloudflare). Then in Render, go to
**Settings → Custom Domains** and copy the DNS records it shows into the place you bought the name from.
