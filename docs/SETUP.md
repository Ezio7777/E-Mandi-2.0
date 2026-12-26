# Setup

Things only you can do: accounts, keys and settings. **Local development needs none of the accounts.** Collect the online values while the web app is being built.

## What to prepare, and when

| Step | Service | Needed from | Cost |
|---|---|---|---|
| 1 | Supabase | phase 1 | free |
| 2 | Google login | phase 3 | free |
| 3 | Domain and email sender | phase 3 | a domain costs money; the sender is free |
| 4 | Upstash Redis | phase 1 | free |
| 5 | Render | phase 1 | free |
| 6 | Vercel | phase 1 | free for non-commercial use |
| 7 | Razorpay test mode | phase 6 | free, no KYC |
| 8 | OpenAI | phase 7 | paid by use; set a limit |

## Where to put the values

Make private copies and fill them in. Git ignores all copies.

```bash
cp apps/backend/.env.local.example      apps/backend/.env.local     # local
cp apps/web/.env.local.example          apps/web/.env.local         # local
cp supabase/.env.example                supabase/.env               # local, optional
cp apps/backend/.env.production.example apps/backend/.env.render    # online, paste into Render
cp apps/web/.env.production.example     apps/web/.env.vercel        # online, paste into Vercel
```

Never send a key in chat, email or a commit.

## Do this first

1. **Clean up old keys.** Delete the AWS and Gemini keys. Make new OpenAI, Google and Razorpay keys, then delete the old ones. Details are in [AUDIT.md](AUDIT.md), section f.
2. **Decide if the GitHub repo should stay public.** To make it private: GitHub, repo Settings, General, Danger Zone, Change visibility.
3. **Install and open Docker Desktop.** Local development needs it.

## Local development

The commands arrive in phase 1. You will need Docker Desktop, Node 24, pnpm and `uv`. The database, login, photo storage and a test inbox then run on your computer:

| What | Address |
|---|---|
| Web | http://localhost:3000 |
| API and its docs | http://localhost:8000/docs |
| Database screen (Supabase Studio) | http://localhost:54323 |
| Test inbox for login codes | http://localhost:54324 |

## Online services

### 1. Supabase

1. Create a project. Region: Mumbai (`ap-south-1`). Save the database password.
2. **Settings, API Keys:** copy the project URL, the publishable key (`sb_publishable_...`) and the secret key (`sb_secret_...`).
3. **Settings, JWT Keys:** check that the current key type is ES256. If it is a legacy secret, move to the new signing keys.
4. **Connect, Session pooler:** copy the host. It ends in `pooler.supabase.com`, port 5432. Do not use the direct address, because Render cannot reach it.
5. Create the login that the API uses. Make a long random password with **letters and digits only**, then run this once in the SQL Editor:

   ```sql
   create role emandi_api login password 'YOUR_LONG_PASSWORD';
   ```

   Put this password, not the project's database password, into `DATABASE_URL`. Never write it in a migration: those files are public.
6. Do not create tables by hand. Migrations do that in phase 2.

### 2. Google login

1. In Google Cloud Console create a project and set up the OAuth consent screen (External). Add your email as a test user.
2. Create an OAuth client of type **Web application** with these redirect addresses:
   - `https://PROJECT_REF.supabase.co/auth/v1/callback`
   - `http://127.0.0.1:54321/auth/v1/callback`
3. In Supabase open **Authentication, Providers, Google** and paste the client id and secret. That covers the online site. For Google login on your own computer, also copy `supabase/.env.example` to `supabase/.env` and fill in the same two values. This is optional: email codes work locally without it.
4. In Supabase open **Authentication, URL Configuration**:
   - Site URL: your Vercel address
   - Redirect URLs: `https://YOUR-PROJECT.vercel.app/auth/callback` and `https://*-YOUR-TEAM.vercel.app/**` for preview links

### 3. Email sender for login codes

Supabase's own sender only reaches members of your Supabase team and allows 2 emails an hour. For real users:

1. Buy a domain, if you do not have one.
2. Create a Resend account (free: 100 emails a day) and verify the domain with the DNS records it shows.
3. In Supabase open **Authentication, SMTP Settings** and enter the Resend SMTP details and a sender such as `login@yourdomain`.
4. In **Email Templates**, change both "Magic link or OTP" and "Confirm sign up" so they show the code `{{ .Token }}` and no link.

No domain yet? Google login works without this step. Brevo can send without a domain as a stopgap.

### 4. Upstash Redis

Create a Redis database near Mumbai. Copy the address that starts with `rediss://` into `REDIS_URL`.

### 5. Render

Wait for phase 1, which adds the service files. Then:

1. New, Web Service, connect this repo, branch `dev`, root directory `apps/backend`, free plan, region Singapore.
2. Paste the values from `.env.render`.
3. Health check path: `/health/live`. Auto-deploy: after CI checks pass. Payments and AI stay `disabled` until phases 6 and 7.
4. Copy the `onrender.com` address into `PUBLIC_API_URL`, and into `NEXT_PUBLIC_API_URL` for the web app.

### 6. Vercel

1. Create a **new** project from this repo with root directory `apps/web`. Do not change the old project: it still serves the live site from `main`.
2. Set the production branch of the new project to `dev` while we test.
3. Paste the values from `.env.vercel`, for Production and Preview.
4. Go back to Render. Put the new Vercel address into `WEB_APP_URL` and `CORS_ORIGINS`. In `CORS_ORIGIN_REGEX` replace the project name and the team name. The team name is the last part of any preview address, before `.vercel.app`. Save and redeploy.
5. In the old project, turn off deployments for `dev` and `legacy`, or ignore them. They will fail once the old folders are removed.

Vercel's free plan does not allow commercial use. Before real business, move to a paid plan.

### 7. Razorpay, test mode only

1. Sign up and stay in **Test Mode**. No KYC is needed for that.
2. Create test keys. The id starts with `rzp_test_`. Copy id and secret.
3. Choose a long random webhook secret. Before phase 6 is deployed, set `PAYMENT_PROVIDER=razorpay`, both keys and `RAZORPAY_WEBHOOK_SECRET` in Render.
4. In Razorpay's payment capture settings choose automatic capture.
5. After the deploy, add a webhook with the same secret: `https://YOUR-SERVICE.onrender.com/v1/webhooks/razorpay`, events `payment.captured`, `payment.failed`, `refund.processed`, `refund.failed`.

### 8. OpenAI

1. Create a project named for this app and a key only for it.
2. Add a small amount of credit and a monthly limit.
3. In phase 7 set `AI_PROVIDER=openai` and the key in Render. Locally the app uses free sample answers unless you add a key.

## Later

- **Uptime monitor (end of phase 1):** let a free monitor open `https://YOUR-SERVICE.onrender.com/health/ready` every 10 minutes.
- **First admin (phase 3):** sign up on the site normally. Then run the `make_admin` script on your own computer. It loads `.env.render`, because Render's free plan has no shell. The exact command is added here in phase 3.
