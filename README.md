# AI Spend Dashboard

A password-protected dashboard showing daily Anthropic Console spend for every org, broken down by workspace, model and API key, plus the Claude Team plan seats and other vendors such as Vectorize.

| Source | How it gets in |
|---|---|
| Console orgs (Bernard Lim, OTM, Overmind) | Pulled automatically every 6 hours through the Anthropic Admin API |
| Claude Team plans (Robuso, Big Wave/Verified, Overmind v3) | Upload the spend CSV from each Team org's **Analytics** page (Owners only). Team plans have no API. |
| Vectorize and other vendors | Type them in from the card statement on the dashboard |

## 1. Create an Admin API key in each Console org

An org **admin** has to do this, once per org:

1. Sign in to the Claude Console for that org.
2. Go to **Settings → Admin keys** and create a key. It starts with `sk-ant-admin`.
3. Copy it straight into Netlify (step 3). Don't paste it into chat, email or the repo.

An admin key can read all of the org's usage and settings. Only Netlify should hold it.

## 2. Push to GitHub and connect Netlify

1. Create a **private** GitHub repo and push this folder to it.
2. In Netlify, go to **Add new site → Import from Git** and pick the repo. Leave the build settings as they are; `netlify.toml` handles them.

## 3. Set environment variables

In Netlify, open **Site configuration → Environment variables** and add:

| Variable | Example | Notes |
|---|---|---|
| `DASHBOARD_PASSWORD` | a long random password | Required. Share it with Bee. |
| `ORG_1_NAME` | `Bernard Lim Console` | |
| `ORG_1_KEY` | `sk-ant-admin01-...` | Mark it as secret |
| `ORG_2_NAME` / `ORG_2_KEY` | `OTM Console` | |
| `ORG_3_NAME` / `ORG_3_KEY` | `Overmind Console` | Add up to `ORG_20_*` |
| `USD_TO_CAD` | `1.38` | Optional. Shows CAD estimates. |
| `TAX_RATE` | `0.13` | Optional. Adds HST to the CAD estimates. |

Redeploy after you change any variable.

## 4. First load

The scheduled sync runs every 6 hours and pulls the last 62 days. To load data right away, open **Functions → scheduled-sync** in Netlify and run it if your plan shows a run button. Otherwise, sign in to the dashboard and press **Sync now**, which pulls the last 3 days.

## Getting spend per person

The cost report can only split spend by **workspace**. The dashboard estimates cost per API key from each key's share of tokens. For numbers you can trust per person or per agent:

- give every person or agent its own API key, with a clear name such as `otm-agent-justin`, or better, its own **workspace**;
- don't share keys.

Spend that comes from a shared key or a shared Team seat can't be traced back to one person.

## Files

- `netlify/functions/scheduled-sync.mjs` runs every 6 hours.
- `netlify/functions/api-sync.mjs` is the **Sync now** button.
- `netlify/functions/api-data.mjs` serves data to the dashboard (password required).
- `netlify/functions/api-manual.mjs` saves Team rosters, CSV uploads and other charges (password required).
- `lib/anthropic.mjs` calls the Admin API (`cost_report`, `usage_report/messages`, `api_keys`, `users`, `workspaces`).
- `public/` holds the dashboard (plain HTML/JS; Chart.js and PapaParse load from cdnjs).

Data is stored in Netlify Blobs; there's no database to set up. Team seat lists start with the Dec 8 seat review and can be edited on the dashboard.
