# Free Deployment Guide (Render + GitHub)

Lumen v2 can be hosted for free on **Render** directly from your synced GitHub repository—no credit card required for the free web service tier.

## Steps

1. **Sync your latest code to GitHub**
   Push/sync this workspace to your GitHub repo so `render.yaml` and the latest `server.ts` are included.

2. **Create a free Render account**
   Go to [https://render.com](https://render.com) and sign in with your GitHub account.

3. **Deploy using the Blueprint**
   - Click **New +** → **Blueprint** (or **Web Service** if you prefer manual setup).
   - Select your synced GitHub repository (`Jarvis`).
   - Render automatically detects `render.yaml` with the **Free** plan.
   - When prompted for **`GEMINI_API_KEY`**, paste your Gemini API key (free keys are available at [Google AI Studio](https://aistudio.google.com/apikey)).
   - Click **Apply / Deploy**.

4. **Install Lumen on your phone**
   - Once Render shows **Live**, open your new `https://<your-app>.onrender.com` URL in Chrome (or Safari on iPhone).
   - Tap **Install App** in the header (or **⋮ → Add to Home screen**) to install Lumen full-screen with its Arc Reactor icon.
   - Open **Watchers & Alerts** and tap **Enable Alerts** for phone notifications.

5. **Optional: Google Workspace sign-in on Render**
   If you connect Calendar/Gmail/Tasks/Drive on your new Render link, add your `your-app.onrender.com` domain under **Firebase Console → Authentication → Settings → Authorized domains** so Google sign-in popups work from the new URL.

> **Free-tier note:** Free Render services sleep after ~15 minutes with no visitors and wake up in about 30 seconds on the next visit.
