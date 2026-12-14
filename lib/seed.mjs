// Starting rosters from the Dec 8 seat review. Edit them in the dashboard.
export const SEED_MANUAL = {
  teams: {
    "Robuso Ventures": {
      roster: [
        "bee@robusoventures.com",
        "enald@robusoventures.com",
        "judy@robusoventures.com",
        "genelyn@robusoventures.com",
        "nathan@robusoventures.com",
      ],
      usageByMonth: {},
    },
    "Big Wave Media & Verified Digital": {
      roster: [
        "bee@robusoventures.com",
        "topa@bigwavemedia.io",
        "justin@bigwavemedia.io",
        "austin@verifieddigital.io",
        "daniel@bigwavemedia.io",
        "derek@bigwavemedia.io",
        "jericho@bigwavemedia.io",
        "marcus@verifieddigital.io",
        "matt@bigwavemedia.io",
        "finance@bigwavemedia.io",
        "rio@bigwavemedia.io",
        "rob@verifieddigital.io",
        "tiernan@bigwavemedia.io",
      ],
      usageByMonth: {},
    },
    "Overmind v3": { roster: [], usageByMonth: {} },
  },
  charges: [],
};

// Account directory. No passwords here: only where the password is kept.
export const SEED_ACCOUNTS = [
  { service: "Claude Team", name: "Big Wave Media", login: "bee@robusoventures.com", url: "https://claude.ai", role: "Primary owner", owner: "Bee", access: "Bee", passwordIn: "", notes: "13 seats. Analytics → Export for usage CSV." },
  { service: "Claude Team", name: "Robuso Ventures Inc.", login: "bee@robusoventures.com", url: "https://claude.ai", role: "", owner: "Bee", access: "", passwordIn: "", notes: "5 seats" },
  { service: "Claude Team", name: "Overmind v3", login: "bee@robusoventures.com", url: "https://claude.ai", role: "", owner: "Bee", access: "", passwordIn: "", notes: "Keep. Extra usage balance on account." },
  { service: "Claude Team", name: "Overmind v2", login: "bee@robusoventures.com", url: "https://claude.ai", role: "", owner: "Bee", access: "", passwordIn: "", notes: "Subscription ends Dec 26, then delete org." },
  { service: "Claude Team", name: "Verified Digital", login: "", url: "https://claude.ai", role: "", owner: "", access: "", passwordIn: "", notes: "Billed to A Backun's card, not ours. Not counted in the dashboard." },
  { service: "Claude Console", name: "Bernard Lim Console", login: "bee@robusoventures.com", url: "https://platform.claude.com", role: "Individual account", owner: "Bee", access: "", passwordIn: "", notes: "Keys: overmind v2 - 10/31, claude_code_key_bee_irro. Cost page → export." },
  { service: "Claude Console", name: "OTM Console", login: "otm@bigwavemedia.io", url: "https://platform.claude.com", role: "Individual account", owner: "", access: "", passwordIn: "", notes: "hermes agent. Auto-reload ON." },
  { service: "Claude Console", name: "Overmind Console", login: "overmind@robusoventures.com", url: "https://platform.claude.com", role: "Individual account", owner: "", access: "", passwordIn: "", notes: "No December usage. US$500 auto-reload still ON." },
  { service: "Claude Pro", name: "OTM Agent Pro", login: "otm@bigwavemedia.io", url: "https://claude.ai", role: "Personal plan", owner: "", access: "", passwordIn: "", notes: "CA$31.64/month" },
  { service: "Vectorize (Hindsight)", name: "Bernard's Organization", login: "", url: "https://ui.hindsight.vectorize.io", role: "", owner: "Bee", access: "", passwordIn: "", notes: "Auto-recharge US$50 below US$5, daily cap US$300. Billing → Invoices." },
  { service: "Netlify", name: "Burnrate dashboard", login: "", url: "https://app.netlify.com", role: "", owner: "Enald", access: "Enald", passwordIn: "", notes: "burnrate-cf4m. Env vars under Keys and secrets." },
];
SEED_MANUAL.accounts = SEED_ACCOUNTS.map((a, i) => ({ id: "seed-" + i, ...a }));
