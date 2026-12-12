const {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, Client, EmbedBuilder,
  GatewayIntentBits, PermissionFlagsBits, SlashCommandBuilder, ChannelType,
  StringSelectMenuBuilder, ModalBuilder, TextInputBuilder, TextInputStyle,
  RoleSelectMenuBuilder, ChannelSelectMenuBuilder
} = require("discord.js");
const fs = require("node:fs");
const path = require("node:path");

const TOKEN = process.env.DISCORD_TOKEN;
const PREFIX = process.env.PREFIX || "-";
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, "data");
const DATA_FILE = path.join(DATA_DIR, "invites.json");
const PAGE_SIZE = 10;
const WEEK = 7 * 24 * 60 * 60 * 1000;
const THREE_MONTHS = 90 * 24 * 60 * 60 * 1000;
if (!TOKEN) { console.error("Set DISCORD_TOKEN."); process.exit(1); }
fs.mkdirSync(DATA_DIR, { recursive: true });

function load() {
  try { const d = JSON.parse(fs.readFileSync(DATA_FILE, "utf8")); return d && d.guilds ? d : { guilds: {} }; }
  catch { return { guilds: {} }; }
}
let db = load();
let saveChain = Promise.resolve();
function save() {
  const snapshot = JSON.stringify(db, null, 2);
  saveChain = saveChain.then(async () => {
    const tmp = DATA_FILE + ".tmp";
    await fs.promises.writeFile(tmp, snapshot);
    await fs.promises.rename(tmp, DATA_FILE);
  }).catch(e => console.error("Save failed:", e));
  return saveChain;
}
function gd(id) {
  db.guilds[id] ??= { config: {}, users: {}, invitees: {} };
  const g = db.guilds[id];
  g.config ??= {}; g.users ??= {}; g.invitees ??= {};
  return g;
}
function ud(gid, uid) {
  const users = gd(gid).users;
  users[uid] ??= { invites: 0, joins: 0, leaves: 0, fake: 0, rejoins: 0, active: false, lastLeave: 0, invitedBy: null, joinTimes: [], rejoinTimes: [], countedInviteActive: false, fakeInviteCounted: false, isFakeInvite: false };
  const u = users[uid];
  u.joinTimes ??= []; u.rejoinTimes ??= [];
  u.fakeInviteCounted ??= false;
  u.isFakeInvite ??= false;
  // Migrate existing active invitees so their next leave removes the active real invite.
  u.countedInviteActive ??= Boolean(u.active && u.invitedBy && !u.isFakeInvite);
  u.inviteRejoins ??= 0;
  return u;
}
function prefixFor(guildId) { return gd(guildId).config.prefix || PREFIX; }
function embedColor(guildId) { const raw = gd(guildId).config.embedColor || "#2dd4bf"; return /^#[0-9a-f]{6}$/i.test(raw) ? parseInt(raw.slice(1), 16) : 0x2dd4bf; }
function staff(member) {
  return member.permissions.has(PermissionFlagsBits.ManageGuild) || member.permissions.has(PermissionFlagsBits.Administrator);
}
function canManageInviteCredits(guildId, member) {
  return member.permissions.has(PermissionFlagsBits.Administrator);
}
function recent(list) { return (list || []).filter(t => Date.now() - t <= WEEK).length; }
function getStats(gid, uid) {
  const u = ud(gid, uid);
  return { invites: Math.max(0, u.invites || 0), joins: u.joins || 0, leaves: u.leaves || 0, fake: u.fake || 0, rejoins: u.inviteRejoins || 0 };
}
function profile(member, requester) {
  const s = getStats(member.guild.id, member.id);
  const cfg = gd(member.guild.id).config;
  const topRole = member.roles.cache
    .filter(role => role.id !== member.guild.id && !role.managed)
    .sort((a, b) => b.position - a.position)
    .first();
  const displayName = member.displayName || member.user.username;
  const roleLabel = topRole ? " [ " + topRole.name + " ]" : "";
  const inviteEmoji = "[:invite:](https://cdn.discordapp.com/emojis/1546356482369654815.webp?size=44)";
  const description =
    "**" + displayName + roleLabel + "** has **" + s.invites + "** invites\n\n" +
    "**Joins :** " + s.joins + "\n" +
    "**Left :** **" + s.leaves + "**\n" +
    "**Fake :** **" + s.fake + "**\n" +
    "**Rejoins :** **" + s.rejoins + "**";
  return new EmbedBuilder()
    .setColor(embedColor(member.guild.id))
    .setTitle(cfg.inviteTitle || "Invite log")
    .setDescription(description)
    .setThumbnail(member.displayAvatarURL({ extension: "png", size: 256 }))
    .setFooter({ text: "Requested by " + requester.username })
    .setTimestamp();
}
async function memberFrom(guild, user) {
  if (!user) return null;
  return guild.members.fetch(user.id).catch(() => null);
}
async function leaderboard(guild, page) {
  const rows = Object.entries(gd(guild.id).users).map(([id, u]) => ({
    id, invites: Math.max(0, u.invites || 0), joins: u.joins || 0,
    leaves: u.leaves || 0, fake: u.fake || 0, rejoins: Math.max(u.rejoins || 0, (u.rejoinTimes || []).length)
  })).filter(x => x.invites || x.joins || x.leaves || x.fake)
    .sort((a, b) => b.invites - a.invites || b.joins - a.joins);
  const pages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  const p = Math.max(0, Math.min(page, pages - 1));
  const chunk = rows.slice(p * PAGE_SIZE, (p + 1) * PAGE_SIZE);
  const lines = await Promise.all(chunk.map(async (x, i) => {
    const m = await guild.members.fetch(x.id).catch(() => null);
    return "**#" + (p * PAGE_SIZE + i + 1) + "** " + (m ? "@" + m.user.username : "<@" + x.id + ">") +
      " — **" + x.invites + "** Invites (" + x.joins + " Joins, " + x.leaves + " Leaves, " + x.fake + " Fakes, " + x.rejoins + " Rejoins)";
  }));
  const cfg = gd(guild.id).config;
  const embed = new EmbedBuilder().setColor(embedColor(guild.id)).setTitle(cfg.leaderboardTitle || "Invite Leaderboard")
    .setDescription(lines.join("\n") || "No invite activity yet.")
    .setFooter({ text: "Page " + (p + 1) + "/" + pages }).setTimestamp();
  const buttons = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId("lb_first").setEmoji("⏮️").setStyle(ButtonStyle.Secondary).setDisabled(p === 0),
    new ButtonBuilder().setCustomId("lb_prev").setEmoji("◀️").setStyle(ButtonStyle.Secondary).setDisabled(p === 0),
    new ButtonBuilder().setCustomId("lb_stop").setEmoji("⏹️").setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId("lb_next").setEmoji("▶️").setStyle(ButtonStyle.Secondary).setDisabled(p >= pages - 1),
    new ButtonBuilder().setCustomId("lb_last").setEmoji("⏭️").setStyle(ButtonStyle.Secondary).setDisabled(p >= pages - 1)
  );
  return { embeds: [embed], components: [buttons] };
}
async function inviteList(guild, target, page) {
  const ids = gd(guild.id).invitees[target.id] || [];
  const pages = Math.max(1, Math.ceil(ids.length / PAGE_SIZE));
  const p = Math.max(0, Math.min(page, pages - 1));
  const slice = ids.slice(p * PAGE_SIZE, (p + 1) * PAGE_SIZE);
  const lines = await Promise.all(slice.map(async (id, i) => {
    const m = await guild.members.fetch(id).catch(() => null);
    return "**#" + (p * PAGE_SIZE + i + 1) + "** • " + (m ? m.user.tag : "<@" + id + ">") + (m ? "" : " (left server)");
  }));
  const cfg = gd(guild.id).config;
  const embed = new EmbedBuilder().setColor(embedColor(guild.id))
    .setTitle((cfg.inviteListTitle || "Invited list of {user}").replaceAll("{user}", target.user.tag))
    .setDescription(lines.join("\n") || "No invited players recorded.")
    .setFooter({ text: "Page " + (p + 1) + "/" + pages });
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId("il_first_" + target.id).setEmoji("⏮️").setStyle(ButtonStyle.Secondary).setDisabled(p === 0),
    new ButtonBuilder().setCustomId("il_prev_" + target.id).setEmoji("◀️").setStyle(ButtonStyle.Secondary).setDisabled(p === 0),
    new ButtonBuilder().setCustomId("il_stop_" + target.id).setEmoji("⏹️").setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId("il_next_" + target.id).setEmoji("▶️").setStyle(ButtonStyle.Secondary).setDisabled(p >= pages - 1),
    new ButtonBuilder().setCustomId("il_last_" + target.id).setEmoji("⏭️").setStyle(ButtonStyle.Secondary).setDisabled(p >= pages - 1)
  );
  return { embeds: [embed], components: [row] };
}
async function snapshot(guild) {
  try {
    const list = await guild.invites.fetch();
    return new Map(list.map(i => [i.code, { uses: i.uses || 0, inviter: i.inviter?.id || null }]));
  } catch (e) { console.warn("Invite read failed in " + guild.id + ": " + e.message); return new Map(); }
}
const inviteCache = new Map();
const locks = new Map();
async function usedInvite(guild) {
  const old = inviteCache.get(guild.id) || new Map();
  const now = await snapshot(guild);
  inviteCache.set(guild.id, now);
  const hits = [];
  for (const [code, item] of now) if (item.uses > (old.get(code)?.uses || 0)) hits.push(item);
  return hits.length === 1 ? hits[0] : null;
}
async function serial(gid, fn) {
  const prior = locks.get(gid) || Promise.resolve();
  let release;
  const gate = new Promise(r => { release = r; });
  const tail = prior.then(() => gate);
  locks.set(gid, tail);
  await prior;
  try { await fn(); } finally { release(); if (locks.get(gid) === tail) locks.delete(gid); }
}
async function onJoin(member) {
  await serial(member.guild.id, async () => {
    const invite = await usedInvite(member.guild);
    const g = gd(member.guild.id), u = ud(member.guild.id, member.id), now = Date.now();

    // Ignore duplicate join events while this member is already in the server.
    if (u.active) return;

    // Keep the original inviter on rejoin, even if Discord does not expose an invite-use increase.
    const rejoin = Boolean(u.lastLeave);
    const inviterId = (rejoin && u.invitedBy) ? u.invitedBy : (invite?.inviter || u.invitedBy || null);
    const accountCreated = member.user.createdTimestamp || 0;
    const fake = Boolean(accountCreated && now - accountCreated < THREE_MONTHS);

    u.active = true;
    u.joinTimes.push(now);
    if (inviterId) u.invitedBy = inviterId;

    if (inviterId) {
      const inviter = ud(member.guild.id, inviterId);
      inviter.joins = (inviter.joins || 0) + 1;

      if (rejoin) {
        // Returning members count only as a rejoin, never as a second new invite.
        inviter.inviteRejoins = (inviter.inviteRejoins || 0) + 1;
      }

      if (fake) {
        // Count each young account as fake once; never add it to real invites.
        if (!u.fakeInviteCounted) {
          inviter.fake = (inviter.fake || 0) + 1;
          u.fakeInviteCounted = true;
        }
        u.isFakeInvite = true;
        u.countedInviteActive = false;
      } else {
        // Only first-time real joins add an invite. Rejoins add a rejoin only.
        if (!rejoin && !u.countedInviteActive) {
          inviter.invites = Math.max(0, inviter.invites || 0) + 1;
          u.countedInviteActive = true;
        }
        u.isFakeInvite = false;
      }

      g.invitees[inviterId] ??= [];
      if (!g.invitees[inviterId].includes(member.id)) g.invitees[inviterId].push(member.id);
    }

    const cfg = g.config;
    const unverified = cfg.unverifiedRoleId && member.guild.roles.cache.get(cfg.unverifiedRoleId);
    const botRole = cfg.botRoleId && member.guild.roles.cache.get(cfg.botRoleId);
    if (member.user.bot) {
      if (botRole) await member.roles.add(botRole).catch(e => console.error("Bot role assignment:", e.message));
    } else if (unverified) {
      await member.roles.add(unverified).catch(e => console.error("Unverified role assignment:", e.message));
    }
    await save();

    const logChannel = cfg.logChannelId && member.guild.channels.cache.get(cfg.logChannelId);
    if (logChannel?.isTextBased()) {
      const creditedInviter = inviterId ? "<@" + inviterId + ">" : "Invite source unavailable";
      const inviter = inviterId ? ud(member.guild.id, inviterId) : null;
      const accountCreated = Math.floor((member.user.createdTimestamp || now) / 1000);
      const status = rejoin ? "↩️ RETURNING MEMBER" : fake ? "🆕 NEW ACCOUNT" : "✨ NEW MEMBER";
      const customMessage = cfg.joinLogText
        ? cfg.joinLogText.replaceAll("{member}", member.id).replaceAll("{inviter}", creditedInviter)
        : (rejoin
          ? "Welcome back, <@" + member.id + ">! This member has returned to the server."
          : "Welcome <@" + member.id + ">! A new member just joined the community.");

      const embed = new EmbedBuilder()
        .setColor(embedColor(member.guild.id))
        .setAuthor({
          name: member.guild.name + " • MEMBER ACTIVITY",
          iconURL: member.guild.iconURL({ extension: "png", size: 128 }) || undefined
        })
        .setTitle(cfg.joinLogTitle || "WELCOME")
        .setDescription(customMessage + "\n\n" + status)
        .setThumbnail(member.displayAvatarURL({ extension: "png", size: 256 }))
        .addFields(
          {
            name: "👤 MEMBER",
            value: "<@" + member.id + ">\n`" + member.user.tag + "`",
            inline: true
          },
          {
            name: "🎟️ INVITED BY",
            value: creditedInviter,
            inline: true
          },
          {
            name: "🗓️ ACCOUNT CREATED",
            value: "<t:" + accountCreated + ":D>\n<t:" + accountCreated + ":R>",
            inline: true
          }
        );

      if (inviter) {
        embed.addFields({
          name: "📊 INVITER STATISTICS",
          value:
            "**Active invites:** " + Math.max(0, inviter.invites || 0) +
            "   •   **Joins:** " + (inviter.joins || 0) + "\n" +
            "**Left:** " + (inviter.leaves || 0) +
            "   •   **Fake:** " + (inviter.fake || 0) +
            "   •   **Rejoins:** " + (inviter.inviteRejoins || 0),
          inline: false
        });
      }

      embed
        .setFooter({ text: "INVITE TRACKER • " + member.guild.memberCount + " MEMBERS" })
        .setTimestamp();

      logChannel.send({ embeds: [embed] }).catch(e => console.error("Join log send failed:", e.message));
    }
  });
}
async function onLeave(member) {
  await serial(member.guild.id, async () => {
    const u = ud(member.guild.id, member.id);
    if (!u.active) return;

    u.active = false;
    u.lastLeave = Date.now();

    if (u.invitedBy) {
      const inviter = ud(member.guild.id, u.invitedBy);
      inviter.leaves = (inviter.leaves || 0) + 1;

      // Only remove an invite if this member currently contributes a real invite.
      const countedAsReal = typeof u.countedInviteActive === "boolean"
        ? u.countedInviteActive
        : !u.isFakeInvite;
      if (countedAsReal) {
        inviter.invites = Math.max(0, (inviter.invites || 0) - 1);
      }
      u.countedInviteActive = false;
    }

    await save();
  });
}
function adminOnly(interaction) {
  return interaction.memberPermissions?.has(PermissionFlagsBits.Administrator);
}
async function setConfig(interaction, key, value) {
  gd(interaction.guildId).config[key] = value;
  await save();
  return interaction.reply({ content: "Saved **" + key + "** configuration.", ephemeral: true });
}
const PANEL_SETTINGS = {
  prefix: { label: "Server prefix", description: "Changes the prefix for commands such as -i.", type: "text", title: "Server Prefix", placeholder: "Example: !", max: 3 },
  "embed-color": { label: "Embed color", description: "Changes the color used by bot embeds.", type: "text", title: "Embed Color", placeholder: "#8B5CF6", max: 7 },
  "admin-role": { label: "Invite admin role", description: "Selects the configured invite staff role.", type: "role" },
  "invite-title": { label: "Invite embed title", description: "Changes the title shown above /invite statistics.", type: "text", title: "Invite Embed Title", placeholder: "Invite log", max: 256 },
  "invite-description": { label: "Invite embed description", description: "Changes the text shown in an invite profile.", type: "text", title: "Invite Embed Description", placeholder: "Use {user}, {invites}, {joins}, {leaves}, {fake}, {rejoins}", max: 4000, paragraph: true },
  "invitelist-title": { label: "Invite list title", description: "Changes the heading of /invitelist.", type: "text", title: "Invite List Title", placeholder: "Invited list of {user}", max: 256 },
  "leaderboard-title": { label: "Leaderboard title", description: "Changes the heading of /leaderboard invites.", type: "text", title: "Leaderboard Title", placeholder: "Invite Leaderboard", max: 256 },
  "verification-title": { label: "Verification title", description: "Changes the title on the verification message.", type: "text", title: "Verification Title", placeholder: "Server Verification", max: 256 },
  "verification-text": { label: "Verification message", description: "Changes the instructions shown before members click Verify.", type: "text", title: "Verification Message", placeholder: "Click the button below to verify", max: 1000, paragraph: true },
  "verify-button": { label: "Verify button text", description: "Changes the label on the Verify button.", type: "text", title: "Verify Button Text", placeholder: "Verify", max: 80 },
  "join-log-title": { label: "Join log title", description: "Changes the title of member join announcements.", type: "text", title: "Join Log Title", placeholder: "Member Joined", max: 256 },
  "join-log-text": { label: "Join log message", description: "Changes join announcement text. Supports {member} and {inviter}.", type: "text", title: "Join Log Message", placeholder: "Use {member} and {inviter}", max: 4000, paragraph: true },
  "verify-channel": { label: "Verification channel", description: "Chooses where the Verify panel is posted.", type: "channel" },
  "unverified-role": { label: "Unverified role", description: "Role given to new human members before verification.", type: "role" },
  "member-role": { label: "Member role", description: "Role given after a member clicks Verify.", type: "role" },
  "verified-role": { label: "Verified role", description: "Extra role given after a member clicks Verify.", type: "role" },
  "bot-role": { label: "Bot role", description: "Role automatically given to bots when they join.", type: "role" },
  "log-channel": { label: "Join log channel", description: "Chooses where member join announcements are sent.", type: "channel" }
};
const PANEL_CATEGORIES = {
  invites: {
    label: "📨 Invite settings",
    description: "Configure invite commands, profile appearance and leaderboard.",
    settings: ["prefix", "embed-color", "admin-role", "invite-title", "invite-description", "invitelist-title", "leaderboard-title"]
  },
  verification: {
    label: "✅ Verification settings",
    description: "Configure the verification message, button, channel and roles.",
    settings: ["verification-title", "verification-text", "verify-button", "verify-channel", "unverified-role", "member-role", "verified-role"]
  },
  logs: {
    label: "📋 Join log settings",
    description: "Choose where join logs go and customize their message.",
    settings: ["join-log-title", "join-log-text", "log-channel"]
  },
  bots: {
    label: "🤖 Bot settings",
    description: "Choose the role automatically assigned to bots.",
    settings: ["bot-role"]
  }
};
async function panelHome(guildId, guild) {
  const cfg = gd(guildId).config;
  const getChannel = async id => id ? await guild.channels.fetch(id).catch(() => null) : null;
  const getRole = async id => id ? await guild.roles.fetch(id).catch(() => null) : null;
  const [inviteChannel, verifyChannel, unverifiedRole, memberRole, verifiedRole, logChannel] = await Promise.all([
    getChannel(cfg.inviteCommandChannelId), getChannel(cfg.verifyChannelId),
    getRole(cfg.unverifiedRoleId), getRole(cfg.memberRoleId),
    getRole(cfg.verifiedRoleId), getChannel(cfg.logChannelId)
  ]);
  const channelLine = (id, item) => !id ? "❌ Not set" : item?.isTextBased() ? "✅ <#" + id + ">" : "⚠️ Missing or inaccessible";
  const roleLine = (id, item, optional = false) => !id ? (optional ? "➖ Optional — not set" : "❌ Not set") : item ? "✅ <@&" + id + ">" : "⚠️ Missing or inaccessible";
  const verifyReady = verifyChannel?.isTextBased() && unverifiedRole && memberRole;
  const menu = new StringSelectMenuBuilder().setCustomId("panel_category_select")
    .setPlaceholder("Choose what you want to configure…")
    .addOptions(Object.entries(PANEL_CATEGORIES).map(([value, item]) => ({
      label: item.label, value, description: item.description
    })));
  const embed = new EmbedBuilder().setColor(embedColor(guildId))
    .setTitle("⚙️ Server Control Panel")
    .setDescription(
      "Welcome to your server settings. Pick a category below, then choose the exact setting you want to change.\n" +
      "Text settings open a form; roles and channels open Discord selectors. Changes save automatically.\n\n" +
      "**SETUP CHECKLIST**\n" +
      "**Invite command channel:** " + channelLine(cfg.inviteCommandChannelId, inviteChannel) + "\n" +
      "**Verification:** " + (verifyReady ? "✅ Ready" : "⚠️ Needs setup") + "\n" +
      "　• Channel: " + channelLine(cfg.verifyChannelId, verifyChannel) + "\n" +
      "　• Unverified role: " + roleLine(cfg.unverifiedRoleId, unverifiedRole) + "\n" +
      "　• Member role: " + roleLine(cfg.memberRoleId, memberRole) + "\n" +
      "　• Extra verified role: " + roleLine(cfg.verifiedRoleId, verifiedRole, true) + "\n" +
      "**Join log channel:** " + channelLine(cfg.logChannelId, logChannel) + "\n\n" +
      "**CURRENT QUICK SETTINGS**\n" +
      "Prefix: `" + (cfg.prefix || PREFIX) + "`　•　Embed color: `" + (cfg.embedColor || "#2dd4bf") + "`"
    );
  return { embeds: [embed], components: [new ActionRowBuilder().addComponents(menu)] };
}
function settingCategory(setting) {
  return Object.entries(PANEL_CATEGORIES).find(([, group]) => group.settings.includes(setting))?.[0] || "invites";
}
function currentSettingValue(guildId, setting) {
  const cfg = gd(guildId).config;
  const keys = {
    prefix: "prefix", "embed-color": "embedColor", "admin-role": "inviteAdminRoleId",
    "invite-title": "inviteTitle", "invite-description": "inviteDescription",
    "invitelist-title": "inviteListTitle", "leaderboard-title": "leaderboardTitle",
    "verification-title": "verificationTitle", "verification-text": "verificationText",
    "verify-button": "verifyButtonLabel", "join-log-title": "joinLogTitle",
    "join-log-text": "joinLogText", "verify-channel": "verifyChannelId",
    "unverified-role": "unverifiedRoleId", "member-role": "memberRoleId",
    "verified-role": "verifiedRoleId", "bot-role": "botRoleId", "log-channel": "logChannelId"
  };
  const value = cfg[keys[setting]];
  if (!value) return "Not configured yet";
  if (setting.endsWith("-role") || setting === "admin-role") return "<@&" + value + ">";
  if (setting.endsWith("-channel")) return "<#" + value + ">";
  return "`" + String(value).slice(0, 180) + "`";
}
function panelCategory(guildId, category) {
  const group = PANEL_CATEGORIES[category];
  if (!group) throw new Error("Unknown panel category.");

  const lines = group.settings.map((value, index) =>
    "**" + String(index + 1).padStart(2, "0") + "  " + PANEL_SETTINGS[value].label + "**\n" +
    "↳ " + currentSettingValue(guildId, value)
  );
  const embed = new EmbedBuilder().setColor(embedColor(guildId))
    .setTitle(group.label)
    .setDescription(group.description + "\n\n**SETTINGS**\n" + lines.join("\n\n") +
      "\n\nChoose a setting using the buttons below. You will see its current value and what it does before changing it.");

  const settingRows = [];
  for (let i = 0; i < group.settings.length; i += 5) {
    const buttons = group.settings.slice(i, i + 5).map((value, offset) =>
      new ButtonBuilder()
        .setCustomId("panel_open:" + value)
        .setLabel(String(i + offset + 1).padStart(2, "0") + " · " + PANEL_SETTINGS[value].label)
        .setStyle(ButtonStyle.Secondary)
    );
    settingRows.push(new ActionRowBuilder().addComponents(buttons));
  }
  const back = new ButtonBuilder().setCustomId("panel_home")
    .setLabel("← Back to main panel").setStyle(ButtonStyle.Primary);
  settingRows.push(new ActionRowBuilder().addComponents(back));
  return { embeds: [embed], components: settingRows };
}
async function panelSelectionScreen(interaction, setting) {
  const item = PANEL_SETTINGS[setting];
  const cfg = gd(interaction.guildId).config;
  const current = currentSettingValue(interaction.guildId, setting);
  let selected = current;
  if (setting.endsWith("-role") || setting === "admin-role") {
    const id = cfg[({ "admin-role": "inviteAdminRoleId", "unverified-role": "unverifiedRoleId", "member-role": "memberRoleId", "verified-role": "verifiedRoleId", "bot-role": "botRoleId" })[setting]];
    const role = id ? await interaction.guild.roles.fetch(id).catch(() => null) : null;
    selected = role ? role.toString() : "Not configured yet";
  } else if (setting.endsWith("-channel")) {
    const id = cfg[setting === "verify-channel" ? "verifyChannelId" : "logChannelId"];
    const channel = id ? await interaction.guild.channels.fetch(id).catch(() => null) : null;
    selected = channel ? channel.toString() : "Not configured yet";
  }
  const embed = new EmbedBuilder().setColor(embedColor(interaction.guildId))
    .setTitle("⚙️ Edit setting")
    .setDescription("**" + item.label + "**\n" + item.description +
      "\n\n**CURRENT VALUE**\n" + selected +
      "\n\n**NEXT STEP**\n" + (item.type === "role" ? "Choose the role you want the bot to use." :
        item.type === "channel" ? "Choose the text channel where this feature should work." :
        "Enter the new value in the form that opens. Your current value will be pre-filled when available.") +
      "\n\nYour change is saved automatically after you submit.");
  const back = new ButtonBuilder().setCustomId("panel_category_back:" + settingCategory(setting))
    .setLabel("← Back to " + PANEL_CATEGORIES[settingCategory(setting)].label.replace(/^\S+\s/, ""))
    .setStyle(ButtonStyle.Secondary);
  return { embeds: [embed], components: [new ActionRowBuilder().addComponents(back)] };
}
async function sendVerificationPanel(channel, cfg) {
  const embed = new EmbedBuilder().setColor(embedColor(channel.guild.id))
    .setTitle(cfg.verificationTitle || "Server Verification")
    .setDescription(cfg.verificationText || "Click the button below to verify and unlock the server.");
  const row = new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId("verify_member")
    .setLabel(cfg.verifyButtonLabel || "Verify").setStyle(ButtonStyle.Success));
  if (cfg.verifyWebhookChannelId === channel.id && cfg.verifyWebhookId && cfg.verifyWebhookToken) {
    const webhook = await client.fetchWebhook(cfg.verifyWebhookId, cfg.verifyWebhookToken);
    return webhook.send({ username: cfg.verifyWebhookName || "Verify Bot", embeds: [embed], components: [row] });
  }
  return channel.send({ embeds: [embed], components: [row] });
}
async function savePanelSetting(interaction, setting, value) {
  const configKeys = {
    prefix: "prefix", "embed-color": "embedColor", "admin-role": "inviteAdminRoleId",
    "invite-title": "inviteTitle", "invite-description": "inviteDescription",
    "invitelist-title": "inviteListTitle", "leaderboard-title": "leaderboardTitle",
    "verification-title": "verificationTitle", "verification-text": "verificationText",
    "verify-button": "verifyButtonLabel", "join-log-title": "joinLogTitle",
    "join-log-text": "joinLogText", "verify-channel": "verifyChannelId",
    "unverified-role": "unverifiedRoleId", "member-role": "memberRoleId",
    "verified-role": "verifiedRoleId", "bot-role": "botRoleId", "log-channel": "logChannelId"
  };
  if (setting === "embed-color") {
    if (!/^#?[0-9a-f]{6}$/i.test(value)) {
      const payload = { content: "Use a six-digit hex color, such as #8B5CF6.", components: [], embeds: [] };
      if (interaction.isModalSubmit()) return interaction.reply({ ...payload, ephemeral: true });
      return interaction.update(payload);
    }
    if (!value.startsWith("#")) value = "#" + value;
  }
  const key = configKeys[setting];
  if (!key) throw new Error("Unknown panel setting.");
  gd(interaction.guildId).config[key] = value;
  await save();
  let message = "Saved **" + PANEL_SETTINGS[setting].label + "**.";
  if (setting === "verify-channel") {
    const channel = await interaction.guild.channels.fetch(value);
    const cfg = gd(interaction.guildId).config;
    await sendVerificationPanel(channel, cfg);
    message += " Verification panel posted in " + channel.toString() + ".";
  }
  const categoryView = panelCategory(interaction.guildId, settingCategory(setting));
  if (interaction.isModalSubmit()) return interaction.reply({ content: message, ...categoryView, ephemeral: true });
  return interaction.update({ content: message, ...categoryView });
}
function buildCommands() {
  const invite = new SlashCommandBuilder().setName("invite").setDescription("Show invite statistics")
    .addUserOption(o => o.setName("user").setDescription("Member to check"));
  const list = new SlashCommandBuilder().setName("invitelist").setDescription("List members invited by a user")
    .addUserOption(o => o.setName("user").setDescription("Inviter").setRequired(true));
  const board = new SlashCommandBuilder().setName("leaderboard").setDescription("Show invite leaderboard")
    .addSubcommand(s => s.setName("invites").setDescription("Show the invite leaderboard"));
  const add = new SlashCommandBuilder().setName("addinvites").setDescription("Add credited invites")
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .addUserOption(o => o.setName("user").setDescription("Member").setRequired(true))
    .addIntegerOption(o => o.setName("amount").setDescription("Number to add").setMinValue(1).setMaxValue(100000));
  const clear = new SlashCommandBuilder().setName("clearinvites").setDescription("Clear a member's invite data")
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .addUserOption(o => o.setName("user").setDescription("Member").setRequired(true));
  const panel = new SlashCommandBuilder().setName("panel").setDescription("Open the administrator invite and verification control panel")
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator);
  const setup = new SlashCommandBuilder().setName("setup").setDescription("Configure invite command channel restrictions")
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .addSubcommandGroup(g => g.setName("invitecheck").setDescription("Invite command channel")
      .addSubcommand(s => s.setName("channel").setDescription("Set the only channel for member invite commands")
        .addChannelOption(o => o.setName("channel").setDescription("Allowed channel").addChannelTypes(ChannelType.GuildText).setRequired(true))));
  const rename = new SlashCommandBuilder().setName("rename").setDescription("Set a custom display name for verification messages in one channel")
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .addStringOption(o => o.setName("name").setDescription("Name shown on verification messages").setRequired(true).setMaxLength(80))
    .addChannelOption(o => o.setName("channel").setDescription("Your configured verification channel").addChannelTypes(ChannelType.GuildText).setRequired(true));
  const verify = new SlashCommandBuilder().setName("verify").setDescription("Set up the server verification system")
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .addSubcommand(s => s.setName("setup").setDescription("Set the verification channel and roles, then post the Verify panel")
      .addChannelOption(o => o.setName("channel").setDescription("Channel where members will verify").addChannelTypes(ChannelType.GuildText).setRequired(true))
      .addRoleOption(o => o.setName("unverified_role").setDescription("Role new members receive before verifying").setRequired(true))
      .addRoleOption(o => o.setName("member_role").setDescription("Role members receive after verifying").setRequired(true))
      .addRoleOption(o => o.setName("verified_role").setDescription("Optional extra role after verification").setRequired(false)));
  return [invite, list, board, add, clear, panel, setup, rename, verify].map(x => x.toJSON());
}
const client = new Client({ intents: [
  GatewayIntentBits.Guilds, GatewayIntentBits.GuildMembers, GatewayIntentBits.GuildInvites,
  GatewayIntentBits.GuildMessages, GatewayIntentBits.MessageContent
] });
client.once("ready", async () => {
  console.log("Logged in as " + client.user.tag);
  for (const guild of client.guilds.cache.values()) {
    inviteCache.set(guild.id, await snapshot(guild));
    await guild.commands.set(buildCommands()).catch(e => console.error("Command registration failed:", e.message));
  }
});
client.on("guildCreate", async guild => {
  inviteCache.set(guild.id, await snapshot(guild));
  await guild.commands.set(buildCommands()).catch(console.error);
});
client.on("inviteCreate", async i => inviteCache.set(i.guild.id, await snapshot(i.guild)));
client.on("inviteDelete", async i => inviteCache.set(i.guild.id, await snapshot(i.guild)));
client.on("guildMemberAdd", onJoin);
client.on("guildMemberRemove", onLeave);

