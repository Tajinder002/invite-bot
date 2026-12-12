# Invite Tracker + Verification Bot

Discord.js v14 bot with invite tracking, invitee lists, paginated leaderboards, configurable verification, and channel restrictions.

## Prefix commands
- `-i` — your invite statistics.
- `-i @user` — a member's invite statistics.
- `-invitelist @user` — list every recorded player invited by that member.
- `-leaderboard invites` — paginated invite leaderboard.
- `-addinvites @user [amount]` — staff adds credited invites (default 1).
- `-clearinvites @user` — staff resets invite stats and invited-player list.

## Slash commands
- `/i [user]`
- `/invitelist user`
- `/leaderboard`
- `/addinvites user amount`
- `/clearinvites user`
- `/setting verify-channel channel`
- `/setting unverified-role role`
- `/setting member-role role`
- `/setting verified-role role`
- `/setting bot-role role`
- `/setting log-channel channel`
- `/setting verification-text text`
- `/setup invitecheck channel`

All configuration commands require Manage Server or Administrator. Invite-credit commands require the configured Invite Admin role; users with the Discord Administrator permission can also use them. Configure the role with `/setting admin-role role` before anyone other than a server Administrator can add or clear invite data. Once an invite-command channel is configured, ordinary members can use commands only there; administrators can use commands in any channel.

## Invite command aliases
- `-i` and `-i @user` — prefix invite statistics.
- `/i [user]` — slash alias for the prefix command.
- `/invite [user]` — slash command to check your invites or another member's.
- `/leaderboard invites` — slash leaderboard.
- `-addinvites @user [amount]` and `/addinvites user amount` — staff-only manual invite credit.
- `-clearinvites @user` and `/clearinvites user` — staff-only reset.

## Customization system (per server)
All customization commands require Manage Server or Administrator:
- `/setting prefix value` — set this server's prefix (1–3 characters).
- `/setting admin-role role` — choose the only role allowed to use `/addinvites`, `/clearinvites`, `-addinvites`, and `-clearinvites` (server Administrators retain access).
- `/setting embed-color hex` — set embed color, e.g. `#8B5CF6`.
- `/setting invite-title text` — invite statistics title.
- `/setting invite-description text` — invite stats template. Tokens: `{user}`, `{invites}`, `{joins}`, `{leaves}`, `{fake}`, `{rejoins}`.
- `/setting invitelist-title text` — invited-player list title. Token: `{user}`.
- `/setting leaderboard-title text` — leaderboard title.
- `/setting verification-title text`, `/setting verification-text text` — verification panel title and body.
- `/setting verify-button text` — Verify button label.
- `/setting join-log-title text`, `/setting join-log-text text` — join log title and template. Tokens: `{member}`, `{inviter}`.

Settings are stored separately for each server.

## Verification setup
1. Run `/setting unverified-role` and select the role given to new human members.
2. Run `/setting member-role` and select the member role.
3. Run `/setting verified-role` and select the verified role.
4. Optionally configure `/setting bot-role` for bots and `/setting log-channel` for invite logs.
5. Run `/setting verify-channel` and select a text channel. The bot posts the Verify button panel there.
6. New human members receive Unverified. Clicking Verify removes Unverified and adds Member + Verified. New bots receive only the configured Bot role.

## Invite command channel
Run `/setup invitecheck channel` to restrict commands to one text channel. Members are restricted to that channel; administrators bypass the restriction.

## Deployment
- Node.js 20 or newer.
- Set `DISCORD_TOKEN`.
- In Discord Developer Portal enable **Server Members Intent** and **Message Content Intent**.
- Invite with `bot` and `applications.commands` scopes. Grant View Channels, Send Messages, Embed Links, Manage Roles, and Manage Server. Place the bot's highest role above Unverified, Member, Verified, and Bot roles.
- Run `npm install` and `npm start`.

For Railway set `DISCORD_TOKEN`, mount a persistent volume at `/app/data`, and set `DATA_DIR=/app/data`.

Data is saved per guild in `data/invites.json`. Attribution depends on Discord invite-use counters and the bot's permission to view invites. If multiple invites are used in the same observation window, the bot does not guess the inviter. Invitee history records successfully attributed non-fake joins and retains users who later leave. Fake accounts are defined as accounts younger than 7 days at join time.

## Important role hierarchy
The bot's highest role must be above every role it assigns or removes. Give it Manage Roles. Do not give the bot Administrator unless your server specifically requires it.
