NAIVORA full-screen Settings and answer-format update

The update keeps the approved chat layout. It adds the full-screen Settings area opened by the gear on the always-visible slim sidebar, and improves assistant paragraph formatting with natural breaks and comfortable line lengths.

Substantive explanations now include one or two brief, relevant, age-appropriate jokes when suitable; serious, sensitive, urgent, formal, and direct answers skip forced humor. The subscription panel is a compact centered card with a 78vh maximum height.

Visual descriptions use larger, bolder photo captions. Each photo's blue License button and creator/source/reuse panel remain visible without needing to open them.

The attachment menu's Create video action now uses NAIVORA's existing video provider endpoint to create a five-second educational explainer from a topic. It asks before sending the request and warns that the configured provider may use paid account credits. The video service must already be configured by the server account owner. It does not search YouTube or download/re-upload YouTube videos.

Image creation now allows eleven minutes for slow provider fallback, which can take several minutes when a provider retry and queue are involved. The image screen tells the user it may take several minutes. Generation still depends on the existing image provider being configured and having available quota.

Image prompts typed in the normal chat message bar now call the same authenticated image-generation endpoint and display the generated result in the chat. The in-session preview is temporary; the app does not save generated image data into chat history or the database.

Generated image cards now align to the left edge of the chat and grow on larger screens. Photo captions use direct, helpful wording; buying-related captions remind users to compare current prices and sellers. Automatically added photos are suppressed for academic-help requests, such as homework, assignments, exams, and school-topic questions.

Image, Video, and Song studios open full-screen. The image studio adapts its preview and controls to fit the viewport. Video Studio has controls for topic, length, shape, and resolution. Song Studio drafts original lyrics through the existing chat service; audio/music generation is not configured on this server.

Future Builder creates an AI-assisted four-week learning/project plan and can save it locally on the device. Innovation Hub lists teams from the live Teams API, with search, category filters, links to each team, and a shortcut to start a project. Teams links can open the create form or highlight a selected team.

Future Builder, Teams, Innovation Hub, and the Image Studio use the available screen width and height for their main content. The main NAIVORA workspace and Settings also fill the app viewport while keeping the slim sidebar available. Voice input uses the app's dictation provider when available and falls back to browser speech recognition in supported Chrome and Edge versions. Microphone use can require browser permission. Image responses show three follow-up question buttons below the photos; selecting one sends that question in the current chat.

Settings include account/profile, parental controls and wellbeing reminders, billing, local usage, general preferences, appearance, browser notifications, voice, response language and length, configuration health, personalization, keyboard shortcuts, password, Git repository shortcut, private environment status, and code preview defaults.

Install from PowerShell:
node "C:\Users\dell\Documents\Codex\2026-12-02\naivora-mentapost-project-continuation-i-have\outputs\naivora-settings-update\install-settings.js"

The installer checks all source files and target folders, makes timestamped backups for existing files, then updates NAIVORA server.js and these public pages: index.html, image-creator.html, future-builder.html, teams.html, innovation-hub.html, and admin.html. It also installs grant-naivora-admin.js. The installer does not edit .env, databases, uploads, or existing backups. On the first start, the server creates a timestamped database backup before adding the admin flag; each later grant or revoke also creates a database backup first. Restart NAIVORA after installation, then refresh http://localhost:3000.

Admin access starts off for every account. A supervising adult account owner should start NAIVORA once so the server can add the admin flag to the existing database. From the NAIVORA project folder, the adult can run `node grant-naivora-admin.js grant`, enter their existing password-based account email, and confirm. To remove access, run `node grant-naivora-admin.js revoke`. The dashboard is at `http://localhost:3000/admin.html` on the laptop. It requires sign-in and asks for the account password again; the admin API checks the role on every request, limits attempts, does not cache results, and signs out after ten idle minutes. It refuses plain HTTP from other devices; remote use requires HTTPS configured by the adult account owner.

The admin overview shows aggregate counts only. It does not return users' emails, search text, conversation contents, payment details, or payout settings. The dashboard does not accept or change payment destinations. The adult account owner should manage payment provider settings directly with that provider.

Feature limits: parental controls are local reminders with safety locked on; there is no parent PIN or family dashboard. Billing opens the existing plans and checkout flow but cannot cancel a plan. Usage counts are from browser chat history, not provider billing. Git is a saved GitHub/GitLab link, not an authenticated Git integration. Environment values stay private and hidden.

This package does not add a hidden dashboard phrase or expose user emails, search history, subscriber records, or payout settings. It does not change subscription payment routing or payout account details. Those details require a properly secured dashboard and an adult account holder to manage with the payment provider.

No tests were run. This update has not been installed yet.

Assistant replies now omit Markdown horizontal rules and decorative divider lines while retaining paragraph breaks.
