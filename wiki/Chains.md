# Chains

**Top menu → Network → Chains** (`/chains`). One page for the slots of your site network: which domain of each slot is carrying the traffic right now, when it switched to the next one, and which domains were left with nothing.

![Chains, hourly view by site](https://raw.githubusercontent.com/fenjo26/OpenGSC/main/screenshot/chains-hourly-by-site.png)

## What a chain is

A **chain** is a group of domains that replace each other in one slot of the network. A domain gets blocked or drops out of the index, the next one takes its place, and the slot carries on. Some networks switch once a quarter; some switch every day.

- A chain is a **list of domains** (`shop-eu1.com`, `shop-eu2.com`, …), not a list of OpenGSC sites. A domain that lives for a day and never gets a Search Console property can still belong to a chain.
- A domain is in **at most one chain**.
- Order does not matter. The chart shows which domain was live when.

Chains are not the same thing as the **Domain chain** view on a site page. That older view links moves by hand, one at a time (A → B on a date, with a reason), and measures how fast the new domain recovered. Those moves are still there as history, and they can become chains in one click (see [From linked moves](#from-linked-moves)).

## Two sources

| | **Rybbit · hourly** | **Search Console · daily** |
|---|---|---|
| Needs | Your own [Rybbit](https://rybbit.io) instance | Nothing extra |
| Granularity | Hours | Days |
| Freshness | The last finished hour | Two days behind (Search Console's final data) |
| Periods | 24 h, 48 h, 7 days | 7 days, 28 days |
| Domains | Every domain Rybbit sees, with or without a GSC property | Domains that have an OpenGSC site |
| Switch detection | Yes, hourly | No (daily-clicks suggestions only) |

With Rybbit connected the page opens on the hourly view. Both views show the same chains, and the selected chain stays selected when you switch between them (`?chain=` in the URL).

## Connecting Rybbit

**Settings → Integrations → Rybbit.** You need the **Manage secrets** permission.

1. **Address:** only the instance address, without a path, e.g. `https://analytics.example.com`. A private address works too: Rybbit is your own infrastructure and often runs on the same server.
2. **API key:** created in Rybbit, with read access to **analytics** and the **organisation**.
3. Press **Test**. You should see `Connected: N organisation(s), M site(s)`. Then press **Save**.

![Rybbit settings card](https://raw.githubusercontent.com/fenjo26/OpenGSC/main/screenshot/settings-rybbit.png)

The key is stored on the server and is only ever shown as a short preview. Leave the key field empty to keep the saved key when you change only the address. **Disconnect** removes both. Recorded switches stay.

**Rybbit Cloud:** API keys need the Standard or Pro plan, and requests count against the plan's daily limit. The switch detector makes **one request per domain per hour**. Self-hosted Rybbit has no limits.

### One tracker on many domains

You don't need a Rybbit site per domain. If one tracking script runs on all your domains, Rybbit records each page's `hostname`, and OpenGSC reads the domains from there:

- a Rybbit site that saw **one** hostname (or none) is one domain;
- a Rybbit site that saw **several** is split into one domain per hostname, with `www.` folded into the bare domain.

Domains are re-read every 10 minutes from the last 10 days of data. A new domain appears as soon as it gets its first visits.

## The hourly view

![Hourly view by chain, one stacked bar per hour](https://raw.githubusercontent.com/fenjo26/OpenGSC/main/screenshot/chains-hourly-by-chain.png)

| Control | What it does |
|---|---|
| **24 h / 48 h / 7 days** | The window. Only finished hours, shown in your browser's time zone |
| **Traffic source** | All sources, **AI assistants and search engines**, search engines only, or AI assistants only (Rybbit's `channel`: *Organic Search*, *AI*) |
| **Chain** | All chains and sites, one chain, or **Sites without a chain** |
| **Chart** | **By chain** (one colour per chain, grey for sites without a chain) or **By site** (one colour per domain) |
| **Users / Sessions / Pageviews** | The metric on the chart |
| **Show in chart: 12 / 30 / all** | With many domains, the rest are summed as **Other** |

**What the cards show:**

- **Users, Sessions, Pageviews**: totals for the window. Users are summed **per hour** (unique users in each hour, added up), not unique over the whole window. The card says so.
- **Switches in 30 days**, with the last 24 hours underneath.
- **Left without traffic, 24 h**: drops nobody picked up.

**The table below the chart** lists **every** domain in scope, including those the chart groups as *Other*, with its chain and totals. For a domain with no chain, an **Add to chain…** menu puts it into one. A domain that has an OpenGSC site links to its site page.

Chain members that Rybbit has not seen in the last 10 days are named under the table, so a typo in a domain is easy to spot.

![One chain: the stack shows which domain carried the slot hour by hour](https://raw.githubusercontent.com/fenjo26/OpenGSC/main/screenshot/chains-hourly-one-chain.png)

## Switch detection

Once Rybbit is connected, an hourly job reads every domain's traffic and looks for two kinds of events.

| Event | Meaning |
|---|---|
| **Switch** | A domain lost its traffic, and another domain picked it up |
| **No traffic** (drop) | A domain lost its traffic, and nobody picked it up. Usually a block or a dead server |

**How a loss is recognised.** The detector does not compare raw users. It compares each domain's **share** of the whole network's traffic. At night every domain falls together and their shares stay put. When a domain is blocked, only its share collapses. A **drop** is three hours in a row at a quarter or less of the domain's previous share, where before it had at least 5 users an hour.

**How a pickup is recognised.** Another domain's share **and** its users both grow at least three times. A morning grows users but not shares. A big neighbour dying grows everyone's share but not their users. Only a real pickup grows both.

**Pairing.** A pickup counts if it starts no more than 6 hours before the loss began and no later than a day after it. Each pickup explains one loss: the closest one in time. The candidates are ranked:

1. a domain of the **same chain**;
2. a domain with **no chain**;
3. if the lost domain has no chain, a domain of any chain.

A domain of a *different* chain is never the pickup for a chain's domain: that's somebody else's slot.

**Timing.** An event is stamped with the hour it was **confirmed**, which is the third bad hour in a row. The new domain's level is its average over its first hours. A drop that is picked up later (within the day) turns into a switch; one loss is always one event.

**First run.** The first run looks **30 days back**, so *Switches in 30 days* means something from day one. Those historical events are recorded but never sent as notifications.

### The event list

![The hourly view in the light theme, with the event list at the bottom](https://raw.githubusercontent.com/fenjo26/OpenGSC/main/screenshot/chains-hourly-light.png)

Each row shows when the event was confirmed, the domains, what the old domain had before (`was 84/h`) and over the confirming hours (`now 0/h`), and the new domain's level. The action button depends on the event:

| Event | Button |
|---|---|
| Switch inside a chain, new domain added automatically | **Remove from chain**: undo the auto-add |
| Switch from a chain's domain to a domain with no chain (auto-add off) | **Add to "chain"** |
| Switch between two domains with no chain | **Make a chain** of the two |

## Managing chains

**Manage chains** at the bottom of the page, in either view.

![Manage chains](https://raw.githubusercontent.com/fenjo26/OpenGSC/main/screenshot/chains-manage.png)

- **Create**: a name, and optionally the first domains, comma separated.
- **Rename**: edit the name and click away.
- **Add a domain**: type it or pick it from the domains Rybbit sees that are not in a chain yet. Full URLs, `www.` and `sc-domain:` are reduced to the bare domain.
- **Remove a domain** (×), or **delete the chain** (🗑). Deleting removes only the grouping: the domains, their data and their recorded switches stay.
- **Auto-add** (on by default): when a domain of this chain loses its traffic and a domain with no chain picks it up, that domain **joins this chain by itself**. It's marked *auto* and the event offers an undo. Turn it off for chains you want to keep exactly as you built them.

### From linked moves

If you linked moves on site pages before (the **Domain chain** view), **Create chains from moves** turns each chain of moves into a chain with those domains. A chain whose domains are already in a chain is skipped.

## The Search Console view

![Search Console view](https://raw.githubusercontent.com/fenjo26/OpenGSC/main/screenshot/chains-search-console.png)

The same chains, from Search Console data:

- **Overview**: chains, sites in chains, live sites without a chain (hidden and archived ones are counted separately), switches recorded in the period, and clicks across all chains against the previous period.
- **Chain table**: **Sites** reads `0 / 3` when a chain has three domains and none of them has an OpenGSC site. Search Console knows nothing about those.
- **One chain**: clicks / impressions / CTR / position with Δ% against the previous window, a stacked daily chart, a table of every site, and the moves linked by hand with their recovery (the old domain's baseline, days until the new one reached 50 % / 80 % of it, where it is now).
- **Looks like a move**: a guess from the shape of daily clicks. One site lost most of its traffic and another picked it up in the same fortnight. Confirm it with **Add to chain** or **Make a chain**.

Windows are whole days ending two days back, where Search Console's numbers are final. Only web-search totals are counted: Discover, page rows and query rows are excluded. A dash means "no data", not zero.

## Notifications

**Settings → Notifications → Chains: switches and domains left without traffic.** Off by default.

When it's on, every switch and drop is sent to your channels (Telegram, Slack, …) within about an hour of being confirmed. The message names the domains, the numbers and the chain, and says if the new domain was added to the chain automatically. A network that switches daily will get several messages a day.

The detector runs and the page counts events whether or not this is on. See [Notifications](Notifications).

## On a phone

The page works from 360 px wide. Cards wrap, tables scroll sideways, and the chart takes the full width.

![Chains on a phone](https://raw.githubusercontent.com/fenjo26/OpenGSC/main/screenshot/chains-mobile.png)

## MCP tools

| Tool | Cost | Returns |
|---|---|---|
| `list_chains` | local | Every chain from Search Console data, sites without a chain, suggestions |
| `get_chain` | local | One chain (by id, name or any member domain, or `unchained`) with per-site metrics, the daily series and linked moves |
| `get_chain_traffic` | net | The hourly view: 24 h / 48 h / 7 d, by chain or by domain, optional search + AI filter, switch counters. Calls your Rybbit |
| `list_chain_switches` | local | Switches and drops over 30 days |

They return the same numbers as the page, through the same code. See [MCP Server](MCP-Server).

## FAQ

**The page has no Rybbit / Search Console switch.**
Rybbit isn't connected, so only the Search Console view exists. Connect it under Settings → Integrations.

**A yellow banner asks for a database update.**
The chain tables come with a database update. `update.sh` and the in-app **Update** run it. On a manual install, run `npx prisma db push`.

**A domain I added shows no traffic.**
Check the note under the table: *Not seen in Rybbit in the last 10 days*. The domain is written differently from what Rybbit records, or the tracker isn't on it.

**The detector called a quiet night a drop.**
It shouldn't: shares don't move at night. If it does, the network is probably very small (a few users an hour). The detector ignores hours when the whole network had almost no traffic, and domains below 5 users an hour.

**A switch went to the wrong chain.**
Use **Remove from chain** on the event. To stop this for a chain, turn its **Auto-add** off.

**Can switches be linked as moves automatically?**
No. Moves on the site page are a hand-kept history with dates and reasons. Chains are what the detector maintains.
