NAIVORA + MentaPost update bundle

This bundle updates four files while preserving the existing approved page designs:
1. NAIVORA server.js
2. NAIVORA public/index.html (approved sidebar update with visible icons)
3. MentaPost server.js
4. MentaPost public/index.html

Confirmed fixes prepared:
- NAIVORA server: limits cross-origin browser requests to ALLOWED_ORIGINS; handles malformed auth bodies; returns a conflict for concurrent duplicate email registration; rate-limits image analysis and checks provider configuration before buffering uploaded files.
- NAIVORA page: includes the approved seven-icon sidebar update with visible icon strokes; clears an email session only after the server confirms the token is invalid, and leaves it intact for temporary server/network errors.
- MentaPost server: limits cross-origin requests to ALLOWED_ORIGINS; limits repeated failed logins to 10 per IP per 15 minutes; verifies JWT issuer and user claims; protects video-library imports behind a private MENTAPOST_IMPORT_TOKEN; loads discovered Shorts without writing visitor-discovered items to the database; handles concurrent likes/follows without duplicate-row errors or duplicate notifications.
- MentaPost page: adds account sign-in/register and logout actions inside the existing profile; prompts for sign-in when commenting, following, or opening messages; handles expired message/follow/comment sessions; replaces a stuck video-loading screen with an in-place retry state if discovery fails.
- Installer: creates timestamped backups of all four original files before copying. If an update copy fails, it restores the originals.

Apply once from PowerShell:
node "C:\Users\dell\Documents\Codex\2026-12-02\naivora-mentapost-project-continuation-i-have\outputs\auth-fixes\install-auth-fixes.js"

The installer expects the project at:
C:\Users\dell\Downloads\NAIVORA-MentaPost (6)\NAIVORA\naivora-backend

The bundle contains no .env values. It does not edit .env, databases, uploads, or existing backups. If you use a separate frontend origin, add its exact origin to ALLOWED_ORIGINS in your private environment configuration. To enable administrative library imports, configure your own MENTAPOST_IMPORT_TOKEN privately; never put it in browser code.

Known issues/features still requiring separate work:
- Google sign-in needs a Google OAuth client, and password reset needs a private email delivery service.
- The requested YouTube embeds for Shorts and full videos are not present in the current MentaPost source; the page uses direct video URLs and Wikimedia discovery.
- NAIVORA video and song creation controls currently say they are not connected.

No test suite was run. These are fixes for confirmed issues, not proof that every possible bug in either app has been fixed. The prepared files have not been copied into the original Downloads project folder in this session.