client.on("interactionCreate", async interaction => {
  try {
    if (interaction.isStringSelectMenu() && interaction.customId === "panel_category_select") {
      if (!adminOnly(interaction)) return interaction.reply({ content: "Only server Administrators can use this panel.", ephemeral: true });
      return interaction.update({ content: "", ...panelCategory(interaction.guildId, interaction.values[0]) });
    }
    if (interaction.isButton() && interaction.customId.startsWith("panel_open:")) {
      if (!adminOnly(interaction)) return interaction.reply({ content: "Only server Administrators can use this panel.", ephemeral: true });
      const setting = interaction.customId.slice("panel_open:".length);
      const config = PANEL_SETTINGS[setting];
      if (!config) return interaction.reply({ content: "Unknown panel setting.", ephemeral: true });
      const screen = await panelSelectionScreen(interaction, setting);
      if (config.type === "text") {
        const edit = new ButtonBuilder().setCustomId("panel_edit:" + setting)
          .setLabel("✏️ Edit this setting").setStyle(ButtonStyle.Success);
        screen.components[0].addComponents(edit);
      } else if (config.type === "role") {
        const menu = new RoleSelectMenuBuilder().setCustomId("panel_role:" + setting)
          .setPlaceholder("Choose " + config.label.toLowerCase()).setMinValues(1).setMaxValues(1);
        screen.components.push(new ActionRowBuilder().addComponents(menu));
      } else if (config.type === "channel") {
        const menu = new ChannelSelectMenuBuilder().setCustomId("panel_channel:" + setting)
          .setPlaceholder("Choose " + config.label.toLowerCase()).setChannelTypes(ChannelType.GuildText)
          .setMinValues(1).setMaxValues(1);
        screen.components.push(new ActionRowBuilder().addComponents(menu));
      }
      return interaction.update({ content: "", ...screen });
    }
    if (interaction.isStringSelectMenu() && interaction.customId === "panel_setting_select") {
      if (!adminOnly(interaction)) return interaction.reply({ content: "Only server Administrators can use this panel.", ephemeral: true });
      const setting = interaction.values[0];
      const config = PANEL_SETTINGS[setting];
      if (!config) return interaction.reply({ content: "Unknown panel setting.", ephemeral: true });
      if (config.type === "text") {
        const screen = await panelSelectionScreen(interaction, setting);
        const edit = new ButtonBuilder().setCustomId("panel_edit:" + setting)
          .setLabel("✏️ Edit this setting").setStyle(ButtonStyle.Primary);
        screen.components[0].addComponents(edit);
        return interaction.update({ content: "", ...screen });
      }
      if (config.type === "role") {
        const menu = new RoleSelectMenuBuilder().setCustomId("panel_role:" + setting)
          .setPlaceholder("Select " + config.label.toLowerCase()).setMinValues(1).setMaxValues(1);
        const screen = await panelSelectionScreen(interaction, setting);
        return interaction.update({ content: "", ...screen, components: [...screen.components, new ActionRowBuilder().addComponents(menu)] });
      }
      if (config.type === "channel") {
        const menu = new ChannelSelectMenuBuilder().setCustomId("panel_channel:" + setting)
          .setPlaceholder("Select " + config.label.toLowerCase()).setChannelTypes(ChannelType.GuildText)
          .setMinValues(1).setMaxValues(1);
        const screen = await panelSelectionScreen(interaction, setting);
        return interaction.update({ content: "", ...screen, components: [...screen.components, new ActionRowBuilder().addComponents(menu)] });
      }
    }
    if (interaction.isButton() && interaction.customId.startsWith("panel_edit:")) {
      if (!adminOnly(interaction)) return interaction.reply({ content: "Only server Administrators can use this panel.", ephemeral: true });
      const setting = interaction.customId.slice("panel_edit:".length);
      const config = PANEL_SETTINGS[setting];
      if (!config || config.type !== "text") return interaction.reply({ content: "Unknown text setting.", ephemeral: true });
      const modal = new ModalBuilder().setCustomId("panel_modal:" + setting).setTitle(config.title);
      const input = new TextInputBuilder().setCustomId("panel_value").setLabel(config.label)
        .setStyle(config.paragraph ? TextInputStyle.Paragraph : TextInputStyle.Short)
        .setRequired(true).setMaxLength(config.max).setPlaceholder(config.placeholder || "");
      const keys = {
        prefix: "prefix", "embed-color": "embedColor", "invite-title": "inviteTitle",
        "invite-description": "inviteDescription", "invitelist-title": "inviteListTitle",
        "leaderboard-title": "leaderboardTitle", "verification-title": "verificationTitle",
        "verification-text": "verificationText", "verify-button": "verifyButtonLabel",
        "join-log-title": "joinLogTitle", "join-log-text": "joinLogText"
      };
      const current = gd(interaction.guildId).config[keys[setting]];
      if (current) input.setValue(String(current).slice(0, config.max));
      modal.addComponents(new ActionRowBuilder().addComponents(input));
      return interaction.showModal(modal);
    }
    if (interaction.isButton() && interaction.customId.startsWith("panel_category_back:")) {
      if (!adminOnly(interaction)) return interaction.reply({ content: "Only server Administrators can use this panel.", ephemeral: true });
      const category = interaction.customId.split(":")[1];
      return interaction.update({ content: "", ...panelCategory(interaction.guildId, category) });
    }
    if (interaction.isButton() && interaction.customId === "panel_home") {
      if (!adminOnly(interaction)) return interaction.reply({ content: "Only server Administrators can use this panel.", ephemeral: true });
      return interaction.update({ content: "", ...await panelHome(interaction.guildId, interaction.guild) });
    }
    if ((interaction.isRoleSelectMenu() && interaction.customId.startsWith("panel_role:")) ||
        (interaction.isChannelSelectMenu() && interaction.customId.startsWith("panel_channel:"))) {
      if (!adminOnly(interaction)) return interaction.reply({ content: "Only server Administrators can use this panel.", ephemeral: true });
      const [kind, setting] = interaction.customId.split(":");
      const value = interaction.values[0];
      return savePanelSetting(interaction, setting, value);
    }
    if (interaction.isModalSubmit() && interaction.customId.startsWith("panel_modal:")) {
      if (!adminOnly(interaction)) return interaction.reply({ content: "Only server Administrators can use this panel.", ephemeral: true });
      const setting = interaction.customId.slice("panel_modal:".length);
      return savePanelSetting(interaction, setting, interaction.fields.getTextInputValue("panel_value"));
    }
    if (interaction.isButton()) {
      if (interaction.customId === "verify_member") {
        const cfg = gd(interaction.guildId).config;
        const member = await interaction.guild.members.fetch(interaction.user.id);
        if (member.user.bot) return interaction.reply({ content: "Bots cannot use member verification.", ephemeral: true });
        const roleIds = [cfg.memberRoleId, cfg.verifiedRoleId].filter(Boolean);
        const unverified = cfg.unverifiedRoleId;
        if (!roleIds.length) return interaction.reply({ content: "Verification roles are not configured. Ask an administrator.", ephemeral: true });
        if (unverified) await member.roles.remove(unverified).catch(() => {});
        await member.roles.add(roleIds).catch(e => { throw new Error("Could not assign roles. Check bot role hierarchy and permissions: " + e.message); });
        return interaction.reply({ content: "You are verified. Welcome!", ephemeral: true });
      }
      if (interaction.customId.startsWith("lb_")) {
        const match = interaction.message.embeds[0]?.footer?.text.match(/Page (\d+)\/(\d+)/);
        const cur = Number(match?.[1] || 1) - 1, last = Number(match?.[2] || 1) - 1;
        if (interaction.customId === "lb_stop") return interaction.update({ components: [] });
        let p = cur;
        if (interaction.customId === "lb_first") p = 0;
        if (interaction.customId === "lb_prev") p--;
        if (interaction.customId === "lb_next") p++;
        if (interaction.customId === "lb_last") p = last;
        return interaction.update(await leaderboard(interaction.guild, p));
      }
      if (interaction.customId.startsWith("il_")) {
        const parts = interaction.customId.split("_"), action = parts[1], ownerId = parts[2];
        const match = interaction.message.embeds[0]?.footer?.text.match(/Page (\d+)\/(\d+)/);
        const cur = Number(match?.[1] || 1) - 1, last = Number(match?.[2] || 1) - 1;
        if (action === "stop") return interaction.update({ components: [] });
        let p = cur;
        if (action === "first") p = 0;
        if (action === "prev") p--;
        if (action === "next") p++;
        if (action === "last") p = last;
        const target = await interaction.guild.members.fetch(ownerId).catch(() => null);
        if (!target) return interaction.reply({ content: "Inviter is no longer in this server.", ephemeral: true });
        return interaction.update(await inviteList(interaction.guild, target, p));
      }
    }
    if (!interaction.isChatInputCommand()) return;
    const name = interaction.commandName;
    if (name === "panel") {
      if (!adminOnly(interaction)) return interaction.reply({ content: "Only server Administrators can use /panel.", ephemeral: true });
      return interaction.reply({ ...await panelHome(interaction.guildId, interaction.guild), ephemeral: true });
    }
    const configuredChannel = gd(interaction.guildId).config.inviteCommandChannelId;
    if (configuredChannel && interaction.channelId !== configuredChannel && !adminOnly(interaction)) {
      return interaction.reply({ content: "Commands are available in <#" + configuredChannel + "> only. Administrators can use commands anywhere.", ephemeral: true });
    }
    if (name === "invite") {
      const target = await memberFrom(interaction.guild, interaction.options.getUser("user") || interaction.user);
      if (!target) return interaction.reply({ content: "Member not found.", ephemeral: true });
      return interaction.reply({ embeds: [profile(target, interaction.user)] });
    }
    if (name === "invitelist") {
      const target = await memberFrom(interaction.guild, interaction.options.getUser("user", true));
      if (!target) return interaction.reply({ content: "Member not found.", ephemeral: true });
      return interaction.reply(await inviteList(interaction.guild, target, 0));
    }
    if (name === "leaderboard" && interaction.options.getSubcommand() === "invites") return interaction.reply(await leaderboard(interaction.guild, 0));
    if (name === "addinvites" || name === "clearinvites") {
      const actor = await interaction.guild.members.fetch(interaction.user.id);
      if (!canManageInviteCredits(interaction.guildId, actor)) {
        const roleId = gd(interaction.guildId).config.inviteAdminRoleId;
        return interaction.reply({ content: roleId ? "You need the configured Invite Admin role to use this command." : "An administrator must configure the Invite Admin role before this command can be used.", ephemeral: true });
      }
      const target = interaction.options.getUser("user", true);
      const d = ud(interaction.guildId, target.id);
      if (name === "addinvites") {
        const amount = interaction.options.getInteger("amount") || 1;
        d.invites += amount; await save();
        return interaction.reply({ content: "Added " + amount + " invite(s) to <@" + target.id + ">. Total: **" + d.invites + "**." });
      }
      d.invites = 0; d.joins = 0; d.leaves = 0; d.fake = 0; d.rejoins = 0; d.inviteRejoins = 0;
      d.joinTimes = []; d.rejoinTimes = []; d.invitedBy = null;
      gd(interaction.guildId).invitees[target.id] = [];
      await save();
      return interaction.reply({ content: "Cleared all invite statistics and invited-player history for <@" + target.id + ">." });
    }
    if (name === "setup") {
      if (!adminOnly(interaction)) return interaction.reply({ content: "You need Administrator permission.", ephemeral: true });
      const channel = interaction.options.getChannel("channel", true);
      gd(interaction.guildId).config.inviteCommandChannelId = channel.id;
      await save();
      return interaction.reply({ content: "Member invite commands are now restricted to " + channel.toString() + ". Administrators can use them anywhere.", ephemeral: true });
    }
    if (name === "rename") {
      if (!adminOnly(interaction)) return interaction.reply({ content: "Only server Administrators can use /rename.", ephemeral: true });
      const displayName = interaction.options.getString("name", true).trim();
      const channel = interaction.options.getChannel("channel", true);
      const cfg = gd(interaction.guildId).config;
      if (!cfg.verifyChannelId || cfg.verifyChannelId !== channel.id) {
        return interaction.reply({ content: "That channel is not your configured verification channel. Run /verify setup first, then use /rename in that same channel.", ephemeral: true });
      }
      if (!channel.permissionsFor(interaction.guild.members.me)?.has(PermissionFlagsBits.ManageWebhooks)) {
        return interaction.reply({ content: "I need the Manage Webhooks permission in " + channel.toString() + ".", ephemeral: true });
      }
      const oldWebhook = cfg.verifyWebhookId && cfg.verifyWebhookToken
        ? await client.fetchWebhook(cfg.verifyWebhookId, cfg.verifyWebhookToken).catch(() => null)
        : null;
      const webhook = oldWebhook
        ? await oldWebhook.edit({ name: displayName, reason: "Update verification message display name" })
        : await channel.createWebhook({ name: displayName, reason: "Custom name for verification messages" });
      cfg.verifyWebhookId = webhook.id;
      cfg.verifyWebhookToken = webhook.token || cfg.verifyWebhookToken;
      cfg.verifyWebhookName = displayName;
      cfg.verifyWebhookChannelId = channel.id;
      await save();
      return interaction.reply({
        content: "Done! Verification messages in " + channel.toString() + " will appear as **" + displayName + "**. Run /verify setup again in this channel to post the verification panel with the new name. Other channels keep the normal bot name.",
        ephemeral: true
      });
    }
    if (name === "verify" && interaction.options.getSubcommand() === "setup") {
      if (!adminOnly(interaction)) return interaction.reply({ content: "Only server Administrators can use /verify setup.", ephemeral: true });
      const channel = interaction.options.getChannel("channel", true);
      const unverifiedRole = interaction.options.getRole("unverified_role", true);
      const memberRole = interaction.options.getRole("member_role", true);
      const verifiedRole = interaction.options.getRole("verified_role");
      const cfg = gd(interaction.guildId).config;
      cfg.verifyChannelId = channel.id;
      cfg.unverifiedRoleId = unverifiedRole.id;
      cfg.memberRoleId = memberRole.id;
      cfg.verifiedRoleId = verifiedRole?.id || null;
      await save();
      await sendVerificationPanel(channel, cfg);
      return interaction.reply({ content: "Verification is set up! The Verify panel was posted in " + channel.toString() + ".\nNew human members receive " + unverifiedRole.toString() + " and get " + memberRole.toString() + (verifiedRole ? " + " + verifiedRole.toString() : "") + " after clicking Verify.", ephemeral: true });
    }
  } catch (error) {
    console.error("Interaction error:", error);
    const payload = { content: "Something went wrong: " + error.message, ephemeral: true };
    if (interaction.replied || interaction.deferred) await interaction.followUp(payload).catch(() => {});
    else await interaction.reply(payload).catch(() => {});
  }
});

client.on("messageCreate", async message => {
  if (!message.guild || message.author.bot) return;
  const activePrefix = prefixFor(message.guild.id);
  if (!message.content.startsWith(activePrefix)) return;
  const args = message.content.slice(activePrefix.length).trim().split(/\s+/);
  const cmd = (args.shift() || "").toLowerCase();
  const cfg = gd(message.guild.id).config;
  if (cfg.inviteCommandChannelId && message.channel.id !== cfg.inviteCommandChannelId && !isStaffMessage(message)) {
    return message.reply("Use invite commands in <#" + cfg.inviteCommandChannelId + ">.");
  }
  if (cmd === "i" || cmd === "invitelist") {
    const target = message.mentions.members.first() || (args[0] ? await message.guild.members.fetch(args[0].replace(/[<@!>]/g, "")).catch(() => null) : message.member);
    if (!target) return message.reply("Member not found.");
    if (cmd === "i") return message.reply({ embeds: [profile(target, message.author)] });
    return message.reply(await inviteList(message.guild, target, 0));
  }
  if (cmd === "leaderboard" && (args[0] || "").toLowerCase() === "invites") return message.reply(await leaderboard(message.guild, 0));
});
function isStaffMessage(message) { return staff(message.member); }

client.login(TOKEN);
