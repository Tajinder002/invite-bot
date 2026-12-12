# Invite Tracker + Verification Bot

Discord.js v14 bot with invite tracking, invitee lists, paginated leaderboards, configurable verification, an administrator control panel, and channel restrictions.

## Slash commands

### Member commands
- `/invite [user]` — show invite statistics for yourself or another member.
- `/i [user]` — short alias for `/invite`.
- `/invitelist user` — list members invited by a user.
- `/leaderboard invites` — show the invite leaderboard.

### Administrator commands
- `/panel` — open the interactive invite and verification settings panel. Server Administrator permission is required.
- `/addinvites user amount` — add credited invites. Server Administrator permission is required.
- `/clearinvites user` — clear a member's invite statistics and invited-player history. Server Administrator permission is required.
- `/setup invitecheck channel channel:#channel` — restrict member invite commands to one text channel. Server Administrator permission is required.

## Prefix commands

The default prefix is `-`. The prefix can be changed in `/panel`.

### Member commands
- `-i [@user]` — show invite statistics.
- `-invitelist [@user]` — list members invited by a user.
- `-leaderboard invites` — show the invite leaderboard.

### Invite-credit management
- `-addinvites @user [amount]` — add invite credits; amount defaults to 1.
- `-clearinvites @user` — clear a member's invite data.

Prefix invite-credit commands require the configured Invite Admin role (or the bot's configured staff permission logic). Slash `/addinvites` and `/clearinvites` require the Discord Administrator permission.

## Control panel

Run `/panel` as a server Administrator. The private panel lets you select and customize:
- Server prefix and embed color.
- Invite admin role for prefix invite-credit management.
- Invite statistics title and description.
- Invite list title and leaderboard title.
- Verification title, message, and button label.
- Join log title and message.
- Verification channel.
- Unverified, Member, Verified, and Bot roles.
- Join log channel.

Text settings open a modal. Role and channel settings use Discord's native selectors. Changes are saved automatically for that server. Selecting the verification channel also posts the verification panel there.

All configuration is managed through the Administrator-only `/panel`. Direct `/setting` slash commands are not available.

## Verification behavior

1. Configure the Unverified role for new human members.
2. Configure Member and/or Verified roles.
3. Optionally configure the Bot role and join log channel.
4. Select the verification channel from `/panel`.
5. New human members receive Unverified. Clicking Verify removes Unverified and adds the configured Member and Verified roles. New bots receive the configured Bot role.

## Invite command channel

Run `/setup invitecheck channel channel:#channel` to restrict member invite commands to one text channel. Staff can use invite commands in any channel.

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
