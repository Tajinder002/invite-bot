# Invite Tracker + Verification Bot

Discord.js v14 bot with invite tracking, invitee lists, paginated leaderboards, configurable verification, an administrator control panel, and channel restrictions.

## Member commands
- `/invite [user]` or `/i [user]` — show invite statistics.
- `-i [@user]` — prefix version of invite statistics.
- `/invitelist user` or `-invitelist @user` — list members invited by a user.
- `/leaderboard invites` or `-leaderboard invites` — show the invite leaderboard.

## Administrator commands
- `/panel` — open the interactive invite and verification settings panel.
- `/addinvites user amount` or `-addinvites @user amount` — add credited invites.
- `/clearinvites user` or `-clearinvites @user` — clear a member's invite statistics and invited-player history.
- `/setup invitecheck channel` — restrict member invite commands to a selected text channel.

Only members with the Discord **Administrator** permission can use `/panel`, `/setting`, `/setup`, `/addinvites`, and `/clearinvites`. Manage Server permission and the configured Invite Admin role do not grant access to these commands.

## Control panel
Run `/panel` as a server Administrator. The private panel lets you select and customize:
- Server prefix and embed color.
- Invite admin role setting.
- Invite statistics title and description.
- Invite list title and leaderboard title.
- Verification title, message, and button label.
- Join log title and message.
- Verification channel.
- Unverified, Member, Verified, and Bot roles.
- Join log channel.

Text settings open a modal. Role and channel settings use Discord's native selectors. Changes are saved automatically for that server. Selecting the verification channel also posts the verification panel there.

## Direct setting commands
The same configuration remains available through `/setting`:
- `/setting prefix value`
- `/setting embed-color hex`
- `/setting admin-role role`
- `/setting invite-title text`
- `/setting invite-description text`
- `/setting invitelist-title text`
- `/setting leaderboard-title text`
- `/setting verification-title text`
- `/setting verification-text text`
- `/setting verify-button text`
- `/setting join-log-title text`
- `/setting join-log-text text`
- `/setting verify-channel channel`
- `/setting unverified-role role`
- `/setting member-role role`
- `/setting verified-role role`
- `/setting bot-role role`
- `/setting log-channel channel`

All `/setting` commands are Administrator-only.

## Verification behavior
1. Configure the Unverified role for new human members.
2. Configure Member and/or Verified roles.
3. Optionally configure the Bot role and join log channel.
4. Select the verification channel from `/panel` or use `/setting verify-channel channel`.
5. New human members receive Unverified. Clicking Verify removes Unverified and adds the configured Member and Verified roles. New bots receive the configured Bot role.

## Invite command channel
Run `/setup invitecheck channel` to restrict member invite commands to one text channel. Administrators can use invite commands in any channel.

## Deployment
- Node.js 20 or newer.
- Set `DISCORD_TOKEN`.
- In Discord Developer Portal enable **Server Members Intent** and **Message Content Intent**.
- Invite with `bot` and `applications.commands` scopes.
- Grant the bot View Channels, Send Messages, Embed Links, Manage Roles, and permission to view server invites.
- Place the bot's highest role above the Unverified, Member, Verified, and Bot roles.
- Run `npm install` and `npm start`.

For Railway, set `DISCORD_TOKEN`, mount a persistent volume at `/app/data`, and set `DATA_DIR=/app/data`.

Data is stored per server in `data/invites.json`. Invite attribution depends on Discord invite-use counters and the bot's permission to view invites. If multiple invites are used in the same observation window, the bot does not guess the inviter. Fake accounts are defined as accounts younger than 7 days at join time.
