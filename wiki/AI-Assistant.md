# AI Assistant

**The round button in the bottom-right corner of every page.** A chat that reads your OpenGSC data through the same tools as the [MCP server](MCP-Server) and answers in your language. It runs on the AI keys you already have in OpenGSC: nothing extra to connect. Anything that changes data or spends money waits for your click.

![The assistant answering a question about a site that lost its traffic](https://raw.githubusercontent.com/fenjo26/OpenGSC/main/screenshot/assistant-answer.png)

## What it is for

The [digest](Notifications) tells you what changed on a schedule, without you asking. The assistant is the other half: you ask, and it looks.

- "Why did gamma.io drop this month?" It compares periods, notices that a new domain picked the traffic up, and says so with the numbers.
- "Which pages on this site are worth rewriting?" It reads the decay, striking-distance and CTR data of the site you have open.
- "Which expired domains from today's list can I buy?" On **Drops** it uses the drops tools.

Every number in an answer comes from a tool call. The window lists each call as it runs (**Checking: compare periods**), and the raw results stay on the server.

## Opening it

![The greeting: portfolio numbers and suggestions, no model call](https://raw.githubusercontent.com/fenjo26/OpenGSC/main/screenshot/assistant-greeting.png)

Click the button, or focus it and press **Enter**. **Esc** closes the window.

The greeting is built from your own data **without calling the model**, so opening the window costs nothing: how many sites you have, clicks over the last 28 days against the 28 before, the site that is falling fastest and the one growing fastest.

Below it are **suggestions**. The first one follows the page you have open:

![On a site's page the first suggestion is about that site](https://raw.githubusercontent.com/fenjo26/OpenGSC/main/screenshot/assistant-site-page.png)

| Page | First suggestion |
|---|---|
| Site → Dashboard | What to fix on this site? |
| Site → Positions | Which keywords are close to the top? |
| Site → Optimize | Which pages are worth rewriting? |
| Site → Indexing | What is not indexed and why? |
| Site → Backlinks | How healthy is the link profile? |
| Potential / Cannibalization / Decay | Top 10 quickest wins / Where do pages compete? / What to update first? |
| Drops / Chains / Indexer | Which domains can I buy? / Who lost traffic in 24 hours? / Where is the queue stuck? |

The other suggestions are always there: **Portfolio report, 28 days**, **What needs attention?**, and **Why is *site* falling?** when a site is dropping.

On a site's page, "this site" and "here" mean that site. The assistant is told which site is open, looked up on the server among your own sites.

**From the digest:** the **Explain the latest digest** button on the Digest page opens the chat with that question already sent.

## Actions wait for your click

![A paid action waiting for confirmation](https://raw.githubusercontent.com/fenjo26/OpenGSC/main/screenshot/assistant-confirm-paid.png)

Tools fall into four kinds:

| Kind | Examples | What happens |
|---|---|---|
| **Read** | performance, compare periods, audits, backlinks, drops list | Runs at once |
| **Free action** | a drops check slice, "check now" on SERP Monitor, queueing donors | Runs at once, like the button that starts it |
| **Change** | update the site context, save an outreach prospect, delete a grid preset, import a domain list | Waits for **Run** |
| **Paid** | rewrite or generate pages, keyword research, index checks, plagiarism check | Waits for **Run**, marked **Paid** with what it spends |

The card says in plain words what will happen ("Rewrite 1 page(s) with the app's pipeline"). **Show arguments** shows exactly what will be sent. When several actions wait, each has a checkbox: untick the ones you don't want and run the rest. Deletions are red and marked **Cannot be undone**.

The rules behind this:

- **The model cannot approve its own action.** Paid tools need `confirm: true`. The model's own `confirm` is thrown away, and the app adds it only when you press **Run**.
- **What runs is what was shown.** Waiting actions are stored on the server and run from there. The browser can only say "run" or "cancel".
- **Pages can't give orders.** The assistant reads third-party pages: briefs, SERPs, mentions. Text in them that looks like an instruction is treated as data. Even if a page talks the model into trying something, a change still stops at the card.
- If you send a new message instead of clicking, the waiting actions are cancelled.

Paid jobs run in the background (a rewrite takes minutes). The assistant gives you the job id and can check on it later. After a change runs, the window says **Done. Refresh the page to see the change.**

## Moving and hiding the button

![The button, with the arrow that hides it](https://raw.githubusercontent.com/fenjo26/OpenGSC/main/screenshot/assistant-button.png)

- **Drag it** anywhere. When you let go it snaps to the nearer side, left or right, at the height you dropped it. The chat window opens above the button, or below it if you dragged the button up high.
- **Hide it:** hover and click the small arrow. The button slides behind the screen edge and leaves a 12 px tab. Hover the tab to slide it out, and click the arrow again to bring it back for good.
- Where it sits is remembered **in this browser**, not in your account. Your laptop and your phone can each keep their own place.
- By default it sits above the **Add note** button of a site's page, so it never covers it. **On a phone it starts hidden.**

![Hidden: a thin tab at the right edge](https://raw.githubusercontent.com/fenjo26/OpenGSC/main/screenshot/assistant-button-hidden.png)

To remove the button **for everyone**, the owner turns off **Settings → AI → AI assistant → Assistant on this instance**.

## Setting it up

![Settings → AI: the assistant card](https://raw.githubusercontent.com/fenjo26/OpenGSC/main/screenshot/assistant-settings.png)

Usually nothing. The assistant uses your AI keys like every other AI feature in OpenGSC, see [AI Providers and Models](AI-Providers-and-Models).

- **Which model:** **Settings → AI → per-task table → AI assistant (chat)**. With no override it uses your default provider and model. The card shows what it actually runs on.
- **The model must support tool calling** (also called function calling). A cheap, fast one is enough: the assistant decides which tool to call, it doesn't write articles. Current chat models from OpenAI, Anthropic and Google all do. For other providers and local models, check that the model lists tool support. If a model or endpoint can't, the chat says so: *pick a tool-capable model for the Assistant*.
- All 12 providers work, including a custom OpenAI-compatible endpoint and Ollama.
- **Database:** chats are stored in a new table. The **Update** button (`update.sh`) runs `npx prisma db push` for you. After a manual update run it yourself, see [Updating and Backups](Updating-and-Backups). Until then the window asks for it.

## Who can use it

The chat spends AI credits, so it needs the same permission as every **Generate** button: **Owner** and **Admin**, plus any member who was given *spend* on the Team page. Others don't see the button.

Tools run with **your** role, by the same rules as your MCP token. A tool your role can't use (say, raw SQL for an Admin) isn't offered to the model at all.

Chats are **personal**: each member sees only their own. History is under the clock icon in the window's header (the last 50 chats). **+** starts a new chat, and a chat can be deleted from the history list.

## What it costs

Each answer is a few model turns. A turn sends the conversation plus the descriptions of the tools in play. OpenGSC has 116 tools, and sending all of them in full on every turn would be about 30,000 tokens. Instead:

- tool descriptions are shortened to what's needed to call them;
- a turn carries a core set (about 15 portfolio-wide reads) plus the tools of the page you have open. Depending on the page that's about 3,000–7,500 tokens of tools per turn;
- when a request needs a tool from another page, the assistant finds and loads it (`search_tools`, `load_tools`);
- on Anthropic the tool list is cached between turns.

Every model call is in **Settings → Provider log** under the feature **assistant**, with tokens and, where the provider reports it, cost. One message is capped at 12 model turns. If a question needs more, the chat stops and says so, and you can send a message to continue. **Stop** ends a run after the current turn. Everything said so far is kept.

## The assistant and the MCP server

Both use the same 116 tools, with the same permission check. The difference is who's at the wheel:

| | AI Assistant | [MCP Server](MCP-Server) |
|---|---|---|
| Where | Inside OpenGSC, every page | Claude Code, Claude Desktop, Cursor, Codex… |
| Credential | Your session | An API token |
| Model | Your key from Settings → AI | The agent's own |
| Paid tools | Card with **Run** | `confirm: true`, set by the agent after asking you |
| Knows the open page | Yes | No |

## Troubleshooting

| Message | What to do |
|---|---|
| **No AI model to run on** | Add a key in Settings → AI, or pick a model for "AI assistant (chat)" |
| **The assistant needs a database update** | Run `npx prisma db push` on the server (the **Update** button does it) |
| *…does not seem to accept tool calling* | Pick another model for "AI assistant (chat)" |
| *rate limit; wait a moment and retry* | The key is busy with another job; press **Retry** in a minute |
| **Stopped: the answer took too many steps** | Narrow the question, or send "continue" |
| The button is gone | Look for a thin tab at a screen edge. If there's none, the owner may have turned the assistant off, or your role has no *spend* |
